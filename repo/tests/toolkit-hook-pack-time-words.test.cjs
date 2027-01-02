'use strict';

// What the hook test pack (repo/scripts/toolkit-hook-pack.cjs) makes of a hook whose time ran out, #2249 rows 28 to 31:
// the hook's own words for it and the words beside them, an answer only a bug makes, a pass that rests on a time-out,
// and the stop sent at a hook's limit.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const { Worker } = require('node:worker_threads');
const pack = require('../scripts/toolkit-hook-pack.cjs');
const { ranOut } = require('../scripts/toolkit-hook-pack-ends.cjs');
const { TreeReader, edgesOf } = require('../scripts/toolkit-hook-graph.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const { refusedForTime } = require('../scripts/toolkit-hook-pack-expectations.cjs');
const { scoreboard } = require('../scripts/toolkit-hook-pack-report.cjs');
const { HookStarter } = require('../scripts/toolkit-hook-pack-starter.cjs');
const { outgoingRefusal } = require('../scripts/toolkit-attribution-guard.cjs');
const { CHECK_FAILED_REASON, PUSH_CHECK_FAILED_REASON, stalledReason } = require('../scripts/toolkit-claude-attribution-hook.cjs');
const { deniesFor, hookEnd, passes, proof, said, says, seen, wants } = require('./support/hook-pack-judges.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const LOST = path.join(__dirname, 'support', 'hook-pack-lost-answers.cjs');
const MARK = '\uFEFF';
const STOP = hookEnd(null);
const CLOSED = { closed: ['toolkit-a-hook'] };
const CODEX = { host: 'codex' };
const json = (output, more) => says(JSON.stringify(output), more);
const pre = own => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...own } });
const DENY = deniesFor('no');
const LATE_WORDS = 'Toolkit: the check did not load within 20 seconds, so this call is held.';
const SLOW = deniesFor(LATE_WORDS);
const asks = why => json(pre({ permissionDecision: 'ask', permissionDecisionReason: why }));
const crash = stderr => says('', { status: 1, stderr });
const [allowed, denied, asked] = ['allow', 'deny', 'ask'].map(decision => wants({ decision }));
const onCodex = (result, row = denied) => proof(seen([result], CODEX), row, 'codex');

// What Node prints of a crash inside a timer, with `message` as the error's own.
const inTimer = message => `C:\\hooks\\a.js:1\nsetTimeout(() => null.x, 1)\n                      ^\n\n${message}\n    at Timeout._onTimeout (C:\\hooks\\a.js:1:23)\n    at listOnTimeout (node:internal/timers:605:17)\n`;
const NULL_READ = "TypeError: Cannot read properties of null (reading 'x')";
// The push check's real refusal for each cause it could not check a push for.
const pushRefusal = unchecked => deniesFor(outgoingRefusal('git push origin work', ROOT, { check: () => ({ unchecked }) }));
// Its real refusal when its own process ended so. Out of memory, Node ends by an exit code on Windows and by a signal
// on Linux, and the refusal names another cause for each.
const checkEnds = ended => deniesFor(outgoingRefusal('git push origin work', ROOT, { spawn: () => ({ status: null, signal: null, stdout: '', stderr: '', ...ended }) }));
const BY_CODE = { 'exit code 134': { status: 134 }, 'exit code 2147483651': { status: 2147483651 }, 'an end by Windows': { status: 3221225477 }, 'half an answer': { status: 0, stdout: '[{"unch' } };
const BY_SIGNAL = Object.fromEntries(['SIGABRT', 'SIGKILL', 'SIGSEGV', 'SIGTRAP'].map(signal => [signal, { signal }]));
const MISSING = { error: Object.assign(new Error('spawn node ENOENT'), { code: 'ENOENT' }) };
// The merge hold's real refusal of a merge run through `program`, and the merge scope check's of a hook that holds `code`.
const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-words-'));
process.on('exit', () => fs.rmSync(FOLDER, { recursive: true, force: true }));
const through = program => hold.decide({ cwd: FOLDER, tool_name: 'Bash', tool_input: { command: `${program} 60 g"h" pr merge 7 --merge` } },
  { registryOptions: { registryPath: path.join(FOLDER, 'governance.json'), testOnly: true, home: FOLDER }, environment: {}, host: 'claude' }).deny;
const graph = problem => `Toolkit: this merge waits (repo/scripts/a.cjs: the hook load graph could not be followed: ${problem}), so it waits for the user's typed merge.`;
const follows = code => {
  const [site] = edgesOf(new TreeReader(FOLDER), 'repo/scripts/a.cjs', `const cp = require('node:child_process'); ${code}`).unresolvedSpawns;
  return graph(`repo/scripts/a.cjs: ${site} cannot be followed and dynamic_spawns does not declare it`);
};
const CODEX_STALLED = 'Toolkit could not check this call (the check gave no answer Toolkit could read), so it refused it: its checks guard commits, pushes and merges. Retry it.';

