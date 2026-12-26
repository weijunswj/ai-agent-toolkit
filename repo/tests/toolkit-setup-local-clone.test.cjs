'use strict';

// Setup fast-forwards the user's own clone of Toolkit only when it is clean and on the default branch.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const core = require('../scripts/setup-toolkit-core.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');
const { loadPrivate } = require('./support/toolkit-fetch-race-fixture.cjs');

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-local-clone-'));
  t.after(() => {
    fs.rmSync(path.join(root, 'hold'), { force: true }); // a waiting hook program (hookedClone) then ends by itself
    removeTempFolder(root, { timeoutMs: 60000 });
  });
  const origin = path.join(root, 'origin.git');
  git(root, 'init', '--bare', '-b', 'main', origin);
  const seed = path.join(root, 'seed');
  git(root, 'clone', origin, seed);
  fs.mkdirSync(path.join(seed, 'repo', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(seed, 'repo', 'scripts', 'setup-toolkit.cjs'), '// fixture\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-m', 'one');
  git(seed, 'push', 'origin', 'HEAD:main');
  const clone = path.join(root, 'my clone');
  git(root, 'clone', origin, clone);
  const pushNew = (name) => { fs.writeFileSync(path.join(seed, name), `${name}\n`); git(seed, 'add', '-A'); git(seed, 'commit', '-m', name); git(seed, 'push', 'origin', 'HEAD:main'); return git(seed, 'rev-parse', 'HEAD'); };
  const args = { repoRoot: path.join(root, 'managed'), repoRemote: origin, repoBranch: 'main' };
  return { clone, pushNew, args };
}

test('a clean clone on main fast-forwards; a second run is current', (t) => {
  const f = fixture(t);
  const head = f.pushNew('two.txt');
  const result = core.fastForwardLocalClone(f.args, f.clone);
  assert.deepEqual(result, { status: 'fast-forwarded', commit: head });
  assert.equal(git(f.clone, 'rev-parse', 'HEAD'), head);
  assert.deepEqual(core.fastForwardLocalClone(f.args, f.clone), { status: 'current' });
});

test('a dirty clone, another branch or a diverged main is skipped with the reason and left exactly as it was', (t) => {
  const f = fixture(t);
  f.pushNew('two.txt');
  fs.writeFileSync(path.join(f.clone, 'local.txt'), 'mine\n');
  assert.match(core.fastForwardLocalClone(f.args, f.clone).reason, /uncommitted changes/);
  fs.rmSync(path.join(f.clone, 'local.txt'));
  git(f.clone, 'switch', '-c', 'feature');
  assert.match(core.fastForwardLocalClone(f.args, f.clone).reason, /on feature, not main/);
  git(f.clone, 'switch', 'main');
  fs.writeFileSync(path.join(f.clone, 'ahead.txt'), 'ahead\n');
  git(f.clone, 'add', '-A');
  git(f.clone, 'commit', '-m', 'local only');
  const before = git(f.clone, 'rev-parse', 'HEAD');
  assert.match(core.fastForwardLocalClone(f.args, f.clone).reason, /cannot fast-forward/);
  assert.equal(git(f.clone, 'rev-parse', 'HEAD'), before);
});

test('the managed checkout itself and folders that are not Toolkit clones are left alone', (t) => {
  const f = fixture(t);
  assert.equal(core.fastForwardLocalClone({ ...f.args, repoRoot: f.clone }, f.clone), null);
  assert.equal(core.fastForwardLocalClone({ ...f.args, repoRemote: 'https://github.com/someone/else' }, f.clone), null);
  assert.equal(core.fastForwardLocalClone(f.args, os.tmpdir()), null);
});

// A git hook that is at work, or that left a program at work which holds git's output, until the test lets it go.
function hookedClone(t, name, wait) {
  const f = fixture(t);
  f.pushNew('two.txt');
  git(f.clone, 'fetch', 'origin');
  const hold = path.join(path.dirname(f.clone), 'hold');
  const ended = path.join(path.dirname(f.clone), 'ended');
  const sh = (file) => file.replace(/\\/g, '/');
  fs.writeFileSync(hold, '');
  fs.writeFileSync(path.join(f.clone, '.git', 'hooks', name), `#!/bin/sh\necho "the hook speaks"\n(while [ -e "${sh(hold)}" ]; do sleep 1; done; touch "${sh(ended)}") ${wait ? '' : '&'}\n`, { mode: 0o755 });
  const merge = (timeout) => core.runCommand('git merge --ff-only origin/main', 'git', ['merge', '--ff-only', 'origin/main'], { cwd: f.clone, capture: true, timeout, quiet: true });
  return { ...f, merge, waiting: () => !fs.existsSync(ended) };
}

