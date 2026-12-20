'use strict';

// #1467 S1 (R3, INT-TK421-1581), M3 rows 4 and 5 of the G0 plan: when the owner's own message opens a turn,
// Claude Code's prompt hook (repo/scripts/toolkit-governance-hook.cjs) tells the agent to start the session
// starts the app refused earlier, first, before any other tool call (toolkit-claude-waiting-launches.cjs
// promptContext). A message from another session, a side-session event, a task notification, a host
// reminder, a message sent into a running turn, a cloud session, a launched session and an ungoverned
// folder get nothing. Red on 1eb40a2: the prompt hook added nothing, so the controller only learnt of a
// waiting start at a turn-end stop that told it to ask the owner to "say go".

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const claudeHook = require('../scripts/toolkit-governance-hook.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const waiting = require('../scripts/toolkit-claude-waiting-launches.cjs');
const support = require('./toolkit-governed-fixture-support.cjs');
const { LAUNCHER_MARKERS } = require('../scripts/toolkit-governed-repo.cjs');

const SESSION = '00000000-0000-4000-8000-0000000000d1';
const NOW = Date.parse('2026-12-06T12:00:00Z');
const MIN = 60000;
const iso = ms => new Date(ms).toISOString();
const REMOTE = "Not started: The user is working over Remote Control, and this turn didn't begin with a message from them (theirs joined work already under way, or the turn began by itself).";
const OWN_WORDS = "Start sessions only on the user's own words to you here; this turn runs an automated event, another session's message, or the task another session gave you.";

// Transcript rows as Claude Code writes them, shapes only (the 5 Dec refusal and the 6 Dec queued message).
const row = (fields, minutesAgo) => ({ sessionId: SESSION, timestamp: iso(NOW - minutesAgo * MIN), ...fields });
const refused = (id, title, text, minutesAgo, prompt = `Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nAssignment: g1-${id}\nBuild ${title}.`) => [
  row({ type: 'assistant', message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name: 'mcp__ccd_session__start_session', input: { initiation: 'user_asked', title, prompt } }] } }, minutesAgo),
  row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }], is_error: true }] } }, minutesAgo),
];
const turnEnd = minutesAgo => [
  row({ type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] } }, minutesAgo),
  row({ type: 'system', subtype: 'stop_hook_summary', toolUseID: `stop-${minutesAgo}`, hookErrors: [] }, minutesAgo),
];
const turnOpens = (index, minutesAgo, owner = false) => [row({ type: 'user', turnPosition: { promptIndex: index, turnIndex: index },
  ...(owner ? { origin: { kind: 'human' }, turnOrigin: 'human' } : { isMeta: true, turnOrigin: 'system' }), message: { role: 'user', content: owner ? 'K' : '<side-sessions-event>done</side-sessions-event>' } }, minutesAgo)];
const running = minutesAgo => [row({ type: 'assistant', message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'toolu_run', name: 'Bash', input: { command: 'git status' } }] } }, minutesAgo)];

// The row the app writes for a prompt before the prompt hook runs (#2069 S1), by who sent it, as the 12-13 Dec
// 2026 controller chat wrote them; `none` writes no row (a message the app queued into a running turn).
const OPENERS = Object.freeze({
  owner: { origin: { kind: 'human' }, turnOrigin: 'human', promptSource: 'sdk' },
  host: { turnOrigin: 'host_synthetic', promptSource: 'sdk' },
  idle: { isMeta: true, turnOrigin: 'system', promptSource: 'system' },
  peer: { isMeta: true, origin: { kind: 'peer', from: 'local_00000000-0000-4000-8000-000000000077' }, turnOrigin: 'peer', promptSource: 'system' },
  task: { origin: { kind: 'task-notification' }, turnOrigin: 'task_notification', promptSource: 'system' },
  continuation: { isMeta: true, origin: { kind: 'auto-continuation' }, turnOrigin: 'auto_continuation', promptSource: 'system' },
  none: null,
});
let prompts = 0;

