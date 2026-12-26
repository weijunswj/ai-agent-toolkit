'use strict';

// The rules that hold every path of toolkit-unsaved-work.cjs (#1546 rows 262, 264 and 265), each with the other ways to
// break it and the right cases it must not stop: `[what happens, what is right]`. More of them stand in
// toolkit-unsaved-break-list.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { defaultRunGit } = require('../scripts/toolkit-governance-binding.cjs');
const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const { SaveReminder, UnsavedBuilds, UnsavedWork, memoryOf } = require('../scripts/toolkit-unsaved-work.cjs');
const { pii } = require('./support/personal-data-fixtures.cjs');
const { BRANCH, CHAT: SESSION, GOVERNED, MINUTE, builder, builderFolder, check, failing, look, told } = require('./support/unsaved-build.cjs');

// How many looks started over these minutes of shell calls (0 or 1 each), each git read taking `takes`.
function looks(fx, minutes, { runGit = defaultRunGit, takes = 0, event = () => 'PostToolUse', ...deps } = {}) {
  let ran = 0;
  return minutes.map((later, at) => {
    let reads = 0;
    const started = ran;
    told(fx, event(at), { later, runningClock: () => ran - started, runGit: (args, options) => { reads += 1; ran += takes; return takes ? OUT_OF_TIME : runGit(args, options); }, ...deps });
    return Math.min(reads, 1);
  });
}
const OUT_OF_TIME = { status: null, stdout: Buffer.alloc(0) };
const EVERY_HALF_MINUTE = Array.from({ length: 20 }, (_, at) => at / 2);
const total = counts => counts.reduce((sum, count) => sum + count, 0);
check('M1: one look in ten minutes of shell calls, whatever it came to', [
  ['git runs out of time at every call', t => total(looks(builder(t, 100), EVERY_HALF_MINUTE, { takes: 5000 })), 1],
  ['git fails at once', t => total(looks(builder(t, 100), EVERY_HALF_MINUTE, { runGit: failing('status') })), 1],
  ['the last of its reads fails', t => total(looks(builder(t, 100), EVERY_HALF_MINUTE, { runGit: failing('rev-list') })), 1],
  ['the hook itself has no time left, then has', t => { const fx = builder(t, 100); looks(fx, [0], { runningClock: () => 60000 }); return looks(fx, [1, 9, 10]); }, [0, 0, 1]],
  ['a turn end that looked, good or not', t => { const fx = builder(t, 100); const event = at => (at % 2 ? 'PostToolUse' : 'Stop'); return [looks(fx, [0, 1], { event }), looks(fx, [20, 21], { event, runGit: failing('status') })]; }, [[1, 0], [1, 0]]],
  ['the next window is used after a failed one', t => looks(builder(t, 100), [0, 10, 20], { runGit: failing('status') }), [1, 1, 1]],
  ['work found before is still told while git fails', t => { const fx = builder(t, 85); const broken = { runGit: failing('status') }; return [told(fx, 'PostToolUse'), told(fx, 'PostToolUse', { later: 11, ...broken }), told(fx, 'PostToolUse', { later: 22, ...broken })]; }, [false, true, false]],
]);