test('a git step is done when git is, also when its hook left a program that holds the output', (t) => {
  const f = hookedClone(t, 'post-merge', false);
  const result = f.merge(45000);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Fast-forward/);
  assert.match(`${result.stdout}${result.stderr}`, /the hook speaks/);
  assert.equal(f.waiting(), true, 'the program was still at work');
});

test('a git step that runs out of time is said in plain words, and a failed one keeps the words of git', (t) => {
  const f = hookedClone(t, 'post-merge', true);
  assert.throws(() => f.merge(3000), (error) => {
    assert.equal(error.message, 'git merge --ff-only origin/main ran out of time after 3 seconds, as it can on a busy computer. Run setup again.');
    assert.equal(error.code, 'ETIMEDOUT');
    return true;
  });
  assert.throws(() => core.runCommand('git show', 'git', ['show', 'no-such-commit'], { cwd: f.clone, capture: true, quiet: true }), /^Error: git show failed with exit code 128: fatal: ambiguous argument 'no-such-commit'/);
});

test('a captured git step gives all of its output, and leaves nothing in the temp folder', (t) => {
  const f = fixture(t);
  const temp = path.join(path.dirname(f.clone), 'temp');
  fs.mkdirSync(temp);
  const names = ['TEMP', 'TMP', 'TMPDIR'];
  const own = names.map((name) => process.env[name]);
  t.after(() => names.forEach((name, index) => { if (own[index] === undefined) delete process.env[name]; else process.env[name] = own[index]; }));
  for (const name of names) process.env[name] = temp;
  assert.equal(fs.realpathSync(os.tmpdir()), fs.realpathSync(temp));
  const run = (args, options = {}) => core.runCommand('git', 'git', args, { cwd: f.clone, capture: true, quiet: true, ...options });
  fs.writeFileSync(path.join(f.clone, 'big.txt'), 'caf\u00e9 '.repeat(400000));
  const oid = git(f.clone, 'hash-object', '-w', 'big.txt');
  assert.equal(run(['cat-file', 'blob', oid]).stdout, 'caf\u00e9 '.repeat(400000));
  const failed = run(['rev-parse', '--verify', 'no-such-branch'], { allowFailure: true });
  assert.deepEqual([failed.status, failed.stdout], [128, '']);
  assert.match(failed.stderr, /^fatal: Needed a single revision/);
  assert.throws(() => run(['status'], { cwd: path.join(f.clone, 'gone') }), { code: 'ENOENT' });
  assert.deepEqual(fs.readdirSync(temp), []);
});

// A managed checkout on another branch, one commit behind its local origin's main, with git hooks that log
// whether the bridge's moving marker is held while git switches (post-checkout) and fast-forwards
// (post-merge) its files. The files are the ones setup checks before it moves anything.
function managedFixture(t) {
  const marker = require('../scripts/toolkit-update-marker.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-setup-managed-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const origin = path.join(root, 'origin.git');
  git(root, 'init', '--bare', '-b', 'main', origin);
  const seed = path.join(root, 'seed');
  git(root, 'clone', origin, seed);
  const files = ['AGENTS.md', 'repo/scripts/setup-codex-toolkit-plugin.cjs', 'repo/scripts/setup-claude-toolkit-plugin.cjs', 'repo/scripts/toolkit-local-bridge.cjs', 'repo/scripts/validate-toolkit.cjs'];
  for (const file of files) { fs.mkdirSync(path.dirname(path.join(seed, file)), { recursive: true }); fs.writeFileSync(path.join(seed, file), '// fixture\n'); }
  fs.mkdirSync(path.join(seed, 'repo', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(seed, 'repo', 'tests', 'toolkit-local-bridge-hook-light.test.cjs'), "require('node:test')('fixture', () => {});\n");
  git(seed, 'add', '-A');
  git(seed, 'commit', '-m', 'one');
  git(seed, 'push', 'origin', 'HEAD:main');
  const managed = path.join(root, 'managed');
  git(root, 'clone', origin, managed);
  git(managed, 'switch', '-c', 'other');
  fs.writeFileSync(path.join(seed, 'two.txt'), 'two\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-m', 'two');
  git(seed, 'push', 'origin', 'HEAD:main');
  const control = path.join(root, 'control');
  const moving = marker.markerPath(control).replace(/\\/g, '/');
  const log = path.join(root, 'moves.log').replace(/\\/g, '/');
  const hooks = path.join(root, 'hooks');
  fs.mkdirSync(hooks);
  for (const [hook, move] of [['post-checkout', 'switch'], ['post-merge', 'merge']]) {
    fs.writeFileSync(path.join(hooks, hook), `#!/bin/sh\nif [ -e "${moving}" ]; then echo "${move} held" >> "${log}"; else echo "${move} free" >> "${log}"; fi\n`, { mode: 0o755 });
  }
  git(managed, 'config', 'core.hooksPath', hooks.replace(/\\/g, '/'));
  const args = { repoRoot: managed, repoRemote: origin, repoBranch: 'main', repoRootExplicit: true, hub: path.join(control, 'current') };
  const moves = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/) : []);
  return { marker, managed, control, args, moves, ahead: git(seed, 'rev-parse', 'HEAD') };
}

