'use strict';

// What this computer sees of a gate's chat (#1808 row 258; skills/github-program-reconciler/scripts/programme-chat-signs.cjs).
// A checkpoint is written only as a turn ends, so a builder in one long turn read as quiet while it worked, and one
// stopped at a usage limit, waiting for the owner or parked read as quiet too. Each test reads real files in the shapes
// the desktop app and Claude Code write: the app's session file and the chat's transcript.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const SCRIPTS = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');
const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
const { ChatSigns, SEEN_STEP_MS } = require(path.join(SCRIPTS, 'programme-chat-signs.cjs'));
const { FIRST_TURN_LINE } = require('../scripts/toolkit-gate-brief.cjs');
const { CHILD, HOUR, NOW, builderCli, builderDoc, fixture, iso, readyTurn, returnText, turnRows, writeSide } = require('./support/owed-check-fixture.cjs');

const MINUTE = 60000;
const LAUNCHED = NOW - 9 * HOUR;
const READY = { seen: true, stopped: true };

// A build of task 1 in chat 1, launched 9 hours ago; its chat's file says its newest turn ended at `ended` (0: still in one).
function chat(t, rows, { ended = NOW - HOUR, doc = {}, ready = READY, entry = {} } = {}) {
  const fx = fixture(t).desktop({}, [builderDoc(1, { lastTurnEdgeAt: ended, latestUserFrameAt: ended ? ended - 10 * MINUTE : NOW - 5 * HOUR, ...doc })]);
  if (rows) writeSide(fx, rows, { cli: builderCli(1), folder: 'builder-1' });
  const outcome = { issue: 1, class: 'COMMITTED', parent: 421, order: 1 };
  let task = state.newChild({ repository: 'toolkit-test-fixture/owed', outcome });
  task = state.recordGateSession(state.assignGate(task, { assignment: 'g1-1-a', role: 'G1', now: iso(LAUNCHED) }), { assignment: 'g1-1-a', host: 'claude-code', session: CHILD(1) });
  task.private.gate_sessions = task.private.gate_sessions.map(one => ({ ...one, at: iso(LAUNCHED), ...entry }));
  const signs = new ChatSigns({ env: { ...fx.deps.env, CLAUDE_CONFIG_DIR: fx.dir }, deps: fx.deps, ready });
  const noted = signs.note(task);
  assert.deepEqual(state.validateChild(noted), [], 'what it writes is valid');
  return { fx, task, noted, entry: noted.private.gate_sessions[0], signs };
}
const says = (text, at = NOW - HOUR) => { const rows = turnRows({ from: 'message', calls: [], cli: builderCli(1), endedAt: at, tag: 'said' }); rows.at(-1).message.content[0].text = text; return rows; };
// The reply Claude Code writes when the account's usage limit is reached.
const limited = (resetsAt, at = NOW - HOUR) => { const rows = says('You have hit your weekly limit.', at); Object.assign(rows.at(-1), { isApiErrorMessage: true, apiError: 'usage_limit_reached', apiErrorParams: { rate_limit_info: { resetsAt } } }); return rows; };
const uses = (name, input, at = NOW - HOUR) => { const rows = turnRows({ from: 'message', calls: [], cli: builderCli(1), endedAt: at, tag: 'asks' }); rows.at(-1).message.content = [{ type: 'tool_use', id: 'ask_1', name, input }]; return rows; };
const LAST = iso(NOW - HOUR - 1000);

