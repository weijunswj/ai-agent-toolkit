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
  { way: 'the program that stops a hook cannot start', fault: 'the stop program cannot start', at: () => 1, change: { args: ['-e', 'setInterval(() => {}, 1000)'], timeout: 1000 }, lost: 1, says: /no answer from \S+ \(stopped at its timeout\)/ },
  // Every case still gets its answer, so the run passes with all three counted.
  { way: 'the thread answers twice', fault: 'answers twice', at: () => 1, lost: 0 },
];

for (const { way, at, lost, says, ...fault } of FAULTS) test(`${lost ? 'a lost answer is red and named' : 'every case keeps its answer'}: ${way}`, async () => {
  const run = await runWith({ ...fault, at: at(hooks) });
  assert.equal(run.code, lost ? 1 : 0, run.text);
  assert.match(run.text, /^3 case\(s\) in /m, 'every case is reported');
  assert.equal(run.failed.length, lost, run.text);
  for (const line of run.failed) assert.match(line, says);
});

// #2249 row 12: a turn end stopped at its 60-second timeout passed a step that expects "allow", so the run proved
// nothing. Each run holds these real rows, their hooks quiet programs that let the call through, but for each row's
// `breaks`: it really hangs and is stopped at its limit, or it crashes. No row names a hook it means to break.
const QUIET = { args: ['-e', ''], timeout: 60000 };
const REFUSES = { args: ['-e', 'process.exit(2)'], timeout: 60000 };
const BROKEN = [
  { way: 'a turn end', id: 'GOV.owed-check-free-slots-none-at-cap', breaks: 'toolkit-owed-check-hook' },
  { way: 'a turn end whose other hook answers', id: 'GOV.owed-check-live-recheck-answered-finding-silent', breaks: 'toolkit-programme-checkpoint-hook' },
  { way: 'an owner message on Codex', id: 'CMD.toolkit-governance-check-is-not-a-command', host: 'codex', breaks: 'toolkit-codex-helper-hook' },
  { way: 'a session start', id: 'ASK.terminal-silent', breaks: 'toolkit-governance-hook' },
  { way: 'a step before the last call', id: 'GOV.owed-check-waiting-start-reopened-task', breaks: 'toolkit-owed-check-hook', at: 'sequence step 1 did not meet its expectation: ' },
  { way: 'a refusal another hook gave', id: 'ATTR.terminal-co-author-trailer', breaks: 'toolkit-governance-hook', refuses: 'toolkit-claude-attribution-hook' },
];
async function runBroken(rows, how, more = []) {
  const starter = new HookStarter();
  const start = hook => {
    const row = rows.find(({ id }) => hook.cwd.includes(`${id}-`));
    const runs = name => name !== undefined && hook.args.join(' ').includes(`${name}.`);
    return starter.start({ ...hook, file: process.execPath, ...(how && runs(row.breaks) ? how : runs(row.refuses) ? REFUSES : QUIET) });
  };
  let text = '';
  try { return { code: await pack.main(['run', '--rows', rows.map(({ id }) => id).join(','), ...more], { write(chunk) { text += chunk; } }, { ...PINNED, start }), text }; } finally { await starter.close(); }
}
const ENDS = [
  { word: 'stopped at its limit', how: { args: ['-e', 'setInterval(() => {}, 1000)'], timeout: 500 }, says: 'stopped at its timeout' },
  { word: 'that crashed', how: { args: ['-e', 'process.exit(1)'], timeout: 60000 }, says: 'exit 1' },
];

for (const { word, how, says } of ENDS) test(`red-first: a hook ${word} fails every row that expects its answer`, async () => {
  const run = await runBroken(BROKEN, how);
  assert.equal(run.code, 1, run.text);
  for (const { way, id, host = 'claude', breaks, at = '' } of BROKEN) assert.ok(run.text.includes(`FAIL ${id} on ${host}: ${at}no answer from ${breaks} (${says})`), `${way}: ${run.text}`);
  assert.equal(run.text.match(/^FAIL /gm).length, BROKEN.length, run.text);
});

test('the same rows pass when every hook answers', async () => {
  // The row whose last call expects a stop is left out: no quiet hook gives one.
  const run = await runBroken(BROKEN.filter(({ at }) => !at));
  assert.equal(run.code, 0, run.text);
});

