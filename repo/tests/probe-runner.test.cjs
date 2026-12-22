'use strict';

// The runner that tests and review probes start real programs with (support/probe-runner.cjs). On 17 Dec
// 2026 a reviewer's random test of real git started a push that called itself, and up to 610 git programs
// filled the owner's computer. These tests use a program that keeps starting itself (support/starts-itself.cjs),
// which is bounded by itself too: 12 programs, 90 seconds each.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const { runProbe, runProbes } = require('./support/probe-runner.cjs');
const { bashProgram } = require('./support/push-lines.cjs');

const RUNNER = path.join(__dirname, 'support', 'probe-runner.cjs');
const STARTS_ITSELF = path.join(__dirname, 'support', 'starts-itself.cjs');
const CHAIN = 12;
// Long enough for a computer at full load; only a case that is meant to run out of time gets less.
const ROOMY = { timeoutMs: 120 * 1000, maxPrograms: 40 };
const node = (script, ...args) => ({ file: process.execPath, args: ['-e', script, ...args] });
const startsItself = (folder, kind) => ({ file: process.execPath, args: [STARTS_ITSELF, folder, kind] });

function scratch(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-runner-test-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  return folder;
}

// The programs of one chain that started, and those still running (an ended one that nobody has
// collected yet does not run).
const started = folder => fs.readdirSync(folder).map(Number);
function runs(pid) {
  try { process.kill(pid, 0); } catch { return false; }
  if (process.platform !== 'linux') return true;
  try { const stat = fs.readFileSync(`/proc/${pid}/stat`, 'latin1'); return !/[ZXx]/.test(stat[stat.lastIndexOf(')') + 2]); } catch { return false; }
}
const running = folder => started(folder).filter(runs);