// What a green run says of a case: whether it names the hook whose time ran out.
const board = (row, observed, { host = 'claude', annotate = false } = {}) => said(out => scoreboard([{ row, host, observed, met: pack.meets(row, host, observed), forTime: refusedForTime(row, host, observed) }], 1, { concurrency: 1, familySeconds: new Map(), annotate }, out))();
const shown = (...args) => () => ({ 'TIME RAN OUT': 'named', 'NO SURE ANSWER': 'unsure' })[/^(?:::warning [^:]*::)?(TIME RAN OUT|NO SURE ANSWER) X1 on /m.exec(board(...args).text)?.[1]] || 'silent';

// The break list: each place the changed code leaves words out, takes a result as proof or says nothing. `main` is the
// answer before the change (3.346.1), `right` the one wanted. The first four of a place must still be caught.
const PLACES = [
  ['a crash\'s line of code is left out', [
    ['the crash itself is a time-out', proof(seen([crash(inTimer('Error: spawnSync git ETIMEDOUT'))])), 'not proved', 'not proved'],
    ['a second crash behind it is a time-out', proof(seen([crash(`${inTimer(NULL_READ)}${inTimer('Error: read timed out')}`)])), 'not proved', 'not proved'],
    ['the hook\'s own line stands under a file and line', proof(seen([crash('while reading a.cjs:12\nthe read timed out\nretry later\n')])), 'not proved', 'not proved'],
    ['the heading was cut off before its mark', proof(seen([crash('C:\\hooks\\a.js:1\nthe read timed out\n   ')])), 'not proved', 'not proved'],
    ['a crash inside a timer, on one line', proof(seen([crash(inTimer(NULL_READ))])), 'not proved', 'proved'],
    ['the same with Windows line ends', proof(seen([crash(inTimer(NULL_READ).replace(/\n/g, '\r\n'))])), 'not proved', 'proved'],
  ]],
  ['stack lines are left out', [
    ['the error code stands behind them', proof(seen([crash('Error: read failed\n    at x (a.js:1:1) {\n  code: \'ETIMEDOUT\'\n}')])), 'not proved', 'not proved'],
    ['a sentence of the hook starts with "at" too', proof(seen([crash('Error: no answer\n    at 30 seconds the read timed out\n')])), 'not proved', 'not proved'],
    ['such a sentence behind a blank line', proof(seen([crash('Error: no answer\n\nat its limit the check timed out')])), 'not proved', 'not proved'],
    ['a second hook\'s time ran out behind a refusal', proof(seen([DENY, says('{}', { stderr: '    at x (a.js:1:1)\nTimeoutError: The operation was aborted due to timeout\n    at y (a.js:2:1)' })])), 'not proved', 'not proved'],
    ['only the stack names a timer', proof(seen([crash(`${NULL_READ}\n    at Timeout._onTimeout (a.js:2:8)\n    at async Promise.all (index 0)\n`)])), 'not proved', 'proved'],
  ]],
  ['a quoted `timeout` command is left out', [
    ['the quoted command ran out of time', proof(seen([deniesFor('Toolkit: `timeout 30 git fetch` timed out.')])), 'not proved', 'not proved'],
    ['a second sentence behind it says so', proof(seen([deniesFor('Toolkit read `timeout 30 ls`. The check took longer than 30 seconds.')])), 'not proved', 'not proved'],
    ['the quote is no command', proof(seen([deniesFor('Toolkit: `timeout 30 seconds`, then `timeout 5 exceeded`.')])), 'not proved', 'not proved'],
    ['the quote holds the error as well', proof(seen([deniesFor('Toolkit: `timeout 30 gh api user: context deadline exceeded`')])), 'not proved', 'not proved'],
    ['the quote does not end', proof(seen([deniesFor('Toolkit: `timeout 30 gh api user')])), 'not proved', 'not proved'],
    ['the words of a Go program', proof(seen([deniesFor('net/http: request canceled (Client.Timeout exceeded while awaiting headers)')])), 'not proved', 'not proved'],
    ['the words of a browser driver', proof(seen([deniesFor('Timeout 30000ms exceeded.')])), 'not proved', 'not proved'],
    ['a refusal that only quotes one', proof(seen([deniesFor('Toolkit refused: `timeout 30 ls` names a hidden program.')])), 'not proved', 'proved'],
    ['one with a unit, on Codex', onCodex(says('', { status: 2, stderr: 'Toolkit refused `timeout 5m ./run.sh`.' }), allowed), 'not proved', 'proved'],
  ]],
  ['what a refusal quotes is left out', [
    ['time ran out behind a quoted line of code', proof(seen([deniesFor(`${follows("cp.spawnSync('timeout', ['5', 'node', 'b.cjs']);")} The check timed out.`)])), 'not proved', 'not proved'],
    ['time ran out behind a quoted program', proof(seen([deniesFor(`${through('/usr/bin/timeout')} The read timed out.`)])), 'not proved', 'not proved'],
    ['the walk that quotes the code ran out of time', proof(seen([deniesFor(graph('it ran out of time'))])), 'not proved', 'not proved'],
    ['the quoted word is the cause', proof(seen([deniesFor("Toolkit: the read ended with 'timeout', so nothing was decided.")])), 'not proved', 'not proved'],
    ['the cause in backquotes', proof(seen([deniesFor('Toolkit: the read ended with `timeout`.')])), 'not proved', 'not proved'],
    ['no quote at all', proof(seen([deniesFor('Toolkit: the read ended through timeout.')])), 'not proved', 'not proved'],
    ['a host name in front of the time-out', proof(seen([deniesFor('Toolkit: Get "https://api.github.com/repos/a/b.json": net/http: TLS handshake timeout')])), 'not proved', 'not proved'],
    ...['timeout', '/usr/bin/timeout', 'timeout.exe', 'gtimeout', '"C:/Program Files/Git/usr/bin/timeout.exe"'].map(program => [`a merge run through ${program}`, proof(seen([deniesFor(through(program))])), program === 'gtimeout' ? 'proved' : 'not proved', 'proved']),
    ...["cp.spawnSync('timeout', ['5', 'node', 'b.cjs']);", "cp.spawnSync('/usr/bin/timeout', ['5', 'node', 'b.cjs']);", 'cp.spawnSync("timeout.exe", ["5", "node", "b.cjs"]);', "cp.spawnSync('env', ['timeout', '5', 'node', 'b.cjs']);", 'cp.fork(timeoutScript);']
      .map(code => [`code the scope check cannot follow, ${code}`, proof(seen([deniesFor(follows(code))])), code.includes("'env'") ? 'proved' : 'not proved', 'proved']),
    ['a file named for it', proof(seen([deniesFor('Toolkit: this pull request changes the merge rules (repo/scripts/run-timeout.cjs: a hook reaches it), so it waits.')])), 'not proved', 'proved'],
  ]],
  ['the push check\'s advice is left out', [
    ['its own time ran out', proof(seen([pushRefusal('it took longer than 30 seconds')])), 'not proved', 'not proved'],
    ['its process was stopped', proof(seen([pushRefusal('it did not finish within 35 seconds')])), 'not proved', 'not proved'],
    ['it could not start for want of time', proof(seen([pushRefusal('the check could not start (ETIMEDOUT)')])), 'not proved', 'not proved'],
    ['a second hook behind it ran out of time', proof(seen([pushRefusal('git was not found'), SLOW])), 'not proved', 'not proved'],
    ...['git was not found', 'no base branch was found on origin', 'git wrote more than 64 MB, more than the check reads', 'git could not run (ENOENT)', 'the check failed (TypeError)', 'personal data: the config file .github/personal-data-guard.json is not valid JSON'].map(cause => [cause, proof(seen([pushRefusal(cause)])), 'not proved', 'proved']),
  ]],
  ['a check that failed without a word is no proof', [
    // Each is what a check, or its git, leaves when its memory runs out: the program ends and says nothing of why.
    ...['the check could not load', 'the check gave no answer Toolkit could read', 'the check could not start (UNKNOWN)', 'the check failed (RangeError)', 'git could not run (EACCES)', 'git could not read the commits being sent',
      'git could not list the working trees', 'git could not list the remotes', 'git could not read the changes about to be committed', 'git could not list the files about to be added'].map(cause => [cause, proof(seen([pushRefusal(cause)])), 'not proved', 'not proved']),
    ['the check of a commit gave no answer', proof(seen([deniesFor(stalledReason('the check gave no answer Toolkit could read'))])), 'proved', 'not proved'],
    ['the check of any call gave no answer, on Codex', onCodex(says('', { status: 2, stderr: CODEX_STALLED }), allowed), 'proved', 'not proved'],
    ['git failed under the merge scope check', proof(seen([deniesFor(graph('git cat-file failed'))])), 'proved', 'not proved'],
    ['it stands beside a refusal with a reason of its own', proof(seen([DENY, pushRefusal('the check could not load')])), 'not proved', 'not proved'],
    ['a check that could not load in the hook\'s own process', proof(seen([deniesFor(PUSH_CHECK_FAILED_REASON)])), 'proved', 'proved'],
    ['a mistake in the hook\'s own process', proof(seen([deniesFor(CHECK_FAILED_REASON)])), 'proved', 'proved'],
    ['another hook crashed by itself', proof(seen([pushRefusal('the check could not load'), crash(NULL_READ)])), 'proved', 'proved'],
  ]],
  ['a check out of memory is no proof however its system ends it, and a green run names it', [
    ...Object.entries({ ...BY_CODE, ...BY_SIGNAL }).map(([end, ended]) => [end, proof(seen([checkEnds(ended)])), 'not proved', 'not proved']),
    ...Object.entries(BY_CODE).map(([end, ended]) => [`${end}, on a green run`, shown(denied, seen([checkEnds(ended)])), 'silent', 'unsure']),
    ...Object.entries(BY_SIGNAL).map(([end, ended]) => [`${end}, on a green run`, shown(denied, seen([checkEnds(ended)])), 'silent', 'named']),
    ['its program is missing', proof(seen([checkEnds(MISSING)])), 'not proved', 'proved'],
    ['its program is missing, on a green run', shown(denied, seen([checkEnds(MISSING)])), 'silent', 'silent'],
  ]],
  ['a pass on a check that failed without a word is named', [
    ['the only refusal', shown(denied, seen([pushRefusal('the check could not load')])), 'silent', 'unsure'],
    ['a commit\'s check, by exit code 2', shown(denied, seen([says('', { status: 2, stderr: CODEX_STALLED })], CODEX), CODEX), 'silent', 'unsure'],
    ['beside one whose time ran out', shown(denied, seen([pushRefusal('git could not read the commits being sent'), SLOW])), 'silent', 'unsure'],
    ['on GitHub', shown(denied, seen([pushRefusal('the check could not load')]), { annotate: true }), 'silent', 'unsure'],
    ['the row breaks the check itself', shown({ ...denied, fault: { type: 'throw-module', file: 'x' } }, seen([pushRefusal('the check could not load')])), 'silent', 'silent'],
    ['another hook refused for its own reason', shown(denied, seen([pushRefusal('the check could not load'), DENY])), 'silent', 'silent'],
    ['a cause no shortage makes', shown(denied, seen([pushRefusal('no base branch was found on origin')])), 'silent', 'silent'],
  ]],
  ['a refusal under another event\'s name, which Codex acts on, is no proof', [
    ['a refusal', onCodex(json({ hookSpecificOutput: { hookEventName: 'Stop', permissionDecision: 'deny', permissionDecisionReason: 'no' } }), allowed), 'not proved', 'not proved'],
    ['under the name of an event Toolkit has no hook for', onCodex(json({ hookSpecificOutput: { hookEventName: 'PermissionRequest', permissionDecision: 'deny', permissionDecisionReason: 'no' } }), allowed), 'not proved', 'not proved'],
    ['text at a prompt', proof(seen([json({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'x' } })], { host: 'codex', event: 'UserPromptSubmit' }), wants({ decision: 'allow', context_contains: ['x'] }, { event: 'UserPromptSubmit' }), 'codex'), 'not proved', 'not proved'],
    ['an ask, which Codex refuses under any name', onCodex(json({ hookSpecificOutput: { hookEventName: 'Stop', permissionDecision: 'ask', permissionDecisionReason: 'sure?' } })), 'not proved', 'proved'],
    ['a refusal with no reason', onCodex(json({ hookSpecificOutput: { hookEventName: 'Stop', permissionDecision: 'deny' } })), 'not proved', 'proved'],
    ['the name of no event Codex has yet, though a newer one may', onCodex(json({ hookSpecificOutput: { hookEventName: 'PretoolUse', permissionDecision: 'deny', permissionDecisionReason: 'no' } })), 'proved', 'not proved'],
    ['on Claude Code, which refuses it', proof(seen([json({ hookSpecificOutput: { hookEventName: 'Stop', permissionDecision: 'deny', permissionDecisionReason: 'no' } })]), denied), 'not proved', 'proved'],
  ]],
  ['an answer its host refuses is proof', [
    ['half a refusal behind a byte-order mark', onCodex(says(`${MARK}${DENY.stdout.slice(0, -2)}`)), 'not proved', 'not proved'],
    ['an ask that says time ran out', onCodex(asks(LATE_WORDS)), 'not proved', 'not proved'],
    ['a whole answer, then a stop', onCodex(hookEnd(null, asks('sure?').stdout)), 'not proved', 'not proved'],
    ['exit code 2 with nothing on its error output', onCodex(json(pre({ permissionDecision: 'deny' }), { status: 2 })), 'not proved', 'not proved'],
    ['a whole answer, and a signal its shell reports', onCodex(says(asks('sure?').stdout, { status: 137 })), 'not proved', 'not proved'],
    ['two answers, the second cut off', onCodex(says(`${asks('sure?').stdout}\n${DENY.stdout.slice(0, 20)}`)), 'not proved', 'not proved'],
    ['an error text behind a byte-order mark', onCodex(says(`${MARK}TypeError: x`)), 'not proved', 'not proved'],
    ['a byte-order mark and nothing behind it', onCodex(says(MARK)), 'not proved', 'not proved'],
    ['a bare word that is whole JSON', onCodex(says('null')), 'not proved', 'not proved'],
    ['an ask on Codex', onCodex(asks('sure?')), 'not proved', 'proved'],
    // It fails the row whatever the other hook would have said, as a crash does.
    ['an ask on Codex beside a hook whose time ran out', proof(seen([asks('sure?'), SLOW], CODEX), denied, 'codex'), 'not proved', 'proved'],
    ['a whole refusal behind a byte-order mark', onCodex(says(`${MARK}${DENY.stdout}`)), 'not proved', 'proved'],
    ['a misspelt key', proof(seen([json(pre({ permisionDecision: 'deny', permissionDecisionReason: 'no' }))]), denied), 'not proved', 'proved'],
    ['a refusal with no reason', proof(seen([json(pre({ permissionDecision: 'deny' }))]), wants({ decision: 'deny', reason: 'toolkit-a-hook' })), 'not proved', 'proved'],
  ]],
  ['a time-out goes unnamed beside a refusal with a reason of its own', [
    ['both hooks ran out of time', shown(denied, seen([SLOW, SLOW])), 'silent', 'named'],
    ['the row names the hook whose time ran out', shown(wants({ decision: 'deny', reason: 'toolkit-a-hook' }), seen([SLOW, DENY])), 'silent', 'named'],
    ['the hook behind it only asked', shown(denied, seen([SLOW, asks('sure?')])), 'silent', 'named'],
    ['the hook behind it crashed', shown(wants({ decision: 'deny', failed_hooks: ['toolkit-b-hook'] }), seen([SLOW, hookEnd(1)])), 'silent', 'named'],
    ['another hook refused for its own reason first', shown(denied, seen([DENY, SLOW])), 'silent', 'silent'],
    ['another hook refused for its own reason behind it', shown(denied, seen([SLOW, DENY])), 'silent', 'silent'],
    ['the row names the one that refused for its own reason', shown(wants({ decision: 'deny', reason: 'toolkit-a-hook' }), seen([DENY, SLOW])), 'silent', 'silent'],
  ]],
  ['a row about a time-out is left out', [
    ['the row breaks a hook another way', shown({ ...denied, fault: { type: 'throw-module', file: 'x' } }, seen([SLOW])), 'silent', 'named'],
    ['the row only makes a read slow', shown({ ...denied, fixture: { closure_delay_ms: 3000 } }, seen([SLOW])), 'silent', 'named'],
    ['the row wants other words', shown(wants({ decision: 'deny', context_contains: ['still at work'] }, { event: 'Stop' }), seen([json({ decision: 'block', reason: `still at work. ${LATE_WORDS}` })], { event: 'Stop' })), 'silent', 'named'],
    ['the words are those of its Codex answer only', shown(wants({ decision: 'deny' }, { expect_by_host: { codex: { decision: 'deny', context_contains: ['ran out of time'] } } }), seen([SLOW])), 'silent', 'named'],
    ['the row stalls a hook', shown({ ...denied, fault: { type: 'stall-module', file: 'x' } }, seen([SLOW])), 'silent', 'silent'],
    ['the row wants the words of a time-out', shown(wants({ decision: 'deny', context_contains: ['ran out of time'] }, { event: 'Stop' }), seen([json({ decision: 'block', reason: 'This computer ran out of time (20 s).' })], { event: 'Stop' })), 'silent', 'silent'],
  ]],
  ['a note beside a refusal is not read', [
    ['the refusal is given by exit code 2, so the note is its text', shown(denied, seen([says('', { status: 2, stderr: LATE_WORDS })], CODEX), CODEX), 'silent', 'named'],
    ['a hook that fails closed ran out of time', shown(wants({ decision: 'deny', reason: 'toolkit-a-hook:failure' }), seen([crash('Error: spawnSync git ETIMEDOUT')], CLOSED)), 'silent', 'named'],
    ['a hook that fails closed was stopped', shown(wants({ decision: 'deny', reason: 'toolkit-a-hook:failure' }), seen([STOP], CLOSED)), 'silent', 'named'],
    ['a question asked for want of time', shown(asked, seen([asks(LATE_WORDS)])), 'silent', 'named'],
    ['the note is about another read', shown(denied, seen([says(DENY.stdout, { stderr: 'the CI read timed out' })])), 'silent', 'silent'],
    ['a hook that fails closed crashed by itself', shown(wants({ decision: 'deny', reason: 'toolkit-a-hook:failure' }), seen([crash(inTimer(NULL_READ))], CLOSED)), 'silent', 'silent'],
  ]],
  ['only a pass is named', [
    ['a known-bad row that passes now', shown(wants({ decision: 'deny' }, { status: 'known-bad' }), seen([SLOW])), 'silent', 'named'],
    ['a pass on GitHub', shown(denied, seen([SLOW]), { annotate: true }), 'silent', 'named'],
    ['a pass on Codex', shown(denied, seen([SLOW], CODEX), CODEX), 'silent', 'named'],
    ['a pass of a hook that says memory ran out', shown(denied, seen([deniesFor('Toolkit: git could not start (ENOMEM).')])), 'silent', 'named'],
    ['a row that fails, which has its own line', shown(allowed, seen([SLOW])), 'silent', 'silent'],
    ['a call that runs', shown(allowed, seen([hookEnd(0)])), 'silent', 'silent'],
  ]],
];
for (const [place, cases] of PLACES) for (const [input, judge, main, right] of cases) test(`break list: ${place}: ${input} (main: ${main})`, () => assert.equal(judge(), right));

