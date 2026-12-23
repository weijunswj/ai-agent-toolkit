'use strict';

// #1430 S4 (rows 7 to 9): a session start the Claude desktop app refused, read from the chat's own
// transcript, becomes a waiting launch (repo/scripts/toolkit-claude-waiting-launches.cjs). Red on 372a1bc:
// the module did not exist, and refused starts were parsed and thrown away.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const waiting = require('../scripts/toolkit-claude-waiting-launches.cjs');
const { turnOpening } = require('../scripts/toolkit-message-sender.cjs');
const { parseBrief } = require('../scripts/toolkit-gate-route.cjs');

const NOW = Date.parse('2026-11-30T12:00:00Z');
const HOUR = 3600000;
const HEAD = 'c'.repeat(40);
const OPENINGS = {
  go: [
    "Start sessions only on the user's own words to you here; this turn runs an automated event, another session's message, or the task another session gave you.",
    'The server-side auto mode classifier gave no verdict for mcp__ccd_session__start_session: try again.',
  ],
  desktop: [
    "Not started: The user is working over Remote Control, and this turn didn't begin with a message from them.",
    "The user is working over Remote Control, and this turn can't start that session, so nothing was started.",
    'The user is working over Remote Control, and for now you can start a session only on a message typed in the desktop app.',
    "Not started: The user is working over Remote Control, and this session was started by another session or forked from one, so it can't start sessions that way.",
  ],
  denied: [
    'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [...]',
  ],
  known: [
    'PreToolUse:mcp__ccd_session__start_session hook error: Toolkit gate launch check: the brief has no Route line.',
    'Proposal task_b0c327da is no longer pending, so there is nothing to start.',
  ],
};

test('S4.1 refusalKind sorts every opening seen, as a string and as text parts, with leading spaces', () => {
  for (const [kind, texts] of Object.entries(OPENINGS)) {
    for (const text of texts) {
      assert.equal(waiting.refusalKind(text), kind, text);
      assert.equal(waiting.refusalKind(`  \n${text}`), kind, 'leading whitespace');
      assert.equal(waiting.refusalKind([{ type: 'text', text }]), kind, 'array of text');
    }
  }
  for (const other of ['Something else went wrong.', '', null, 42, [{ type: 'image' }], 'PreToolUse:mcp__x refused']) assert.equal(waiting.refusalKind(other), 'unknown', String(other));
});

test('S4.2 hostile inputs: an opening that is not at the very start, lookalikes and malformed Agent UAT lines wait for nothing', () => {
  assert.equal(waiting.refusalKind(`Error: ${OPENINGS.go[0]}`), 'unknown', 'after other text');
  assert.equal(waiting.refusalKind(OPENINGS.go[0].replace('o', 'о')), 'unknown', 'a Cyrillic o');
  assert.equal(waiting.refusalKind(OPENINGS.desktop[1].replace('Remote', 'Rem​ote')), 'unknown', 'a zero-width space');
  // An opening in a title, a brief or a successful result is no refusal.
  const ok = waiting.waitingLaunches({ nowMs: NOW,
    calls: [{ id: 'a', name: 'mcp__ccd_session__start_session', input: { title: OPENINGS.go[0], prompt: OPENINGS.desktop[0] }, at: NOW - HOUR }],
    results: new Map([['a', `${OPENINGS.go[0]} (session_id: local_00000000-0000-4000-8000-000000000001)`]]), errors: new Set() });
  assert.deepEqual(ok.entries, []);
  for (const [line, expected] of [['Agent UAT: #0', null], ['Agent UAT: #12abc', null], ['Agent UAT: 12', null], [`Agent UAT: #12 at ${HEAD.slice(0, 12)}`, null],
    [`Agent UAT: #12 at ${HEAD}`, { issue: 12, head: HEAD }], ['Agent UAT: #12', { issue: 12, head: null }], ['Agent UAT: #7\nAgent UAT: #8', { issue: 7, head: null }]]) {
    assert.deepEqual(parseBrief(`Task\n${line}`).agentUat, expected, line);
    const refused = waiting.waitingLaunches({ nowMs: NOW, calls: [{ id: 'r', name: 'start_session', input: { title: 'UAT', prompt: `Task\n${line}` }, at: NOW - HOUR }],
      results: new Map([['r', OPENINGS.go[0]]]), errors: new Set(['r']) });
    assert.deepEqual(refused.entries[0].agentUat, expected, `entry: ${line}`);
  }
});

// A transcript's start calls: [title, result text, hours ago, refused?].
function starts(list) {
  const calls = [];
  const results = new Map();
  const errors = new Set();
  list.forEach(([title, text, hoursAgo, refused, input = {}], index) => {
    const id = `toolu_${index}`;
    calls.push({ id, name: 'mcp__ccd_session__start_session', input: { title, prompt: `Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nAssignment: g1-${index}\n${title}`, ...input }, at: NOW - hoursAgo * HOUR });
    results.set(id, text);
    if (refused) errors.add(id);
  });
  return { calls, results, errors };
}
const started = `Started session "x" (session_id: local_00000000-0000-4000-8000-000000000001, name: x). It runs on its own.`;

