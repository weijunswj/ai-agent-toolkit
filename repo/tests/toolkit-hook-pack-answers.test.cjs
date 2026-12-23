'use strict';

// The hook test pack's rule (toolkit-hook-pack.cjs run): a run that did not get an answer for every case is
// red and says so. Each row of the tables below is one way an answer can be lost. The pack rows used are ones
// that expect a silent hook, since those pass on any answer that is only an exit code.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { Worker } = require('node:worker_threads');
const pack = require('../scripts/toolkit-hook-pack.cjs');
const { revertReport, scoreboard } = require('../scripts/toolkit-hook-pack-report.cjs');
const { HookStarter } = require('../scripts/toolkit-hook-pack-starter.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const LOST = path.join(__dirname, 'support', 'hook-pack-lost-answers.cjs');
const ROWS = ['grep', 'head', 'ssh'].map(name => `CLOSURE.matrix-${name}-plain-Monitor`);
const PINNED = { now: Date.parse('2026-11-14T00:00:00Z') };

// One pack run of ROWS, one at a time, its hooks started by the real thread code with a fault in its first
// thread. Each hook is an empty program: what a hook says is not what these runs are about.
async function runWith({ fault, at, everyThread = false, limits, lateMs, change = {} } = {}) {
  let threads = 0;
  let starts = 0;
  const thread = () => new Worker(LOST, { workerData: everyThread || threads++ === 0 ? { fault, at } : {}, ...(limits ? { resourceLimits: limits } : {}) });
  const starter = new HookStarter({ thread, ...(lateMs ? { lateMs } : {}) });
  const start = hook => { starts += 1; return starter.start({ ...hook, file: process.execPath, args: ['-e', ''], ...(starts === at ? change : {}) }); };
  let text = '';
  try {
    const code = await pack.main(['run', '--concurrency', '1', '--rows', ROWS.join(',')], { write(chunk) { text += chunk; } }, { ...PINNED, start });
    return { code, text, starts, failed: (text.match(/^FAIL .*$/gm) || []) };
  } finally { await starter.close(); }
}

let hooks;
test('with nothing lost the run passes', async () => {
  const run = await runWith();
  assert.equal(run.code, 0, run.text);
  assert.match(run.text, /^3 case\(s\) in /m);
  hooks = run.starts;
  assert.equal(hooks % 3, 0, 'each of the three cases starts the same hooks');
});

// `at` is the hook start with the fault, from the number of starts in a whole run; `lost` how many of the three cases get no answer.
const FAULTS = [
  { way: 'too many open files, first case', fault: 'too many open files', at: () => 1, lost: 1, says: /could not be started: spawn EMFILE/ },
  { way: 'too many open files, last case', fault: 'too many open files', at: all => all, lost: 1, says: /could not be started: spawn EMFILE/ },
  { way: 'no memory to start a hook', fault: 'no memory to start', at: () => 1, lost: 1, says: /spawn ENOMEM/ },
  { way: 'the program to start is missing', fault: 'program missing', at: () => 1, lost: 1, says: /could not be started: spawn .*ENOENT/ },
  { way: 'the thread dies at its start', fault: 'dies at the start', at: () => 1, everyThread: true, lost: 3, says: /the thread cannot load/ },
  { way: 'the thread dies during a case', fault: 'thread dies', at: all => all / 3 + 1, lost: 1, says: /the thread that starts hooks ended/ },
  { way: 'the thread dies with the last case', fault: 'thread dies', at: all => all, lost: 1, says: /the thread that starts hooks ended/ },
  { way: 'the thread runs out of memory', fault: 'thread out of memory', at: all => all / 3 + 1, limits: { maxOldGenerationSizeMb: 32 }, lost: 1, says: /the thread that starts hooks failed: .*memory/ },
  { way: 'the thread never answers', fault: 'never answers', at: all => all, lateMs: 1000, change: { timeout: 1000 }, lost: 1, says: /the hook gave no answer within 2 s/ },
  // Every case still gets its answer, so the run passes with all three counted.
  { way: 'the thread answers twice', fault: 'answers twice', at: () => 1, lost: 0 },
  { way: 'the program that stops a hook cannot start', fault: 'the stop program cannot start', at: () => 1, change: { args: ['-e', 'setInterval(() => {}, 1000)'], timeout: 1000 }, lost: 0 },
];

for (const { way, at, lost, says, ...fault } of FAULTS) test(`${lost ? 'a lost answer is red and named' : 'every case keeps its answer'}: ${way}`, async () => {
  const run = await runWith({ ...fault, at: at(hooks) });
  assert.equal(run.code, lost ? 1 : 0, run.text);
  assert.match(run.text, /^3 case\(s\) in /m, 'every case is reported');
  assert.equal(run.failed.length, lost, run.text);
  for (const line of run.failed) assert.match(line, says);
});

test('a thread that died between two cases is replaced', async t => {
  const threads = [];
  const thread = () => { const worker = new Worker(LOST, { workerData: threads.length ? {} : { fault: 'thread dies between two cases', at: 1 } }); threads.push(new Promise(done => worker.on('exit', done))); return worker; };
  const starter = new HookStarter({ thread });
  t.after(() => starter.close());
  const start = () => starter.start({ file: process.execPath, args: ['-e', 'console.log("ran")'], input: '', env: process.env, cwd: ROOT, timeout: 60000 });
  assert.equal((await start()).status, 0);
  await threads[0];
  assert.deepEqual(await start(), { status: 0, stdout: 'ran\n', stderr: '' });
  assert.equal(threads.length, 2);
});

test('one hook that fails to run takes no other hook with it', async t => {
  const starter = new HookStarter();
  t.after(() => starter.close());
  const start = (script, input) => starter.start({ file: process.execPath, args: ['-e', script], input, env: process.env, cwd: ROOT, timeout: 60000 });
  const beside = start('process.stdin.resume(); setTimeout(() => {}, 1000)', 'x');
  // No text: writing it throws after the program started.
  await assert.rejects(start('process.stdin.resume()', { not: 'text' }));
  assert.equal((await beside).status, 0);
  assert.equal((await start('', 'x')).status, 0);
});

test('a run whose rows have no case on the named host is red', async () => {
  let text = '';
  assert.equal(await pack.main(['run', '--host', 'codex', '--rows', ROWS.join(',')], { write(chunk) { text += chunk; } }, PINNED), 1);
  assert.match(text, /^No hook pack rows were selected, so nothing was proved\.$/m);
});

test('a lost answer is not a known-bad row still failing, nor proof against an older commit', () => {
  const lost = { row: { id: 'X1', family: 'push', hosts: ['claude'], status: 'known-bad', expect: { decision: 'deny' } }, host: 'claude', met: false, observed: { decision: 'error', problems: ['the runner failed: the thread that starts hooks ended'], failed: [] } };
  let text = '';
  const out = { write(chunk) { text += chunk; } };
  assert.equal(scoreboard([lost], 1, { concurrency: 1, familySeconds: new Map() }, out), 1);
  assert.match(text, /^FAIL X1 on claude: the runner failed: the thread that starts hooks ended$/m);
  assert.equal(revertReport([lost], 'abc1234', 1, out), 1);
  assert.match(text, /^NOT PROVED X1 on claude: it gave no answer at abc1234 /m);
  // The same row with an answer is still known bad, and still proves a fix.
  const answered = { ...lost, observed: { decision: 'allow', problems: [], failed: [] } };
  assert.equal(scoreboard([answered], 1, { concurrency: 1, familySeconds: new Map() }, out), 0);
  assert.equal(revertReport([answered], 'abc1234', 1, out), 0);
});

// The runner itself ends at its first hook start, as the CI step would see it.
for (const [way, fault, says, args] of [
  ['something ends it early with exit code 0', 'exit', { stdout: /^The hook pack ended before every case had its answer, so nothing was proved\.$/m }, []],
  ['it runs out of memory', 'memory', { stderr: /out of memory/i }, ['--max-old-space-size=200']],
]) test(`a run that ends before its answers is red: ${way}`, t => {
  // Such a run cannot remove its own scratch folder, so its temp folder goes with the test.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-ended-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const run = spawnSync(process.execPath, [...args, '-r', LOST, 'repo/scripts/toolkit-hook-pack.cjs', 'run', '--rows', ROWS.join(',')], { cwd: ROOT, encoding: 'utf8', timeout: 300000, env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, HOOK_PACK_RUNNER_FAULT: fault } });
  assert.notEqual(run.status, 0, run.stdout);
  assert.notEqual(run.error?.code, 'ETIMEDOUT');
  for (const [stream, text] of Object.entries(says)) assert.match(run[stream], text);
});
