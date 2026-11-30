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
  known: [
    'PreToolUse:mcp__ccd_session__start_session hook error: Toolkit gate launch check: the brief has no Route line.',
    'Proposal task_b0c327da is no longer pending, so there is nothing to start.',
    'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [...]',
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

test('line: one form normally, the desktop form when Remote Control refused any', () => {
  assert.equal(waiting.line([]), '');
  assert.equal(waiting.line([{ title: 'G1 fixture', kind: 'go' }]), 'Waiting on you: say go to start 1 session: G1 fixture');
  assert.equal(waiting.line([{ title: 'A, part 1', kind: 'go' }, { title: 'B', kind: 'desktop' }]), 'Waiting on you: say go in the desktop app to start 2 sessions: A, part 1; B');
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
  assert.match(two.out, /^Waiting on you: say go in the desktop app to start 2 sessions: G1 fixture; Agent UAT #34\n/);
  assert.match(two.out, /- G1 fixture \(refused: say go\)\n {2}assignment: g1-1430-x; Agent UAT: none\n {2}brief:\n {4}Gate: G1/);
  assert.match(two.out, new RegExp(`- Agent UAT #34 \\(refused over Remote Control: say go in the desktop app\\)\\n {2}assignment: none; Agent UAT: #34 at ${HEAD}`));
  write([['t1', 'G1 fixture', started, false, 'Build it.']]);
  assert.deepEqual(run(), { code: 0, out: 'No waiting launches.\n' });
  let out = '';
  assert.equal(waiting.main(['list'], { environment: { CLAUDE_CONFIG_DIR: dir }, stdout: { write: text => { out += text; } } }), 1, 'no session id');
  assert.equal(waiting.main(['other'], { environment: {}, stdout: { write: () => {} } }), 2);
});