// The controller's list for one build that is over (or not): looked at once, then `later` minutes on, after `change`.
function listed(t, { over = true, minutes = 300, looked = true, later = 31, change = () => {}, runGit } = {}) {
  const fx = builderFolder(t).bind(SESSION);
  if (minutes) fx.commit(minutes); else fx.push();
  const at = ago => new Date(fx.now - ago * MINUTE).toISOString();
  const list = (after, deps = {}) => new UnsavedBuilds({ repository: 'toolkit-test-fixture/unsaved', elsewhere: () => false, working: { sessions: over ? [] : ['s1'], at: at(1) },
    records: [{ issue: 9, assignment: 'g1-9-a1', host: 'here', sessions: ['s1'], closed: false, at: at(310) }], deps: { home: fx.home, nowMs: fx.now + after * MINUTE, runningClock: () => 0, ...deps } }).list(() => 20000);
  if (looked) assert.equal(list(0).items.length, minutes ? 1 : 0);
  change(fx);
  const { items, unread } = list(later, runGit ? { runGit } : {});
  return [...items, ...unread].map(({ text }) => [/only on this computer/.test(text) ? 'unsaved' : 'not read', /could not be read since \d{4}-/.test(text) && 'could not be read', /its folder is (?:gone|no git)/.test(text) && 'gone'].filter(Boolean).join(', '));
}
const emptied = fx => fs.writeFileSync(path.join(fx.work, '.git', 'refs', 'heads', ...BRANCH.split('/')), '');
const removed = fx => fs.rmSync(fx.work, { recursive: true, force: true, maxRetries: 5 });
const husk = fx => fs.rmSync(path.join(fx.work, '.git'), { recursive: true, force: true, maxRetries: 5 });
check('M2: known unsaved work stays listed until a look says it is saved', [
  ['over, its branch file emptied by a crash', t => listed(t, { change: emptied }), ['unsaved, could not be read']],
  ['the same a day later', t => listed(t, { change: emptied, later: 1440 }), ['unsaved, could not be read']],
  ['over, one look ran out of time', t => listed(t, { runGit: () => OUT_OF_TIME }), ['unsaved, could not be read']],
  ['at work, one look failed: one line, not two', t => listed(t, { over: false, runGit: () => OUT_OF_TIME }), ['unsaved, could not be read']],
  ['over, its folder gone with it', t => listed(t, { change: removed }), ['unsaved, gone']],
  ['over, only an empty leftover of its folder there', t => listed(t, { change: husk }), ['unsaved, gone']],
  ['over, never read, and git cannot read it', t => listed(t, { looked: false, change: emptied }), ['not read']],
  ['over, saved at the last look, and git cannot read it now', t => listed(t, { minutes: 0, change: emptied }), ['not read']],
  ['pushed since: a good look takes it off', t => listed(t, { change: fx => fx.push() }), []],
  ['over and saved, its folder cleaned up', t => listed(t, { minutes: 0, change: removed }), []],
  ['since when is the first failed look, not the last', t => {
    const fx = builderFolder(t);
    fx.commit(100);
    look(fx);
    for (const later of [10, 20]) look(fx, { later, runGit: failing('status') });
    return Math.round((memoryOf('0123456789abcdef', { home: fx.home }).read().missed.since - fx.now) / MINUTE);
  }, 10],
]);

