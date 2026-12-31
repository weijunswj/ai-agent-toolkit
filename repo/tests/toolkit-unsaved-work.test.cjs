'use strict';

// A builder's work that is only on this computer (#1546; repo/scripts/toolkit-unsaved-work.cjs): on 26 December 2026
// three builds held seven commits no remote had, and the computer had crashed that day. Each test runs a real git
// repository with a local bare remote; the reminder tests run the hook script's own main, or its real process.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const { defaultRunGit } = require('../scripts/toolkit-governance-binding.cjs');
const { readPushes } = require('../scripts/toolkit-push-reader.cjs');
const hook = require('../scripts/toolkit-programme-checkpoint-hook.cjs');
const { UnsavedWork, memoryOf } = require('../scripts/toolkit-unsaved-work.cjs');
const { pii } = require('./support/personal-data-fixtures.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');
const { BRANCH, GOVERNED, MINUTE, builderFolder } = require('./support/unsaved-build.cjs');

const HOOK = path.join(__dirname, '..', 'scripts', 'toolkit-programme-checkpoint-hook.cjs');
const NO_GITHUB = path.join(__dirname, 'support', 'lookup-hook-standins.cjs');
const SESSION = '00000000-0000-4000-8000-0000000000e1';
const shellCall = (extra = {}) => ({ hook_event_name: 'PostToolUse', session_id: SESSION, tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: { stdout: 'ok' }, ...extra });
const stop = (extra = {}) => ({ hook_event_name: 'Stop', session_id: SESSION, stop_hook_active: false, last_assistant_message: 'Done for now.', ...extra });

// One look at the folder `later` minutes after the fixture's now.
function look(fx, { later = 0, runGit = defaultRunGit, limit = 20000, clock = () => performance.now(), folder = fx.work } = {}) {
  const work = new UnsavedWork({ folder, memory: memoryOf('0123456789abcdef', { home: fx.home }), runGit, clock, nowMs: fx.now + later * MINUTE });
  const found = work.look(limit);
  return { ...found, minutes: found.since === null || found.since === undefined ? null : Math.round((fx.now + later * MINUTE - found.since) / MINUTE), work };
}

// The hook's own main at `later` minutes after now: what it printed, and how often it ran the reminder's git.
function run(fx, input, { later = 0, ...deps } = {}) {
  let printed = '';
  let reads = 0;
  const code = hook.main({ home: fx.home, stdin: JSON.stringify(input), nowMs: fx.now + later * MINUTE, governanceState: GOVERNED, runningClock: () => 0, print: text => { printed += text; },
    runGit: (args, options) => { reads += 1; return defaultRunGit(args, options); }, transport: { request() { throw Object.assign(new Error('offline'), { code: 'GH_FAILED' }); } }, ...deps });
  assert.equal(code, 0);
  return { answer: printed ? JSON.parse(printed) : null, reads };
}
const noteOf = ({ answer }) => answer?.hookSpecificOutput?.additionalContext ?? null;

// The host contract said 7 seconds after a tool while the hook stopped at 5.
test('the host contract names the hook\'s own limits and the ones in hooks.json', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
  const contract = read('repo/docs/HOST-CONTRACT.md');
  const own = event => hook.TIME_MS[event] / 1000;
  for (const host of ['.claude-plugin', '.codex-plugin']) {
    const wired = event => JSON.parse(read(`${host}/hooks/hooks.json`)).hooks[event].flatMap(group => group.hooks).find(({ command }) => command.includes(path.basename(HOOK))).timeout;
    assert.ok(contract.includes(`| Timeout | ${wired('Stop')} seconds in \`hooks.json\`;`), host);
    assert.ok(contract.includes(`ends by ${own('Stop')} seconds after the process started, and after a tool by ${own('PostToolUse')} of its ${wired('PostToolUse')} |`), host);
  }
  assert.ok(contract.includes(`the hook's ${own('PostToolUse')} seconds after a tool call and ${own('Stop')} at turn end`));
});

