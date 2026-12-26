'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A Toolkit program that has finished its work ends, with its right exit code, and whoever started it sees that at
// once. Setup's own runCommand and the real sync, in a home folder of their own.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const core = require('../scripts/setup-toolkit-core.cjs');
const { argumentsFor, endOnceQuiet, runToEnd } = require('../scripts/toolkit-run-to-end.cjs');
const { createGitBackedRealSetupRepo, isolatedHomeEnv, noHostMarkers } = require('./toolkit-setup-test-support.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');

const REPO = path.resolve(__dirname, '..', '..');
const SYNC = path.join(REPO, 'repo', 'scripts', 'toolkit-local-bridge.cjs');
const RUN_TO_END = require.resolve('../scripts/toolkit-run-to-end.cjs');
const LIMIT_MS = 45000;

// A stage for a program that never ends (nodejs/node issues 64274 and 67596): Node.js waits for its thread pool as it
// ends, and meanwhile the background work of a stress flag asks for a memory clean-up that only the ending program
// could do. The flag of a start switches the stress work off too. So an end here proves that the flag reached the
// program, and not that it cures a hang which comes without the stage.
const WAITS_AT_ITS_END = `process.once('exit', () => {
  const { pbkdf2, pbkdf2Sync } = require('node:crypto');
  const from = process.hrtime.bigint();
  pbkdf2Sync('a', 'b', 2e5, 64, 'sha512');
  pbkdf2('a', 'b', Math.ceil(2e5 * 1e9 / Number(process.hrtime.bigint() - from)), 64, 'sha512', () => {});
});`;
const STRESS = '--stress-concurrent-allocation';

// A program that holds the output it was given until the file `hold` is gone, or for 60 seconds: then it says so with
// the file `hold`-ended. `says` is what it writes every 20 ms.
const keeper = (hold, says = '') => `const until = Date.now() + 60000;
setInterval(() => { if (Date.now() > until) require('node:fs').writeFileSync(${JSON.stringify(`${hold}-ended`)}, ''); if (!require('node:fs').existsSync(${JSON.stringify(hold)}) || Date.now() > until) process.exit(0); ${says ? `process.stdout.write(${JSON.stringify(says)});` : ''} }, 20);`;
const leaves = (hold, says) => `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(keeper(hold, says))}], { detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }).unref();`;

function world(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-run-to-end-'));
  const hold = path.join(root, 'hold');
  fs.writeFileSync(hold, '');
  t.after(() => { fs.rmSync(hold, { force: true }); removeTempFolder(root, { timeoutMs: 60000 }); });
  const env = { ...process.env, ...noHostMarkers(), ...isolatedHomeEnv(root) };
  const file = (name, text) => { const at = path.join(root, name); fs.writeFileSync(at, text); return at; };
  const hub = path.join(root, '.ai-agent-toolkit', 'current');
  const setupStarts = (args, options = {}) => core.runCommand('the step', process.execPath, args, { cwd: REPO, env, capture: true, quiet: true, allowFailure: true, timeout: LIMIT_MS, ...options });
  return { root, hold, env, file, hub, setupStarts };
}

// Another temp folder, until the test ends.
const TEMP = ['TEMP', 'TMP', 'TMPDIR'].map((name) => [name, process.env[name]]);
function tempIs(t, folder) {
  for (const [name] of TEMP) process.env[name] = folder;
  t.after(() => { for (const [name, own] of TEMP) if (own === undefined) delete process.env[name]; else process.env[name] = own; });
  return folder;
}

const state = (hub) => JSON.parse(fs.readFileSync(path.join(hub, 'state.json'), 'utf8'));