// The reader of time words is shared: every text it must know, beside or inside each form it now leaves words out of.
const TIMES = [
  'Toolkit ran out of its own time', 'Toolkit ran out\nof time', 'git here ran out of its 20 seconds', 'it took longer than 30 seconds', 'the local checks alone took over 40 seconds',
  'the read deadline passed', 'context deadline exceeded', 'the inventory passed its deadline', 'Repository origin lookup exceeded the invocation deadline.', 'lookup budget exhausted',
  'GitHub metadata could not be read within the hook budget; check access and retry', 'TimeoutError: The operation was aborted due to timeout', 'the state branch was busy; nothing was written',
  'the check did not finish within 90 seconds', 'Error: spawnSync git ETIMEDOUT', 'Error: spawnSync git ENOMEM', 'JavaScript heap out of memory', 'UND_ERR_CONNECT_TIMEOUT', 'the time limit (10 seconds) ended the search',
];
const FORMS = {
  'below a crash in a timer': words => ({ stdout: '', stderr: `${inTimer(NULL_READ)}${words}` }),
  'as the message of one': words => ({ stdout: '', stderr: inTimer(words) }),
  'between stack lines': words => ({ stdout: '', stderr: `    at x (a.js:1:1)\n${words}\n    at y (a.js:1:1)` }),
  'behind a quoted command': words => deniesFor(`\`timeout 30 ls\` ${words}`),
  'behind a quoted program and line of code': words => deniesFor(`${through('/usr/bin/timeout')} ${follows("cp.spawnSync('timeout', ['5', 'node', 'b.cjs']);")} ${words}`),
  'inside a quoted command': words => deniesFor(`\`timeout 30 sh: ${words}\``),
  'as the cause above the push advice': words => pushRefusal(words),
};
for (const [form, put] of Object.entries(FORMS)) test(`every text about time is still read ${form}`, () => {
  for (const words of TIMES) assert.ok(ranOut(put(words)), words);
  assert.ok(!ranOut(put('no')), 'the form alone says nothing of time');
});

