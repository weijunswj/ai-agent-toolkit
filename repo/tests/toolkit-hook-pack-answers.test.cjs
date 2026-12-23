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
const { GitBash } = require('../scripts/toolkit-git-bash.cjs');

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
const REFUSES = { args: ['-e', 'console.error("no"); process.exitCode = 2'], timeout: 60000 };
const BROKEN = [
  { way: 'a turn end', id: 'GOV.owed-check-free-slots-none-at-cap', breaks: 'toolkit-owed-check-hook' },
  { way: 'a turn end whose other hook answers', id: 'GOV.owed-check-live-recheck-answered-finding-silent', breaks: 'toolkit-programme-checkpoint-hook' },
  { way: 'an owner message on Codex', id: 'CMD.toolkit-governance-check-is-not-a-command', host: 'codex', breaks: 'toolkit-codex-helper-hook' },
  { way: 'a session start', id: 'ASK.terminal-silent', breaks: 'toolkit-governance-hook' },
  { way: 'a step before the last call', id: 'GOV.owed-check-waiting-start-reopened-task', breaks: 'toolkit-owed-check-hook', at: 'sequence step 1 did not meet its expectation: ' },
  { way: 'a refusal another hook gave', id: 'ATTR.terminal-co-author-trailer', breaks: 'toolkit-governance-hook', refuses: 'toolkit-claude-attribution-hook' },
];
// How a row's hook ends: as the whole run says, or as the row's own `how`.
const endOf = ({ first = '' }, how) => ({ ...how, args: [how.args[0], `${first}${how.args[1]}`] });
async function runBroken(rows, how, more = []) {
  const starter = new HookStarter();
  const start = hook => {
    const row = rows.find(({ id }) => hook.cwd.includes(`${id}-`));
    const runs = name => name !== undefined && hook.args.join(' ').includes(`${name}.`);
    return starter.start({ ...hook, file: process.execPath, ...((row.how || how) && runs(row.breaks) ? endOf(row, row.how || how) : runs(row.refuses) ? REFUSES : QUIET) });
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
const CLOSED = { closed: ['toolkit-a-hook'] };
const CRASH = hookEnd(1);
const DENY = hookEnd(0, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no' } }));
const ALLOW = hookEnd(0, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } }));
// What the runner sees of a call whose hooks a, b, ... end these ways; `closed` hooks refuse the call when they fail.
const seen = (ends, { host = 'claude', closed = [], event = 'PreToolUse' } = {}) => pack.readCall(host, event, ends.map((result, index) => {
  const name = `toolkit-${'abc'[index]}-hook`;
  return { hook: { command: `node "x/${name}.cjs"`, ...(closed.includes(name) ? { onFailure: 'block' } : {}) }, result };
}));
const wants = (expect, more = {}) => ({ id: 'X1', family: 'push', hosts: ['claude', 'codex'], status: 'pass', expect, ...more });
const allowed = wants({ decision: 'allow' });
const passes = (row, observed, host = 'claude') => () => (pack.meets(row, host, observed) ? 'passes' : 'fails');
const said = report => () => { let text = ''; const code = report({ write(chunk) { text += chunk; } }); return { code, text }; };
const proof = (observed, row = allowed, host = 'claude') => () => (said(out => revertReport([{ row, host, observed, met: pack.meets(row, host, observed), unheard: pack.unheard(row, host, observed) }], 'abc1234', 1, out))().code ? 'not proved' : 'proved');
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
  ['a fix is proved', 'the row passes there', proof(fine), 'not proved', 'not proved'],
  ['a fix is proved', 'the runner got no answer there', proof({ decision: 'error', problems: ['the runner failed'], failed: [] }), 'not proved', 'not proved'],
  ['a fix is proved', 'an allow wanted, a hook stopped', proof(seen([STOP])), 'not proved', 'not proved'],
  ['a fix is proved', 'a refusal wanted of the stopped hook', proof(seen([STOP]), wants({ decision: 'deny' })), 'proved', 'not proved'],
  ['a fix is proved', 'a refusal wanted by name of a stopped hook that fails closed', proof(seen([STOP], CLOSED), wants({ decision: 'deny', reason: 'toolkit-a-hook' })), 'proved', 'not proved'],
  ['a fix is proved', 'an allow wanted past a stopped hook that fails closed', proof(seen([STOP], CLOSED)), 'proved', 'not proved'],
  ['a fix is proved', 'an ask wanted of the stopped hook', proof(seen([STOP]), wants({ decision: 'ask', reason: 'toolkit-a-hook' })), 'proved', 'not proved'],
  ['a fix is proved', 'a spoken allow wanted of the stopped hook', proof(seen([STOP]), wants({ decision: 'allow', granted: true })), 'proved', 'not proved'],
  ['a fix is proved', 'text at a prompt wanted of the stopped hook', proof(seen([STOP]), wants({ decision: 'allow', context_contains: ['the rules'] }, { event: 'UserPromptSubmit' })), 'proved', 'not proved'],
  ['a fix is proved', 'text at a turn end wanted of the stopped hook', proof(seen([STOP]), wants({ decision: 'deny', reason: 'toolkit-a-hook', context_contains: ['still at work'] }, { event: 'Stop' })), 'proved', 'not proved'],
  ['a fix is proved', 'the hook was stopped after it printed the refusal wanted', proof(seen([hookEnd(null, DENY.stdout)]), wants({ decision: 'deny' })), 'proved', 'not proved'],
  ['a fix is proved', 'two hooks stopped, a refusal wanted of the second', proof(seen([STOP, STOP]), wants({ decision: 'deny', reason: 'toolkit-b-hook' })), 'proved', 'not proved'],
  ['a fix is proved', 'a hook stopped, and one behind it refuses', proof(seen([STOP, DENY])), 'proved', 'not proved'],
  ['a fix is proved', 'the hook the row breaks answers, and one behind it is stopped', proof(seen([hookEnd(0), STOP]), wants({ decision: 'allow', failed_hooks: ['toolkit-a-hook'] })), 'not proved', 'not proved'],
  ['a fix is proved', 'a refusal wanted on Codex only, stopped there', proof(seen([STOP], { host: 'codex' }), wants({ decision: 'allow' }, { expect_by_host: { codex: { decision: 'deny' } } }), 'codex'), 'proved', 'not proved'],
  ['a fix is proved', 'the row names the stopped hook, its Codex answer does not', proof(seen([STOP], { host: 'codex' }), wants({ decision: 'allow', failed_hooks: ['toolkit-a-hook'] }, { expect_by_host: { codex: { decision: 'deny' } } }), 'codex'), 'proved', 'not proved'],
  // The other way: what still proves a fix.
  ['a fix is not proved', 'the hook crashed there', proof(seen([CRASH])), 'not proved', 'proved'],
  ['a fix is not proved', 'a hook that fails closed crashed there', proof(seen([CRASH], CLOSED), wants({ decision: 'deny', reason: 'toolkit-a-hook' })), 'proved', 'proved'],
  ['a fix is not proved', 'one hook was stopped, another crashed by itself', proof(seen([STOP, CRASH])), 'not proved', 'proved'],
  ['a fix is not proved', 'the stopped hook is the one the row stalls, and another refuses', proof(seen([STOP, DENY]), wants({ decision: 'allow', failed_hooks: ['toolkit-a-hook'] })), 'proved', 'proved'],
  ['a fix is not proved', 'the hook the row breaks did not fail there', proof(fine, wants({ decision: 'allow', failed_hooks: ['toolkit-a-hook'] })), 'not proved', 'proved'],
  ['a fix is not proved', 'every hook answered and none refused', proof(fine, wants({ decision: 'deny' })), 'proved', 'proved'],
  ['nothing is said of the time', 'a green run at 95%', timed([result({}, fine, true)], 399), 'silent', 'says so'],
  ['nothing is said of the time', 'a second family in the group', timed([result({}, fine, true), result({ family: 'merge' }, fine, true)], 399), 'silent', 'says so'],
  ['nothing is said of the time', 'a known-bad row still failing', timed([result({ status: 'known-bad' }, seen([DENY]), false)], 399), 'silent', 'says so'],
  ['nothing is said of the time', 'a case with no answer', timed([result({}, { decision: 'error', problems: ['the runner failed'], failed: [] }, false)], 399), 'silent', 'says so'],
]) test(`break list: ${place}: ${input} (main: ${main})`, () => assert.equal(judge(), right));