// The programs of a chain that still run, by their command lines too: on a busy Windows computer an ended
// program's number soon belongs to another program, and this test failed for one (17 Dec 2026).
function left(folder) {
  const pids = running(folder);
  if (!pids.length) return [];
  const ours = line => line.includes(path.basename(folder));
  if (process.platform === 'linux') return pids.filter(pid => { try { return ours(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8')); } catch { return false; } });
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const read = runProbe({ file: powershell, args: ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter '${pids.map(pid => `ProcessId=${pid}`).join(' or ')}' | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`] }, ROOMY);
  assert.deepEqual([read.status, read.stopped], [0, null], read.stderr);
  return read.stdout.split(/\r?\n/).filter(ours).map(line => Number(line.split(' ')[0]));
}

async function until(check, what) {
  for (const end = Date.now() + 60 * 1000; !check();) {
    assert.ok(Date.now() < end, `not within a minute: ${what}`);
    await new Promise(resolve => { setTimeout(resolve, 50); });
  }
}

test('a case gets its input, folder and environment, and its output, status and failure come back', t => {
  const folder = scratch(t);
  const results = runProbes([
    { ...node('process.stdin.pipe(process.stdout); process.stderr.write(`${process.argv[1]}|${process.env.PROBE_WORD}|${process.cwd()}`)', 'a "b" é\\'), input: 'café\n', cwd: folder, env: { ...process.env, PROBE_WORD: 'ü' } },
    node('process.exit(3)'),
    { file: 'no-such-program-for-the-probe-runner' },
  ], ROOMY);
  assert.deepEqual({ ...results[0], stderr: null }, { status: 0, signal: null, error: null, stopped: null, stdout: 'café\n', stderr: null });
  const [word, variable, cwd] = results[0].stderr.split('|');
  assert.deepEqual([word, variable, fs.realpathSync(cwd)], ['a "b" é\\', 'ü', fs.realpathSync(folder)]);
  assert.equal(results[1].status, 3);
  assert.match(results[2].error, /ENOENT/);
  assert.equal(results[2].status, null);
});

test('a program that keeps starting itself is stopped whole at the program limit', t => {
  const folder = scratch(t);
  const result = runProbe(startsItself(folder, 'stay'), { ...ROOMY, maxPrograms: 4 });
  assert.equal(result.stopped, 'programs');
  assert.equal(result.status, null);
  assert.deepEqual(left(folder), [], 'nothing it started still runs');
  // Windows refuses the program over the limit; Linux stops the case at the next read.
  assert.ok(started(folder).length < CHAIN, `${started(folder).length} programs started`);
  if (process.platform === 'win32') assert.ok(started(folder).length <= 4, `${started(folder).length} programs started`);
});

test('a case that passes its time limit is stopped whole, and the next case still runs', t => {
  const folder = scratch(t);
  const [late, next] = runProbes([{ ...startsItself(folder, 'stay'), timeoutMs: 4000 }, node('console.log("next")')], ROOMY);
  assert.equal(late.stopped, 'time');
  assert.deepEqual(left(folder), []);
  assert.deepEqual([next.stopped, next.stdout], [null, 'next\n']);
});

test('a case that ends by itself leaves nothing running, not even programs whose parent has ended', t => {
  const folder = scratch(t);
  const result = runProbe(startsItself(folder, 'hand-on'), ROOMY);
  assert.deepEqual([result.status, result.stopped], [0, null]);
  assert.ok(started(folder).length >= 1);
  assert.deepEqual(left(folder), []);
});

// Reading /proc takes longer than this chain takes to start its next program, so stopping what a read found
// one by one is always a step behind (PR 2165's review). Judged by the chain's own log, which a chain that
// still runs keeps adding to. Own sessions are Linux only: Git for Windows has no setsid, and a Windows job
// holds a program whatever its session.
const FAST_CHAIN = String.raw`# <folder> <waits|hands-on|own-session> <most> [<number so far>]: each one adds a line to <folder>/log, and
# the chain ends by itself after <most> programs.
folder=$1 kind=$2 most=$3 number=$4
[ "$number" ] || number=1
echo "$number" >> "$folder/log"
[ "$number" -lt "$most" ] || exit 0
next() { "$@" "$0" "$folder" "$kind" "$most" $((number + 1)); }
case $kind in
  # Waits for the next one, as a push does whose hook pushes.
  waits) next bash ;;
  # Ends once it has started the next one, which then has no parent.
  hands-on) next bash & ;;
  # The same, and every program leads a session of its own.
  own-session) next setsid bash & ;;
esac
# The first program of a chain that hands on stays a moment, so the chain is under way when it ends.
if [ "$number" = 1 ]; then sleep 0.3; fi
`;
test('a shell program that starts itself faster than /proc can be read is stopped whole', async t => {
  const MOST = 5000;
  for (const kind of process.platform === 'linux' ? ['waits', 'hands-on', 'own-session'] : ['waits', 'hands-on']) {
    const folder = scratch(t);
    const script = path.join(folder, 'chain.sh');
    fs.writeFileSync(script, FAST_CHAIN);
    const lines = () => fs.readFileSync(path.join(folder, 'log'), 'utf8').split('\n').length - 1;
    const result = runProbe({ file: bashProgram(), args: [script, folder, kind, String(MOST)] }, { ...ROOMY, maxPrograms: kind === 'waits' ? 12 : 40 });
    assert.deepEqual([result.stopped, result.status], kind === 'waits' ? ['programs', null] : [null, 0], `${kind}: ${result.stderr}`);
    const at = lines();
    await new Promise(resolve => { setTimeout(resolve, 1000); });
    t.diagnostic(`${kind}: ${at} programs`);
    assert.ok(at > 1 && at < MOST, `${kind}: ${at} programs`);
    assert.equal(lines(), at, `${kind}: the chain still runs`);
  }
});

test('a program number that now belongs to another program does not count as still running', t => {
  const folder = scratch(t);
  fs.writeFileSync(path.join(folder, String(process.pid)), '1');
  assert.deepEqual([running(folder), left(folder)], [[process.pid], []]);
});

test('a caller that is killed leaves nothing running', async t => {
  const folder = scratch(t);
  const temp = scratch(t);
  const script = `require(${JSON.stringify(RUNNER)}).runProbe(${JSON.stringify(startsItself(folder, 'stay'))}, ${JSON.stringify(ROOMY)})`;
  const linux = process.platform === 'linux';
  const caller = spawn(process.execPath, ['-e', script], { detached: linux, stdio: 'ignore', windowsHide: true, env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp } });
  const gone = new Promise(resolve => { caller.on('exit', resolve); });
  const stop = () => { if (linux) process.kill(-caller.pid, 'SIGKILL'); else caller.kill('SIGKILL'); };
  t.after(() => { if (caller.exitCode === null && caller.signalCode === null) stop(); });
  await until(() => started(folder).length >= 3, 'three programs started');
  assert.ok(left(folder).length >= 3, 'control: they run until the caller is killed');
  stop();
  await gone;
  await until(() => left(folder).length === 0, 'every program stopped after its caller was killed');
  // On Windows the guard ends with its caller, so only the folder is left.
  if (linux) await until(() => !fs.readdirSync(temp).some(name => name.startsWith('toolkit-probe-')), 'the run folder was removed');
});

// Why the runner exists: the same program under child_process alone. The runner holds this case too, so the
// programs it shows left over are stopped at its end.
test('control: stopping only the first program leaves the ones it started', t => {
  const folder = scratch(t);
  const result = runProbe(node(`
    const fs = require('node:fs');
    const { spawn } = require('node:child_process');
    const [script, folder] = process.argv.slice(1);
    const first = spawn(process.execPath, [script, folder, 'stay'], { stdio: 'ignore', windowsHide: true });
    const runs = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const poll = setInterval(() => { if (fs.readdirSync(folder).length >= 3) { clearInterval(poll); first.kill('SIGKILL'); } }, 50);
    first.on('exit', () => { console.log(fs.readdirSync(folder).map(Number).filter(pid => pid !== first.pid && runs(pid)).length); process.exit(0); });
  `, STARTS_ITSELF, folder), ROOMY);
  assert.equal(result.stopped, null, result.stderr);
  assert.ok(Number(result.stdout) >= 2, `left running by child_process: ${result.stdout}`);
  assert.deepEqual(left(folder), [], 'and none left by the runner');
});

test('a case with no time limit or no program limit is refused before anything starts', t => {
  const folder = scratch(t);
  for (const limits of [{}, { timeoutMs: 1000 }, { maxPrograms: 5 }, { timeoutMs: 0, maxPrograms: 5 }, { timeoutMs: 1000, maxPrograms: 1.5 }]) {
    assert.throws(() => runProbe(startsItself(folder, 'stay'), limits), /needs a whole (?:timeoutMs|maxPrograms) of 1 or more/);
  }
  assert.deepEqual(started(folder), []);
});

test('the command line runs one program under both limits, and the gate rules point probes at it', t => {
  const folder = scratch(t);
  const cli = (...args) => runProbe({ file: process.execPath, args: [RUNNER, ...args] }, ROOMY);
  const ended = cli('--seconds', '60', '--programs', '10', '--', process.execPath, '-e', 'console.log("out"); process.exit(5)');
  assert.deepEqual([ended.status, ended.stdout], [5, 'out\n']);
  const stopped = cli('--seconds', '100', '--programs', '4', '--', process.execPath, STARTS_ITSELF, folder, 'stay');
  assert.equal(stopped.status, 124);
  assert.match(stopped.stderr, /Stopped with everything it started: it passed its limit of 4 programs at once/);
  assert.deepEqual(left(folder), []);
  assert.equal(cli('--seconds', '60', '--', process.execPath).status, 2);
  const rules = fs.readFileSync(path.join(__dirname, '..', 'contracts', 'agent-rules', 'gate-rules.md'), 'utf8');
  assert.ok(rules.includes('`repo/tests/support/probe-runner.cjs`'), 'the gate rules name the runner');
});