test('closure matrix B: refused starts wait until a later real start of the same title, newest brief per title, for a day', () => {
  const run = (list, startedTitles = []) => waiting.waitingLaunches({ ...starts(list), startedTitles, nowMs: NOW });
  const one = run([['G1 fixture', OPENINGS.go[0], 2, true]]);
  assert.deepEqual(one.entries.map(entry => [entry.title, entry.kind, entry.gate, entry.assignment]), [['G1 fixture', 'go', 'G1', 'g1-0']], 'L1');
  assert.deepEqual(run([['A', OPENINGS.go[0], 2, true], ['A', started, 1, false]]).entries, [], 'L2: a later real start clears it');
  assert.deepEqual(run([['A', OPENINGS.go[0], 2, true]], [{ title: 'A', at: NOW - HOUR }]).entries, [], 'L3: a desktop session started after it');
  assert.equal(run([['A', OPENINGS.go[0], 2, true]], [{ title: 'A', at: NOW - 3 * HOUR }]).entries.length, 1, 'L4: one started before it');
  const twice = run([['A', OPENINGS.go[0], 3, true], ['A', OPENINGS.desktop[1], 1, true, { prompt: 'newer brief' }]]);
  assert.deepEqual(twice.entries.map(entry => [entry.id, entry.kind, entry.brief]), [['toolu_1', 'desktop', 'newer brief']], 'L5: the newest refusal, a new id');
  assert.equal(run([['A', OPENINGS.go[0], 2, true], ['B', started, 1, false]]).entries.length, 1, 'L6: another title');
  assert.deepEqual(run([['A', OPENINGS.go[0], 25, true]]).entries, [], 'L7: over a day old');
  assert.deepEqual(run([['A', OPENINGS.known[0], 1, true]]).entries, [], 'C4: Toolkit\'s own refusal');
  assert.equal(run([['A', 'Something new from the app.', 1, true]]).unknown, 1, 'C7: counted, never waiting');
  assert.deepEqual(run([['A', OPENINGS.go[0], 1, false]]).entries, [], 'C10: no is_error, no refusal');
});

// #1467 S1 (R3, INT-TK421-1581): a waiting start is never an owner ask. The owner's next message starts it,
// so the owner's line says so and never "say go". Red on 1eb40a2: the line was "Waiting on you: say go ...",
// with "in the desktop app" for any Remote Control refusal (the app's own text puts the desktop app second).
test('S1 M3 rows 1 and 2: the owner line names the next message for every refusal kind, never "say go"', () => {
  assert.equal(waiting.line([]), '');
  assert.equal(waiting.line([{ title: 'G1 fixture', kind: 'desktop' }]), 'Starts on your next message: G1 fixture', 'row 1: Remote Control, automated turn');
  assert.equal(waiting.line([{ title: 'G1 fixture', kind: 'go' }]), 'Starts on your next message: G1 fixture', 'row 2: own words');
  assert.equal(waiting.line([{ title: 'A, part 1', kind: 'go' }, { title: 'B', kind: 'desktop' }]), '2 sessions start on your next message: A, part 1; B');
  for (const entries of [[{ title: 'A', kind: 'go' }], [{ title: 'A', kind: 'desktop' }, { title: 'B', kind: 'desktop', fallback: true }]]) assert.doesNotMatch(waiting.line(entries), /say go|Waiting on you/);
});

test('S1 M3 row 3: the line adds the desktop app only for a refusal the app gave on the owner\'s own turn', t => {
  assert.equal(waiting.line([{ title: 'B', kind: 'desktop', fallback: true }]), 'Starts on your next message: B; if it is refused again, start it in the desktop app');
  assert.equal(waiting.line([{ title: 'A', kind: 'go' }, { title: 'B', kind: 'desktop', fallback: true }]), '2 sessions start on your next message: A; B; if B is refused again, start it in the desktop app');
  assert.equal(waiting.line([{ title: 'A', kind: 'desktop', fallback: true }, { title: 'B', kind: 'desktop', fallback: true }]), '2 sessions start on your next message: A; B; if they are refused again, start them in the desktop app');
  // Which refusals carry it: [case, refusal text, the rows before the start, fallback]. A row's place decides, not
  // its time: a clock that moves back between two rows changes nothing.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waiting-fallback-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'chat.jsonl');
  const session = '00000000-0000-4000-8000-0000000000c1';
  for (const [name, text, before, expected] of [
    ['Remote Control, owner turn, no stop yet', OPENINGS.desktop[0], ['owner'], true],
    ['Remote Control, owner turn, after its first stop', OPENINGS.desktop[0], ['owner', 'stop'], false],
    ['Remote Control, owner turn, after its first stop and a clock step back', OPENINGS.desktop[0], ['owner', 'stop', 'back'], false],
    ['Remote Control, owner turn, no stop yet, after a clock step back', OPENINGS.desktop[0], ['app', 'owner', 'back'], true],
    ['Remote Control, owner turn, a stop only in an earlier turn', OPENINGS.desktop[1], ['app', 'stop', 'owner'], true],
    ['Remote Control, automated turn', OPENINGS.desktop[0], ['app'], false],
    ['Remote Control, owner turn then an automated one', OPENINGS.desktop[0], ['owner', 'app'], false],
    ['own-words refusal, owner turn', OPENINGS.go[0], ['owner'], false],
    ['no turn edges known (an older transcript)', OPENINGS.desktop[0], [], false],
  ]) {
    let at = NOW - 3 * HOUR;
    const rows = [];
    const add = row => { rows.push({ sessionId: session, timestamp: new Date(at).toISOString(), ...row }); at += 1000; };
    before.forEach((what, index) => {
      if (what === 'back') at -= HOUR;
      else if (what === 'stop') add({ type: 'attachment', attachment: { type: 'hook_blocking_error', hookName: 'Stop', hookEvent: 'Stop', toolUseID: `s${index}` } });
      else add({ type: 'user', turnPosition: { promptIndex: index, turnIndex: index }, ...(what === 'owner' ? { origin: { kind: 'human' }, turnOrigin: 'human' } : { isMeta: true, turnOrigin: 'system' }), message: { role: 'user', content: 'x' } });
    });
    add({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'r', name: 'mcp__ccd_session__start_session', input: { title: 'B', prompt: 'Build it.' } }] } });
    add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'r', content: text, is_error: true }] } });
    fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n'));
    const found = waiting.waitingLaunches({ ...require('../scripts/toolkit-owed-check-hook.cjs').scanTranscript(file, session, NOW).starts, nowMs: NOW });
    assert.equal(found.entries.length, 1, name);
    assert.equal(found.entries[0].fallback, expected, name);
  }
});