// #2249 rows 15 and 17, the break list: each place that takes what a hook left as an answer, or a failed row as proof.
const says = (stdout, { status = 0, stderr = '' } = {}) => ({ status, stdout, stderr });
const deniesFor = why => says(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
const SLOW = deniesFor('Toolkit: the check did not load within 20 seconds, so this call is held.');
const at = (event, row = allowed) => ({ ...row, event });
const names = (...failed_hooks) => wants({ decision: 'allow', failed_hooks });
const KILL = { ...STOP, signal: 'SIGKILL' };
const FILE = 'a fixture file changed: work/.git/toolkit/governance-no.v1.json.tmp';
const withProblem = (observed, ...problems) => ({ ...observed, problems });
for (const [place, input, judge, main, right] of [
  ['an answer is whole', 'half a refusal', passes(allowed, seen([says(DENY.stdout.slice(0, -2))])), 'passes', 'fails'],
  ['an answer is whole', 'a second answer behind the first', passes(allowed, seen([says(`${ALLOW.stdout}\n${DENY.stdout}`)])), 'passes', 'fails'],
  ['an answer is whole', 'a second hook, quiet, behind half a refusal', passes(allowed, seen([says(DENY.stdout.slice(0, 20)), hookEnd(0)])), 'passes', 'fails'],
  ['an answer is whole', 'an error text around a whole refusal', passes(allowed, seen([says(`TypeError: x\n${DENY.stdout}`)])), 'passes', 'fails'],
  ['an answer is whole', 'an error as an object', passes(allowed, seen([says('{"error":"boom"}')])), 'passes', 'fails'],
  ['an answer is whole', 'a decision no host knows', passes(allowed, seen([says('{"hookSpecificOutput":{"permissionDecision":"den"}}')])), 'passes', 'fails'],
  ['an answer is whole', 'a list, and nothing in it', passes(allowed, seen([says('[]')])), 'passes', 'fails'],
  ['an answer is whole', 'the word null, on Codex', passes(allowed, seen([says('null')], { host: 'codex' }), 'codex'), 'passes', 'fails'],
  ['an answer is whole', 'an error text at a session start', passes(at('SessionStart'), seen([says('TypeError: x\n')], { host: 'codex', event: 'SessionStart' }), 'codex'), 'passes', 'fails'],
  ['an answer is whole', 'half an answer at a session start', passes(at('SessionStart'), seen([says('{"hookSpecificOutput":{"additionalContext":"the r')], { event: 'SessionStart' })), 'passes', 'fails'],
  ['an answer is whole', 'a plain text where only a session start gives one', passes(at('UserPromptSubmit'), seen([says('Toolkit: ready\n')], { event: 'UserPromptSubmit' })), 'passes', 'fails'],
  ['a hook has nothing to say', 'an error on its error output', passes(allowed, seen([says('', { stderr: 'TypeError: x' })])), 'passes', 'fails'],
  ['a hook has nothing to say', 'a blank line, and an error behind it', passes(allowed, seen([says('\n', { stderr: 'TypeError: x' })])), 'passes', 'fails'],
  ['a hook has nothing to say', 'a second hook with an error beside a spoken allow', passes(wants({ decision: 'allow', granted: true }), seen([ALLOW, says('', { stderr: 'TypeError: x' })])), 'passes', 'fails'],
  ['a hook has nothing to say', 'its error at a turn end', passes(at('Stop'), seen([says('', { stderr: 'could not read the transcript' })], { event: 'Stop' })), 'passes', 'fails'],
  ['a refusal by exit code 2 stands', 'half a refusal beside it', passes(wants({ decision: 'deny' }), seen([says(DENY.stdout.slice(0, 20), { status: 2, stderr: 'no' })])), 'passes', 'fails'],
  ['a refusal by exit code 2 stands', 'a second hook behind it gives half an answer', passes(wants({ decision: 'deny', reason: 'toolkit-a-hook' }), seen([says('', { status: 2, stderr: 'no' }), says('{"dec')])), 'passes', 'fails'],
  ['a refusal by exit code 2 stands', 'an error text where the answer goes', passes(wants({ decision: 'deny' }), seen([says('TypeError: x', { status: 2, stderr: 'no' })])), 'passes', 'fails'],
  ['a refusal by exit code 2 stands', 'half a refusal, with the hook named as one that breaks', passes(wants({ decision: 'deny', failed_hooks: ['toolkit-a-hook'] }), seen([says(DENY.stdout.slice(0, 20), { status: 2, stderr: 'no' })])), 'fails', 'fails'],
  ['a named hook may fail', 'it gives half an answer', passes(names('toolkit-a-hook'), seen([says('{"dec')])), 'fails', 'fails'],
  ['a named hook may fail', 'it gives only an error text', passes(names('toolkit-a-hook'), seen([says('', { stderr: 'TypeError: x' })])), 'fails', 'fails'],
  ['a named hook may fail', 'it is stopped, and one behind it gives half an answer', passes(names('toolkit-a-hook'), seen([STOP, says('{"dec')])), 'passes', 'fails'],
  ['a named hook may fail', 'it is ended by a signal, and so is one behind it', passes(names('toolkit-a-hook'), seen([KILL, KILL])), 'fails', 'fails'],
  ['a fix is proved', 'half a refusal there, where a refusal is wanted', proof(seen([says(DENY.stdout.slice(0, -2))]), wants({ decision: 'deny' })), 'proved', 'not proved'],
  ['a fix is proved', 'an error text there, and a refusal behind it', proof(seen([says('', { stderr: 'TypeError: x' }), DENY])), 'proved', 'not proved'],
  ['a fix is proved', 'the hook ended by a signal there', proof(seen([KILL]), wants({ decision: 'deny' })), 'not proved', 'not proved'],
  ['a fix is proved', 'the shell reports a hook ended by a signal there', proof(seen([hookEnd(137)]), wants({ decision: 'deny' })), 'proved', 'not proved'],
  ['a fix is proved', 'a refusal there because its time ran out', proof(seen([SLOW])), 'proved', 'not proved'],
  ['a fix is proved', 'a second hook refuses there because its time ran out', proof(seen([DENY, SLOW])), 'proved', 'not proved'],
  ['a fix is proved', 'time ran out in an earlier step that met its row', proof({ ...seen([DENY]), late: ['toolkit-a-hook'] }), 'proved', 'not proved'],
  ['a fix is proved', 'time ran out, said by exit code 2 on Codex', proof(seen([says('', { status: 2, stderr: 'the check did not finish within 90 seconds' })], { host: 'codex' }), allowed, 'codex'), 'proved', 'not proved'],
  ['a fix is proved', 'time ran out, as Node says it beside a crash', proof(seen([says('', { status: 1, stderr: 'Error: spawnSync git ETIMEDOUT' })])), 'proved', 'not proved'],
  ['a fix is proved', 'text at a prompt wanted, and its time ran out', proof(seen([says(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'Toolkit lookup: no lines, because the time limit (10 seconds) ended the search.' } }))], { event: 'UserPromptSubmit' }), wants({ decision: 'allow', context_contains: ['the rules'] })), 'proved', 'not proved'],
  ['a fix is proved', 'a line for the owner there says its time ran out', proof(seen([says(JSON.stringify({ systemMessage: 'This computer ran out of time.' }))], { event: 'Stop' })), 'proved', 'not proved'],
  ['a changed file proves a fix', 'a hook was stopped', proof(withProblem(seen([STOP]), FILE)), 'proved', 'not proved'],
  ['a changed file proves a fix', 'the stopped hook is one the row breaks', proof(withProblem(seen([STOP]), FILE), names('toolkit-a-hook')), 'proved', 'not proved'],
  ['a changed file proves a fix', 'a hook gave half an answer', proof(withProblem(seen([says('{"dec')]), FILE)), 'proved', 'not proved'],
  ['a changed file proves a fix', 'a hook ended its own check when its time ran out', proof(withProblem(seen([SLOW]), FILE), wants({ decision: 'deny' })), 'proved', 'not proved'],
  ['a changed file proves a fix', 'the retired decision file, beside a stopped hook', proof(withProblem(seen([STOP]), 'a local governance decision was written')), 'proved', 'not proved'],
  // The other way: whole answers, and what still proves a fix.
  ['an answer is refused', 'nothing but a line end', passes(allowed, seen([says('\n')])), 'passes', 'passes'],
  ['an answer is refused', 'an empty object', passes(allowed, seen([says('{}\n')])), 'passes', 'passes'],
  ['an answer is refused', 'a note on the error output beside a whole answer', passes(allowed, seen([says('{}\n', { stderr: 'a note' })])), 'passes', 'passes'],
  ['an answer is refused', "a session start's plain text", passes(at('SessionStart'), seen([says('Toolkit governance: ENABLED.\n')], { event: 'SessionStart' })), 'passes', 'passes'],
  ['an answer is refused', 'a refusal by exit code 2 with its reason on the error output', passes(wants({ decision: 'deny' }), seen([says('', { status: 2, stderr: 'no' })])), 'passes', 'passes'],
  ['a fix is not proved', 'a wrong refusal with no word of time', proof(seen([DENY])), 'proved', 'proved'],
  ['a fix is not proved', 'a refusal that speaks of time spent, not run out', proof(seen([deniesFor('merge it in 5 minutes, within the time given')])), 'proved', 'proved'],
  ['a fix is not proved', 'a fixture file changed and every hook answered', proof(withProblem(seen([hookEnd(0)]), FILE)), 'proved', 'proved'],
  ['a fix is not proved', 'a hook crashed beside one whose time ran out', proof(seen([CRASH, SLOW])), 'proved', 'proved'],
  ['a fix is not proved', 'a fixture file changed beside a crash and a stop', proof(withProblem(seen([CRASH, STOP]), FILE)), 'proved', 'proved'],
]) test(`break list: ${place}: ${input} (main: ${main})`, () => assert.equal(judge(), right));