test('the sync is started with the flag that stops background work, and ends with its right exit code', async (t) => {
  const f = world(t);
  const wait = f.file('wait.cjs', WAITS_AT_ITS_END);
  const sync = (args, options) => f.setupStarts([STRESS, '--require', wait, SYNC, ...args], options);
  const write = ['--setup-rows-seen', 'codex', '--write', '--hub', f.hub];
  await t.test('a write', () => {
    const run = sync(write);
    assert.deepEqual([run.status, run.stdout.trim(), run.stderr], [0, 'Toolkit local bridge sync complete.', '']);
    assert.ok(state(f.hub).hub_version);
  });
  await t.test('a write that hands on the output of setup, as the full run starts it', () => {
    assert.equal(sync(write, { capture: false }).status, 0);
  });
  await t.test('a refusal', () => {
    const run = sync(['--no-such-option']);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /^FAIL: .*--no-such-option/);
  });
  await t.test('a session start', () => { assert.equal(sync(['--hook', '--hub', path.join(f.root, 'none')]).status, 0); });
  await t.test('its help', () => {
    const run = sync(['--help']);
    assert.equal(run.status, 0);
    assert.match(run.stdout, /--audit/);
  });
});

test('the sync is done when it ends, also when a program it left running holds its output', (t) => {
  const f = world(t);
  const leave = f.file('leave.cjs', leaves(f.hold));
  const run = f.setupStarts(['--require', leave, SYNC, '--audit', '--hub', f.hub], { allowFailure: false, timeout: 20000 });
  assert.equal(run.status, 0);
  assert.equal(JSON.parse(run.stdout).dry_run, true);
});

test('a sync that did not finish is said to have run out of time', (t) => {
  const f = world(t);
  const stuck = f.file('stuck.cjs', "const fs = require('node:fs'); const write = fs.mkdirSync; fs.mkdirSync = (...given) => { if (String(given[0]).includes('.ai-agent-toolkit')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); return write(...given); };");
  assert.throws(() => f.setupStarts(['--require', stuck, SYNC, '--setup-rows-seen', 'codex', '--write', '--hub', f.hub], { timeout: 6000 }),
    { code: 'ETIMEDOUT', message: 'the step ran out of time after 6 seconds, as it can on a busy computer. Run setup again.' });
  assert.equal(fs.existsSync(path.join(f.hub, 'state.json')), false);
});

// Break list: seen as done at its end must not mean seen as done well. Each leaves a program behind that holds the
// output and says "complete"; none of them did its work. With files and with pipes, on main and here.
const NOT_DONE = [
  ['it never ends', 'setInterval(() => {}, 1000);', { code: 'ETIMEDOUT' }],
  ['it says complete and never ends', "console.log('sync complete'); setInterval(() => {}, 1000);", { code: 'ETIMEDOUT' }],
  ['it fails without a word', 'process.exit(3);', /failed/],
  ['it is stopped from outside', "process.kill(process.pid, 'SIGKILL'); setInterval(() => {}, 1000);", /failed/],
  ['it breaks after its last line', "console.log('sync complete'); throw new Error('broke');", /failed/],
];
for (const way of ['files', 'pipes']) {
  test(`a program that did not do its work is never taken as done (${way})`, async (t) => {
    const f = world(t);
    if (way === 'pipes') tempIs(t, path.join(f.root, 'gone'));
    for (const [name, work, told] of NOT_DONE) {
      const file = f.file('work.cjs', `${leaves(f.hold, 'complete')} ${work}`);
      // Through pipes the program left behind is waited for: then it ran out of time.
      await t.test(name, () => assert.throws(() => f.setupStarts([file], { allowFailure: false, timeout: 3000 }), way === 'pipes' ? /failed|ran out of time/ : told));
    }
    await t.test('it is not there', () => assert.throws(() => core.runCommand('the step', path.join(f.root, 'gone'), [], { capture: true, quiet: true }), /failed|ENOENT/));
  });
}

test('only this very Node.js gets the flag, and before all it was given', () => {
  assert.deepEqual(argumentsFor(process.execPath, ['--require', 'a', 'b']), ['--single-threaded', '--require', 'a', 'b']);
  for (const other of ['git', 'node', 'codex.cmd', `${process.execPath}.old`]) assert.deepEqual(argumentsFor(other, ['a']), ['a']);
});