test('red-first: a refused start with no title is told apart by its proposal, named in every text, and cleared by its own start only', () => {
  const run = list => waiting.waitingLaunches({ ...starts(list.map(([id, ...rest]) => ['', ...rest, { title: undefined, prompt: undefined, proposal_id: id }])), nowMs: NOW }).entries;
  const two = run([['task_a1', OPENINGS.desktop[0], 2, true], ['task_b2', OPENINGS.go[0], 1, true]]);
  assert.deepEqual(two.map(entry => entry.proposal), ['task_a1', 'task_b2'], 'neither replaces the other');
  assert.equal(waiting.line(two), '2 sessions start on your next message: a session with no title; a session with no title');
  assert.deepEqual(run([['task_a1', OPENINGS.desktop[0], 2, true], ['task_b2', started, 1, false]]).map(entry => entry.proposal), ['task_a1'], 'another proposal started');
  assert.deepEqual(run([['task_a1', OPENINGS.desktop[0], 2, true], ['task_a1', started, 1, false]]), [], 'its own start');
});

// PR 2139 G2 L5: the owner started the refused session from its own card, so a retry by its proposal id was
// answered "no longer pending", yet the start stayed listed as waiting for up to a day.
test('red-first (PR 2139 G2 L5): a waiting start clears once the app says its proposal is no longer pending', () => {
  const gone = id => `Proposal ${id} is no longer pending, so there is nothing to start.`;
  const run = list => waiting.waitingLaunches({ ...starts(list.map(([title, id, ...rest]) => [title, ...rest, { title: title || undefined, prompt: undefined, proposal_id: id }])), nowMs: NOW }).entries.map(entry => entry.proposal);
  assert.deepEqual(run([['', 'task_a1', OPENINGS.desktop[0], 2, true], ['', 'task_a1', gone('task_a1'), 1, true]]), [], 'started from its card');
  assert.deepEqual(run([['G1 x', 'task_a1', OPENINGS.desktop[0], 2, true], ['', 'task_a1', gone('task_a1'), 1, true]]), [], 'refused under a title, retried by its id alone');
  assert.deepEqual(run([['G1 x', 'task_a1', OPENINGS.desktop[0], 2, true], ['', 'task_a1', started, 1, false]]), [], 'the same, started by its id alone');
  // Controls: another proposal, a longer id, an answer that came before the refusal, and an unrelated refusal.
  assert.deepEqual(run([['', 'task_a1', OPENINGS.desktop[0], 2, true], ['', 'task_b2', gone('task_b2'), 1, true]]), ['task_a1'], 'another proposal');
  assert.deepEqual(run([['', 'task_a1', OPENINGS.desktop[0], 2, true], ['', 'task_a12', gone('task_a12'), 1, true]]), ['task_a1'], 'a longer id');
  assert.deepEqual(run([['', 'task_a1', gone('task_a1'), 3, true], ['', 'task_a1', OPENINGS.desktop[0], 2, true]]), ['task_a1'], 'said before the refusal');
  assert.deepEqual(run([['', 'task_a1', OPENINGS.desktop[0], 2, true], ['', 'task_a1', OPENINGS.known[0], 1, true]]), ['task_a1'], 'Toolkit\'s own refusal says nothing about the proposal');
  assert.deepEqual(run([['', 'task_a1', OPENINGS.desktop[0], 2, true], ['', 'task_a1', `Error: ${gone('task_a1')}`, 1, true]]), ['task_a1'], 'the app\'s words only at the very start');
});

// The prompt hook adds its context only when the owner's message opens a turn, never when it joins one
// under way (F5: Claude Code queues it into the running turn). Read from the end of the transcript.
test('S1 M3 rows 4 and 7: a turn under way is told from a turn that ended, past this message\'s own rows', () => {
  const end = { type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] } };
  const call = { type: 'assistant', message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: {} }] } };
  const result = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }] } };
  const summary = (id, errors = 0) => ({ type: 'system', subtype: 'stop_hook_summary', toolUseID: id, hookErrors: Array(errors).fill('x') });
  const blocked = id => ({ type: 'attachment', attachment: { type: 'hook_blocking_error', hookEvent: 'Stop', toolUseID: id } });
  const hookRow = { type: 'user', isMeta: true, message: { role: 'user', content: 'Stop hook feedback' } };
  const opener = { type: 'user', origin: { kind: 'human' }, turnPosition: { turnIndex: 4 }, message: { role: 'user', content: 'next' } };
  const queued = { type: 'attachment', attachment: { type: 'queued_command', origin: { kind: 'human' }, humanTurn: true } };
  const meta = { type: 'last-prompt' };
  for (const [name, rows, expected] of [
    ['a new chat', [], false],
    ['the turn ended with its turn-end summary', [call, result, end, summary('s1'), meta], false],
    ['the turn ended, this message already written', [end, summary('s1'), opener, meta], false],
    ['the turn ended with no turn-end hook', [call, result, end], false],
    ['a tool call is running', [end, summary('s1'), opener, call], true],
    ['a tool result came back', [call, result, meta], true],
    ['a mid-turn message already queued', [call, result, queued], true],
    ['a Stop hook blocked the end, so the turn goes on', [end, hookRow, blocked('s2'), summary('s2', 1)], true],
    ['a block in an earlier stop, this one ended', [end, hookRow, blocked('s2'), summary('s2', 1), end, summary('s3')], false],
  ]) assert.equal(waiting.turnUnderWay(rows), expected, name);
});

