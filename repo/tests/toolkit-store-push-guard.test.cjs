'use strict';

// A raw git push to an evidence store this computer has bound is refused by the shell hooks: store
// work goes through toolkit-store.cjs. Pushes elsewhere, dry runs, the store command itself and a
// computer with no cached binding are not judged here.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const test = require('node:test');
const guard = require('../scripts/toolkit-attribution-guard.cjs');
const { seedMerged } = require('./support/governance-observations.cjs');

const STORE = 'https://github.com/example-owner/evidence-store.git';

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-store-push-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const registryOptions = { registryPath: path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true };
  const repo = (name, remotes) => {
    const root = path.join(dir, name);
    fs.mkdirSync(root, { recursive: true });
    childProcess.execFileSync('git', ['init', '--quiet', root]);
    for (const [remote, url] of remotes) childProcess.execFileSync('git', ['-C', root, 'remote', 'add', remote, url]);
    return root;
  };
  const governed = repo('governed', [['origin', 'https://github.com/example-owner/governed.git']]);
  const store = repo('store', [['origin', STORE]]);
  const other = repo('other', [['origin', 'git@github.com:example-owner/other-repo.git'], ['backup', 'git@github.com:Example-Owner/Evidence-Store.git']]);
  return { dir, home, registryOptions, governed, store, other, bind: () => seedMerged(governed, 'enable', { registryOptions }) };
}

const refuse = (f, command, cwd, shell = null) => guard.storePushRefusal(command, cwd, { registryOptions: f.registryOptions, shell });
// The refusal of a line the push reader does not wholly understand (toolkit-push-reader.cjs).
const UNREAD = /^Toolkit could not work out exactly what the push or pull request in this command line would send/;

test('raw pushes to a bound store are refused in every shape the push reader reads', (t) => {
  const f = fixture(t);
  f.bind();
  for (const [command, cwd] of [
    ['git push', f.store],
    ['git push origin main', f.store],
    ['git push origin HEAD:refs/heads/main', f.store],
    ['git push --delete origin old', f.store],
    ['git push origin :old', f.store],
    ['git push -u origin feature', f.store],
    [`git -C "${f.store}" push origin main`, f.governed],
    [`git -c core.autocrlf=false -C "${f.store}" push`, f.governed],
    [`cd "${f.store}" && git push`, f.governed],
    [`git -C "${f.store}" add archives/x && git -C "${f.store}" commit -m x && git -C "${f.store}" push`, f.governed],
    [`git push ${STORE} main`, f.governed],
    ['git push git@github.com:example-owner/evidence-store main', f.governed],
    ['git push backup main', f.other],
    ['git push', f.other],
    [`git push --repo=${STORE} main`, f.governed],
    [`git push --repo ${STORE} main`, f.governed],
    ['git push ssh://git@github.com:22/example-owner/evidence-store.git main', f.governed],
    ['git push ssh://git@ssh.github.com:443/example-owner/evidence-store.git main', f.governed],
    ['git push https://www.github.com/example-owner/evidence-store main', f.governed],
    ['git push https://x-access-token:abc@github.com/example-owner/evidence-store.git main', f.governed],
  ]) assert.equal(refuse(f, command, cwd), guard.STORE_PUSH_MESSAGE, command);
  // The same push in a shape the reader does not know is refused before it is judged.
  for (const command of [
    `git -c push.default=current -C "${f.store}" push`,
    `bash -lc "cd '${f.store}' && git push origin main"`,
    `git --git-dir="${f.store}/.git" push origin main`,
    `git --git-dir "${f.store}/.git" --work-tree "${f.store}" push`,
    `GIT_DIR="${f.store}/.git" git push origin main`,
  ]) assert.match(refuse(f, command, f.governed, 'posix'), UNREAD, command);
  for (const command of [`Set-Location "${f.store}"; git push origin main`, `Push-Location "${f.store}"; git push origin main`, `pushd "${f.store}"; git push`]) {
    assert.equal(refuse(f, command, f.governed, 'powershell'), guard.STORE_PUSH_MESSAGE, `PowerShell: ${command}`);
  }
});

test('other pushes, dry runs and the store command itself are not judged here', (t) => {
  const f = fixture(t);
  f.bind();
  for (const [command, cwd] of [
    ['git push origin feature', f.governed],
    ['git push origin main', f.other],
    [`git -C "${f.governed}" push origin feature`, f.store],
    ['git push --dry-run origin main', f.store],
    ['git push -n origin main', f.store],
    ['git status && git fetch origin', f.store],
    ['git commit -m "fix push logic"', f.store],
    [`node "${f.dir}/tk/repo/scripts/toolkit-store.cjs" save --store "${f.store}" --path archives/x --message x`, f.store],
    ['git push https://github.com/example-owner/evidence-store-copy.git main', f.governed],
    [`git push --repo=${STORE} feature`.replace('evidence-store', 'governed'), f.governed],
    ['git push https://github.com.evil.example/example-owner/evidence-store main', f.governed],
  ]) assert.equal(refuse(f, command, cwd), '', command);
});

// bash reads `\"` as an escaped quote and PowerShell as a backslash and a quote, so this push runs
// only where PowerShell may read the line: refused there, left alone where bash runs it.
test('a store push hidden from bash by backslash quoting is refused where PowerShell may run it', (t) => {
  const f = fixture(t);
  f.bind();
  const hidden = 'echo "a\\" ; git push origin main ; echo \\"b"';
  for (const shell of [null, 'powershell']) assert.equal(refuse(f, hidden, f.store, shell), guard.STORE_PUSH_MESSAGE, String(shell));
  assert.equal(refuse(f, hidden, f.store, 'posix'), '', 'bash cannot run the hidden push');
});

