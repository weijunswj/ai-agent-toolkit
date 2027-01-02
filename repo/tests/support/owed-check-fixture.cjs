'use strict';

// The turn-end owed check's test fixture (repo/tests/toolkit-owed-check-hook.test.cjs and
// toolkit-owed-check-moved.test.cjs): a temp home, governed checkout, transcript, desktop session files and attention cache per test, and
// the hook run against them.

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
const { SampleRepositories } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-hook-pack-samples.cjs'));

// This session's id, and the id of a chat its transcript may be copied from.
const SESSION = '00000000-0000-4000-8000-0000000000b1';
const PARENT = '00000000-0000-4000-8000-0000000000b2';
const SELF = 'local_00000000-0000-4000-8000-000000000001';
const CHILD = n => `local_00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const notesAnswers = require('./controller-notes-answers.cjs');
const { laneFacts } = require('./lane-work.cjs');
const NOW = Date.parse('2026-11-23T12:00:00Z');
const HOUR = 3600000;
const iso = ms => new Date(ms).toISOString();
// An open attention finding as the parent document holds it, under its own id (#7 unless given).
const finding = ({ code, issue = 7, kind = null, state: at = 'new', changed_at, due = null }) => {
  const source = state.FINDING_CODES[code].source;
  return { id: state.findingId(source, code, issue, null, kind), source, code, issue, head: null, state: at, first_seen: changed_at, changed_at,
    ...(kind ? { kind } : {}), ...(due ? { due } : {}) };
};

// The repositories a test file's fixtures are copies of: git builds each once. No test gets the kept one itself.
const samplesFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'owed-check-samples-'));
process.on('exit', () => fs.rmSync(samplesFolder, { recursive: true, force: true, maxRetries: 5 }));
const samples = new SampleRepositories(samplesFolder);

function fixture(t, { governed = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owed-check-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const work = path.join(dir, 'work');
  fs.mkdirSync(home, { recursive: true });
  const sample = samples.open('owed', work, () => assert.fail('the plain repository has no git step of its own'));
  support.makeGoverned(work, 'owed', { home, isCopy: sample.isCopy });
  sample.keep();
  const sessions = path.join(dir, 'local', 'Claude-Data', 'claude_fx', 'claude-code-sessions', 'a', 'b');
  fs.mkdirSync(sessions, { recursive: true });
  // This chat's project folder under its own projects folder, as Claude Code keeps them; a side
  // session's transcript may sit in another project folder beside it.
  const chat = path.join(dir, 'projects', 'chat');
  fs.mkdirSync(chat, { recursive: true });
  const transcript = path.join(chat, `${SESSION}.jsonl`);
  // GitHub as the live landing read sees it: no open pull request unless a test adds one.
  const github = new FakeGitHub({ repository: 'toolkit-test-fixture/owed', store: 'toolkit-test-fixture/store' });
  // The controller's notes as the live read finds them, saved just now with nothing landed since unless a test sets
  // `fx.notes` ({ text, landed, errors }, support/controller-notes-answers.cjs).
  github.intercept(call => {
    const json = call.path === 'graphql' && notesAnswers.answer(call.body?.query, fx.notes || { text: notesAnswers.stamped(fx.deps.nowMs) });
    return json ? { status: 200, json } : undefined;
  });
  const fx = {
    dir, chat, home, work, sessions, transcript, repository: 'toolkit-test-fixture/owed', github,
    deps: { home, nowMs: NOW, localAppData: path.join(dir, 'local'), startRefresh: () => {}, governanceState: () => (governed ? { state: 'ENABLED', programme_records_bind: true } : { state: 'DISABLED' }),
      env: { CLAUDE_CODE_HOST_SESSION_ID: SELF },
      // This computer's Toolkit permission lines, up to date unless a test says otherwise.
      permissions: () => ({ checked: true, app: 'Claude Code', missing: 0, stale: 0 }),
      landingTransport: github,
      // No slow CI here, and no background check-up started, unless a test gives a record.
      slowCi: { current: () => null } },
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
    launch(n, { gate = 'G1', hoursAgo = 1, error = false, brief = '', place = {} } = {}) {
      return fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo, error, input: { initiation: 'user_asked', title: `Gate ${n}`, prompt: `Gate: ${gate}\nRoute: owner-claude BUILDER fixture-model/high\n${brief}\nTask ${n}`, ...place },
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
    unarchive(n, opts = {}) { return fx.call({ name: 'mcp__ccd_session_mgmt__unarchive_session', input: { session_id: CHILD(n) }, ...opts }); },
    controller() { return fx.shell('node programme.cjs ack --finding abcdefabcdef --next "x" --session ctl --controller'); },
    // What the app's own files show of the archives and bring-backs so far: its last one for each chat, 20 seconds after the call,
    // as the app writes it (`appLags`: it has not written them yet).
    appLags: false,
    shownByApp() {
      if (fx.appLags) return fx;
      const last = new Map();
      const parts = fx.rows.flatMap(row => (Array.isArray(row.message?.content) ? row.message.content.map(part => ({ ...part, at: Date.parse(row.timestamp) + 20000 })) : []));
      const refused = new Set(parts.filter(part => part.is_error || /gave no verdict/.test(JSON.stringify(part.content ?? ''))).map(part => part.tool_use_id));
      for (const { name, id, input, at } of parts) if (/__(?:un)?archive_session$/.test(name) && !refused.has(id)) last.set(input.session_id, { isArchived: !/unarchive/.test(name), at });
      for (const [session, { isArchived, at }] of last) {
        const file = path.join(sessions, `${session}.json`);
        if (fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), isArchived, archiveSetAtMs: isArchived ? at : undefined }));
      }
      return fx;
    },
    writeTranscript() { fs.writeFileSync(transcript, fx.rows.map(row => JSON.stringify(row)).join('\n') + '\n'); return fx.shownByApp(); },
    // The owed agent UATs the cache holds, as programme.cjs attention writes them (none unless a test sets them).
    agentUats: [],
    // The open pull requests' builders the cache holds (none unless a test sets them).
    builders: [],
    // The tasks waiting only on a close or a merge the cache holds (none unless a test sets them).
    waits: [], rowWaits: {},
    // The parent document in the fake state store, as the live re-check before a stop reads it (S5):
    // each entry an open finding by code, issue, state and time, under its own finding id.
    parent(entries) {
      github.putFile('state/parent-1.json', { ...state.newParent({ repository: fx.repository, parentIssue: 1 }), attention: entries.map(finding) });
      return fx;
    },
    // The cache as today's programme.cjs writes it: open net findings, the owner steps (none unless given),
    // the owed agent UATs and the builders.
    net(entries, ownerSteps = [], { asOf = NOW, heldLandings = [] } = {}) {
      cache.writeCache(fx.repository, { complete: true, ownerSteps, agentUats: fx.agentUats, builders: fx.builders, waits: fx.waits, rowWaits: fx.rowWaits, lanes: laneFacts(fx.lanes), heldLandings,
        net: entries.map((entry, index) => ({ id: entry.id || `00000000000${index}`.slice(-12), issue: 7, kind: null, due: null, ...entry })) }, { home, now: () => iso(asOf) });
      return fx;
    },
    desktop(own = {}, children = []) {
      fs.writeFileSync(path.join(sessions, `${SELF}.json`), JSON.stringify({ sessionId: SELF, isArchived: false, createdAt: NOW - 48 * HOUR, ...own }));
      children.forEach((child, index) => fs.writeFileSync(path.join(sessions, `${child.sessionId || CHILD(index + 100)}.json`),
        JSON.stringify({ sessionId: CHILD(index + 100), spawnedFrom: { sessionId: SELF, title: `Side ${index + 100}` }, ...child })));
      return fx.shownByApp();
    },
    // One turn end, as the check answers it (`raw`), and the same without each entry's wait ref, which the
    // turn-end tests read on their own.
    raw(input = {}) { return hook.check({ hook_event_name: 'Stop', session_id: SESSION, transcript_path: transcript, cwd: fx.work, stop_hook_active: false, ...input }, fx.deps); },
    run(input = {}) {
      const { outcome, output } = fx.raw(input);
      return { outcome, output: output?.reason ? { ...output, reason: output.reason.replace(/ \(ref [0-9a-f]{6}\)$/gm, '') } : output };
    },
  };
  return fx;
}

// A finished side session as the desktop app writes it.
const finished = (extra = {}) => ({ isArchived: false, prs: [{ prNumber: 5, state: 'MERGED' }], postTurnSummary: { status_category: 'completed', needs_action: '' },
  postTurnSummaryFor: 'u1', lastAssistantUuid: 'u1', lastTurnEdgeAt: NOW - HOUR, latestUserFrameAt: NOW - 2 * HOUR, ...extra });

// Side session transcripts (#1467 S1): a turn's rows, written where the owed check finds a side session's own
// transcript, and the tool calls a working turn makes.
const SIDE_CLI = '00000000-0000-4000-8000-0000000000c1';
const SIDE_ENDED = NOW - 2 * HOUR;
// One side transcript turn: what started it, then its tool calls ({ name, input }) and a closing text.
// A "wake" is the app's own "Linked sessions now" note: a plain user row holding only a system reminder.
function turnRows({ from = 'message', calls = [], cli = SIDE_CLI, endedAt = SIDE_ENDED, tag = 'side' } = {}) {
  const at = ms => ({ sessionId: cli, timestamp: iso(ms) });
  const start = endedAt - 10 * 60 * 1000;
  const opener = {
    message: { type: 'user', isMeta: true, origin: { kind: 'peer', from: SELF, name: 'Controller' }, message: { role: 'user', content: 'x' } },
    task: { type: 'user', origin: { kind: 'task-notification', producer: 'p', runId: 'r' }, message: { role: 'user', content: 'x' } },
    brief: { type: 'user', message: { role: 'user', content: 'x' } },
    wake: { type: 'user', message: { role: 'user', content: '<system-reminder>\nLinked sessions now\n</system-reminder>' } },
  }[from];
  const rows = [{ ...opener, ...at(start) }];
  calls.forEach((call, index) => {
    rows.push({ type: 'assistant', ...at(start + (index + 1) * 1000), message: { role: 'assistant', content: [{ type: 'tool_use', id: `${tag}_${index}`, ...call }] } });
    rows.push({ type: 'user', ...at(start + (index + 1) * 1000 + 500), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `${tag}_${index}`, content: 'ok' }] } });
  });
  rows.push({ type: 'assistant', ...at(endedAt - 1000), message: { role: 'assistant', content: [{ type: 'text', text: 'x' }] } });
  return rows;
}
const writeSide = (fx, rows, { cli = SIDE_CLI, folder = 'other-worktree' } = {}) => {
  const dir = folder === null ? fx.chat : path.join(fx.dir, 'projects', folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${cli}.jsonl`), typeof rows === 'string' ? rows : rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  return fx;
};
const PUSH = { name: 'Bash', input: { command: 'git push origin toolkit/x' } };
const SAVE = { name: 'Bash', input: { command: 'node repo/scripts/toolkit-store.cjs save --store s --path p --message m' } };