// G2 PR 1815 L3: the owner interrupts during a tool call. Claude Code writes the rejected tool result and
// then its interrupt marker as a user message, with no turn-end summary; the turn is over, so the owner's
// next message opens one. Red at 1630f2e: the rejected tool result read as a turn under way.
test('G2 PR 1815 L3: an owner interrupt ends the turn', () => {
  const call = { type: 'assistant', message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: {} }] } };
  const rejected = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: "The user doesn't want to proceed with this tool use. The tool use was rejected.", is_error: true }] } };
  const marker = text => ({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } });
  const meta = { type: 'last-prompt' };
  for (const [name, rows, expected] of [
    ['interrupted during a tool call', [call, rejected, marker('[Request interrupted by user for tool use]')], false],
    ['interrupted, then the app wrote its own rows', [call, rejected, marker('[Request interrupted by user for tool use]'), meta], false],
    ['interrupted while it was writing (plain text marker)', [call, rejected, { type: 'user', message: { role: 'user', content: '[Request interrupted by user]' } }], false],
    ['a text that only quotes the marker is no interrupt', [call, rejected, marker('see [Request interrupted by user for tool use]')], true],
    ['a later tool call after an interrupt runs', [call, rejected, marker('[Request interrupted by user for tool use]'), call], true],
  ]) assert.equal(waiting.turnUnderWay(rows), expected, name);
});

test('S4.15 list prints each waiting launch of this chat from its own transcript, or that none waits', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waiting-launches-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const session = '00000000-0000-4000-8000-0000000000c1';
  const folder = path.join(dir, 'projects', 'fixture');
  fs.mkdirSync(folder, { recursive: true });
  const rows = (list) => list.flatMap(([id, title, text, refused, prompt]) => [
    { type: 'assistant', sessionId: session, timestamp: new Date(NOW - HOUR).toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'mcp__ccd_session__start_session', input: { title, prompt } }] } },
    { type: 'user', sessionId: session, timestamp: new Date(NOW - HOUR).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, ...(refused ? { is_error: true } : {}) }] } },
  ]);
  const write = list => fs.writeFileSync(path.join(folder, `${session}.jsonl`), `${rows(list).map(row => JSON.stringify(row)).join('\n')}\n`);
  const run = () => { let out = ''; const code = waiting.main(['list'], { environment: { CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_SESSION_ID: session }, stdout: { write: text => { out += text; } }, nowMs: NOW }); return { code, out }; };
  write([['t1', 'G1 fixture', OPENINGS.go[0], true, `Gate: G1\nAssignment: g1-1430-x\nBuild it.`], ['t2', 'Agent UAT #34', OPENINGS.desktop[2], true, `Agent UAT: #34 at ${HEAD}\nTry it.`]]);
  const two = run();
  assert.equal(two.code, 0);
  assert.match(two.out, /^2 sessions start on your next message: G1 fixture; Agent UAT #34\n/);
  assert.match(two.out, /- G1 fixture \(refused; ref [0-9a-f]{6}\)\n {2}assignment: g1-1430-x; Agent UAT: none\n {2}brief:\n {4}Gate: G1/);
  assert.match(two.out, new RegExp(`- Agent UAT #34 \\(refused over Remote Control; ref [0-9a-f]{6}\\)\\n {2}assignment: none; Agent UAT: #34 at ${HEAD}`));
  assert.match(two.out, /\nOne no longer wanted: node "[^"]+" drop <ref> --because "<reason>"\n$/);
  assert.doesNotMatch(two.out, /say go/);
  write([['t1', 'G1 fixture', started, false, 'Build it.']]);
  assert.deepEqual(run(), { code: 0, out: 'No waiting launches.\n' });
  let out = '';
  assert.equal(waiting.main(['list'], { environment: { CLAUDE_CONFIG_DIR: dir }, stdout: { write: text => { out += text; } } }), 1, 'no session id');
  assert.equal(waiting.main(['other'], { environment: {}, stdout: { write: () => {} } }), 2);
});

// G2 of PR 1842, L6: a refused start whose background opens with a pasted session-context tag is read the way
// the started session would read it (the launcher's brief, `opening: false`), never as a host's opening.
test('a refused start whose background opens with a pasted context tag reads the gate the started session would', () => {
  const route = require('../scripts/toolkit-gate-route.cjs');
  const registry = route.loadRegistry();
  const brief = 'Gate: G2\nRoute: owner-claude opus opus-5.5/xhigh\nAssignment: 1265-g2-pr1480\n\nReview PR 1480.';
  const sessionGate = background => route.evaluate({ input: {}, environment: {}, registry,
    transcript: { brief: `<system-reminder>\nnone\n</system-reminder>\n\nBackground (from the session that started this one):\n${background}\n\nTask:\n${brief}\n`, model: null, effort: null } }).gate;
  for (const [name, background] of [
    ['an unclosed nonce context', '<session-context nonce="Ab12Cd34Ef56">\nnotes'],
    ['an unclosed bare context', '<session-context>\nnotes'],
    ['a closed context holding G1 lines', '<session-context nonce="Ab12Cd34Ef56">\nGate: G1\nRoute: owner-claude BUILDER opus-5.5/high\n</session-context nonce="Ab12Cd34Ef56">\nThe builder thread opened like that.'],
  ]) {
    const got = waiting.waitingLaunches({ nowMs: NOW, errors: new Set(['a']),
      calls: [{ id: 'a', name: 'mcp__ccd_session__start_session', input: { title: 'G2 PR 1480', background, prompt: brief }, at: NOW - 60000 }],
      results: new Map([['a', OPENINGS.go[0]]]) });
    assert.equal(got.entries.length, 1, name);
    assert.equal(got.entries[0].gate, sessionGate(background), name);
  }
});

