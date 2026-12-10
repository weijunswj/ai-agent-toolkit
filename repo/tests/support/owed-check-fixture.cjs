'use strict';

// The turn-end owed check's test fixture (repo/tests/toolkit-owed-check-hook.test.cjs and
// repo/tests/toolkit-owed-check-ready.test.cjs): a temp home, governed checkout, transcript, desktop
// session files and attention cache per test, and the hook run against them.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const hook = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs'));
const cache = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-attention-cache.cjs'));
const state = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs'));
const support = require('../toolkit-governed-fixture-support.cjs');
const { FakeGitHub } = require('../toolkit-programme-fake-github.cjs');

// This session's id, and the id of a chat its transcript may be copied from.
const SESSION = '00000000-0000-4000-8000-0000000000b1';
const PARENT = '00000000-0000-4000-8000-0000000000b2';
const SELF = 'local_00000000-0000-4000-8000-000000000001';
const CHILD = n => `local_00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const NOW = Date.parse('2026-11-23T12:00:00Z');
const HOUR = 3600000;
const iso = ms => new Date(ms).toISOString();
// An open attention finding as the parent document holds it, under its own id (#7 unless given).
const finding = ({ code, issue = 7, kind = null, state: at = 'new', changed_at, due = null }) => {
  const source = state.FINDING_CODES[code].source;
  return { id: state.findingId(source, code, issue, null, kind), source, code, issue, head: null, state: at, first_seen: changed_at, changed_at,
    ...(kind ? { kind } : {}), ...(due ? { due } : {}) };
};

function fixture(t, { governed = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owed-check-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const work = path.join(dir, 'work');
  fs.mkdirSync(home, { recursive: true });
  support.makeGoverned(work, 'owed', { home });
  const sessions = path.join(dir, 'local', 'Claude-Data', 'claude_fx', 'claude-code-sessions', 'a', 'b');
  fs.mkdirSync(sessions, { recursive: true });
  // This chat's project folder under its own projects folder, as Claude Code keeps them; a side
  // session's transcript may sit in another project folder beside it.
  const chat = path.join(dir, 'projects', 'chat');
  fs.mkdirSync(chat, { recursive: true });
  const transcript = path.join(chat, `${SESSION}.jsonl`);
  // GitHub as the live landing read sees it: no open pull request unless a test adds one.
  const github = new FakeGitHub({ repository: 'toolkit-test-fixture/owed', store: 'toolkit-test-fixture/store' });
  const fx = {
    dir, chat, home, work, sessions, transcript, repository: 'toolkit-test-fixture/owed', github,
    deps: { home, nowMs: NOW, localAppData: path.join(dir, 'local'), startRefresh: () => {}, governanceState: () => (governed ? { state: 'ENABLED', programme_records_bind: true } : { state: 'DISABLED' }),
      env: { CLAUDE_CODE_HOST_SESSION_ID: SELF },
      // This computer's Toolkit permission lines, up to date unless a test says otherwise.
      permissions: () => ({ checked: true, app: 'Claude Code', missing: 0, stale: 0 }),
      landingTransport: github },
    rows: [],
    // Transcript rows, in order; each call is { name, input, at (hours ago), result, error }.
    brief(text) { fx.rows.unshift({ type: 'user', sessionId: SESSION, message: { role: 'user', content: text }, timestamp: iso(NOW - 30 * HOUR) }); return fx; },
    // Rewrites the rows so far as a copy of another chat's, one function from row to row.
    copied(asCopy) { fx.rows = fx.rows.map(asCopy); return fx; },
    call({ name, input, hoursAgo = 1, result = 'ok', error = false }) {
      const id = `toolu_${fx.rows.length}`;
      fx.rows.push({ type: 'assistant', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
      fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: result }], ...(error ? { is_error: true } : {}) }] } });
      return fx;
    },
    launch(n, { gate = 'G1', hoursAgo = 1, error = false, brief = '' } = {}) {
      return fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo, error, input: { initiation: 'user_asked', title: `Gate ${n}`, prompt: `Gate: ${gate}\nRoute: owner-claude BUILDER fixture-model/high\n${brief}\nTask ${n}` },
        result: error ? 'refused' : `Started session "Gate ${n}" (session_id: ${CHILD(n)}, name: gate-${n}). It runs on its own.` });
    },
    // A gate held at its first turn until the controller's go-ahead, and that go-ahead.
    held(n, opts = {}) { return fx.launch(n, { brief: 'FIRST TURN: reply only READY, then stop. The controller sends the go-ahead.', ...opts }); },
    send(input, opts = {}) { return fx.call({ name: 'SendMessage', input: { message: 'Go ahead.', ...input }, result: '{"success":true,"message":"Sent"}', ...opts }); },
    // What an accepted `programme.cjs gate-session` leaves in this computer's cache.
    record(n, assignment, { closed = false, issue = 9 } = {}) {
      assert.equal(cache.writeGateSession(fx.repository, { issue, assignment, session: n === null ? null : CHILD(n), closed }, { home, now: () => iso(NOW) }), true);
      return fx;
    },
    shell(command, opts = {}) { return fx.call({ name: 'Bash', input: { command }, ...opts }); },
    archive(n, opts = {}) { return fx.call({ name: 'mcp__ccd_session_mgmt__archive_session', input: { session_id: CHILD(n) }, ...opts }); },
    controller() { return fx.shell('node programme.cjs ack --finding abcdefabcdef --next "x" --session ctl --controller'); },
    writeTranscript() { fs.writeFileSync(transcript, fx.rows.map(row => JSON.stringify(row)).join('\n') + '\n'); return fx; },
    // The owed agent UATs the cache holds, as programme.cjs attention writes them (none unless a test sets them).
    agentUats: [],
    // The open pull requests' builders the cache holds (none unless a test sets them).
    builders: [],
    // The tasks waiting only on a close or a merge the cache holds (none unless a test sets them).
    waits: [],
    // The parent document in the fake state store, as the live re-check before a stop reads it (S5):
    // each entry an open finding by code, issue, state and time, under its own finding id.
    parent(entries) {
      github.putFile('state/parent-1.json', { ...state.newParent({ repository: fx.repository, parentIssue: 1 }), attention: entries.map(finding) });
      return fx;
    },
    // The cache as today's programme.cjs writes it: open net findings, the owner steps (none unless given),
    // the owed agent UATs and the builders.
    net(entries, ownerSteps = [], { asOf = NOW, heldLandings = [] } = {}) {
      cache.writeCache(fx.repository, { complete: true, ownerSteps, agentUats: fx.agentUats, builders: fx.builders, waits: fx.waits, lanes: fx.lanes, heldLandings,
        net: entries.map((entry, index) => ({ id: entry.id || `00000000000${index}`.slice(-12), issue: 7, kind: null, due: null, ...entry })) }, { home, now: () => iso(asOf) });
      return fx;
    },
    desktop(own = {}, children = []) {
      fs.writeFileSync(path.join(sessions, `${SELF}.json`), JSON.stringify({ sessionId: SELF, isArchived: false, createdAt: NOW - 48 * HOUR, ...own }));
      children.forEach((child, index) => fs.writeFileSync(path.join(sessions, `${child.sessionId || CHILD(index + 100)}.json`),
        JSON.stringify({ sessionId: CHILD(index + 100), spawnedFrom: { sessionId: SELF, title: `Side ${index + 100}` }, ...child })));
      return fx;
    },
    run(input = {}) { return hook.check({ hook_event_name: 'Stop', session_id: SESSION, transcript_path: transcript, cwd: fx.work, stop_hook_active: false, ...input }, fx.deps); },
  };
  return fx;
}

// A finished side session as the desktop app writes it.
const finished = (extra = {}) => ({ isArchived: false, prs: [{ prNumber: 5, state: 'MERGED' }], postTurnSummary: { status_category: 'completed', needs_action: '' },
  postTurnSummaryFor: 'u1', lastAssistantUuid: 'u1', lastTurnEdgeAt: NOW - HOUR, latestUserFrameAt: NOW - 2 * HOUR, ...extra });

module.exports = { SESSION, PARENT, SELF, CHILD, NOW, HOUR, iso, finding, fixture, finished };