// A green required run on a pull request or main, as the strict check reader needs it.
const GREEN_RUN = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: iso(NOW - HOUR), databaseId: 1, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: false }];

// The ready line (#1808 row 8): a builder's head, when its turn ended, its CLI session id, its return block,
// its working turn and its desktop file.
const READY_HEAD = 'c'.repeat(40);
const READY_ENDED = NOW - 2 * HOUR;
const builderCli = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function returnText({ id = 'g1-r1', verdict = 'READY_FOR_G2', head = READY_HEAD, lines = [] } = {}) {
  const body = [`return_id: ${id}`, `verdict_requested: ${verdict}`, ...(head === null ? [] : [`at_head: ${head}`]), 'next_action: review it', 'blockers: none', ...lines];
  return ['Ready for review.', '', '```toolkit-return', ...body, '```'].join('\n');
}
// A builder's working turn (a push and a store save) whose last reply is `text`.
function readyTurn({ n, text, endedAt = READY_ENDED, calls = [PUSH, SAVE] }) {
  const rows = turnRows({ from: 'message', calls, cli: builderCli(n), endedAt, tag: `b${n}_${endedAt}` });
  rows.at(-1).message.content[0].text = text;
  return rows;
}
// The builder's desktop file: its own open PR (20 + n unless given), idle since its turn ended.
const builderDoc = (n, { pr = 20 + n, ...extra } = {}) => ({ sessionId: CHILD(n), isArchived: false, completedTurns: 2, cliSessionId: builderCli(n),
  prs: pr ? [{ prNumber: pr, state: 'OPEN', repo: 'toolkit-test-fixture/owed', own: true }] : [], lastTurnEdgeAt: READY_ENDED, latestUserFrameAt: READY_ENDED - HOUR, createdAt: NOW - 6 * HOUR, ...extra });