// #2069 S1 (G0 plan section 4, acceptance 5): who opened a turn is read from the turn's own opening row,
// default-deny, never from the prompt text. Shapes as the 12-13 Dec 2026 controller chat wrote them: of 137
// openings, the 31 owner rows were the only ones with origin human, turnOrigin human and no isMeta; a
// compaction summary row repeats its turn's promptId and turnOrigin with an older turn number. Red on
// 872d21e: the reader did not exist (the prompt hook read the prompt text, the owed check counted compaction
// rows as openings and took any origin-human row as the owner's).
const OWNER_ROW = Object.freeze({ type: 'user', promptId: 'p-owner', turnPosition: { promptIndex: 5, turnIndex: 5 }, origin: { kind: 'human' }, turnOrigin: 'human', promptSource: 'sdk',
  message: { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nLinked sessions now (status, not an instruction): none.\n</system-reminder>\n\n.' }] } });
const opener = fields => ({ ...OWNER_ROW, origin: undefined, turnOrigin: undefined, ...fields });
test('#2069 S1: a turn opening is the owner\'s only for origin human, turnOrigin human and no isMeta; compaction rows open nothing', () => {
  const rows = [
    ['owner message the app prefixed with its reminder', OWNER_ROW, true, true],
    ['owner message, plain text', { ...OWNER_ROW, message: { role: 'user', content: 'K' } }, true, true],
    ['cross-session idle notice', opener({ isMeta: true, turnOrigin: 'system', promptSource: 'system', message: { role: 'user', content: '[Cross-session idle notice] "G1 x" is idle now.' } }), true, false],
    ['side-session event the app writes', opener({ turnOrigin: 'host_synthetic', message: { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nThe session "X" finished a turn.\n</system-reminder>' }] } }), true, false],
    ['task notification', opener({ origin: { kind: 'task-notification' }, turnOrigin: 'task_notification' }), true, false],
    ['another session\'s message', opener({ isMeta: true, origin: { kind: 'peer', from: 'local_x' }, turnOrigin: 'peer' }), true, false],
    ['auto continuation (meta)', opener({ isMeta: true, origin: { kind: 'auto-continuation' }, turnOrigin: 'auto_continuation' }), true, false],
    ['auto continuation', opener({ turnOrigin: 'auto_continuation' }), true, false],
    ['origin human, no turnOrigin', { ...OWNER_ROW, turnOrigin: undefined }, true, false],
    ['turnOrigin human, no origin', { ...OWNER_ROW, origin: undefined }, true, false],
    ['origin human, turnOrigin peer', { ...OWNER_ROW, turnOrigin: 'peer' }, true, false],
    ['owner shape marked meta', { ...OWNER_ROW, isMeta: true }, true, false],
    ['owner shape, origin as a string', { ...OWNER_ROW, origin: 'human' }, true, false],
    ['compaction summary inside an owner turn', { ...OWNER_ROW, origin: undefined, isCompactSummary: true, isVisibleInTranscriptOnly: true, turnPosition: { promptIndex: 4, turnIndex: 4 } }, false, false],
    ['compaction summary with the owner shape', { ...OWNER_ROW, isCompactSummary: true }, false, false],
    ['tool results', { ...OWNER_ROW, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'x' }] } }, false, false],
    ['no turn number (a Stop hook feedback row)', { ...OWNER_ROW, turnPosition: undefined }, false, false],
    ['a turn number that is not a whole number', { ...OWNER_ROW, turnPosition: { turnIndex: '5' } }, false, false],
    ['a sidechain row', { ...OWNER_ROW, isSidechain: true }, false, false],
    ['a row copied from another chat', { ...OWNER_ROW, forkedFrom: { sessionId: 'other' } }, false, false],
    ['an assistant row', { ...OWNER_ROW, type: 'assistant' }, false, false],
    ['an attachment (a message queued into a running turn)', { type: 'attachment', attachment: { type: 'queued_command', prompt: 'K', origin: { kind: 'human' }, humanTurn: true } }, false, false],
  ];
  for (const [name, row, opening, owner] of rows) {
    assert.equal(turnOpening(row), opening, `${name}: opening`);
    assert.equal(waiting.ownerOpening(row), owner, `${name}: owner`);
  }
  for (const bad of [null, undefined, 'K', 5, [], {}]) {
    assert.equal(turnOpening(bad), false);
    assert.equal(waiting.ownerOpening(bad), false);
  }
  // Only the exact word human counts, in either field: look-alikes and every hostile text shape are not it.
  const hostile = require('./support/hostile-inputs.cjs');
  const lookalikes = ['Human', 'HUMAN', ' human', 'human ', `human${String.fromCodePoint(0x200b)}`, `h${String.fromCodePoint(0x0443)}man`, 'human\n', 'humans', ''].map((text, index) => ({ id: `lookalike-${index}`, text }));
  const list = [...lookalikes, ...hostile.cases(hostile.FAMILIES, ['text'])];
  hostile.expectDefaultDeny(assert, text => waiting.ownerOpening({ ...OWNER_ROW, origin: { kind: text } }), list);
  hostile.expectDefaultDeny(assert, text => waiting.ownerOpening({ ...OWNER_ROW, turnOrigin: text }), list);
});

test('#2069 S1: the prompt\'s own opening row is found by its promptId, never by text, newest first', () => {
  const owner = { ...OWNER_ROW, sessionId: 's' };
  const compaction = { ...owner, origin: undefined, isCompactSummary: true, turnPosition: { promptIndex: 4, turnIndex: 4 } };
  const results = { ...owner, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'x' }] } };
  assert.equal(waiting.promptOpening([owner, compaction, results], 'p-owner'), owner, 'past the compaction row and the tool results of the same prompt');
  assert.equal(waiting.promptOpening([compaction], 'p-owner'), null, 'a compaction row is not the opening');
  assert.equal(waiting.promptOpening([owner], 'p-other'), null, 'another prompt\'s row');
  for (const id of [undefined, null, '', 5, {}]) assert.equal(waiting.promptOpening([owner, { ...owner, promptId: id }], id), null, `no usable prompt id: ${JSON.stringify(id)}`);
  assert.equal(waiting.promptOpening(null, 'p-owner'), null);
});

// #2069 (new row): a later start under a new title clears a refused start of the same assignment. A fix round
// restarts a gate under its new head ("X at sha2" after a refused "X at sha1"); the refusal kept waiting, so the
// owed check and the prompt hook asked for a start that had already happened. The title still clears a brief
// with no Assignment line; a gate session recorded on this computer for the assignment after the refusal clears it too.
test('#2069: a later real start with the same Assignment line clears a refusal under another title; the title still clears one with none', t => {
  const brief = (assignment, title) => ({ prompt: `Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\n${assignment ? `Assignment: ${assignment}\n` : ''}${title}` });
  const run = (list, extra = {}) => waiting.waitingLaunches({ ...starts(list), nowMs: NOW, ...extra }).entries.map(entry => entry.title);
  assert.deepEqual(run([['X at sha1', OPENINGS.go[0], 2, true, brief('g1-7-s1', 'X at sha1')], ['X at sha2', started, 1, false, brief('g1-7-s1', 'X at sha2')]]), [], 'same assignment, new title');
  assert.deepEqual(run([['X at sha1', OPENINGS.go[0], 2, true, brief('g1-7-s1', 'X at sha1')], ['X at sha2', started, 1, false, brief('g1-8-s1', 'X at sha2')]]), ['X at sha1'], 'another assignment');
  assert.deepEqual(run([['X at sha1', OPENINGS.go[0], 2, true, brief('g1-7-s1', 'X at sha1')], ['X at sha2', started, 1, false, brief(null, 'X at sha2')]]), ['X at sha1'], 'a start with no assignment and another title');
  assert.deepEqual(run([['X', OPENINGS.go[0], 2, true, brief(null, 'X')], ['X', started, 1, false, brief(null, 'X')]]), [], 'no assignment: the title clears it');
  assert.deepEqual(run([['X at sha2', started, 3, false, brief('g1-7-s1', 'X at sha2')], ['X at sha1', OPENINGS.go[0], 2, true, brief('g1-7-s1', 'X at sha1')]]), ['X at sha1'], 'a start before the refusal clears nothing');
  assert.deepEqual(run([['X at sha2', OPENINGS.go[0], 1, true, brief('g1-7-s1', 'X at sha2')]], { bound: waiting.boundOf([{ assignment: 'g1-7-s1', sessions: ['h'], closed: false, at: new Date(NOW - 0.5 * HOUR).toISOString() }]) }), [], 'a gate session recorded after it');
  for (const [why, record] of [['recorded before it', { sessions: ['h'], closed: false, at: new Date(NOW - 2 * HOUR).toISOString() }], ['no session', { sessions: [], closed: false, at: new Date(NOW).toISOString() }], ['closed', { sessions: ['h'], closed: true, at: new Date(NOW).toISOString() }]]) {
    assert.deepEqual(run([['X at sha2', OPENINGS.go[0], 1, true, brief('g1-7-s1', 'X at sha2')]], { bound: waiting.boundOf([{ assignment: 'g1-7-s1', ...record }]) }), ['X at sha2'], why);
  }
  // PR 2106 G2 M1: compared by id, so a note after it (or backticks) neither blocks a start nor a record clearing it.
  assert.deepEqual(run([['X at sha1', OPENINGS.go[0], 2, true, brief('g1-7-s1 (issue #7, round 1)', 'X at sha1')], ['X at sha2', started, 1, false, brief('`g1-7-s1` (issue #7, round 2)', 'X at sha2')]]), [], 'same id, other notes');
  assert.deepEqual(run([['X at sha2', OPENINGS.go[0], 1, true, brief('g1-7-s1 (issue #7, round 2)', 'X at sha2')]], { bound: waiting.boundOf([{ assignment: 'g1-7-s1', sessions: ['h'], closed: false, at: new Date(NOW - 0.5 * HOUR).toISOString() }]) }), [], 'a record for the id, the line with a note');
  assert.deepEqual(run([['X at sha1', OPENINGS.go[0], 2, true, brief('g1-7-s1 (issue #7)', 'X at sha1')], ['X at sha2', started, 1, false, brief('g1-7-s10 (issue #7)', 'X at sha2')]]), ['X at sha1'], 'a longer id is another assignment');
  // A start with no Assignment line clears no other-titled refusal that has none either.
  assert.deepEqual(run([['X', OPENINGS.go[0], 2, true, brief(null, 'X')], ['Y', started, 1, false, brief(null, 'Y')]]), ['X'], 'no assignment on either side');
  // PR 2106 G2d M3: `Assignment: none` is a gate outside a programme (the launch hook's reading), not an id, so one
  // such start clears no other one's refusal; its own title still clears it.
  for (const none of ['none', 'None (wording-only)', '`none`', '**none**']) {
    assert.deepEqual(run([['X', OPENINGS.go[0], 3, true, brief(none, 'X')], ['Y', OPENINGS.go[0], 3, true, brief(none, 'Y')], ['X', started, 1, false, brief(none, 'X')]]), ['Y'], `Assignment: ${none}`);
  }
  // The list command reads the same rule from this chat's own transcript.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waiting-launches-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const session = '00000000-0000-4000-8000-0000000000c2';
  fs.mkdirSync(path.join(dir, 'projects', 'fixture'), { recursive: true });
  const row = (id, title, text, refused, hoursAgo) => [
    { type: 'assistant', sessionId: session, timestamp: new Date(NOW - hoursAgo * HOUR).toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'mcp__ccd_session__start_session', input: { title, ...brief('g1-7-s1', title) } }] } },
    { type: 'user', sessionId: session, timestamp: new Date(NOW - hoursAgo * HOUR).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, ...(refused ? { is_error: true } : {}) }] } },
  ];
  fs.writeFileSync(path.join(dir, 'projects', 'fixture', `${session}.jsonl`), `${[...row('t1', 'X at sha1', OPENINGS.go[0], true, 2), ...row('t2', 'X at sha2', started, false, 1)].map(item => JSON.stringify(item)).join('\n')}\n`);
  let out = '';
  assert.equal(waiting.main(['list'], { environment: { CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_SESSION_ID: session }, stdout: { write: text => { out += text; } }, nowMs: NOW, cwd: dir, home: dir }), 0);
  assert.equal(out, 'No waiting launches.\n');
});