test('what a program writes has no name in the temp folder, while it runs or after it', (t) => {
  const f = world(t);
  const temp = tempIs(t, fs.mkdtempSync(path.join(f.root, 'temp-')));
  const look = `console.log('hunter2'); console.log(JSON.stringify(require('node:fs').readdirSync(${JSON.stringify(temp)}, { recursive: true })));`;
  assert.equal(runToEnd(process.execPath, ['-e', `${leaves(f.hold)} ${look}`], { cwd: f.root }).stdout, 'hunter2\n[]\n');
  assert.deepEqual(fs.readdirSync(temp), [], 'the program it left still holds the files');
});

test('where a file cannot lose its name while it is open, the output still comes and nothing stays', (t) => {
  const f = world(t);
  const temp = tempIs(t, fs.mkdtempSync(path.join(f.root, 'temp-')));
  const { unlinkSync } = fs;
  let refused = 0;
  t.mock.method(fs, 'unlinkSync', (file) => { if (refused) return unlinkSync(file); refused += 1; throw Object.assign(new Error('in use'), { code: 'EBUSY' }); });
  assert.equal(runToEnd(process.execPath, ['-e', "console.log('whole')"]).stdout, 'whole\n');
  assert.equal(refused, 1);
  assert.deepEqual(fs.readdirSync(temp), []);
});

test('an updater stopped during its fetch leaves none of what git said in the temp folder', async (t) => {
  const f = world(t);
  const { setupRepo } = createGitBackedRealSetupRepo(f.root);
  // A server that answers slowly: git's own ssh program repeats an address with its token, then waits.
  const said = path.join(f.root, 'said');
  const slow = f.file('slow.cjs', `require('node:fs').writeSync(2, 'remote: using https://me:hunter2@example.test/x\\n'); require('node:fs').writeFileSync(${JSON.stringify(said)}, ''); ${keeper(f.hold)}`);
  const url = 'ssh://example.test/toolkit.git';
  const env = { ...f.env, GIT_SSH_COMMAND: [process.execPath, slow].map((part) => `"${part.replaceAll('\\', '/')}"`).join(' '), GIT_SSH_VARIANT: 'simple' };
  assert.equal(spawnSync('git', ['remote', 'set-url', 'origin', url], { cwd: setupRepo, windowsHide: true }).status, 0);
  fs.mkdirSync(f.hub, { recursive: true });
  fs.writeFileSync(path.join(f.hub, 'state.json'), JSON.stringify({ schema_version: 1, architecture_version: 2, hub_version: '3.0.0', auto_sync_enabled: true, repo_auto_update_enabled: true, repo_path: setupRepo, repo_branch: 'main', repo_remote: url, trusted_repo_remote: url }));
  const inTemp = () => fs.readdirSync(env.TEMP, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() || entry.name.startsWith('toolkit-output-')).map((entry) => entry.name);
  const updater = spawn(process.execPath, [SYNC, '--hook', '--sync-enabled', '--write', '--sync-source', 'repo', '--hub', f.hub], { cwd: REPO, env, stdio: 'ignore', windowsHide: true });
  const ended = new Promise((resolve) => { updater.on('exit', (status, signal) => resolve(signal || status)); });
  const until = Date.now() + 4 * LIMIT_MS; // it ends as soon as git speaks
  while (!fs.existsSync(said) && updater.exitCode === null && Date.now() < until) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(fs.existsSync(said), true, 'git was at its fetch');
  assert.deepEqual(inTemp(), [], 'while it runs');
  updater.kill('SIGKILL');
  assert.equal(await ended, 'SIGKILL');
  assert.deepEqual(inTemp(), [], 'after it was stopped');
});

const LINES = "for (const out of [process.stdout, process.stderr]) out.write('0123456789'.repeat(300000) + 'THE END');";
// As the updater ends.
const ENDS = `require(${JSON.stringify(RUN_TO_END)}).exitWhenWritten(7);`;
const WHOLE = `${'0123456789'.repeat(300000)}THE END`;