// The same texts in each form the pack reads as a whole answer on Codex, where the row wants something else.
const CODEX_FORMS = {
  'a refusal with a field given as null': words => ['PreToolUse', json({ systemMessage: null, ...pre({ permissionDecision: 'deny', permissionDecisionReason: words }) })],
  'a refusal beside an old approve': words => ['PreToolUse', json({ decision: 'approve', ...pre({ permissionDecision: 'deny', permissionDecisionReason: words }) })],
  'a refusal by exit code 2 beside half an answer': words => ['PreToolUse', says('{"hookSp', { status: 2, stderr: words })],
  'a stop beside suppressOutput after a tool': words => ['PostToolUse', json({ continue: false, suppressOutput: true, stopReason: words })],
  'a failed session start by exit code 2': words => ['SessionStart', says('', { status: 2, stderr: words })],
  'plain text at a prompt': words => ['UserPromptSubmit', says(`Toolkit: ${words}\n`)],
};
for (const [form, put] of Object.entries(CODEX_FORMS)) test(`no text about time is proof on Codex as ${form}`, () => {
  const judged = words => {
    const [event, result] = put(words);
    return proof(seen([result], { ...CODEX, event }), wants({ decision: 'allow', context_contains: ['never said'] }, { event }), 'codex')();
  };
  for (const words of TIMES) assert.equal(judged(words), 'not proved', words);
  assert.equal(judged('no'), 'proved', 'the form alone is proof');
});