// #1808 row 214 (INT-TK1808-19): a start the app's safety check denied waits like the other refused starts, under its
// own title and brief, for a day. Red on 233ec56: it was held for the owner's yes at any age and never waited.
test('red-first (#1808 row 214): a denied start waits with its same brief, and only a No from the owner is held', () => {
  const run = list => waiting.waitingLaunches({ ...starts(list), nowMs: NOW });
  const denied = run([['G2 review', OPENINGS.denied[0], 2, true, { prompt: 'Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: g2-7-pr9-1\nReview PR 9.' }]]);
  assert.deepEqual(denied.entries.map(entry => [entry.title, entry.kind, entry.gate, entry.assignment, entry.brief]),
    [['G2 review', 'denied', 'G2', 'g2-7-pr9-1', 'Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: g2-7-pr9-1\nReview PR 9.']]);
  assert.deepEqual(denied.denied, [], 'not held');
  assert.equal(waiting.line(denied.entries), 'Starts on your next message: G2 review');
  assert.deepEqual(run([['A', OPENINGS.denied[0], 25, true]]).entries, [], 'over a day old, like the others');
  // The owner's No stays held, and a later denial of its gate is filed under it, never waiting.
  const NO = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
  const no = run([['A', NO, 30, true], ['A', OPENINGS.denied[0], 1, true]]);
  assert.deepEqual([no.entries, no.denied.map(entry => [entry.kind, entry.again?.id])], [[], [['declined', 'toolu_1']]]);
  assert.deepEqual(Object.keys(waiting.HELD_STEPS), ['declined'], 'no step asks for a yes');
});