test('all of a large output comes, through each way it is read, with the exit code behind it', async (t) => {
  const f = world(t);
  const big = f.file('big.cjs', `${LINES} ${ENDS}`);
  const given = (run) => [run.status, run.stdout === WHOLE, run.stderr === WHOLE];
  assert.deepEqual(given(runToEnd(process.execPath, [big])), [7, true, true], 'files');
  assert.deepEqual(given(runToEnd(process.execPath, [big], {}, { files: null })), [7, true, true], 'pipes');
  const starter = f.file('starter.cjs', `process.exit(require(${JSON.stringify(RUN_TO_END)}).runToEnd(process.execPath, [${JSON.stringify(big)}], { inherit: true }).status);`);
  assert.deepEqual(given(await started([starter])), [7, true, true], 'handed on to a pipe');
});

test('all of a large audit comes through a pipe, as setup reads it for its plan', (t) => {
  const f = world(t);
  fs.mkdirSync(f.hub, { recursive: true });
  const errors = Array.from({ length: 20000 }, (_, at) => `report ${at} could not be removed`);
  fs.writeFileSync(path.join(f.hub, 'state.json'), JSON.stringify({ schema_version: 1, architecture_version: 2, last_update_report_cleanup: { errors } }));
  const run = f.setupStarts([SYNC, '--audit', '--hub', f.hub], { readOnly: true });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.length > 700000, `only ${run.stdout.length} characters came`);
  assert.deepEqual(JSON.parse(run.stdout).update_report_cleanup.errors, errors);
});

test('a program whose reader is gone, or never reads, still ends', async (t) => {
  const f = world(t);
  const big = f.file('big.cjs', `${LINES} ${ENDS}`);
  const end = (stop) => new Promise((resolve) => {
    const child = spawn(process.execPath, [big], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    child.on('exit', (status, signal) => { resolve([status, signal]); for (const stream of child.stdio) stream?.destroy(); });
    stop(child);
  });
  // On Windows a write to a pipe waits for its reader inside the system: there is nothing to end there.
  if (process.platform !== 'win32') assert.deepEqual(await end((child) => { child.stdout.pause(); child.stderr.pause(); }), [7, null]);
  assert.deepEqual(await end((child) => { child.stdout.destroy(); child.stderr.destroy(); }), [7, null]);
  // One that leaves partway, after its first data.
  assert.deepEqual(await end((child) => { child.stdout.once('data', () => { child.stdout.destroy(); child.stderr.destroy(); }); }), [7, null]);
});

// The pipes of Linux on every system: outputs that take a little at a time, and a reader that leaves. `leave` gets the
// two outputs as the test reads them; `last` is what the program does right before it ends.
const LEAVES = [
  ['both, after the first data', (out, err) => out.once('data', () => { out.destroy(); err.destroy(); }), '', 1],
  ['the error output only: the rest of the other still comes', (out, err) => { out.pause(); err.once('data', () => { err.destroy(); setTimeout(() => out.resume(), 500); }); }, '', 1],
  ['the error output failed before the end, with nothing left to send', () => {}, "outs[1].destroy(new Error('EPIPE'));", 1],
  ['nobody leaves', () => {}, '', 7],
];
for (const [input, leave, last, without] of LEAVES) test(`a program whose reader leaves partway ends with its own exit code, and only by the answer to that | ${input}`, async (t) => {
  const f = world(t);
  const ANSWER = "  for (const stream of outputs) stream.on('error', () => {});\n";
  const text = fs.readFileSync(RUN_TO_END, 'utf8').replaceAll('\r\n', '\n');
  assert.equal(text.split(ANSWER).length, 2, 'the answer is in the starter, once');
  const end = (starter) => new Promise((resolve, reject) => {
    const program = f.file('program.cjs', `const outs = [3, 4].map((fd) => new (require('node:net').Socket)({ fd, readable: false }));
      ['stdout', 'stderr'].forEach((as, one) => Object.defineProperty(process, as, { value: outs[one] }));
      outs[0].write('0123456789'.repeat(300000)); ${last || "outs[1].write('0123456789'.repeat(300000));"}
      require(${JSON.stringify(starter)}).exitWhenWritten(7);`);
    const child = spawn(process.execPath, [program], { stdio: ['ignore', 'ignore', 'ignore', 'overlapped', 'overlapped'], windowsHide: true });
    let read = 0;
    child.stdio[3].on('data', (some) => { read += some.length; });
    child.stdio[4].on('data', () => {});
    for (const one of [3, 4]) child.stdio[one].on('error', () => {});
    leave(child.stdio[3], child.stdio[4]);
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, read }));
  });
  const { status, read } = await end(RUN_TO_END);
  assert.equal(status, 7);
  if (input.startsWith('both')) assert.ok(read > 0 && read < 3000000, `it left partway: ${read} characters were read`);
  else assert.equal(read, 3000000, 'all that somebody still reads comes');
  assert.equal((await end(f.file('without.cjs', text.replace(ANSWER, '')))).status, without, 'without the answer');
});