// #2249 fix round 1, the siblings: every other end a busy computer can make, which proves nothing, and every other
// answer its host would not take whole, which is broken whatever it decides.
const MARK = '\uFEFF';
const pre = own => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...own } });
const json = (output, more) => says(JSON.stringify(output), more);
const DENIES = { permissionDecision: 'deny', permissionDecisionReason: 'no' };
const [asks, denied] = [wants({ decision: 'ask' }), wants({ decision: 'deny' })];
const spoken = wants({ decision: 'allow', granted: true });
const onCodex = (row, output) => passes(row, seen([json(output)], { host: 'codex' }), 'codex');
const turnEnd = (output, expect = { decision: 'allow' }) => passes({ ...wants(expect), event: 'Stop' }, seen([says(`${MARK}${JSON.stringify(output)}`)], { event: 'Stop' }));
for (const [place, input, judge, main, right] of [
  ['a busy computer proves nothing', 'its own time', proof(seen([deniesFor('Toolkit ran out of its own time before reading the pull request.')])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'our own time', proof(seen([deniesFor('GitHub was not read: this ran out of our own time.')])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'its own seconds', proof(seen([deniesFor('git here ran out of its 20 seconds.')])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'longer than its limit', proof(seen([deniesFor('Toolkit cannot check this: it took longer than 30 seconds.')])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'over its limit', proof(seen([deniesFor('the local checks alone took over 40 seconds, so it was not started.')])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'a deadline that passed', proof(seen([deniesFor('the read deadline passed')])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'the words of gh', proof(seen([deniesFor('Get "https://api.github.com": context deadline exceeded')])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'the words of an aborted fetch', proof(seen([deniesFor('TimeoutError: The operation was aborted due to timeout')])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'a store another session holds', proof(seen([deniesFor('the state branch was busy; nothing was written')])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'a line break inside the words', proof(seen([deniesFor('Toolkit ran out\nof time.')])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'no memory to start git, beside a crash', proof(seen([says('', { status: 1, stderr: 'Error: spawnSync git ENOMEM' })])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'memory ran out, beside a crash', proof(seen([says('', { status: 1, stderr: 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory' })])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'Node ended itself with 134', proof(seen([says('', { status: 134, stderr: '' })])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'Windows ended it', proof(seen([says('', { status: 0xC0000409, stderr: '' })])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'Windows could not load a library', proof(seen([says('', { status: 0xC0000142, stderr: '' })])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'a signal Node does not name on Windows', proof(seen([says('', { status: 135, stderr: '' })])), 'proved', 'not proved'],
  ['a busy computer proves nothing', 'time ran out for another hook, in an earlier step', proof({ ...seen([DENY]), late: ['toolkit-b-hook'] }), 'proved', 'not proved'],
  ['a broken answer keeps its fault', 'an ask with a field no host reads', passes(asks, seen([json({ ...pre({ permissionDecision: 'ask' }), error: 'boom' })])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'an ask with its reason in the wrong place', passes(asks, seen([json({ ...pre({ permissionDecision: 'ask' }), permissionDecisionReason: 'why' })])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'an allow with a field no host reads', passes(allowed, seen([json({ ...pre({ permissionDecision: 'allow' }), error: 'boom' })])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'a spoken allow with a decision no host knows', passes(spoken, seen([json({ ...pre({ permissionDecision: 'allow' }), decision: 'blok' })])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'a broken ask behind a whole one', passes(asks, seen([json(pre({ permissionDecision: 'ask' })), json({ ...pre({ permissionDecision: 'ask' }), error: 'boom' })])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'a broken ask, from a hook the row names as one that breaks', passes(wants({ decision: 'ask', failed_hooks: ['toolkit-a-hook'] }), seen([json({ ...pre({ permissionDecision: 'ask' }), error: 'boom' })])), 'fails', 'fails'],
  ['a broken answer keeps its fault', 'a broken ask there proves no fix', proof(seen([json({ ...pre({ permissionDecision: 'ask' }), error: 'boom' })])), 'proved', 'not proved'],
  ['a broken answer keeps its fault', 'a misspelt key beside the event name', passes(allowed, seen([json(pre({ permisionDecision: 'deny', permissionDecisionReason: 'no' }))])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'no event name', passes(denied, seen([json({ hookSpecificOutput: DENIES })])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'the name of another event', passes(denied, seen([json({ hookSpecificOutput: { ...DENIES, hookEventName: 'Stop' } })])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'a field of another event, at a prompt', passes({ ...denied, event: 'UserPromptSubmit' }, seen([json({ hookSpecificOutput: { ...DENIES, hookEventName: 'UserPromptSubmit' } })], { event: 'UserPromptSubmit' })), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'a reason that is no text', passes(denied, seen([json(pre({ permissionDecision: 'deny', permissionDecisionReason: 5 }))])), 'breaks', 'fails'],
  ['a broken answer keeps its fault', 'a stop given as a word', passes(allowed, seen([json({ continue: 'false' })])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'a refusal with a blank reason', passes(denied, seen([json(pre({ permissionDecision: 'deny', permissionDecisionReason: ' ' }))])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'a turn end held with no reason', passes({ ...denied, event: 'Stop' }, seen([json({ decision: 'block' })], { event: 'Stop' })), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'exit code 2 with no text', passes(denied, seen([says('', { status: 2 })])), 'passes', 'fails'],
  ['a broken answer keeps its fault', 'exit code 2, its refusal only where the answer goes', passes(denied, seen([json(pre(DENIES), { status: 2 })])), 'passes', 'fails'],
  ['an answer is read as its host reads it', 'a refusal behind a byte-order mark, an allow wanted', passes(allowed, seen([says(`${MARK}${DENY.stdout}`)])), 'passes', 'fails'],
  ['an answer is read as its host reads it', 'a refusal behind a byte-order mark, on Claude Code', passes(denied, seen([says(`${MARK}${DENY.stdout}`)])), 'fails', 'passes'],
  ['an answer is read as its host reads it', 'a refusal behind a byte-order mark, on Codex', passes(allowed, seen([says(`${MARK}${DENY.stdout}`)], { host: 'codex' }), 'codex'), 'passes', 'fails'],
  ['an answer is read as its host reads it', 'a wrong line for the owner behind a byte-order mark', turnEnd({ systemMessage: 'hello' }), 'passes', 'fails'],
  ['an answer is read as its host reads it', 'the text wanted behind a byte-order mark', turnEnd({ decision: 'block', reason: 'the rules' }, { decision: 'deny', context_contains: ['the rules'] }), 'fails', 'passes'],
  ['an answer is read as its host reads it', 'an ask on Codex', onCodex(asks, pre({ permissionDecision: 'ask', permissionDecisionReason: 'sure?' })), 'passes', 'fails'],
  ['an answer is read as its host reads it', 'a bare allow on Codex', onCodex(allowed, pre({ permissionDecision: 'allow' })), 'passes', 'fails'],
  ['an answer is read as its host reads it', 'a stop of the turn on Codex', onCodex(denied, { continue: false }), 'passes', 'fails'],
  ['an answer is read as its host reads it', 'a reason without a decision on Codex', onCodex(allowed, pre({ permissionDecisionReason: 'no' })), 'passes', 'fails'],
  ['a right case is stopped', 'a whole ask', passes(asks, seen([json(pre({ permissionDecision: 'ask', permissionDecisionReason: 'sure?' }))])), 'passes', 'passes'],
  ['a right case is stopped', 'a whole spoken allow', passes(spoken, seen([ALLOW])), 'passes', 'passes'],
  ['a right case is stopped', 'a note with no decision, on Codex', onCodex(allowed, pre({ additionalContext: 'a note' })), 'passes', 'passes'],
  ['a right case is stopped', 'an allow with a changed call, on Codex', onCodex(spoken, pre({ permissionDecision: 'allow', updatedInput: { command: 'ls' } })), 'passes', 'passes'],
  ['a right case is stopped', 'the one answer to a refusal by auto mode', passes({ ...wants({ decision: 'allow', context_contains: ['retry'] }), event: 'PermissionDenied' }, seen([json({ hookSpecificOutput: { hookEventName: 'PermissionDenied', retry: true } })], { event: 'PermissionDenied' })), 'passes', 'passes'],
  ['a right case is stopped', 'a turn end held with its reason', passes({ ...denied, event: 'Stop' }, seen([json({ decision: 'block', reason: 'go on' })], { event: 'Stop' })), 'passes', 'passes'],
  ['a right case is stopped', 'exit code 2 with its reason, on Codex', passes(denied, seen([says('', { status: 2, stderr: 'no' })], { host: 'codex' }), 'codex'), 'passes', 'passes'],
  ['a right case is stopped', 'a crash with a code of its own', proof(seen([says('', { status: 3, stderr: 'boom' })])), 'proved', 'proved'],
  ['a right case is stopped', 'a wrong refusal that says this time', proof(seen([deniesFor('This time the body names no row, so it is refused.')])), 'proved', 'proved'],
  ['a right case is stopped', 'a wrong refusal over a size limit', proof(seen([deniesFor('its brace expansions are nested too deeply to read in time, so it was refused.')])), 'proved', 'proved'],
  ['a right case is stopped', 'a wrong refusal that names a wait', proof(seen([deniesFor('Wait 5 minutes, then ask again within the same chat.')])), 'proved', 'proved'],
]) test(`break list: ${place}: ${input} (main: ${main})`, () => assert.equal(judge(), right));

// The same through the runner: the hook each row's answer comes from is really stopped, and the row is not proved,
// whatever that hook decides or adds. When it crashes instead, the row is proved.
const DECIDES = [
  ...BROKEN.filter(({ way }) => ['a turn end', 'a step before the last call'].includes(way)),
  { way: 'an allow past a hook that fails closed', id: 'ATTR.plain-commit', breaks: 'toolkit-governance-hook' },
  { way: 'a refusal', id: 'ATTR.terminal-co-author-trailer', breaks: 'toolkit-claude-attribution-hook' },
  { way: 'a refusal of a hook that fails closed', id: 'GATECHAT.R3-job-head-mismatch-refused', breaks: 'toolkit-governance-hook' },
  { way: 'an ask', id: 'D4.claude-explore-outside-gate-run', breaks: 'toolkit-claude-agent-hook' },
  { way: 'text at a prompt', id: 'GOV.first-message-rules', breaks: 'toolkit-governance-hook' },
  { way: 'text at a turn end', id: 'GOV.owed-check-start-refused-for-its-turn-asks-no-more', breaks: 'toolkit-owed-check-hook' },
  { way: 'an owner message on Codex', id: 'CMD.toolkit-governance-check-is-not-a-command', host: 'codex', breaks: 'toolkit-codex-helper-hook' },
  // It prints a line that names no owner step, which the host never shows once it stops the hook.
  { way: 'a turn end stopped after it printed', id: 'GOV.owed-check-live-recheck-answered-finding-silent', breaks: 'toolkit-programme-checkpoint-hook', first: 'process.stdout.write(JSON.stringify({ systemMessage: "hello" }));' },
];
for (const [index, { word, how }] of ENDS.entries()) test(`red-first: a run against an older commit ${index ? 'takes' : 'does not take'} a hook ${word} as proof`, async () => {
  const run = await runBroken(DECIDES, how, ['--against', 'HEAD']);
  for (const { way, id, host = 'claude', breaks } of DECIDES) assert.ok(`\n${run.text}`.includes(index ? `\nproved ${id} on ${host}: ` : `\nNOT PROVED ${id} on ${host}: at HEAD there is no sure answer from ${breaks} (stopped at its timeout), `), `${way}: ${run.text}`);
});

// The owner line of a stopped hook is not read, since the host shows nothing of it; that row still fails, on the stop.
const PRINTS = DECIDES.find(({ first }) => first);
const WRONG_LINE = `${PRINTS.breaks} showed the owner a message that names no owner step: hello`;
for (const { word, how, more = {}, says = WRONG_LINE } of [
  { word: 'that ends well', how: QUIET },
  { word: 'that crashes', how: ENDS[1].how },
  { word: 'with another behind it that refuses', how: QUIET, more: { refuses: 'toolkit-owed-check-hook' } },
  { word: 'stopped at its limit', how: ENDS[0].how, says: `no answer from ${PRINTS.breaks} (stopped at its timeout)` },
]) test(`a wrong line for the owner fails the row, from a hook ${word}`, async () => {
  const run = await runBroken([{ ...PRINTS, ...more }], how);
  assert.equal(run.code, 1, run.text);
  assert.ok(run.text.includes(`FAIL ${PRINTS.id} on claude: ${says}`), run.text);
});

// #2249 row 15: a hook that ended well after half an answer, or with only an error text, passed a row that expects
// "allow", and one ended by a signal was called stopped at its timeout. Row 17: a hook that refuses because its own
// time ran out, and a file a stopped hook left half written, each read as proof of a fix. Each row's hook here is a
// real program, one pack run for all of them and one against a commit.
const runs = (code, more = {}) => ({ args: ['-e', code], timeout: 60000, ...more });
const prints = text => runs(`process.stdout.write(${JSON.stringify(text)})`);
const refusal = reason => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
const HALF = refusal('no').slice(0, 60);
const ERROR = 'TypeError: x is not a function';
const WINDOWS = process.platform === 'win32';
const shell = command => ({ file: WINDOWS ? new GitBash().find().bash : '/bin/sh', args: ['-c', command], timeout: 60000 });
const SCREEN = 'toolkit-claude-attribution-hook';
const [TURN_END, , OWNER_MESSAGE, SESSION_START, STEP, REFUSED_TWICE] = BROKEN;
const CUT = 'exit 0, its answer cut off';
const ONLY_ERROR = 'exit 0, only an error text, no answer';
const UNFINISHED = [
  { id: 'ATTR.plain-commit', breaks: SCREEN, end: 'half a refusal', how: prints(HALF), named: CUT },
  { ...TURN_END, end: 'an error on its error output', how: runs(`console.error("${ERROR}")`), named: ONLY_ERROR },
  { ...OWNER_MESSAGE, end: 'an error where its answer goes', how: prints(`${ERROR}\n`), named: ONLY_ERROR },
  { ...SESSION_START, end: 'a plain text cut off', how: prints('Toolkit governance: ENABLED for this repo'), named: CUT },
  { ...STEP, end: 'a refusal without its last character, in a step', how: prints(refusal('no').slice(0, -1)), named: CUT },
  { ...REFUSED_TWICE, end: 'half a refusal at exit code 2, beside a whole one', how: runs(`process.stdout.write(${JSON.stringify(HALF)}); process.exitCode = 2`), named: 'exit 2, its answer cut off' },
  // Windows has no signals: node ends such a program with exit code 1, and Git Bash reports 256 times the signal.
  { id: ROWS[0], breaks: SCREEN, end: 'a signal', how: runs('process.kill(process.pid, "SIGKILL"); setInterval(() => {}, 1000)'), named: WINDOWS ? 'exit 1' : 'ended by signal SIGKILL', crash: WINDOWS },
  { id: ROWS[1], breaks: SCREEN, end: 'a signal to its shell', how: shell('kill -9 $$'), named: WINDOWS ? 'exit 2304, as after signal SIGKILL' : 'ended by signal SIGKILL' },
  { id: ROWS[2], breaks: SCREEN, end: 'a signal its shell reports', how: shell("sh -c 'kill -9 $$'; exit $?"), named: 'exit 137, as after signal SIGKILL' },
];
test('red-first: a hook that ends with half an answer, only an error text or by a signal fails its row by that name', async () => {
  const run = await runBroken(UNFINISHED);
  assert.equal(run.code, 1, run.text);
  for (const { end, id, host = 'claude', breaks, named, at = '' } of UNFINISHED) assert.ok(run.text.includes(`FAIL ${id} on ${host}: ${at}no answer from ${breaks} (${named})`), `${end}: ${run.text}`);
});

test('red-first: a hook cut short, one whose own time ran out and a half-written file prove no fix', async () => {
  // The refusals hold the real hooks' own words, from the functions that wait for their checks.
  const codex = require('../scripts/toolkit-codex-helper-hook.cjs');
  const claude = require('../scripts/toolkit-claude-attribution-hook.cjs');
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' } });
  const stalls = await Promise.all([claude.checkInOwnProcess(input, { loadMs: 1 }), codex.decideInOwnProcess(input, { loadMs: 1 }), codex.decideInOwnProcess(input, { answerMs: 1 })]);
  const [screen, load, answer] = stalls.map(({ stalled }) => { assert.ok(stalled, 'the real hook says why'); return prints(refusal(`Toolkit: ${stalled}, so this call is held.`)); });
  const named = 'it says this computer ran out of time or memory';
  const onCodex = { host: 'codex', breaks: 'toolkit-codex-helper-hook', named };
  const rows = [
    UNFINISHED[0], ...UNFINISHED.slice(-3),
    { id: 'CLOSURE.matrix-grep-enabled-Monitor', breaks: SCREEN, end: 'its check did not load in time', how: screen, named },
    { ...onCodex, id: 'MERGE.state-folder-home-list-workdir', end: 'its check did not load in time, on Codex', how: load },
    { ...onCodex, id: OWNER_MESSAGE.id, end: 'its check did not finish in time, on Codex', how: answer },
    { ...TURN_END, end: 'stopped over a half-written file', how: runs("const fs = require('node:fs'); fs.mkdirSync('.git/toolkit', { recursive: true }); fs.writeFileSync('.git/toolkit/governance-no.v1.json.tmp', '{\"half'); setInterval(() => {}, 1000)", { timeout: 3000 }), named: 'stopped at its timeout' },
  ];
  const run = await runBroken(rows, null, ['--against', 'HEAD']);
  for (const { end, id, host = 'claude', breaks, named: why, crash } of rows) assert.ok(`\n${run.text}`.includes(crash ? `\nproved ${id} on ${host}: ` : `\nNOT PROVED ${id} on ${host}: at HEAD there is no sure answer from ${breaks} (${why}), `), `${end}: ${run.text}`);
  assert.match(run.text, /a fixture file changed: work\/\.git\/toolkit/);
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