// The printed line's two halves, each run in `place(fx)` as a shell would: [the check's exit, whether the remote has the branch].
function saved(t, place, { personal = true, branch = BRANCH } = {}) {
  const fx = builderFolder(t).bind(SESSION);
  if (branch !== BRANCH) fx.git('switch', '--quiet', '-c', branch);
  if (personal) { fx.write('contact.txt', `${pii.email()}\n`); fx.git('add', '-A'); fx.git('commit', '--quiet', '-m', 'Add a contact'); }
  fx.commit(100, 'more.txt');
  const { text } = new SaveReminder({ session_id: SESSION }, { home: fx.home, runningClock: () => 0, nowMs: fx.now, governanceState: GOVERNED }, () => 20000).afterCall();
  const cwd = place(fx);
  const [, guard, range, base, checked, sent, pushed] = /^node "([^"]+)" range (\S+) --not (\S+) --repo "([^"]+)" && git -C "([^"]+)" push origin (\S+)$/m.exec(text);
  assert.deepEqual([range, checked], [`refs/heads/${pushed}`, sent]);
  const { status } = spawnSync(process.execPath, [guard, 'range', range, '--not', base, '--repo', checked], { cwd, encoding: 'utf8', windowsHide: true });
  if (status === 0) spawnSync('git', ['-C', sent, 'push', '--quiet', 'origin', pushed], { cwd, windowsHide: true });
  return [status, Boolean(fx.remoteHas(branch))];
}
const worktree = (...args) => fx => { const at = path.join(fx.dir, 'second'); fx.git('worktree', 'add', '--quiet', ...args, at, 'origin/main'); return at; };
const inside = fx => path.join(fx.work, '.github');
check('M3: the check reads the branch the push sends, from any folder', [
  ['a second worktree on the default branch\'s commit', t => saved(t, worktree('--detach')), [1, false]],
  ['a second worktree on a branch of its own', t => saved(t, worktree('-b', 'other')), [1, false]],
  ['a subfolder', t => saved(t, inside), [1, false]],
  ['the folder itself, on no branch now', t => saved(t, fx => { fx.git('switch', '--quiet', '--detach', 'origin/main'); return fx.work; }), [1, false]],
  ['a tag of the branch\'s name on a clean commit', t => saved(t, fx => { fx.git('tag', BRANCH, 'origin/main'); return fx.work; }), [1, false]],
  ['a tag named like the base on the work itself', t => saved(t, fx => { fx.git('tag', 'origin/main', 'HEAD'); return fx.work; }), [1, false]],
  ['another repository', t => saved(t, fx => { const other = path.join(fx.dir, 'other'); spawnSync('git', ['init', '--quiet', other], { windowsHide: true }); return other; }), [1, false]],
  ['a clean branch from a second worktree is saved', t => saved(t, worktree('--detach'), { personal: false }), [0, true]],
  ['a clean branch from a subfolder is saved', t => saved(t, inside, { personal: false }), [0, true]],
  ['a folder name a shell would run gives no line', t => { const fx = builderFolder(t); fx.commit(100); const odd = path.join(fx.dir, 'a$(b)'); fx.git('worktree', 'add', '--quiet', '-b', 'side', odd, BRANCH); fx.bind(SESSION, { root: odd }); return / push origin /.test(new SaveReminder({ session_id: SESSION }, { home: fx.home, runningClock: () => 0, nowMs: fx.now, governanceState: GOVERNED }, () => 20000).afterCall().text); }, false],
  ['a clean branch with dots, dashes and slashes is saved', t => saved(t, fx => fx.work, { personal: false, branch: 'fix/a_b-1.2/c' }), [0, true]],
]);

const elsewhere = (t, change) => { const fx = builderFolder(t); fx.commit(100, 'one.txt'); fx.commit(90, 'two.txt'); look(fx); change(fx); const found = look(fx, { later: 1 }); return [found.commits, found.minutes]; };
const other = fx => fx.git('switch', '--quiet', '-c', 'other', 'origin/main');
check('L1: commits stay unsaved while the folder stands elsewhere', [
  ['on the default branch\'s commit, on no branch', t => elsewhere(t, fx => fx.git('switch', '--quiet', '--detach', 'origin/main')), [2, 101]],
  ['on another branch', t => elsewhere(t, other), [2, 101]],
  ['in a rebase stopped before its first commit', t => elsewhere(t, fx => {
    spawnSync('git', ['-C', fx.work, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'rebase', '-i', 'origin/main'], { windowsHide: true, env: { ...process.env, GIT_SEQUENCE_EDITOR: 'sed -i "1i break"' } });
    assert.equal(fs.existsSync(path.join(fx.work, '.git', 'rebase-merge')), true);
  }), [2, 101]],
  ['that branch pushed from there: saved', t => elsewhere(t, fx => { other(fx); fx.git('push', '--quiet', 'origin', BRANCH); }), [0, null]],
  ['that branch deleted on purpose', t => elsewhere(t, fx => { other(fx); fx.git('branch', '--quiet', '-D', BRANCH); }), [0, null]],
  ['the line saves the branch that holds them', t => {
    const fx = builder(t, 100);
    told(fx, 'PostToolUse');
    fx.git('switch', '--quiet', '--detach', 'origin/main');
    const { text } = new SaveReminder({ session_id: SESSION }, { home: fx.home, runningClock: () => 0, nowMs: fx.now + 31 * MINUTE, governanceState: GOVERNED }, () => 20000).afterCall();
    return [/range refs\/heads\/(\S+) /.exec(text)?.[1], /which this folder is not on now/.test(text)];
  }, [BRANCH, true]],
]);

check('L2: a remote that is a folder on this computer saves nothing', [
  ['pushed there first, to origin after', t => {
    const fx = builderFolder(t);
    fx.commit(100);
    const backup = path.join(fx.dir, 'backup.git');
    spawnSync('git', ['init', '--quiet', '--bare', backup], { windowsHide: true });
    fx.git('remote', 'add', 'backup', backup);
    fx.git('push', '--quiet', 'backup', BRANCH);
    const first = look(fx).commits;
    fx.push();
    return [first, look(fx).commits];
  }, [1, 0]],
]);