test('red-first (#1808 row 214): a start of the same gate, task and pull request clears a waiting refusal under any title', () => {
  const brief = (gate, id) => ({ prompt: `Gate: ${gate}\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: ${id}\nReview [PR 9](https://github.com/o/r/pull/9).` });
  const run = list => waiting.waitingLaunches({ ...starts(list), nowMs: NOW }).entries.map(entry => entry.title);
  for (const opening of [OPENINGS.denied[0], OPENINGS.go[0]]) {
    assert.deepEqual(run([['Review 9', opening, 3, true, brief('G2', 'g2-7-pr9-1')], ['Review 9 again', started, 2, false, brief('G2', 'g2-7-pr9-2')]]), [], opening);
    assert.deepEqual(run([['Review 9', opening, 3, true, brief('G2', 'g2-7-pr9-1')], ['Review 10', started, 2, false, brief('G2', 'g2-7-pr10-1')]]), ['Review 9'], 'another pull request');
  }
});

// #1808 row 232: on 22 Dec 2026 the turn end asked again for starts the safety check had denied a day before, two of
// them for tasks whose newer builders were already at work under other titles and ids, with no pull request named. Red
// on defe178.
test('red-first (#1808 row 232): a waiting start ends once a later assignment of its task and gate has started', () => {
  const [denied, go, remote] = [OPENINGS.denied[0], OPENINGS.go[0], OPENINGS.desktop[0]];
  // Each start is [title, how the app refused it (null: it started), its turn, its assignment id, its gate].
  const left = list => {
    const given = starts(list.map(([title, refusal, turn, id, gate = 'G1']) => [title, refusal || started, 12 - turn, Boolean(refusal),
      { prompt: `Gate: ${gate}\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: ${id}\n${title}` }]));
    given.calls.forEach((call, index) => { call.turn = list[index][2]; });
    return waiting.waitingLaunches({ ...given, nowMs: NOW }).entries.map(entry => entry.title);
  };
  // The real ones: #1807's build, and #1005's, whose newer build was refused once itself before it started.
  assert.deepEqual(left([['G1 #1807 next build (parked)', denied, 1, 'g1-1807-1'], ['G1 #1807: merge hold for held dependencies, row 101 (parked)', null, 2, 'g1-1807-2']]), []);
  assert.deepEqual(left([['G1 #1005 next slice (parked)', denied, 1, 'g1-1005-next'], ['G1 #1005 next slice (parked)', remote, 2, 'g1-1005-next'],
    ['G1 #1005 rows 65-66 (parked)', remote, 3, 'g1-1005-4'], ['G1 #1005 rows 65-66 (parked)', null, 4, 'g1-1005-4']]), []);
  assert.deepEqual(left([['Review', go, 1, 'g2-7-1', 'G2'], ['Review of PR 9', null, 2, 'g2-7-pr9-1', 'G2']]), [], 'a review parked before its pull request existed');
  // What still needs its start keeps waiting.
  for (const [why, list] of Object.entries({
    'another task': [['A', denied, 1, 'g1-7-a'], ['B', null, 2, 'g1-8-b']],
    'another gate': [['A', denied, 1, 'g1-7-a'], ['B', null, 2, 'g2-7-b', 'G2']],
    'a start before the refusal': [['B', null, 1, 'g1-7-b'], ['A', denied, 2, 'g1-7-a']],
    'one started beside it in the same turn': [['A', denied, 1, 'g1-7-a'], ['B', null, 1, 'g1-7-b']],
    'a review of a pull request the later start does not name': [['A', denied, 1, 'g2-7-pr9-2', 'G2'], ['B', null, 2, 'g2-7-3', 'G2']],
    // Two builds of #1808 were refused together at 02:33 UTC on 22 Dec 2026 and tried again at 03:11: the first one
    // that starts must not end the other.
    'two refused in one turn': [['A', remote, 1, 'g1-1808-gatechats'], ['B', remote, 1, 'g1-1808-blockers'], ['B', null, 2, 'g1-1808-blockers']],
    // PR 2292 G2 M1: B's retries replaced the turn it was first tried in, so A read as the older start. Red on da6a928.
    'two refused in one turn, B refused again before it starts': [['A', remote, 1, 'g1-7-a'], ['B', remote, 1, 'g1-7-b'], ['B', go, 2, 'g1-7-b'], ['B', null, 3, 'g1-7-b']],
    'the same by the safety check, B renamed on its retries': [['A', denied, 1, 'g1-7-a'], ['B', denied, 1, 'g1-7-b'], ['B at new head', denied, 2, 'g1-7-b (round 2)'], ['B at new head', null, 3, 'g1-7-b']],
    'three refused in one turn, one started per turn': [['A', remote, 1, 'g1-7-a'], ['B', remote, 1, 'g1-7-b'], ['C', remote, 1, 'g1-7-c'], ['B', null, 2, 'g1-7-b'], ['C', remote, 2, 'g1-7-c'], ['C', null, 3, 'g1-7-c']],
    'B first refused by a launch check': [['A', denied, 1, 'g1-7-a'], ['B', OPENINGS.known[0], 1, 'g1-7-b'], ['B', null, 2, 'g1-7-b']],
    'both first refused over a day ago': [['A', denied, -20, 'g1-7-a'], ['B', denied, -20, 'g1-7-b'], ['A', denied, 2, 'g1-7-a'], ['B', denied, 3, 'g1-7-b'], ['B', null, 4, 'g1-7-b']],
    // Tried again after B was first tried, so still wanted beside it, though its own first try is the older one.
    'A tried again after B': [['A', denied, 1, 'g1-7-a'], ['B', remote, 2, 'g1-7-b'], ['A', denied, 3, 'g1-7-a'], ['B', null, 4, 'g1-7-b']],
    'the same, that try refused by a launch check': [['A', denied, 1, 'g1-7-a'], ['B', remote, 2, 'g1-7-b'], ['A', OPENINGS.known[0], 3, 'g1-7-a'], ['B', null, 4, 'g1-7-b']],
    // PR 2292 G2 L1: a fix round is no newer version of the next build. Red on da6a928.
    'a fix round of a pull request, beside the next build': [['A', denied, 1, 'g1-7-next'], ['B', null, 2, 'g1-7-pr9-2']],
    'a plan for a pull request, beside the next plan': [['A', denied, 1, 'g0-7-next', 'G0'], ['B', null, 2, 'g0-7-x (issue #7, PR 9)', 'G0']],
  })) assert.deepEqual(left(list), ['A'], why);
  // A title used again after its start went through is a new start, so its first try is its own.
  assert.deepEqual(left([['Next build', null, 1, 'g1-7-1'], ['A', denied, 2, 'g1-7-a'], ['Next build', remote, 3, 'g1-7-3'], ['Next build', null, 4, 'g1-7-3']]), []);
});