// Setup once switched and fast-forwarded the managed checkout unguarded; the review found the guard was
// tested only through its helper, so unwrapping both moves left every setup test green. This runs the
// real setup step.
test('setup switches and fast-forwards the managed checkout holding the moving marker, and moves nothing while a reader reads', (t) => {
  const f = managedFixture(t);
  const before = git(f.managed, 'rev-parse', 'HEAD');
  fs.mkdirSync(f.marker.readersPath(f.control), { recursive: true });
  const reader = path.join(f.marker.readersPath(f.control), 'reader');
  fs.writeFileSync(reader, JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
  assert.throws(() => core.verifyAndUpdateTrustedRepo(f.args, []), /still reading Toolkit's files after 15 seconds, so setup did not move them; run setup again/);
  assert.equal(git(f.managed, 'rev-parse', 'HEAD'), before, 'HEAD unchanged');
  assert.equal(git(f.managed, 'branch', '--show-current'), 'other', 'branch unchanged');
  assert.deepEqual(f.moves(), [], 'git moved nothing');
  fs.rmSync(reader);
  const result = core.verifyAndUpdateTrustedRepo(f.args, []);
  assert.equal(result.update_action, 'fast-forwarded');
  assert.equal(git(f.managed, 'rev-parse', 'HEAD'), f.ahead);
  assert.equal(git(f.managed, 'branch', '--show-current'), 'main');
  assert.deepEqual(f.moves(), ['switch held', 'merge held'], 'each move ran while the marker was held');
  assert.equal(fs.existsSync(f.marker.markerPath(f.control)), false, 'no marker left');
});

// Setup moves the managed checkout's files (switch, fast-forward) under the bridge's moving marker, so a
// session-start hook reading Toolkit in place never loads half-moved modules; it once moved them unguarded.
test('setup moves the managed checkout only under the moving marker, and never while a reader holds on', (t) => {
  const marker = require('../scripts/toolkit-update-marker.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-setup-move-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const args = { hub: path.join(root, 'current') };
  let seen = null;
  assert.equal(core.whileManagedTreeMoves(args, () => { seen = fs.existsSync(marker.markerPath(root)); return 'moved'; }), 'moved');
  assert.equal(seen, true, 'the marker is held while the files move');
  assert.equal(fs.existsSync(marker.markerPath(root)), false, 'and released after');
  fs.mkdirSync(marker.readersPath(root), { recursive: true });
  fs.writeFileSync(path.join(marker.readersPath(root), 'reader'), JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
  let ran = false;
  assert.throws(() => core.whileManagedTreeMoves(args, () => { ran = true; }, { timeoutMs: 50 }), /still reading Toolkit's files after 15 seconds, so setup did not move them; run setup again/);
  assert.equal(ran, false, 'nothing moves while a reader holds on');
  assert.equal(fs.existsSync(marker.markerPath(root)), false);
});

// When git could not move the managed checkout, setup named the command and its exit code only: git's own
// reason went to an output that setup does not show.
test('git\'s own reason is in the failure when it cannot move or clone the managed checkout, and a good move adds nothing to the error output', (t) => {
  const f = managedFixture(t);
  const lock = path.join(f.managed, '.git', 'index.lock');
  const run = (args = f.args) => core.verifyAndUpdateTrustedRepo(args, []);
  fs.writeFileSync(lock, '');
  assert.throws(() => run(), /^Error: git switch main failed with exit code 128: [\s\S]*index\.lock/);
  fs.rmSync(lock);
  const hook = path.join(path.dirname(f.managed), 'hooks', 'post-checkout');
  fs.writeFileSync(hook, `#!/bin/sh\n: > "${lock.replace(/\\/g, '/')}"\n`, { mode: 0o755 });
  assert.throws(() => run(), /^Error: git merge --ff-only FETCH_HEAD failed with exit code \d+: [\s\S]*index\.lock/);
  const missing = path.join(f.control, 'no-such-origin.git');
  assert.throws(() => run({ ...f.args, repoRoot: path.join(f.control, 'new'), repoRemote: missing }), /^Error: git clone [\s\S]* failed with exit code 128: [\s\S]*no-such-origin/);

  // Three times what Node keeps of a captured program by default.
  fs.rmSync(lock);
  fs.rmSync(hook);
  fs.writeFileSync(path.join(path.dirname(hook), 'post-merge'), '#!/bin/sh\nhead -c 3000000 /dev/zero | tr "\\0" x\n', { mode: 0o755 });
  const program = 'const core = require(process.argv[1]); console.log(core.verifyAndUpdateTrustedRepo(JSON.parse(process.argv[2]), []).update_action);';
  const { NODE_TEST_CONTEXT, ...env } = process.env; // else the check that setup runs is skipped
  const result = spawnSync(process.execPath, ['-e', program, require.resolve('../scripts/setup-toolkit-core.cjs'), JSON.stringify(f.args)], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr.slice(0, 2000));
  assert.match(result.stdout, /fast-forwarded\s*$/);
  assert.equal(result.stderr, '');
});

// Git ends as failed when what it says finds no room, done or not. Real git; the one step that `lost` names ends so.
const REAL = require('../scripts/toolkit-run-to-end.cjs');
const loses = (name, lost, status = 128) => loadPrivate('setup-toolkit-core.cjs', [name], (wanted, localRequire) => (wanted !== './toolkit-run-to-end.cjs' ? localRequire(wanted) : { ...REAL, runToEnd: (command, args, options) => {
  const result = REAL.runToEnd(command, args, options);
  return ![lost].flat().some((step) => args.includes(step)) ? result : { ...result, status, stdout: '', stderr: '', wordsMissing: `It ended with exit code ${status}, but some or all of what it said may be missing: the disk with the temp folder could not keep it (ENOSPC).` };
} }))[name];
const quiet = (t) => { for (const way of ['log', 'warn']) t.mock.method(console, way, () => {}); };
const diverge = (f) => git(f.clone, 'commit', '--allow-empty', '-m', 'local only');
const skipped = (reason) => () => ({ status: 'skipped', reason });
const OWN_COMMITS = skipped('your local main has commits that are not on origin, so it cannot fast-forward');
const LOST = (code) => skipped(`git merge did not finish. It ended with exit code ${code}, but some or all of what it said may be missing: the disk with the temp folder could not keep it (ENOSPC).`);
const lock = (f) => fs.writeFileSync(path.join(f.clone, '.git', 'index.lock'), '');
// A new file of the user where the update has one, which their own git setting hides from the look for changes.
const inTheWay = (f) => { git(f.clone, 'config', 'status.showUntrackedFiles', 'no'); fs.writeFileSync(path.join(f.clone, 'two.txt'), 'of a person'); };
for (const [input, lost, status, prepare, right] of [
  ['lost: the clone moved on: it is updated', 'merge', 128, () => {}, (head) => ({ status: 'fast-forwarded', commit: head })],
  ['lost: a file of the user is in the way, exit code 1', 'merge', 1, inTheWay, LOST(1)],
  ['lost, and so is whether it has commits of its own', ['merge', 'merge-base'], 128, diverge, LOST(128)],
  ['lost: the clone has commits of its own, which it tells itself', 'merge', 128, diverge, OWN_COMMITS],
  ['lost: the fetch: it is said to have failed, and no more', 'fetch', 128, () => {}, skipped('git fetch failed')],
  ['lost: the commits before and after it, and it moved: no commit is named', 'HEAD', 128, () => {}, () => ({ status: 'current' })],
  ['lost: the commits before and after it, and what the move said', ['HEAD', 'merge'], 128, () => {}, LOST(128)],
  ['lost: the look for changed files, and a new file of the user is in the way', 'status', 128, (f) => fs.writeFileSync(path.join(f.clone, 'two.txt'), 'of a person'), /^git merge did not finish\. error: The following untracked working tree files would be overwritten by merge:\s+two\.txt/],
  ['lost: the first look at the branch: the second one tells it', '--show-current', 128, () => {}, (head) => ({ status: 'fast-forwarded', commit: head })],
  ['lost: the first look at the branch, and it is another one', '--show-current', 128, (f) => git(f.clone, 'switch', '-c', 'feature'), skipped('your local clone is on feature, not main')],
  ['lost: both looks at the branch: no branch and no state is named', ['--show-current', '--abbrev-ref'], 128, () => {}, skipped('the branch of your local clone could not be read')],
  ['lost: the second look, and the clone is on no branch: that is not known', '--abbrev-ref', 128, (f) => git(f.clone, 'switch', '--detach'), skipped('the branch of your local clone could not be read')],
  ['heard: the clone is on no branch', 'nothing', 128, (f) => git(f.clone, 'switch', '--detach'), skipped('your local clone is on no branch, not main')],
  ['lost: the first look, and the clone is on no branch', '--show-current', 128, (f) => git(f.clone, 'switch', '--detach'), skipped('your local clone is on no branch, not main')],
  ['heard: the clone is on a branch that has no commit yet', 'nothing', 128, (f) => git(f.clone, 'checkout', '--orphan', 'new'), skipped('your local clone is on new, not main')],
  ['heard: the clone has commits of its own', 'nothing', 128, diverge, OWN_COMMITS],
  ['heard: the clone has commits of its own, and another git holds the lock', 'nothing', 128, (f) => { diverge(f); lock(f); }, OWN_COMMITS],
  ['heard: another git holds the lock', 'nothing', 128, lock, /^git merge did not finish\. error: Unable to create '.*index\.lock': File exists/],
  ['heard: a new file of the user is in the way', 'nothing', 128, inTheWay, /^git merge did not finish\. error: The following untracked working tree files would be overwritten by merge:\s+two\.txt/],
  ['heard: whether it has commits of its own is not known', 'merge-base', 128, diverge, /^git merge did not finish\. (hint: Diverging|fatal: Not possible to fast-forward)/],
]) test(`why the local clone was not updated | ${input}`, (t) => {
  quiet(t);
  const f = fixture(t);
  const head = f.pushNew('two.txt');
  prepare(f);
  const answer = loses('fastForwardLocalClone', lost, status)(f.args, f.clone);
  if (typeof right === 'function') assert.deepEqual(answer, right(head));
  else { assert.equal(answer.status, 'skipped'); assert.match(answer.reason, right); }
  if (/in the way/.test(input)) assert.equal(fs.readFileSync(path.join(f.clone, 'two.txt'), 'utf8'), 'of a person');
});
for (const [input, lost, status, right] of [
  ['whether it can move on is not known', 'merge-base', 128, /^Error: git merge-base --is-ancestor HEAD FETCH_HEAD did not finish\. It ended with exit code 128, .*\(ENOSPC\)\.$/],
  ['it cannot move on: exit code 1 is the answer', 'merge-base', 1, /^Error: Managed source checkout cannot fast-forward from/],
  ['the move: words are missing, and no other cause is offered', 'merge', 128, /^Error: git merge --ff-only FETCH_HEAD failed with exit code 128\. It ended with exit code 128, .*\(ENOSPC\)\.$/],
]) test(`what git said of the managed checkout is lost | ${input}`, (t) => {
  quiet(t);
  assert.throws(() => loses('verifyAndUpdateTrustedRepo', lost, status)(managedFixture(t).args, []), right);
});
test('a managed checkout whose way on cannot be read is not called one that cannot move on', (t) => {
  quiet(t);
  const f = managedFixture(t);
  const { runToEnd } = REAL;
  const setup = loadPrivate('setup-toolkit-core.cjs', ['verifyAndUpdateTrustedRepo'], (wanted, localRequire) => (wanted !== './toolkit-run-to-end.cjs' ? localRequire(wanted) : { ...REAL,
    runToEnd: (command, args, options) => runToEnd(command, args[0] === 'merge-base' ? [...args.slice(0, -1), 'no-such-commit'] : args, options) }));
  assert.throws(() => setup.verifyAndUpdateTrustedRepo(f.args, []), /^Error: git merge-base --is-ancestor HEAD FETCH_HEAD did not finish\. fatal: Not a valid object name no-such-commit$/);
});