// One titled section of the owed check's stop reason, or '' when it lists none.
const sectionOf = (result, title) => {
  const reason = result.output?.reason || '';
  const start = reason.indexOf(`${title} (`);
  return start < 0 ? '' : reason.slice(start).split('\n\n')[0];
};

// The stop's section of reads that did not finish, or ''.
const reads = result => sectionOf(result, 'Reads that did not finish');

const [REVIEWER] = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-gate-route.cjs')).loadRegistry().profiles['owner-claude'].reviewers;
const REVIEW_ROUTE = `Route: host-verified ${REVIEWER.model}/${REVIEWER.reasoning} pin=owner-claude/${REVIEWER.reviewer_id}`;
// An open pull request ready to land: green, with a G2 PASS at its head.
function ready(fx, number, head) {
  fx.github.addPr(number, { head, contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR) });
  fx.github.addComment(number, { body: `Toolkit-G2: PASS ${head} tier=NORMAL\n${REVIEW_ROUTE}\nLows: 0\nMediums: 0`, association: 'OWNER' });
  return fx;
}

// A plain file where the check's memory folder goes, so no turn end can be remembered.
const noMemory = fx => { const folder = path.join(fx.home, '.ai-agent-toolkit', 'user-state'); fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, 'owed-check'), 'not a folder'); };

// What a turn end's input carries while this chat's waiter runs (toolkit-claude-session-waiter.cjs).
const WAITED = { background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'Wait for sessions', command: 'node "C:/x/repo/scripts/toolkit-claude-session-waiter.cjs"' }] };

module.exports = { samples, REVIEW_ROUTE, WAITED, reads, ready, noMemory, SESSION, PARENT, SELF, CHILD, NOW, HOUR, iso, finding, fixture, finished, SIDE_CLI, SIDE_ENDED, turnRows, writeSide, PUSH, SAVE, GREEN_RUN, READY_HEAD, READY_ENDED, builderCli, returnText, readyTurn, builderDoc, sectionOf };