function fixture(t, rows, { governed = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waiting-prompt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const work = path.join(dir, 'work');
  fs.mkdirSync(home, { recursive: true });
  support.makeGoverned(work, 'waiting', { home });
  const transcript = path.join(dir, 'projects', 'chat', `${SESSION}.jsonl`);
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  const write = list => fs.writeFileSync(transcript, `${list.map(item => JSON.stringify(item)).join('\n')}\n`);
  write(rows);
  // `by` is who sent the message (OPENERS); `row` overrides fields of its opening row; `promptId` is the id the
  // hook input carries (the row's own by default).
  const prompt = (text, { environment = {}, cwd = work, by = 'owner', row: fields = {}, promptId } = {}) => {
    prompts += 1;
    const id = `00000000-0000-4000-8000-${String(prompts).padStart(12, '0')}`;
    const index = Math.max(0, ...rows.map(item => item.turnPosition?.turnIndex).filter(Number.isInteger)) + 1;
    write(OPENERS[by] === null ? rows : [...rows, row({ type: 'user', promptId: id, turnPosition: { promptIndex: index, turnIndex: index }, ...OPENERS[by], message: { role: 'user', content: text }, ...fields }, 0)]);
    const stubGate = { ...gate, PromptHold: class { decide() { return { action: 'pass' }; } }, sessionIdOf: () => SESSION };
    const options = { gate: stubGate, mergeHold: { recordPromptNote: () => ({ count: 0, note: '' }) }, sessionRules: { given: () => null }, environment, nowMs: NOW,
      localAppData: path.join(dir, 'local'), governanceState: () => (governed ? { state: 'ENABLED', programme_records_bind: true } : { state: 'DISABLED' }) };
    const input = { cwd, prompt: text, session_id: SESSION, transcript_path: transcript, hook_event_name: 'UserPromptSubmit', prompt_id: promptId === undefined ? id : promptId };
    if (promptId === null) delete input.prompt_id;
    const out = claudeHook.respond('UserPromptSubmit', input, options);
    return out.hookSpecificOutput?.additionalContext || '';
  };
  return { prompt, work, dir };
}

// One automated turn whose starts the app refused, then its turn end: what the owner's next message meets.
const WAITING_ROWS = [...turnOpens(1, 30), ...refused('toolu_a', 'G1 alpha', OWN_WORDS, 29), ...refused('toolu_b', 'G2 beta', REMOTE, 28), ...turnEnd(27)];
const START_FIRST = /^Toolkit waiting session starts: the app refused these 2 session starts earlier, and they wait for a turn the owner's own message opens, which this message does\. Start them first, before any other tool call, each with its same title and brief: G1 alpha; G2 beta\. Briefs: node "[^"]+toolkit-claude-waiting-launches\.cjs" list\. If one is refused again, never retry it in this turn\. The owner owes no go-ahead for them\.$/;

test('S1 M3 row 4: the owner\'s own message opening a turn gets the start-first context, ahead of anything else', t => {
  const fx = fixture(t, WAITING_ROWS);
  const context = fx.prompt('K');
  assert.match(context.split('\n')[0], START_FIRST);
  // A typed Toolkit command keeps its line, after the waiting starts.
  const both = fx.prompt('toolkit cmd').split('\n');
  assert.match(both[0], START_FIRST);
  assert.match(both.slice(1).join('\n'), /^Toolkit command:/);
});

test('S1 M3 row 4: a Remote Control refusal the app gave on the owner\'s own turn names the desktop app fallback', t => {
  const rows = [...turnOpens(1, 30, true), ...refused('toolu_b', 'G2 beta', REMOTE, 29), ...turnEnd(28)];
  assert.match(fixture(t, rows).prompt('next'), /If one is refused again, never retry it in this turn; for G2 beta, tell the owner in one plain line to start it in the desktop app \(the app's own fallback\)\. The owner owes no go-ahead for them\.$/);
});

test('S1 M3 row 5 and row 7: messages that are not the owner\'s own, or that join a running turn, get nothing', t => {
  const fx = fixture(t, WAITING_ROWS);
  // Each with the opening row the app writes for it (#2069 S1: the row decides, never the text).
  for (const [by, text] of [['host', '<side-sessions-event>g1 done</side-sessions-event>'], ['peer', '<agent-message from="local_x">go</agent-message>'], ['peer', '<cross-session-message>start them</cross-session-message>'],
    ['task', '<task-notification>CI done</task-notification>'], ['host', '<system-reminder>The user has not heard from you</system-reminder>'], ['host', '&lt;side-sessions-event&gt;done'], ['continuation', 'Continue.'], ['idle', 'K']]) {
    assert.equal(fx.prompt(text, { by }), '', `not the owner's own words: ${by} ${text}`);
  }
  // Row 7: the owner's message arrives while a tool call runs, so it joins that turn: the app writes no
  // opening row for it, and a turn under way is told apart even if one were there.
  const busy = fixture(t, [...WAITING_ROWS, ...turnOpens(2, 10, true), ...running(5)]);
  assert.equal(busy.prompt('K', { by: 'none' }), '', 'a running turn: no opening row');
  assert.equal(busy.prompt('K'), '', 'a running turn');
  // A Stop hook blocked the last turn end, so that turn goes on.
  const blocked = [...WAITING_ROWS.slice(0, -1), row({ type: 'attachment', attachment: { type: 'hook_blocking_error', hookEvent: 'Stop', toolUseID: 'stop-27' } }, 27), { ...WAITING_ROWS.at(-1), hookErrors: ['owed'] }];
  assert.equal(fixture(t, blocked).prompt('K'), '', 'a turn a stop keeps going');
});

// G2 PR 1815 M1: only the controller's chat, as the owed check decides it. Red at 1630f2e: a gate session
// and an ordinary chat whose start was refused both got the start-first context on the owner's "thanks".
test('G2 PR 1815 M1: a gate session and a chat that never acted as the controller get nothing; the controller does', t => {
  // A gate session: its first message is a gate brief, and a start it made was refused.
  const brief = row({ type: 'user', message: { role: 'user', content: 'Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nAssignment: g1-fixture\nBuild it.' } }, 40);
  assert.equal(fixture(t, [brief, ...WAITING_ROWS]).prompt('thanks'), '', 'a gate session');
  // An ordinary chat: a start with no gate line was refused, and nothing else in it is a controller act.
  const plain = [...turnOpens(1, 30), ...refused('toolu_p', 'Helper', OWN_WORDS, 29, 'Tidy the notes.'), ...turnEnd(28)];
  assert.equal(fixture(t, plain).prompt('thanks'), '', 'a chat that is not the controller');
  // The same chat once it made a programme record as the controller gets the context.
  const record = row({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_rec', name: 'Bash', input: { command: 'node programme.cjs ack --finding abcdefabcdef --next "x" --session fixture --controller' } }] } }, 35);
  assert.match(fixture(t, [record, ...plain]).prompt('thanks'), /^Toolkit waiting session starts: the app refused this session start earlier.*: Helper\./);
});

// G2 PR 1815 L3: the owner interrupted the last turn during a tool call, so their next message opens a turn.
// Red at 1630f2e: the rejected tool result read as a turn under way, and the context was dropped.
test('G2 PR 1815 L3: the owner\'s message after an interrupt gets the start-first context', t => {
  const interrupted = [...WAITING_ROWS, ...turnOpens(2, 10, true), ...running(9),
    row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_run', content: "The user doesn't want to proceed with this tool use. The tool use was rejected.", is_error: true }] } }, 9),
    row({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }, 9)];
  assert.match(fixture(t, interrupted).prompt('K').split('\n')[0], START_FIRST);
});

test('S1: nothing when nothing waits, when a later start went through, outside a governed repository, in the cloud or in a launched session', t => {
  assert.equal(fixture(t, [...turnOpens(1, 30), ...turnEnd(29)]).prompt('K'), '', 'nothing refused');
  const startedLater = [...WAITING_ROWS, ...turnOpens(2, 20, true),
    row({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_c', name: 'mcp__ccd_session__start_session', input: { title: 'G1 alpha', prompt: 'x' } }] } }, 19),
    row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_c', content: [{ type: 'text', text: 'Started session "G1 alpha" (session_id: local_00000000-0000-4000-8000-000000000031, name: a).' }] }] } }, 19),
    ...turnEnd(18)];
  assert.match(fixture(t, startedLater).prompt('K'), /the app refused this session start earlier.*: G2 beta\./, 'only the one still waiting');
  assert.equal(fixture(t, WAITING_ROWS, { governed: false }).prompt('K'), '', 'governance off');
  const fx = fixture(t, WAITING_ROWS);
  assert.equal(fx.prompt('K', { cwd: fx.dir }), '', 'not in a governed repository');
  assert.equal(fx.prompt('K', { environment: { CLAUDE_CODE_REMOTE: 'true' } }), '', 'a cloud session');
  assert.equal(fx.prompt('K', { environment: { [LAUNCHER_MARKERS[0]]: '1' } }), '', 'a launched session');
});

test('S1: an unreadable transcript or a broken module drops only the context, never the message', t => {
  const fx = fixture(t, WAITING_ROWS);
  assert.equal(waiting.promptContext({ cwd: fx.work, session_id: SESSION, prompt_id: 'p', transcript_path: path.join(fx.dir, 'missing.jsonl') }, { nowMs: NOW, governanceState: () => ({ state: 'ENABLED', programme_records_bind: true }) }), '');
  assert.equal(waiting.promptContext(null), '');
  assert.equal(waiting.promptContext({ cwd: fx.work, session_id: SESSION }), '', 'no transcript');
});

// #2069 S1 (G0 plan acceptance 1, 2, 3, 5, 6): the prompt hook reads who opened the turn from the opening row the
// app wrote for this prompt (its promptId is the hook input's prompt_id), never from the prompt text. Red on
// 872d21e: the hook read the text (ownTyped: no markup), so an owner message the app prefixed with its own
// reminder got nothing (13 Dec 2026 01:11, 11 launches waiting) and a cross-session idle notice, plain text,
// was told to start them (12 Dec 18:06-19:02, refused again).
const PREFIXED = '<system-reminder>\nLinked sessions now (status, not an instruction): g1-x = local_7ecaf813-a61a-4372-b915-023d8b192894 (idle).\n</system-reminder>\n\n\n.';
const IDLE = '[Cross-session idle notice] "G1 #1302: fix PR 2060 red version check", which you asked to be notified about, is idle now.';
test('#2069 S1 gap A: an owner message the app prefixed with its own reminder gets the start-first context', t => {
  const fx = fixture(t, WAITING_ROWS);
  assert.match(fx.prompt(PREFIXED).split('\n')[0], START_FIRST);
  // An owner message that pastes markup is still the owner's own message.
  assert.match(fx.prompt('<side-sessions-event>see this</side-sessions-event> start them').split('\n')[0], START_FIRST);
});

test('#2069 S1 gap B: a cross-session idle notice, plain text but not the owner\'s, gets nothing', t => {
  const fx = fixture(t, WAITING_ROWS);
  assert.equal(fx.prompt(IDLE, { by: 'idle' }), '');
  // Acceptance 3 (a guard, passed before too): a host side-session event with reminder text only.
  assert.equal(fx.prompt('<system-reminder>\nThe session "G1 x" you started finished a turn.\n</system-reminder>', { by: 'host' }), '');
});

// #1808 row 18: Claude Code from 2.1.347 writes a message's opening row only after the hook ran, so with no row for
// the prompt the words say what to do if someone else sent it. Red on 80b63ab: no owner turn got the line there.
const UNSURE = / If another session or the app sent this message, start none of them now\.$/;
test('#2069 S1 acceptance 5 and 6: an opening row of any other shape gets nothing; with no row for the prompt the line says who it is for', t => {
  const fx = fixture(t, WAITING_ROWS);
  for (const [name, fields] of [['no turnOrigin', { turnOrigin: undefined }], ['origin not human', { origin: { kind: 'task-notification' } }], ['no origin', { origin: undefined }],
    ['marked meta', { isMeta: true }]]) {
    assert.equal(fx.prompt('K', { row: fields }), '', name);
  }
  for (const [name, options] of [['a compaction summary opens nothing', { row: { isCompactSummary: true } }], ['a row with no turn number opens nothing', { row: { turnPosition: undefined } }],
    ['the row is another prompt\'s', { promptId: '00000000-0000-4000-8000-ffffffffffff' }], ['no row written yet', { by: 'none' }]]) {
    const context = fx.prompt('K', options).split('\n')[0];
    assert.match(context.replace(UNSURE, ''), START_FIRST, name);
    assert.match(context, UNSURE, name);
  }
  assert.equal(fx.prompt('K', { promptId: null }), '', 'no prompt_id in the hook input');
  assert.equal(fx.prompt('K', { promptId: '' }), '', 'an empty prompt_id');
  // The control: the same message with its own row and id.
  assert.match(fx.prompt('K').split('\n')[0], START_FIRST);
  assert.doesNotMatch(fx.prompt('K').split('\n')[0], UNSURE);
  // With no row yet, a message the app marks as its own or another session's still gets nothing.
  for (const text of [IDLE, '<task-notification>CI done</task-notification>', '<system-reminder>\nThe session "G1 x" finished a turn.\n</system-reminder>', '<side-sessions-event>g1 done</side-sessions-event>']) {
    assert.equal(fx.prompt(text, { by: 'none' }), '', text);
  }
});

// PR 2097 G2 L1 (#2069 S2): the reader's two lookup rules. Claude Code 2.1.325 to 2.1.331 reused one prompt id
// across consecutive turns (owner, then a host event, a peer message or a task notification), so the newest
// opening row with the id is this prompt's; and only this chat's own rows count. Each case kills a one-line
// mutant that passed every test before (search oldest first; drop promptContext's own-session filter).
test('PR 2097 G2 L1: the newest opening row with the prompt id decides, and only this chat\'s own rows count', t => {
  const ID = '00000000-0000-4000-8000-00000000c001';
  const opening = (index, minutesAgo, by, fields = {}) => row({ type: 'user', promptId: ID, turnPosition: { promptIndex: index, turnIndex: index }, ...OPENERS[by],
    message: { role: 'user', content: by === 'owner' ? 'K' : '<side-sessions-event>done</side-sessions-event>' }, ...fields }, minutesAgo);
  // An older owner opening, then a newer host event with the same id: the event's prompt gets nothing.
  assert.equal(fixture(t, [...WAITING_ROWS, opening(2, 20, 'owner'), ...turnEnd(19), opening(3, 0, 'host')]).prompt('x', { by: 'none', promptId: ID }), '',
    'older owner row, newer non-owner row');
  // The reverse: an older host event, then the owner's newer opening with the same id.
  assert.match(fixture(t, [...WAITING_ROWS, opening(2, 20, 'host'), ...turnEnd(19), opening(3, 0, 'owner')]).prompt('K', { by: 'none', promptId: ID }).split('\n')[0], START_FIRST,
    'older non-owner row, newer owner row');
  // An owner row another session wrote, with this prompt's id: not this chat's opening.
  assert.match(fixture(t, [...WAITING_ROWS, opening(2, 0, 'owner', { sessionId: '00000000-0000-4000-8000-0000000000ff' })]).prompt('K', { by: 'none', promptId: ID }).split('\n')[0], UNSURE,
    'an owner row of another session proves nothing');
});

// PR 2097 G2 L2 (#2069 S2): an owner message larger than the 256 KB tail (7 of 2,484 owner openings on the owner's
// computer since 20 Nov 2026, all with a pasted image) still gets the start-first line. Red on 19d0b14: its row
// starts before the tail, so the reader never saw it and the message got nothing.
test('PR 2097 G2 L2: an owner message larger than the transcript tail still gets the start-first context', t => {
  const big = `${'K '.repeat(150 * 1024)}start them`;
  const fx = fixture(t, WAITING_ROWS);
  assert.match(fx.prompt(big).split('\n')[0], START_FIRST, 'a 300 KB owner message');
  // Controls: the same size from the app's own event, and an owner message sent into a running turn, get nothing.
  assert.equal(fx.prompt(big, { by: 'host' }), '', 'a 300 KB host event');
  assert.equal(fixture(t, [...WAITING_ROWS, ...turnOpens(2, 10, true), ...running(5)]).prompt(big), '', 'a 300 KB owner message into a running turn');
});

test('PR 2097 G2 L2: the tail reader reads a cut line whole only within its limit, with the entries before it', t => {
  const { readTail } = require('../scripts/toolkit-transcript-tail.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tail-whole-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 't.jsonl');
  const rows = [{ n: 1 }, { n: 2, text: 'x'.repeat(5000) }, { n: 3 }];
  fs.writeFileSync(file, `${rows.map(item => JSON.stringify(item)).join('\n')}\n`);
  const numbers = tail => tail.entries.map(entry => entry.n);
  assert.deepEqual(numbers(readTail(file, 100)), [3], 'the cut line is dropped by default');
  assert.deepEqual(numbers(readTail(file, 100, { wholeLine: 10000 })), [1, 2, 3], 'read whole, with the slice\'s size before it');
  assert.equal(readTail(file, 100, { wholeLine: 10000 }).complete, true);
  assert.deepEqual(numbers(readTail(file, 100, { wholeLine: 1000 })), [3], 'its start is past the limit: still dropped');
  assert.deepEqual(numbers(readTail(file, 1 << 20, { wholeLine: 10 })), [1, 2, 3], 'a slice that holds the whole file');
});

// PR 2097 G2 L5 (#2069 S2): a Projects mention from the project's principal is an owner turn by its row alone, as
// every such row on the owner's computer was (664 since 5 Dec 2026, all from="human" trust="principal"). A mention
// from a sender who is not the principal has not been seen and is left for the owner to decide.
const WAKE = '<wake reason="mention" current-time="2026-12-06T12:00:00Z">\n<project id="p" type="project">\n<message trigger="true" from="human" trust="principal" author-id="a" id="m" sent-at="2026-12-06T12:00:00Z" mention="true">start the queued gates</message>\n</project>\n</wake>';
test('PR 2097 G2 L5: a Projects mention from the principal, as the app writes its row, gets the start-first context', t => {
  const projects = { projectsUserTurn: true, verifiedSlackHumanTurn: true, textNotTyped: true, queueSkipSlashCommands: true };
  assert.match(fixture(t, WAITING_ROWS).prompt(WAKE, { row: projects }).split('\n')[0], START_FIRST);
});

// #1467 row 40 (PR 1877 G2 M1): the advice to keep chained background work short while a start waits reached
// the controller only inside an owed-check stop, so in a turn that refused a start and owed nothing else it
// got nothing (and the owner's line carried advice only the agent can act on). The start_session hook's
// PostToolUseFailure event, which Claude Code sends an MCP tool's error result to, now tells the controller
// at the refusal itself. Red at cd28af8: no such event was handled, and refusalContext did not exist.
const ENABLED = () => ({ state: 'ENABLED', programme_records_bind: true });
const KEEP = /^Toolkit waiting session start: the app refused G1 gamma; it waits for a turn the owner's own message opens, and an owner message sent while this turn runs joins it and opens none\. Keep chained background work in this turn short until it starts: no long waits, watchers or sleeps chained after this, so this turn can end\. Never retry it in this turn; the owner owes no go-ahead for it\.$/;
const failure = (fx, error, { tool = 'mcp__ccd_session__start_session', environment = {}, governed = true, cwd = fx.work } = {}) => waiting.refusalContext(
  { hook_event_name: 'PostToolUseFailure', tool_name: tool, tool_input: { initiation: 'user_asked', title: 'G1 gamma', prompt: 'Gate: G1\nBuild it.' }, error,
    cwd, session_id: SESSION, transcript_path: path.join(fx.dir, 'projects', 'chat', `${SESSION}.jsonl`) },
  { environment, nowMs: NOW, governanceState: governed ? ENABLED : () => ({ state: 'DISABLED' }) });

test('red-first (#1467 row 40, PR 1877 G2 M1): a refused start tells the controller at the refusal to keep chained work short', t => {
  // A controller chat (it made gate starts) in an automated turn that owes nothing else.
  const fx = fixture(t, WAITING_ROWS);
  assert.match(failure(fx, OWN_WORDS), KEEP, 'own-words refusal');
  assert.match(failure(fx, REMOTE), KEEP, 'Remote Control refusal');
  assert.match(failure(fx, [{ type: 'text', text: OWN_WORDS }]), KEEP, 'the error as text parts');
  // Through the start_session hook, as Claude Code runs it.
  const launch = require('../scripts/toolkit-claude-gate-launch-hook.cjs');
  let written = '';
  const input = { hook_event_name: 'PostToolUseFailure', tool_name: 'mcp__ccd_session__start_session', tool_input: { title: 'G1 gamma', prompt: 'x' }, error: OWN_WORDS };
  assert.equal(launch.main(['--event', 'PostToolUseFailure'], () => JSON.stringify(input), text => { written += text; }), 0);
  assert.deepEqual(JSON.parse(written), {}, 'no transcript or governed folder: nothing, never a failure');
});

test('PR 1877 G2 M1: the refusal advice stays out of every other failure and chat', t => {
  const fx = fixture(t, WAITING_ROWS);
  assert.equal(failure(fx, 'PreToolUse:mcp__ccd_session__start_session hook error: Toolkit gate launch check: refused.'), '', 'Toolkit\'s own launch check');
  assert.equal(failure(fx, 'Proposal task_abc is no longer pending.'), '', 'a stale proposal');
  assert.equal(failure(fx, 'Something else went wrong.'), '', 'an unknown error');
  assert.equal(failure(fx, OWN_WORDS, { tool: 'mcp__other__start_thing' }), '', 'another tool');
  assert.equal(failure(fx, OWN_WORDS, { governed: false }), '', 'governance off');
  assert.equal(failure(fx, OWN_WORDS, { cwd: fx.dir }), '', 'not in a governed repository');
  assert.equal(failure(fx, OWN_WORDS, { environment: { [LAUNCHER_MARKERS[0]]: '1' } }), '', 'a launched session');
  assert.equal(failure(fixture(t, [...turnOpens(1, 30, true), ...turnEnd(29)]), OWN_WORDS), '', 'a chat that has not acted as the controller');
  const gateChat = [row({ type: 'user', message: { role: 'user', content: 'Gate: G2\nRoute: owner-claude REVIEWER opus-5.5/xhigh\nReview it.' } }, 40), ...WAITING_ROWS];
  assert.equal(failure(fixture(t, gateChat), OWN_WORDS), '', 'a gate session');
  assert.equal(waiting.refusalContext(null), '', 'no input');
  assert.equal(waiting.refusalContext({ tool_name: 'mcp__ccd_session__start_session', error: OWN_WORDS, cwd: fx.work, session_id: SESSION, transcript_path: path.join(fx.dir, 'missing.jsonl') }, { governanceState: ENABLED }), '', 'an unreadable transcript');
});