test('red-first (#1808 row 258): a pass on the controller\'s computer records the stop and the page says it; the cloud sweep reads no chat', t => {
  const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
  const { CHAT_STOP_READERS_SINCE } = require(path.join(SCRIPTS, 'programme-readers.cjs'));
  const cli = require(path.join(SCRIPTS, 'programme.cjs'));
  const { fx, task } = chat(t, limited((NOW + 40 * HOUR) / 1000));
  const pass = cloud => {
    const repository = 'acme/app';
    const github = new FakeGitHub({ repository, store: 'acme/state-store' });
    github.clock = NOW;
    const binding = state.validateBinding({ schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }], min_toolkit: CHAT_STOP_READERS_SINCE,
      store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'] });
    github.addIssue(421, { body: '## CURRENT\n' });
    github.addIssue(1, { parent: 421 });
    const store = new state.StateStore({ transport: github, store: binding.store, now: () => iso(NOW), toolkitVersion: CHAT_STOP_READERS_SINCE, readers: true });
    const outcome = { issue: 1, class: 'COMMITTED', parent: 421, order: 1 };
    store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: [outcome] }), { session: 'controller-1', prefix: 'INT-TK421-' }, {}), { sha: null, previous: null });
    store.write('child', 1, { ...task, repository }, { sha: null, previous: null });
    cli.main(['refresh', ...(cloud ? ['--scheduled'] : []), '--json'], { transport: github, binding, originUrl: `https://github.com/${repository}.git`, repoRoot: fx.dir, toolkitVersion: CHAT_STOP_READERS_SINCE,
      now: () => iso(NOW), passClock: () => NOW, lockFile: null, attentionDir: path.join(fx.dir, 'attention'), stdout: { write: () => {} }, stderr: { write: () => {} },
      chats: { env: { ...fx.deps.env, CLAUDE_CONFIG_DIR: fx.dir }, deps: fx.deps },
      environment: cloud ? { GITHUB_ACTIONS: 'true', TOOLKIT_PROGRAMME_CLOUD_SWEEP: '1', SWEEP_LOGIN: 'example-bot', GITHUB_REPOSITORY_OWNER: 'acme' } : {} });
    return { stopped: store.read('child', 1).doc.private.gate_sessions[0].stopped, page: github.issues.get(421).body };
  };
  const here = pass(false);
  assert.equal(here.stopped?.why, 'limit');
  assert.match(here.page, /\|#1\|WORKING · IN PROGRESS · 1 lane\|new build - G1, stopped at a usage limit(?: until [^|]+)?\|/);
  assert.equal(pass(true).stopped, undefined);
});

test('red-first (#1808 row 258): a chat in one long turn is seen at its newest row, an hour or more after the last sign', t => {
  const rows = says('Still building.', NOW - 30 * MINUTE);
  const { entry } = chat(t, rows, { ended: 0 });
  assert.equal(entry.seen_at, rows.at(-1).timestamp);
  const fresh = chat(t, rows, { ended: 0, entry: { seen_at: iso(Date.parse(rows.at(-1).timestamp) - SEEN_STEP_MS + 1) } });
  assert.equal(fresh.noted, fresh.task, 'a sign under an hour newer writes nothing');
});

test('red-first (#1808 row 258): a chat stopped at a usage limit, waiting for the owner, handed over or parked is noted with why', t => {
  const resets = (NOW + 40 * HOUR) / 1000;
  assert.deepEqual(chat(t, limited(resets)).entry.stopped, { why: 'limit', at: LAST, until: iso(NOW + 40 * HOUR) });
  assert.deepEqual(chat(t, limited(null)).entry.stopped, { why: 'limit', at: LAST }, 'with no reset time given');
  assert.deepEqual(chat(t, uses('AskUserQuestion', { questions: [] })).entry.stopped, { why: 'owner', at: LAST });
  assert.deepEqual(chat(t, uses('mcp__ccd_turn__wrap_up', { ask: 'Which copy?', recap: 'x' })).entry.stopped, { why: 'owner', at: LAST });
  assert.equal(chat(t, uses('mcp__ccd_turn__wrap_up', { recap: 'Done.' })).entry.stopped, undefined, 'a box with no question asks nothing');
  // A question that the app refused was never shown.
  for (const [name, input] of [['mcp__ccd_turn__wrap_up', { ask: 'Which copy?', recap: 'x' }], ['AskUserQuestion', { questions: [] }]]) for (const [id, more, why] of [['ask_1', { is_error: true }, undefined], ['ask_9', { is_error: true }, 'owner'], ['ask_1', {}, /wrap_up/.test(name) ? 'owner' : undefined]]) {
    const rows = uses(name, input), last = rows.at(-1);
    rows.push({ ...last, type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'x', ...more }] } });
    assert.equal(chat(t, rows).entry.stopped?.why, why, `${name}, ${id}, ${JSON.stringify(more)}`);
  }
  assert.deepEqual(chat(t, readyTurn({ n: 1, text: returnText(), endedAt: NOW - HOUR })).entry.stopped, { why: 'returned', at: LAST });
  const parked = turnRows({ from: 'brief', cli: builderCli(1), endedAt: NOW - HOUR });
  parked[0].message.content = `Gate: G1\n${FIRST_TURN_LINE}`;
  parked.at(-1).message.content[0].text = 'READY';
  assert.deepEqual(chat(t, parked).entry.stopped, { why: 'parked', at: LAST });
});