test('a long text with no space in it is read at once', () => {
  const from = performance.now();
  assert.ok(!ranOut(says('', { stderr: 'a'.repeat(300000) })));
  assert.ok(performance.now() - from < 10000);
});

// One pack run of real rows, each hook a real program: `ends(call)` says how the hook of that call ends, where a call is
// { id, host, number, name } and `number` counts the row's calls on that host from 1, its steps included.
const QUIET = ['-e', ''];
const prints = (result) => ['-e', `process.stdout.write(${JSON.stringify(result.stdout)}); process.stderr.write(${JSON.stringify(result.stderr)}); process.exitCode = ${result.status}`];
async function runRows(ids, ends, more = []) {
  const starter = new HookStarter();
  const inputs = new Map();
  const start = hook => {
    const id = ids.find(row => hook.cwd.includes(`${row}-`));
    const host = hook.env.CLAUDE_PLUGIN_ROOT ? 'claude' : 'codex';
    const calls = inputs.get(`${id} ${host}`) || inputs.set(`${id} ${host}`, []).get(`${id} ${host}`);
    // A call's hooks share its input, and each starts once; a later call may give the same input again.
    const own = hook.args.join(' ');
    if (calls.at(-1)?.input !== hook.input || calls.at(-1).hooks.includes(own)) calls.push({ input: hook.input, hooks: [] });
    calls.at(-1).hooks.push(own);
    const result = ends({ id, host, number: calls.length, name: /(toolkit-[a-z-]+)\.(?:cjs|ps1)/.exec(hook.args.join(' '))[1] });
    return starter.start({ ...hook, file: process.execPath, args: result ? prints(result) : QUIET, timeout: 60000 });
  };
  let text = '';
  try { return { code: await pack.main(['run', '--rows', ids.join(','), ...more], { write(chunk) { text += chunk; } }, { now: Date.parse('2026-11-14T00:00:00Z'), start }), text }; } finally { await starter.close(); }
}