// #2249 rows 12 and 14, the break list: each place the changed code passes a case, calls a fix proved or says nothing
// of the time, with inputs that meet it but must still be caught. `main` is the answer before the change (3.343.2).
const hookEnd = (status, stdout = '') => ({ status, stdout, stderr: '' });
const STOP = hookEnd(null);
const CRASH = hookEnd(1);
const DENY = hookEnd(0, JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'no' } }));
const ALLOW = hookEnd(0, JSON.stringify({ hookSpecificOutput: { permissionDecision: 'allow' } }));
// What the runner sees of a call whose hooks a, b, ... end these ways; `closed` hooks refuse the call when they fail.
const seen = (ends, { host = 'claude', closed = [] } = {}) => ({ context: '', problems: [], ...pack.combineDecisions(ends.map((end, index) => {
  const name = `toolkit-${'abc'[index]}-hook`;
  return pack.hookDecision(host, { command: `node "x/${name}.cjs"`, ...(closed.includes(name) ? { onFailure: 'block' } : {}) }, end);
})) });
const wants = (expect, more = {}) => ({ id: 'X1', family: 'push', hosts: ['claude', 'codex'], status: 'pass', expect, ...more });
const allowed = wants({ decision: 'allow' });
const passes = (row, observed, host = 'claude') => () => (pack.meets(row, host, observed) ? 'passes' : 'fails');
const said = report => () => { let text = ''; const code = report({ write(chunk) { text += chunk; } }); return { code, text }; };
const proof = (observed, onlyStopped) => () => (said(out => revertReport([{ row: allowed, host: 'claude', observed, met: pack.meets(allowed, 'claude', observed), onlyStopped }], 'abc1234', 1, out))().code ? 'not proved' : 'proved');
const timed = (results, seconds) => () => (/^That is over 90%/m.test(said(out => scoreboard(results, seconds, { budgetSeconds: 420, concurrency: 1, familySeconds: new Map() }, out))().text) ? 'says so' : 'silent');
const result = (more, observed, met) => ({ row: wants({ decision: 'allow' }, more), host: 'claude', observed, met });
const fine = seen([hookEnd(0)]);
for (const [place, input, judge, main, right] of [
  ['a row passes', 'a hook stopped at its limit', passes(allowed, seen([STOP])), 'passes', 'fails'],
  ['a row passes', 'a second hook that crashed behind a refusal', passes(wants({ decision: 'deny' }), seen([DENY, CRASH], { closed: ['toolkit-b-hook'] })), 'passes', 'fails'],
  ['a row passes', 'two hooks stopped, on Codex', passes(allowed, seen([STOP, STOP], { host: 'codex' }), 'codex'), 'passes', 'fails'],
  ['a row passes', 'a hook stopped after it printed its allow', passes(wants({ decision: 'allow' }), seen([hookEnd(null, ALLOW.stdout)])), 'passes', 'fails'],
  ['a named hook may fail', 'the named hook answers', passes(wants({ decision: 'allow', failed_hooks: ['toolkit-a-hook'] }), fine), 'passes', 'fails'],
  ['a named hook may fail', 'another hook behind it stops too', passes(wants({ decision: 'allow', failed_hooks: ['toolkit-a-hook'] }), seen([CRASH, STOP])), 'passes', 'fails'],
  ['a named hook may fail', 'only a hook with a longer name fails', passes(wants({ decision: 'allow', failed_hooks: ['toolkit-a'] }), seen([CRASH])), 'passes', 'fails'],
  ['a named hook may fail', 'a refusal names one, and a second one fails closed', passes(wants({ decision: 'deny', reason: 'toolkit-a-hook:failure' }), seen([STOP, STOP], { closed: ['toolkit-a-hook', 'toolkit-b-hook'] })), 'passes', 'fails'],
  ['a fix is proved', 'the old hook was only stopped', proof(seen([STOP]), true), 'not proved', 'not proved'],
  ['a fix is proved', 'an earlier step was only stopped', proof({ ...seen([STOP]), problems: ['sequence step 1 did not meet its expectation: no answer'] }, true), 'proved', 'not proved'],
  ['a fix is proved', 'the row passes there', proof(fine), 'not proved', 'not proved'],
  ['a fix is proved', 'the runner got no answer there', proof({ decision: 'error', problems: ['the runner failed'], failed: [] }), 'not proved', 'not proved'],
  ['nothing is said of the time', 'a green run at 95%', timed([result({}, fine, true)], 399), 'silent', 'says so'],
  ['nothing is said of the time', 'a second family in the group', timed([result({}, fine, true), result({ family: 'merge' }, fine, true)], 399), 'silent', 'says so'],
  ['nothing is said of the time', 'a known-bad row still failing', timed([result({ status: 'known-bad' }, seen([DENY]), false)], 399), 'silent', 'says so'],
  ['nothing is said of the time', 'a case with no answer', timed([result({}, { decision: 'error', problems: ['the runner failed'], failed: [] }, false)], 399), 'silent', 'says so'],
]) test(`break list: ${place}: ${input} (main: ${main})`, () => assert.equal(judge(), right));

// The runner itself marks a row that only missed a stopped hook's answer, in its last call or an earlier step, so a
// slow computer never proves a fix; a crash there still does.
test('a run against an older commit does not take a stopped hook as proof', async () => {
  const rows = BROKEN.filter(({ way }) => ['a turn end', 'a step before the last call'].includes(way));
  const [stopped, crashed] = await Promise.all(ENDS.map(({ how }) => runBroken(rows, how, ['--against', 'HEAD'])));
  assert.equal(stopped.code, 1, stopped.text);
  for (const { id } of rows) assert.match(stopped.text, new RegExp(`^NOT PROVED ${id.replaceAll('.', '\\.')} on claude: at HEAD it only misses the answer of a hook stopped at its timeout`, 'm'));
  assert.equal(crashed.code, 0, crashed.text);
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