test('red-first (#1808 row 258): the board reads those signs: at work, or stopped and why, never quiet', t => {
  const reads = ({ noted }) => { const outcome = { issue: 1, class: 'COMMITTED', parent: 421, order: 1 };
    return state.taskBand(outcome, noted, state.boardFacts({ outcomes: [outcome], attention: [] }, new Map([[1, noted]]), { now: NOW, journals: new Map([[1, new Map([['g1-1-a', iso(NOW - 8 * HOUR)]])]]) })).reason; };
  const working = chat(t, says('Still building.', NOW - 30 * MINUTE), { ended: 0 });
  assert.match(reads({ noted: working.task }), /^G1 quiet since/, 'by its checkpoints alone it reads quiet');
  assert.equal(reads(working), 'G1');
  assert.match(reads(chat(t, limited((NOW + 40 * HOUR) / 1000))), /^G1 stopped at a usage limit since .* SGT, which resets .* SGT$/);
});

test('(#1808 row 258): a chat that went on after its stop loses the note, and one still stopped writes nothing new', t => {
  const stopped = { why: 'limit', at: iso(NOW - 6 * HOUR) };
  const on = chat(t, says('Back at it.', NOW - 30 * MINUTE), { ended: 0, entry: { stopped } });
  assert.equal(on.entry.stopped, undefined);
  const answered = [...uses('AskUserQuestion', { questions: [] }, NOW - 2 * HOUR), ...turnRows({ from: 'message', cli: builderCli(1), endedAt: NOW - 30 * MINUTE, tag: 'after' })];
  assert.notEqual(chat(t, answered).entry.stopped?.why, 'owner', 'the owner answered');
  const same = chat(t, limited(null), { entry: { stopped: { why: 'limit', at: LAST } } });
  assert.equal(same.noted, same.task);
});

const task1 = { issue: 1, class: 'COMMITTED', parent: 421, order: 1 };
const rowOf = (noted, journal) => state.taskBand(task1, noted, state.boardFacts({ outcomes: [task1], attention: [] }, new Map([[1, noted]]), { now: NOW, journals: new Map([[1, new Map([['g1-1-a', iso(journal)]])]]) })).reason;

// PR 2305 G2 L1: a sign was written only when an hour newer than the last, so a row said quiet up to an hour early.
test('red-first (#1808 row 258): near the quiet limit every newer sign is written, so no row says quiet early or gives an older time', t => {
  const seen = (last, recorded) => chat(t, says('Running the tests.', NOW - last * MINUTE), { ended: 0, entry: { seen_at: iso(NOW - recorded * MINUTE) } });
  const at = minutes => iso(NOW - minutes * MINUTE - 1000);
  const working = seen(125, 181);
  assert.equal(working.entry.seen_at, at(125));
  assert.equal(rowOf(working.noted, NOW - 8 * HOUR), 'G1');
  assert.equal(seen(65, 121).entry.seen_at, at(65), 'so the hourly sweep, which reads no chat, does not say it either');
  assert.match(rowOf(seen(185, 239).noted, NOW - 8 * HOUR), /^G1 quiet since 2026-11-23 16:54 SGT/, 'the time is the chat\'s last row');
  const early = seen(65, 119);
  assert.equal(early.noted, early.task, 'further from the limit an hour still passes between two writes');
});