test('a start keeps what the program was given, and leaves nothing in the temp folder', (t) => {
  const f = world(t);
  const echo = f.file('echo.cjs', "process.stdout.write(JSON.stringify([process.argv.slice(2), process.env.GIVEN || '', require('node:fs').readFileSync(0, 'utf8'), process.cwd()]));");
  const temp = path.join(f.root, 'temp');
  fs.mkdirSync(temp);
  tempIs(t, temp);
  const given = (options, more) => JSON.parse(runToEnd(process.execPath, [echo, 'a b', '--c'], { cwd: f.root, env: { ...f.env, GIVEN: 'caf\u00e9' }, ...options }, more).stdout);
  const cwd = fs.realpathSync.native(f.root);
  for (const more of [undefined, { files: null }]) {
    assert.deepEqual(given({ input: 'caf\u00e9\n' }, more), [['a b', '--c'], 'caf\u00e9', 'caf\u00e9\n', cwd]);
    assert.deepEqual(given({}, more), [['a b', '--c'], 'caf\u00e9', '', cwd], 'without input it is empty');
  }
  assert.equal(runToEnd(path.join(f.root, 'gone'), []).error.code, 'ENOENT');
  assert.deepEqual(fs.readdirSync(temp), []);
  // No folder for the files: the output still comes.
  tempIs(t, path.join(temp, 'gone'));
  assert.deepEqual(given({ input: 'x' })[2], 'x');
});

function started(args, watch = () => {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const text = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', (chunk) => { text[name] += chunk; });
    watch(child);
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, ...text }));
  });
}

test('a program setup waits for with its output open is done once it has ended and all it wrote is read', async (t) => {
  const f = world(t);
  const quiet = f.file('quiet.cjs', `${leaves(f.hold)} ${LINES} ${ENDS}`);
  const chatty = f.file('chatty.cjs', `${leaves(f.hold, 'more')} ${LINES} ${ENDS}`);
  const still = await started([quiet], (child) => endOnceQuiet(child, { quietMs: 200 }));
  assert.deepEqual([still.status, still.stdout === WHOLE, still.stderr === WHOLE], [7, true, true]);
  const more = await started([chatty], (child) => endOnceQuiet(child, { quietMs: 200 }));
  assert.deepEqual([more.status, more.stdout.replaceAll('more', '') === WHOLE, more.stderr === WHOLE], [7, true, true]);
  assert.equal(fs.existsSync(`${f.hold}-ended`), false, 'both programs it left were still at work');
  // A program it left writes once more after the end, while setup is busy for longer than its wait: that is read as well.
  const [ended, wrote] = ['ended', 'wrote'].map((name) => path.join(f.root, name));
  const writer = f.file('writer.cjs', `const fs = require('node:fs'); let done = false;
    setInterval(() => { if (!done && fs.existsSync(${JSON.stringify(ended)})) { done = true; fs.writeSync(1, 'late'); fs.writeFileSync(${JSON.stringify(wrote)}, ''); } }, 20);
    ${keeper(f.hold)}`);
  const leaver = f.file('leaver.cjs', `require('node:child_process').spawn(process.execPath, [${JSON.stringify(writer)}], { detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }).unref(); process.exit(7);`);
  const late = await started([leaver], (child) => {
    endOnceQuiet(child, { quietMs: 200 });
    child.on('exit', () => {
      fs.writeFileSync(ended, '');
      for (const from = Date.now(); Date.now() - from < (fs.existsSync(wrote) ? 1000 : 60000);) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    });
  });
  assert.deepEqual([late.status, late.stdout], [7, 'late']);
});
