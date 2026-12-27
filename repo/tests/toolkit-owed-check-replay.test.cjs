'use strict';

// Replay of the owed-check stops in one controller chat on 2-3 Dec 2026 (#1467 S1, INT-TK421-1525):
// 116 stops, 36 of which listed a side session's turn that did no work as a result not acted on. Each
// stop whose new entries were all side-session results is rebuilt here through the hook's real path:
// one desktop session file and one side transcript per listed turn, in the turn's recorded shape (what
// started it, its tool calls, writes and messages sent; no text). The table is
// fixtures/owed-check-stops-2026-12.json; its labels are the G0 plan's hand labels.
// What it proves is the turn filters on those shapes only: each listed session has just the listed turn,
// with no earlier turn and no message from it. A reviewer's replay of the real chat, with each session's
// whole transcript, found S1's rules remove no stops there (G2 M3 on PR 1726 round 2). S7 (#1467 row 9)
// adds that a turn this chat's message started and that wrote nothing only answers it; the real-chat replay
// of S7 is in its pull request.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const hook = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs'));
const cache = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-attention-cache.cjs'));
const support = require('./toolkit-governed-fixture-support.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const TABLE = require('./fixtures/owed-check-stops-2026-12.json');

const SESSION = '00000000-0000-4000-8000-0000000000b1';
const SELF = 'local_00000000-0000-4000-8000-000000000001';
const CHILD = n => `local_00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const CLI = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.parse('2026-12-03T06:00:00Z');
const MINUTE = 60 * 1000;
const iso = ms => new Date(ms).toISOString();
const REPOSITORY = 'toolkit-test-fixture/owed';

const CALL = {
  read: { name: 'Bash', input: { command: 'gh pr checks 9' } },
  write: { name: 'Bash', input: { command: 'git push origin toolkit/x' } },
  send: { name: 'SendMessage', input: { to: 'controller', message: 'x' } },
};
const OPENER = {
  message: { type: 'user', isMeta: true, origin: { kind: 'peer', from: SELF, name: 'Controller' } },
  task: { type: 'user', origin: { kind: 'task-notification', producer: 'p', runId: 'r' } },
  brief: { type: 'user' },
  other: { type: 'user', origin: { kind: 'human' } },
};

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owed-replay-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const work = path.join(dir, 'work');
  const chat = path.join(dir, 'projects', 'chat');
  const sides = path.join(dir, 'projects', 'side-worktree');
  const sessions = path.join(dir, 'local', 'Claude-Data', 'claude_fx', 'claude-code-sessions', 'a', 'b');
  for (const folder of [home, chat, sides]) fs.mkdirSync(folder, { recursive: true });
  support.makeGoverned(work, 'owed', { home });
  const transcript = path.join(chat, `${SESSION}.jsonl`);
  // The controller's chat: its last tool call (a controller record) three hours before the stops.
  const id = 'toolu_1';
  fs.writeFileSync(transcript, [
    { type: 'assistant', sessionId: SESSION, timestamp: iso(NOW - 180 * MINUTE), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'node programme.cjs ack --finding abcdefabcdef --next "x" --session ctl --controller' } }] } },
    { type: 'user', sessionId: SESSION, timestamp: iso(NOW - 180 * MINUTE), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } },
  ].map(row => JSON.stringify(row)).join('\n') + '\n');
  cache.writeCache(REPOSITORY, { complete: true, ownerSteps: [], agentUats: [], builders: [], waits: [], heldLandings: [], net: [] }, { home, now: () => iso(NOW) });
  const deps = { home, nowMs: NOW, localAppData: path.join(dir, 'local'), startRefresh: () => {},
    governanceState: () => ({ state: 'ENABLED', programme_records_bind: true }), env: { CLAUDE_CODE_HOST_SESSION_ID: SELF },
    permissions: () => ({ checked: true, app: 'Claude Code', missing: 0, stale: 0 }),
    landingTransport: new FakeGitHub({ repository: REPOSITORY, store: 'toolkit-test-fixture/store' }) };
  // The controller's notes were saved just now.
  const notes = require('./support/controller-notes-answers.cjs');
  deps.landingTransport.intercept(call => { const json = notes.answer(call.body?.query, { text: notes.stamped(NOW) }); return json ? { status: 200, json } : undefined; });
  return { home, work, sides, sessions, transcript, deps };
}

// One stop: the side sessions whose turns it listed, each ended after the controller's last tool call.
function replay(fx, stop) {
  fs.rmSync(fx.sessions, { recursive: true, force: true });
  fs.rmSync(path.join(fx.home, '.ai-agent-toolkit', 'user-state', 'owed-check'), { recursive: true, force: true });
  fs.mkdirSync(fx.sessions, { recursive: true });
  fs.writeFileSync(path.join(fx.sessions, `${SELF}.json`), JSON.stringify({ sessionId: SELF, isArchived: false, createdAt: NOW - 48 * 60 * MINUTE }));
  stop.side_turns.forEach(([from, tools, writes, sends], index) => {
    const n = stop.stop * 10 + index;
    const ended = NOW - (index + 1) * 10 * MINUTE;
    fs.writeFileSync(path.join(fx.sessions, `${CHILD(n)}.json`), JSON.stringify({ sessionId: CHILD(n), cliSessionId: CLI(n), spawnedFrom: { sessionId: SELF, title: `Side ${n}` },
      isArchived: false, prs: [], completedTurns: 2, lastTurnEdgeAt: ended, latestUserFrameAt: ended - 30 * MINUTE }));
    const at = ms => ({ sessionId: CLI(n), timestamp: iso(ms) });
    const start = ended - 5 * MINUTE;
    const rows = [{ ...OPENER[from], ...at(start), message: { role: 'user', content: 'x' } }];
    const calls = [...Array(writes).fill(CALL.write), ...Array(sends).fill(CALL.send), ...Array(tools - writes - sends).fill(CALL.read)];
    calls.forEach((call, step) => {
      rows.push({ type: 'assistant', ...at(start + (step + 1) * 1000), message: { role: 'assistant', content: [{ type: 'tool_use', id: `s${step}`, ...call }] } });
      rows.push({ type: 'user', ...at(start + (step + 1) * 1000 + 500), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `s${step}`, content: 'ok' }] } });
    });
    rows.push({ type: 'assistant', ...at(ended - 1000), message: { role: 'assistant', content: [{ type: 'text', text: 'x' }] } });
    fs.writeFileSync(path.join(fx.sides, `${CLI(n)}.jsonl`), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  });
  return hook.check({ hook_event_name: 'Stop', session_id: SESSION, transcript_path: fx.transcript, cwd: fx.work, stop_hook_active: false }, fx.deps);
}

// A turn that did work: a tool call, unless a background-task wake that wrote and sent nothing, or a
// reply to this chat's message that wrote nothing (S7).
const worked = ([from, tools, writes, sends]) => tools > 0 && !(from === 'task' && writes === 0 && sends === 0) && !(from === 'message' && writes === 0);

test('R-1 the turn filters on the 2-3 Dec shapes (one listed turn, no earlier turn or message): the 26 whose every turn did no work or only answered this chat no longer stop; the rest still do', t => {
  assert.equal(TABLE.stops.length, 116);
  const fx = setup(t);
  const only = TABLE.stops.filter(stop => stop.entries.length && stop.entries.every(kind => kind === 'result'));
  assert.equal(only.length, 76);
  const removed = [];
  for (const stop of only) {
    assert.equal(stop.side_turns.length, stop.entries.length, `stop ${stop.stop}`);
    const result = replay(fx, stop);
    // A stop with any turn that did work still stops, and names exactly those turns.
    if (stop.side_turns.some(worked)) {
      assert.equal(result.outcome, 'BLOCK', `stop ${stop.stop}`);
      assert.match(result.output.reason, new RegExp(`Session results not acted on \\(${stop.side_turns.filter(worked).length}\\)`), `stop ${stop.stop}`);
      assert.doesNotMatch(result.output.reason, /could not be read from/, `stop ${stop.stop}`);
    } else {
      assert.equal(result.outcome, 'NOTHING_OWED', `stop ${stop.stop}: ${JSON.stringify(result)}`);
      removed.push(stop);
    }
  }
  // On these shapes the filters drop 26: 14 hand-labelled false (A and P) and 12 labelled needed. It says
  // nothing about the real chat (above).
  assert.equal(removed.length, 26);
  const byLabel = removed.reduce((tally, stop) => ({ ...tally, [stop.label]: (tally[stop.label] || 0) + 1 }), {});
  assert.deepEqual(byLabel, { A: 7, P: 7, needed: 12 });
});