// PR 2305 G2 L2.
test('red-first (#1808 row 258): a hand-over reads as one with a question in its end box, or with a notice after it that did nothing', t => {
  const box = { name: 'mcp__ccd_turn__wrap_up', input: { ask: 'Start the review?', recap: 'PR ready.' } };
  const over = (extra = {}) => readyTurn({ n: 1, text: returnText(), endedAt: NOW - 2 * HOUR, ...extra });
  const notice = (calls, text = 'That watch ended as expected.') => { const rows = turnRows({ from: 'task', calls, cli: builderCli(1), endedAt: NOW - HOUR, tag: 'notice' }); rows.at(-1).message.content[0].text = text; return rows; };
  const why = (rows, options) => chat(t, rows, options).entry.stopped?.why;
  assert.equal(why(over({ calls: [box] }), { ended: NOW - 2 * HOUR }), 'returned');
  // The app stamps the notice's turn as it starts and leaves the last message's time as it was.
  const stamped = { ended: NOW - HOUR - 10 * MINUTE, doc: { latestUserFrameAt: NOW - 3 * HOUR } };
  assert.equal(why([...over(), ...notice([])], stamped), 'returned');
  assert.equal(why([...over(), ...notice([{ name: 'Bash', input: { command: 'gh pr checks 21' } }])], stamped), 'returned', 'a look at the checks takes nothing back');
  assert.equal(why([...over(), ...notice([{ name: 'Edit', input: { file_path: 'a' } }])], stamped), undefined, 'one that went on building does');
  assert.equal(why([...over(), ...notice([{ name: 'AskUserQuestion', input: { questions: [] } }]).slice(0, 2)], stamped), 'owner', 'and an open question after it is the owner\'s');
});

test('red-first (#1808 row 258): a held chat that got its go-ahead from another chat is not parked', t => {
  const brief = turnRows({ from: 'brief', cli: builderCli(1), endedAt: NOW - 9 * HOUR });
  brief[0].message.content = `Gate: G1\n${FIRST_TURN_LINE}`;
  const went = chat(t, [...brief, ...says('Building.')]);
  assert.equal(went.entry.stopped, undefined);
  assert.equal(went.entry.seen_at, LAST);
});

test('red-first (#1808 row 259): a stopped chat\'s row counts its quiet time from the stop, not from an older checkpoint', t => {
  const { noted } = chat(t, readyTurn({ n: 1, text: returnText(), endedAt: NOW - 4 * HOUR }), { ended: NOW - 4 * HOUR });
  assert.equal(rowOf(noted, NOW - 8 * HOUR), "G1 handed over, controller's step; quiet since 2026-11-23 15:59 SGT");
});

test('(#1808 row 258): a chat it cannot be sure of gets no sign: no session file, an archived one, no transcript, a damaged file, a closed or other host\'s session', t => {
  const rows = limited(null);
  for (const [what, options, given = rows] of [
    ['archived', { doc: { isArchived: true } }], ['no transcript', {}, null], ['closed', { entry: { closed_at: iso(NOW - HOUR) } }], ['another host', { entry: { host: 'codex-app' } }],
    ['readers not ready', { ready: { seen: false, stopped: false } }],
  ]) { const read = chat(t, given, options); assert.equal(read.noted, read.task, what); }
  const none = chat(t, rows);
  const file = path.join(none.fx.sessions, `${CHILD(1)}.json`);
  const again = () => new ChatSigns({ env: { ...none.fx.deps.env, CLAUDE_CONFIG_DIR: none.fx.dir }, deps: none.fx.deps, ready: READY }).note(none.task);
  fs.writeFileSync(file, 'damaged');
  assert.equal(again(), none.task, 'damaged');
  fs.rmSync(file);
  assert.equal(again(), none.task, 'not a chat of this computer');
});

test('(#1808 row 258): the stop key waits for its own readers release, the older sign does not', t => {
  const seenOnly = { seen: true, stopped: false };
  assert.equal(chat(t, limited(null), { ready: seenOnly }).entry.stopped, undefined);
  assert.ok(chat(t, says('Still building.', NOW - 30 * MINUTE), { ended: 0, ready: seenOnly }).entry.seen_at);
});