const TWO_REFUSE = 'U4.push-check-throws.push';
const STALLED = 'U4.push-check-stalls.push';
const EARLIER_STEP = 'CLOSURE.approval-kept';
test('red-first: a green run names each pass that rests on a time-out, and no other', async () => {
  const [screen, governance] = ['toolkit-claude-attribution-hook', 'toolkit-governance-hook'];
  const run = await runRows(['ATTR.terminal-co-author-trailer', EARLIER_STEP, TWO_REFUSE, STALLED], ({ id, number, name }) => {
    if (id === STALLED) return SLOW;
    if (id === TWO_REFUSE) return name === screen ? SLOW : DENY;
    if (id === EARLIER_STEP) return number === 2 && name === governance ? SLOW : null;
    return name === screen ? SLOW : null;
  }, ['--host', 'claude']);
  assert.equal(run.code, 0, run.text);
  const line = (id, hook) => `TIME RAN OUT ${id} on claude: refused or asked only because of ${hook} (it says this computer ran out of time or memory), so this pass shows nothing of what that hook decides`;
  assert.deepEqual((run.text.match(/TIME RAN OUT.*$/gm) || []).sort(), [line('ATTR.terminal-co-author-trailer', screen), line(EARLIER_STEP, `${governance} (step 2)`)], run.text);
});