test('commits no remote has and files git does not ignore count, with the age of the oldest', t => {
  const fx = builderFolder(t);
  const counts = options => { const { read, commits, files, minutes } = look(fx, options); return { read, commits, files, minutes }; };
  assert.deepEqual(counts(), { read: true, commits: 0, files: 0, minutes: null }, 'a new branch with nothing on it');
  fx.write('ignored/build.log');
  assert.deepEqual(counts(), { read: true, commits: 0, files: 0, minutes: null }, 'an ignored file is no work');
  fx.commit(80, 'one.txt');
  fx.commit(20, 'two.txt');
  assert.deepEqual(counts(), { read: true, commits: 2, files: 0, minutes: 80 });
  fx.write('base.txt', 'changed\n');
  fx.write('new folder/a "quoted" name.txt'.replace(/"/g, process.platform === 'win32' ? '' : '"'));
  fx.write('new folder/second.txt');
  assert.deepEqual(counts(), { read: true, commits: 2, files: 3, minutes: 80 });
  fx.git('add', '-A');
  fx.git('rm', '--quiet', '--cached', 'base.txt');
  assert.equal(look(fx).files >= 3, true, 'staged work counts too');
  fx.git('reset', '--quiet', '--hard');
  fx.push();
  assert.deepEqual(counts(), { read: true, commits: 0, files: 0, minutes: null }, 'pushed is saved');
  fs.rmSync(path.join(fx.work, 'one.txt'));
  assert.deepEqual(counts(), { read: true, commits: 0, files: 1, minutes: 0 }, 'a deleted file is a change; the first look dates it');
  assert.equal(look(fx, { later: 45 }).minutes, 45);
});

test('a merge of main brings no unsaved work of its own but the merge', t => {
  const fx = builderFolder(t);
  fx.commit(30, 'mine.txt');
  fx.push();
  fx.git('switch', '--quiet', 'main');
  fx.commit(200, 'theirs.txt');
  fx.push();
  fx.git('switch', '--quiet', BRANCH);
  fx.git('merge', '--quiet', '--no-edit', 'main');
  assert.deepEqual([look(fx).commits, look(fx).files], [1, 0]);
});

test('a file edited again and again is told at the first read past 90 minutes, and a push starts the clock again', t => {
  const fx = builderFolder(t);
  fx.bind(SESSION);
  // Each edit is as new as its read, as a file edited all day is.
  const edited = later => { fx.write('draft.txt', `at ${later}\n`); const at = new Date(fx.now + later * MINUTE); fs.utimesSync(path.join(fx.work, 'draft.txt'), at, at); return run(fx, shellCall(), { later }); };
  assert.equal(noteOf(edited(0)), null);
  assert.equal(noteOf(edited(60)), null);
  assert.match(noteOf(edited(95)), /^Toolkit: 1 changed file of this build is only on this computer, the oldest for about 2 h\./);
  fx.git('add', '-A');
  fx.git('commit', '--quiet', '-m', 'Save [skip ci]');
  fx.push();
  assert.equal(noteOf(edited(130)), null, 'saved and edited again: 0 minutes, not 130');
  assert.equal(noteOf(edited(200)), null);
  assert.match(noteOf(edited(225)), /only on this computer/);
});

test('git is read at most once in ten minutes, and the builder told at most once in thirty', t => {
  const fx = builderFolder(t);
  fx.bind(SESSION);
  fx.commit(95);
  const at = later => { const seen = run(fx, shellCall(), { later }); return [Boolean(noteOf(seen)), seen.reads > 0]; };
  assert.deepEqual([at(0), at(1), at(9), at(11), at(22), at(29), at(33), at(34)],
    [[true, true], [false, false], [false, false], [false, true], [false, true], [false, false], [true, true], [false, false]]);
});

test('a folder that could not be read is "not read" with why, never saved, and is asked about again ten minutes on', t => {
  const fx = builderFolder(t);
  fx.bind(SESSION);
  fx.commit(95);
  let now = 0;
  const slow = args => { now += 6000; return defaultRunGit(args); };
  const late = look(fx, { runGit: slow, clock: () => now, limit: 5000 });
  assert.deepEqual([late.read, late.why, late.since], [false, 'this computer ran out of time for it', undefined]);
  assert.equal(late.work.missed.why, 'this computer ran out of time for it');
  assert.deepEqual([look(fx, { limit: 0 }).read, look(fx, { runGit: () => ({ status: 128, stdout: Buffer.alloc(0) }) }).why], [false, 'git could not read it']);
  assert.equal(look(fx, { folder: path.join(fx.dir, 'nowhere') }).why, 'its folder is gone');
  // A leftover folder inside another repository is not that repository's work.
  fx.write('ignored/worktree/file.txt');
  assert.equal(look(fx, { folder: path.join(fx.work, 'ignored', 'worktree') }).why, 'its folder is no git checkout any more');
  assert.equal(look(fx, { runGit: args => (args.includes('status') ? { status: 0, stdout: Buffer.from('9 new kind of row\0') } : defaultRunGit(args)) }).read, false, 'a row nobody knows is not skipped');

  const broken = { runGit: () => ({ status: null, stdout: Buffer.alloc(0) }) };
  assert.equal(run(fx, shellCall(), broken).answer, null);
  assert.deepEqual(run(fx, shellCall(), { later: 1 }), { answer: null, reads: 0 }, 'a failed look uses the ten minutes up like any other');
  assert.match(noteOf(run(fx, shellCall(), { later: 10 })), /1 commit of this build is only on this computer/);
  assert.equal(run(fx, stop(), { later: 12, ...broken }).answer, null, 'a turn end it could not read passes');
});

// The hook's real process on `input`, in the fixture's home and with a GitHub that cannot be reached: what it printed.
function start(fx, input, env = {}) {
  const { status, stdout } = spawnSync(process.execPath, ['--require', NO_GITHUB, HOOK], { input: JSON.stringify(input), encoding: 'utf8', windowsHide: true, timeout: 60000,
    env: { ...process.env, HOME: fx.home, USERPROFILE: fx.home, TOOLKIT_GOVERNANCE_OFFLINE: '1', ...env } });
  assert.equal(status, 0);
  return stdout;
}
const queuedOf = (fx, session) => checkpoint.readQueue(checkpoint.sessionHash(session), { home: fx.home }).length;

test('the real hook process tells a bound builder in the answer each host reads, once, and says nothing to any other chat', t => {
  const fx = builderFolder(t);
  fx.commit(95);
  const codex = '00000000-0000-4000-8000-0000000000e2';
  assert.equal(start(fx, shellCall()), '', 'not bound');
  fx.bind(SESSION).bind(codex, { assignment: 'g1-9-a2' });
  const claudeAnswer = JSON.parse(start(fx, shellCall({ transcript_path: 'x.jsonl', cwd: fx.work, permission_mode: 'default', tool_use_id: 'toolu_1' })));
  assert.deepEqual(Object.keys(claudeAnswer), ['hookSpecificOutput']);
  assert.match(claudeAnswer.hookSpecificOutput.additionalContext, /1 commit of this build is only on this computer/);
  const codexAnswer = start(fx, shellCall({ session_id: codex, turn_id: 'turn-1', tool_name: 'shell', tool_input: { command: ['npm', 'test'] }, tool_response: 'ok', model: 'fixture', cwd: fx.work }));
  const read = require('../scripts/toolkit-codex-hook-answers.cjs').read(JSON.parse(codexAnswer), 'PostToolUse');
  assert.deepEqual([read.fault, read.output.hookSpecificOutput.additionalContext], [null, claudeAnswer.hookSpecificOutput.additionalContext]);
  assert.equal(start(fx, shellCall()), '', 'told once');
  // At turn end the same build is asked for the save; nothing reaches GitHub from here, so the turn waits in the queue.
  const asked = JSON.parse(start(fx, stop({ session_id: codex, turn_id: 'turn-1' })));
  assert.equal(require('../scripts/toolkit-codex-hook-answers.cjs').read(asked, 'Stop').output.decision, 'block');
  assert.equal(queuedOf(fx, codex), 1);
});

// #2249 row 140: gh starts a program of its own now and then (`gh send-telemetry`), which goes on after gh has ended and makes gh's
// state folder in the home again when it is gone. A home that is removed just then is not empty, however often that is tried.
test('red-first (#2249 row 140): the real hook process starts no gh of this computer, so no program it leaves holds the home past the tidy-up', t => {
  const fx = builderFolder(t).bind(SESSION);
  fx.commit(95);
  // A copy of Node named gh, first on the PATH, that leaves such a program behind for longer than the removal is tried.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unsaved-gh-'));
  t.after(() => removeTempFolder(dir));
  const [left, planted, started] = ['left.cjs', 'planted.cjs', 'started'].map(name => path.join(dir, name).replace(/\\/g, '/'));
  fs.copyFileSync(process.execPath, path.join(dir, process.platform === 'win32' ? 'gh.exe' : 'gh'));
  fs.writeFileSync(left, `const fs = require('node:fs'), folder = require('node:path').join(process.env.HOME, '.local', 'state', 'gh');
const end = Date.now() + 6000;
(function again() { try { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(folder + '/device-id', 'x'); } catch {} if (Date.now() < end) setImmediate(again); })();\n`);
  fs.writeFileSync(planted, `if (/^gh(\\.exe)?$/.test(require('node:path').basename(process.execPath))) {
  require('node:fs').writeFileSync(${JSON.stringify(started)}, '');
  const env = { ...process.env, NODE_OPTIONS: '' };
  require('node:child_process').spawn(${JSON.stringify(process.execPath)}, [${JSON.stringify(left)}], { detached: true, stdio: 'ignore', windowsHide: true, env }).unref();
  process.exit(1);
}\n`);
  const answer = JSON.parse(start(fx, stop(), { PATH: `${dir}${path.delimiter}${process.env.PATH}`, NODE_OPTIONS: `--require "${planted}"` }));
  assert.equal(answer.decision, 'block');
  assert.equal(queuedOf(fx, SESSION), 1, 'the turn waits for a GitHub that can be reached');
  assert.doesNotThrow(() => fs.rmSync(fx.dir, { recursive: true, force: true, maxRetries: 5 }));
  assert.equal(fs.existsSync(started), false);
});

// A git that never answers: on Windows the real one, whose settings are a pipe nobody writes to; elsewhere one that ignores a
// plain stop.
async function hangingGit(t, dir) {
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  if (process.platform === 'win32') {
    const pipe = `//./pipe/unsaved-hang-${process.pid}`;
    const server = require('node:net').createServer(socket => socket.on('error', () => {}));
    await new Promise(resolve => server.listen(pipe.replace(/\//g, '\\'), resolve));
    t.after(() => server.close());
    return { GIT_CONFIG_GLOBAL: pipe };
  }
  fs.writeFileSync(path.join(dir, 'git'), '#!/bin/sh\ntrap "" TERM\nwhile :; do sleep 1; done\n', { mode: 0o755 });
  return { PATH: `${dir}${path.delimiter}${process.env.PATH}` };
}
// #1546 row 274. The hook's process is 200 ms old at 1,000,000: what it takes as its running time for each start time it is given.
test('the time the hook has been running counts from its launcher, and a start time that cannot be right changes nothing', () => {
  const NOW = 1000000;
  for (const [what, args, right] of [
    ['the launcher began 3 s ago', ['--started', String(NOW - 3000)], 3000],
    ['the launcher began as long ago as the app waits at most', ['--started', String(NOW - 30000)], 30000],
    ['no launcher', [], 200],
    ['a name without a time', ['--started'], 200],
    ['a time that is no number', ['--started', 'now'], 200],
    ['an empty time, which counts as 1970', ['--started', ''], 200],
    ['a time in seconds', ['--started', String(NOW / 1000)], 200],
    ['an hour ago, after the clock was set', ['--started', String(NOW - 3600000)], 200],
    ['a time ahead of the clock', ['--started', String(NOW + 5000)], 200],
    ['later than this process itself', ['--started', String(NOW - 50)], 200],
  ]) assert.equal(hook.runningMs(['node', 'hook.cjs', ...args], NOW, 200), right, what);
});

// The real git, slow by a fixed time in a program it runs itself: a stop ends git, while that program lives on and holds git's output.
const SLOW_GIT_MS = 12000;
function slowGit(fx) {
  const [config, attributes] = ['slow.gitconfig', 'slow.attributes'].map(name => path.join(fx.dir, name));
  fs.writeFileSync(attributes, 'base.txt filter=slow\n');
  fs.writeFileSync(config, `[core]\n\tattributesFile = ${JSON.stringify(attributes)}\n[filter "slow"]\n\tclean = "cd / && sleep ${SLOW_GIT_MS / 1000}"\n`);
  // Same length, new time: git has to read it through the filter to tell whether it changed.
  fx.write('base.txt', 'esab\n');
  return { GIT_CONFIG_GLOBAL: config };
}
test('red-first (#1546 row 274): with a slow start and a git that hangs or outlives its stop the hook still answers, with 3 of the 10 seconds left', async t => {
  const TOLD = /1 commit of this build is only on this computer.*the folder could not be read since .*this computer ran out of time for it/;
  const hang = await hangingGit(t, fs.mkdtempSync(path.join(os.tmpdir(), 'unsaved-git-')));
  // Each: how long before Node the app's launcher began (0: Node is started directly), how old the process is when the hook
  // begins, whether an earlier look found the work, what is said, and the age by which it has ended, counted from the
  // launcher (none where the start alone took all the time: a busy computer decides that one).
  // All folders are made before the first hook starts, which would else wait for its input.
  const cases = [[0, 3000, true, TOLD, 7000], [0, 3000, false, null, 7000], [0, 5500, true, TOLD, null], [0, 5500, false, null, null],
    [3500, 0, true, TOLD, 7000], [3500, 0, false, null, 7000], [6000, 0, true, TOLD, null], [0, 3000, true, TOLD, 7000, slowGit], [3500, 0, true, TOLD, 7000, slowGit]].map(([launched, age, known, right, by, gitOf]) => {
    const fx = builderFolder(t);
    fx.bind(SESSION);
    fx.commit(100);
    if (known) assert.equal(run(fx, shellCall(), { later: -20 }).answer, null, 'found, not yet old enough to tell');
    const env = gitOf ? gitOf(fx) : hang;
    const [slow, ended] = ['slow.cjs', 'ended'].map(name => path.join(fx.dir, name));
    fs.writeFileSync(slow, `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ${age} - performance.now()));\nprocess.on('exit', () => require('node:fs').writeFileSync(${JSON.stringify(ended)}, String(performance.now() + ${launched})));\n`);
    return { fx, slow, ended, launched, env, right, by };
  });
  const answers = await Promise.all(cases.map(async ({ fx, slow, ended, launched, env, right, by }) => {
    const child = require('node:child_process').spawn(process.execPath, ['--require', slow, HOOK, ...(launched ? ['--started', String(Date.now() - launched)] : [])], { windowsHide: true, env: { ...process.env, HOME: fx.home, USERPROFILE: fx.home, TOOLKIT_GOVERNANCE_OFFLINE: '1', ...env } });
    const stop = setTimeout(() => child.kill('SIGKILL'), 30000);
    let out = '';
    child.stdout.on('data', part => { out += part; });
    child.stdin.end(JSON.stringify(shellCall()));
    const code = await new Promise(resolve => child.on('close', resolve));
    clearTimeout(stop);
    const at = code === 0 ? Number(fs.readFileSync(ended, 'utf8')) : null;
    const said = out && JSON.parse(out).hookSpecificOutput.additionalContext;
    return { code, said: right ? right.test(said) : said === '', inTime: by === null || (at !== null && at < by) || at, missed: memoryOf(checkpoint.sessionHash(SESSION), { home: fx.home }).read()?.missed?.why };
  }));
  assert.deepEqual(answers, answers.map(() => ({ code: 0, said: true, inTime: true, missed: 'this computer ran out of time for it' })));
});

test('a planner, a reviewer, a helper, an unbound or unnamed chat and a repository with governance off are told nothing, and git is not run', t => {
  const fx = builderFolder(t);
  fx.commit(300);
  const quiet = (input, deps, why) => {
    for (const event of [shellCall(input), stop(input)]) assert.deepEqual(run(fx, event, deps), { answer: null, reads: 0 }, `${why}, ${event.hook_event_name}`);
  };
  quiet({}, {}, 'unbound');
  quiet({ session_id: '' }, {}, 'no session');
  for (const role of ['G0', 'G2', null]) { fx.bind(SESSION, { role }); quiet({}, {}, `role ${role}`); }
  fx.bind(SESSION);
  quiet({ agent_id: 'agent-1' }, {}, 'a helper of the builder');
  quiet({}, { governanceState: () => ({ state: 'DISABLED' }) }, 'governance off');
  quiet({}, { governanceState: () => { throw new Error('unreadable'); } }, 'governance unreadable');
  assert.ok(run(fx, stop()).answer, 'the builder itself is asked');
});

test('at turn end the builder is asked once when work is unsaved for 30 minutes, the journal is written both times, and the second stop passes', t => {
  const fx = builderFolder(t);
  fx.bind(SESSION);
  const queued = () => queuedOf(fx, SESSION);
  const merged = { mergedBinding: root => require('../../skills/github-program-reconciler/scripts/programme-state.cjs').loadBinding(root) };
  fx.commit(20);
  assert.equal(run(fx, stop(), merged).answer, null, '20 minutes: not yet');
  assert.equal(queued(), 1);
  const asked = run(fx, stop({ last_assistant_message: 'Two.' }), { later: 15, ...merged });
  assert.equal(asked.answer.decision, 'block');
  assert.match(asked.answer.reason, /1 commit of this build is only on this computer, the oldest for about 35 min\. Save it before this chat rests, then end your turn with the same closing message, its return block included/);
  assert.equal(queued(), 2);
  assert.deepEqual(run(fx, stop({ stop_hook_active: true, last_assistant_message: 'Three.' }), { later: 16, ...merged }), { answer: null, reads: 0 });
  assert.equal(queued(), 3, 'the turn end that passes still keeps its record');
});

test('the save line is read whole by the push reader, pushes a clean branch and pushes nothing over a personal value', t => {
  const fx = builderFolder(t);
  fx.bind(SESSION);
  fx.commit(95, 'clean.txt');
  const text = noteOf(run(fx, shellCall()));
  const line = text.split('\n').find(row => row.startsWith('node '));
  assert.match(line, /personal-data-guard\.cjs" range refs\/heads\/feat\/build-9 --not refs\/remotes\/origin\/main --repo "([^"]+)" && git -C "\1" push origin feat\/build-9$/);
  assert.match(text, /end the last commit's message with `\[skip ci\]`/);
  for (const shell of ['bash', 'powershell']) {
    const pushes = readPushes(line, { folder: fx.work, shell });
    assert.equal(JSON.stringify(pushes).includes(BRANCH), true, `${shell}: ${JSON.stringify(pushes)}`);
  }
  // Each half run as the shell runs them: the push only after a check that passed.
  const saves = () => {
    const [, guard, range, base] = /^node "([^"]+)" range (\S+) --not (\S+) --repo /.exec(line);
    const check = spawnSync(process.execPath, [guard, 'range', range, '--not', base], { cwd: fx.work, encoding: 'utf8', windowsHide: true });
    if (check.status === 0) fx.push();
    return check.status;
  };
  assert.equal(saves(), 0, 'the check passed');
  const saved = fx.git('rev-parse', 'HEAD');
  assert.equal(fx.remoteHas(BRANCH), saved);
  fx.write('contact.txt', `${pii.email()}\n`);
  fx.git('add', '-A');
  fx.git('commit', '--quiet', '-m', 'Add a contact');
  assert.equal(saves(), 1);
  assert.equal(fx.remoteHas(BRANCH), saved, 'nothing was pushed');
});

test('on the default branch, on no branch or on a name a shell would split no push line is given', t => {
  const fx = builderFolder(t);
  fx.bind(SESSION);
  fx.commit(95);
  const said = later => run(fx, stop(), { later }).answer.reason;
  fx.git('switch', '--quiet', '--detach');
  assert.match(said(0), /This folder is on no branch: put the work on this build's own branch first/);
  fx.git('branch', '--quiet', '-f', 'main', 'HEAD');
  fx.git('switch', '--quiet', 'main');
  assert.match(said(1), /on `main`, the default branch: .* Never push the default branch\./);
  fx.git('symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
  assert.match(said(2), /on `main`, the default branch/, 'found by its name where git did not record it');
  fx.git('switch', '--quiet', '-c', 'odd;name');
  assert.match(said(3), /naming the branch and not `HEAD`, and push the same branch by its name only once it found nothing/);
  for (const later of [0, 1, 2, 3]) assert.doesNotMatch(said(later), /push origin/);
});