// PR 2268 G2 M1: a denied start waits with its same brief whenever it was made, so it covers its gate at any age (the
// landing route's `review`, the ready line's and parked gates' `next`), and `next` also when its brief names no pull
// request yet. A start refused for its turn still covers only work that came before it. Red on 5d590c8.
test('red-first (PR 2268 G2 M1): a waiting denied start covers its gate whatever its age, and with no pull request named', () => {
  const brief = id => ({ prompt: `Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: ${id}\nReview the work.` });
  const cover = (opening, id) => waiting.coverOf(waiting.waitingLaunches({ ...starts([['Review 7', opening, 4, true, brief(id)]]), nowMs: NOW }).entries);
  const since = NOW - HOUR;
  const denied = cover(OPENINGS.denied[0], 'g2-7-pr9-1');
  assert.deepEqual([denied.review(9, since), denied.next('G2', 7, [9], since), denied.next('G2', 7, [], since)], [true, true, true]);
  assert.deepEqual([denied.review(10, since), denied.next('G2', 7, [10], since), denied.next('G2', 8, [9], since)], [false, false, false], 'another pull request or task');
  const parked = cover(OPENINGS.denied[0], 'g2-7-1');
  assert.deepEqual([parked.next('G2', 7, [9], since), parked.next('G1', 7, [9], since)], [true, false], 'a review parked before its pull request existed');
  const go = cover(OPENINGS.go[0], 'g2-7-pr9-1');
  assert.deepEqual([go.review(9, since), go.next('G2', 7, [9], since), go.next('G2', 7, [9], NOW - 5 * HOUR)], [false, false, true], 'a start refused for its turn, as before');
});