// The real hooks: three refusals that name the program `timeout`, and a row whose first call runs out of time on purpose.
test('red-first: a real refusal that names the program timeout, or a step made slow on purpose, is not named', async () => {
  const ids = ['MERGE.auto-yes-hook-runner-list', 'MERGE.auto-yes-hook-list-item-line', 'MERGE.timeout-spelled-merge', 'MERGE.auto-yes-retry-at-full-load'];
  let text = '';
  const code = await pack.main(['run', '--rows', ids.join(','), '--host', 'claude'], { write(chunk) { text += chunk; } }, { now: Date.parse('2026-11-14T00:00:00Z') });
  assert.equal(code, 0, text);
  assert.match(text, /^4 case\(s\) in /m);
  assert.doesNotMatch(text, /TIME RAN OUT|NO SURE ANSWER/);
});

test('red-first: a row with slow reads names a step that is not meant to run out of time, and fails when a marked one does not', async () => {
  const [TAP, RETRY] = ['MERGE.card-tap-closing-reads-slow', 'MERGE.auto-yes-retry-at-full-load'];
  const run = retry => runRows([TAP, RETRY], ({ id, number, name }) => (number === 1 && name === 'toolkit-governance-hook' ? (id === TAP ? SLOW : retry) : null), ['--host', 'claude']);
  const slow = await run(SLOW);
  assert.equal(slow.code, 0, slow.text);
  assert.deepEqual(slow.text.match(/TIME RAN OUT \S+/g), [`TIME RAN OUT ${TAP}`], slow.text);
  const quick = await run(DENY);
  assert.equal(quick.code, 1, quick.text);
  assert.ok(quick.text.includes(`FAIL ${RETRY} on claude: sequence step 1 did not run out of time, though the row says it does`), quick.text);
});

test('red-first: a push check whose memory really ran out is no proof, and a green run names it, on either system', () => {
  const said = outgoingRefusal('git push origin work', ROOT, { spawn: (file, args, options) => spawnSync(file, ['--max-old-space-size=2', ...args], options) });
  const [, byCode] = /\((?:(the check could not load)|it did not finish within \d+ seconds)\)/.exec(said) || assert.fail(said);
  assert.equal(proof(seen([deniesFor(said)]))(), 'not proved');
  assert.equal(shown(denied, seen([deniesFor(said)]))(), byCode ? 'unsure' : 'named', said);
});