function submodule(t, change) {
  const fx = builderFolder(t);
  const sub = path.join(fx.dir, 'sub');
  const git = (cwd, ...args) => { const { status, stderr } = spawnSync('git', ['-C', cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'protocol.file.allow=always', ...args], { encoding: 'utf8', windowsHide: true }); assert.equal(status, 0, stderr); };
  git(fx.dir, 'init', '--quiet', sub);
  fs.writeFileSync(path.join(sub, 'a.txt'), 'a\n');
  git(sub, 'add', '-A');
  git(sub, 'commit', '--quiet', '-m', 'A');
  git(fx.work, 'submodule', '--quiet', 'add', sub, 'sub');
  git(fx.work, 'commit', '--quiet', '-m', 'Add sub');
  fx.push();
  change(fx, path.join(fx.work, 'sub'));
  return look(fx).files;
}
const editIn = folder => fs.writeFileSync(path.join(folder, 'a.txt'), 'changed\n');
check('L3: changes in a submodule count under every git setting', [
  ['all submodules ignored', t => submodule(t, (fx, sub) => { fx.git('config', 'diff.ignoreSubmodules', 'all'); editIn(sub); }), 1],
  ['this one ignored by name', t => submodule(t, (fx, sub) => { fx.git('config', 'submodule.sub.ignore', 'all'); editIn(sub); }), 1],
  ['only a new file in it', t => submodule(t, (fx, sub) => { fx.git('config', 'diff.ignoreSubmodules', 'untracked'); fs.writeFileSync(path.join(sub, 'new.txt'), 'new\n'); }), 1],
  ['nothing changed in it', t => submodule(t, () => {}), 0],
]);

// The minutes at which a turn end asked, with `change` made before the one at 60. Nothing is unsaved but `scratch.txt`.
const scratch = t => { const fx = builderFolder(t).bind(SESSION); fx.write('scratch.txt'); return fx; };
const late = (fx, file, text) => { fx.write(file, text); const at = new Date(fx.now + 60 * MINUTE); fs.utimesSync(path.join(fx.work, file), at, at); };
const asked = (t, change = () => {}) => { const fx = scratch(t); return [35, 45, 60, 100, 140].filter(later => { if (later === 60) change(fx); return told(fx, 'Stop', { later }); }); };
check('L4: a file left out is asked about once while it stays unchanged', [
  ['left as it is for two hours', t => asked(t), [35]],
  // What is new is asked about once it is 30 minutes old itself.
  ['edited since', t => asked(t, fx => late(fx, 'scratch.txt', 'more text\n')), [35, 100]],
  ['a second new file beside it', t => asked(t, fx => late(fx, 'second.txt', 'text\n')), [35, 100]],
  ['a commit beside it', t => asked(t, fx => fx.commit(60, 'work.txt')), [35, 60, 100, 140]],
  ['no note after a call either', t => { const fx = scratch(t); return [told(fx, 'Stop', { later: 35 }), told(fx, 'PostToolUse', { later: 130 })]; }, [true, false]],
  ['a note after a call is no question: the turn end still asks', t => { const fx = scratch(t); return [told(fx, 'PostToolUse', { later: 95 }), told(fx, 'Stop', { later: 100 })]; }, [true, true]],
  ['ignored the way the text says', t => { const fx = scratch(t); fs.appendFileSync(path.resolve(fx.work, fx.git('rev-parse', '--git-path', 'info/exclude')), 'scratch.txt\n'); return look(fx).files; }, 0],
  ['the controller still counts it', t => { const fx = scratch(t); told(fx, 'Stop', { later: 35 }); return new UnsavedWork({ folder: fx.work, memory: memoryOf(checkpoint.sessionHash(SESSION), { home: fx.home }), runGit: defaultRunGit, clock: () => 0, nowMs: fx.now + 130 * MINUTE }).look(20000).files; }, 1],
]);