// A linked worktree's own git folder (.git/worktrees/<name>) holds no config of its own: its remotes
// are the main repository's, which its commondir file names.
test('a store push from a linked worktree is refused, and a governed one is not', (t) => {
  const f = fixture(t);
  f.bind();
  const lane = (root, name) => {
    childProcess.execFileSync('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'base']);
    const tree = path.join(f.dir, name);
    childProcess.execFileSync('git', ['-C', root, 'worktree', 'add', '--quiet', '-b', name, tree]);
    assert.ok(fs.existsSync(path.join(root, '.git', 'worktrees', name, 'commondir')), `${name} is a linked worktree`);
    return tree;
  };
  const store = lane(f.store, 'store-lane');
  for (const command of [
    `git -C "${store}" push origin store-lane`,
    `cd "${store}" && git push`,
  ]) assert.equal(refuse(f, command, f.governed), guard.STORE_PUSH_MESSAGE, command);
  const governed = lane(f.governed, 'governed-lane');
  assert.equal(refuse(f, `git -C "${governed}" push origin governed-lane`, f.store), '');
});

test('a computer with no cached binding keeps today\'s behaviour', (t) => {
  const f = fixture(t);
  assert.equal(refuse(f, 'git push origin main', f.store), '');
  assert.equal(refuse(f, `git push ${STORE} main`, f.governed), '');
});

test('the hook decision refuses a raw store push on both hosts, with the store command named', (t) => {
  const f = fixture(t);
  f.bind();
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = f.home; process.env.USERPROFILE = f.home;
  t.after(() => { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  for (const host of ['claude', 'codex']) {
    const decision = guard.attributionDecision({ tool_name: 'Bash', cwd: f.store, tool_input: { command: 'git push origin main' } }, { host });
    assert.equal(decision.hookSpecificOutput?.permissionDecision, 'deny', host);
    assert.match(decision.hookSpecificOutput.permissionDecisionReason, /toolkit-store\.cjs" save/);
  }
});

test('the merge hold shows the store-command message, not the pull request advice, for a refused store push', (t) => {
  const f = fixture(t);
  const hold = require('../scripts/toolkit-merge-hold.cjs');
  // The merge hold needs the default branch: origin/main in each checkout, with origin's HEAD.
  for (const root of [f.governed, f.store]) {
    const remotes = path.join(root, '.git', 'refs', 'remotes', 'origin');
    fs.mkdirSync(remotes, { recursive: true });
    fs.writeFileSync(path.join(remotes, 'main'), `${'a'.repeat(40)}\n`);
    fs.writeFileSync(path.join(remotes, 'HEAD'), 'ref: refs/remotes/origin/main\n');
    childProcess.execFileSync('git', ['-C', root, 'symbolic-ref', 'HEAD', 'refs/heads/main']);
  }
  const decide = (command, cwd, tool = 'Bash') => hold.decide({ cwd, tool_name: tool, tool_input: { command } }, { host: 'claude', registryOptions: f.registryOptions, environment: {} })?.deny || null;
  const pushes = [[`git push ${STORE} main`, f.governed], [`git push ${STORE} HEAD:main`, f.governed]];
  // Unbound, a store URL is only another repository's default branch: the pull request advice stands.
  for (const [command, cwd] of pushes) assert.match(decide(command, cwd) || '', /default branch `main`.*push to another branch and open one/, command);
  f.bind();
  for (const [command, cwd] of pushes) assert.equal(decide(command, cwd), `Toolkit: ${guard.STORE_PUSH_MESSAGE}`, command);
  // Pushes the merge hold lets through stay its business alone, and a push to the governed
  // repository's own default branch keeps the pull request advice.
  assert.equal(decide('git push origin feature', f.governed), null);
  assert.match(decide('git push origin main', f.governed) || '', /push to another branch and open one/);
  // A store reached by Push-Location is judged in the store's own folder, whose origin is the bound
  // store: the merge hold lets it through as a store, and the guard alone refuses it with the store
  // message. Before, the merge hold judged the starting folder and gave the pull request advice.
  for (const [command, refused] of [[`Push-Location "${f.store}"; git push origin main`, guard.STORE_PUSH_MESSAGE], [`Push-Location -Path "${f.store}"; git push`, UNREAD]]) {
    assert.equal(decide(command, f.governed, 'PowerShell'), null, command);
    // Bash has no such command, so there the push runs where the line started.
    assert.match(decide(command, f.governed) || '', /push to another branch and open one/, command);
    assert.ok(typeof refused === 'string' ? refuse(f, command, f.governed, 'powershell') === refused : refused.test(refuse(f, command, f.governed, 'powershell')), command);
  }
  // One command pushing both the governed default branch and the store names both reasons.
  const both = decide(`git push origin main; git push ${STORE} main`, f.governed) || '';
  assert.match(both, /push to another branch and open one/);
  assert.ok(both.includes(guard.STORE_PUSH_MESSAGE), both);
});

test('the refusal ends with a store command that runs as printed: --store, and --repo-root for a run outside the governed repository', () => {
  const message = guard.STORE_PUSH_MESSAGE;
  const command = /node "<Toolkit folder>\/repo\/scripts\/toolkit-store\.cjs" save (.+)$/.exec(message);
  assert.ok(command, message);
  const flags = [...command[1].matchAll(/(--[a-z-]+) <[^>]+>/g)].map(([, flag]) => flag);
  assert.deepEqual(flags, ['--store', '--path', '--message', '--repo-root']);
  assert.ok(message.endsWith(' --repo-root <governed repository folder>'), 'nothing after the command');
  // Each flag the message names is one the store command's save accepts.
  const usage = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'toolkit-store.cjs'), 'utf8');
  assert.match(usage, /save: \['--store', '--repo-root', '--path', '--message'\]/);
});