// The real hooks read the real clock, whatever clock the tests run by, so a fixture dates what they read by that one.
test('red-first: every binding a fixture records is dated by the real clock, 400 days ahead too', () => {
  const script = `const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
    const { Fixture } = require(process.argv[1]); const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-dates-')); const found = {};
    try { for (const [name, spec] of Object.entries(JSON.parse(process.argv[2]))) {
      const fixture = new Fixture(fs.mkdtempSync(path.join(folder, name)), spec, { pluginRoot: path.resolve(process.argv[1], '..', '..', '..') });
      const texts = fs.readdirSync(fixture.home, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8'));
      found[name] = [...new Set(texts.flatMap(text => text.match(/(?<="fetched_at": ?")[^"]+/g) || []))];
    } } finally { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
    process.stdout.write(JSON.stringify(found));`;
  const commits = [{ files: { 'README.md': 'x' }, message: 'base' }];
  const kinds = { enabled: { repo: { governance: 'enabled' } }, disabled: { repo: { governance: 'disabled' } }, undecided: { repo: { governance: 'undecided' } }, answer: { repo: { governance: 'enabled', task_auto_merge: 'after-gates' } },
    ready: { repo: { governance: 'enabled', branch: 'feature', task_auto_merge: 'after-gates', commits }, owner_session: true, ready_pulls: [5] } };
  const from = Math.floor(performance.timeOrigin + performance.now()) - 1000;
  const run = spawnSync(process.execPath, ['--require', path.join(ROOT, 'repo', 'scripts', 'test-clock-offset.cjs'), '-e', script, path.join(ROOT, 'repo', 'scripts', 'toolkit-hook-pack.cjs'), JSON.stringify(kinds)],
    { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', TOOLKIT_TEST_CLOCK_OFFSET_DAYS: '400' }, windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
  const to = Math.ceil(performance.timeOrigin + performance.now()) + 1000;
  for (const [name, dates] of Object.entries(JSON.parse(run.stdout))) {
    assert.ok(dates.length, `${name} records a binding`);
    for (const date of dates) assert.ok(Date.parse(date) >= from && Date.parse(date) <= to, `${name}: ${date}`);
  }
});

test('a time-out in an earlier step leaves the row unproved, and an answer Codex refuses proves it', async () => {
  const steps = 'GATECHAT.R1-second-head-refused';
  const run = await runRows([steps, TWO_REFUSE], ({ id, host, number, name }) => {
    if (id === steps) return number === 1 && name === 'toolkit-governance-hook' ? says('{}', { stderr: 'the check ran out of time' }) : null;
    return host === 'codex' ? asks('sure?') : null;
  }, ['--against', 'HEAD']);
  assert.ok(`\n${run.text}`.includes(`\nNOT PROVED ${steps} on claude: at HEAD there is no sure answer from toolkit-governance-hook (it says this computer ran out of time or memory), `), run.text);
  assert.ok(`\n${run.text}`.includes(`\nproved ${TWO_REFUSE} on codex: `), run.text);
});

// Row 28. The hook ends while a program it started still holds its output, and its limit comes then. The stops are
// written down, never sent: on the old code one goes to a number that may be another program's by now.
const HOLDER = "const fs = require('node:fs'); const end = Date.now() + 60000; setInterval(() => { if (fs.existsSync(process.argv[1]) || Date.now() > end) process.exit(); }, 20)";
const leaves = (release, last) => ['-e', `const held = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(HOLDER)}, ${JSON.stringify(release)}], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }); held.on('spawn', () => { held.unref(); process.stdout.write('answer', () => { ${last} }); })`];
for (const [way, last, others, stops] of [
  ['that ended well', '', 0, []],
  ['that crashed', 'process.exit(3)', 0, []],
  ['ended by a signal', "process.kill(process.pid, 'SIGKILL')", 0, []],
  ['that ended, beside one that still runs', '', 1, ['still ran']],
]) test(`red-first: a hook ${way} is sent no stop, though its output is still held`, async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-stops-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const [notes, release] = ['notes', 'release'].map(name => path.join(folder, name));
  const starter = new HookStarter({ thread: () => new Worker(LOST, { workerData: { notes, release } }) });
  t.after(() => starter.close());
  const start = args => starter.start({ file: process.execPath, args, input: '', env: process.env, cwd: ROOT, timeout: 60000 });
  const beside = Array.from({ length: others }, () => start(['-e', HOLDER, release]));
  const ended = await start(leaves(release, last));
  await Promise.all(beside);
  assert.deepEqual(ended, { status: null, stdout: 'answer', stderr: '' }, 'the host waits for the output too, so it counts as stopped at its limit');
  assert.deepEqual(fs.existsSync(notes) ? fs.readFileSync(notes, 'utf8').split('\n').filter(Boolean) : [], stops);
});

test('the cases a row must hold are the ones it was written for', () => {
  assert.equal(passes(denied, seen([SLOW]))(), 'passes', 'a refusal for want of time still passes its row: the run says so instead');
  const rows = new Map(pack.loadCorpus().rows.map(row => [row.id, row]));
  assert.equal(rows.get(STALLED).fault.type, 'stall-module');
  assert.equal(rows.get(TWO_REFUSE).expect.reason, undefined);
  assert.equal(rows.get(EARLIER_STEP).steps[1].expect.decision, 'deny');
});
