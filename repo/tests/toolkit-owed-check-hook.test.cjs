'use strict';

// The turn-end owed check (repo/scripts/toolkit-owed-check-hook.cjs): who it stops, what it lists, that
// it stops a turn only for an entry it has not shown, and that anything unreadable is a note, never a
// block. Every test builds its own temp home, checkout, transcript and desktop session files.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs');
const hook = require(HOOK);
const cache = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-attention-cache.cjs'));
const state = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs'));
const support = require('./toolkit-governed-fixture-support.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { LAUNCHER_MARKERS } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governed-repo.cjs'));

const { SESSION, PARENT, SELF, CHILD, NOW, HOUR, iso, finding, fixture, finished, SIDE_CLI, SIDE_ENDED, turnRows, writeSide, PUSH, SAVE, GREEN_RUN,
  READY_HEAD, READY_ENDED, builderCli, returnText, readyTurn, builderDoc, sectionOf } = require('./support/owed-check-fixture.cjs');

test('O-1 a controller turn with a finding new for 4 hours is stopped once, with the steps', t => {
  const fx = fixture(t).controller().writeTranscript().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]).desktop();
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK');
  assert.equal(first.output.decision, 'block');
  assert.match(first.output.reason, /Findings due \(1\):\n- TASK_IDLE on #7 \(000000000000\), new for 5 h/);
  assert.match(first.output.reason, /ack --finding <id> --next/);
  // The same list again: silent. The host's own repeat flag: silent before anything is read.
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null });
  assert.deepEqual(fx.run({ stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: null });
});

test('O-2 only findings new for 4 hours or acknowledged past due are listed, and CLOSE_DUE has its own section', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([
    { id: 'aaaaaaaaaaaa', code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 3 * HOUR) },
    { id: 'bbbbbbbbbbbb', code: 'TASK_IDLE', state: 'acknowledged', changed_at: iso(NOW - 10 * HOUR), due: iso(NOW - HOUR) },
    { id: 'cccccccccccc', code: 'TASK_IDLE', state: 'acknowledged', changed_at: iso(NOW - 10 * HOUR), due: iso(NOW + HOUR) },
    { id: 'dddddddddddd', code: 'CLOSE_DUE', state: 'new', kind: 'g1-1225-a1', changed_at: iso(NOW - HOUR) },
  ]);
  const { reason } = fx.run().output;
  assert.doesNotMatch(reason, /aaaaaaaaaaaa|cccccccccccc/);
  assert.match(reason, /- TASK_IDLE on #7 \(bbbbbbbbbbbb\), acknowledged and 1 h past its due time/);
  assert.match(reason, /Gate sessions due to close \(1\):\n- assignment g1-1225-a1 on #7 \(finding dddddddddddd\)/);
  assert.match(reason, /archive it with the app's archive_session tool \(never this session\)/);
  assert.doesNotMatch(reason.split('Gate sessions due')[0], /dddddddddddd/);
});

test('O-2a an open pull request no task owns stops the turn once, named as a pull request; a store one has no #', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([
    { id: 'aaaaaaaaaaaa', code: 'PR_UNOWNED', issue: 1261, state: 'new', changed_at: iso(NOW - 5 * HOUR) },
    { id: 'bbbbbbbbbbbb', code: 'PR_RED_UNOWNED', issue: 1443, state: 'acknowledged', changed_at: iso(NOW - 26 * HOUR), due: iso(NOW - 2 * HOUR) },
    { id: 'cccccccccccc', code: 'PR_UNOWNED', issue: 12, kind: 'store', state: 'new', changed_at: iso(NOW - 4 * HOUR) },
    { id: 'dddddddddddd', code: 'PR_UNOWNED', issue: 1471, state: 'new', changed_at: iso(NOW - 4 * HOUR + 60000) },
    { id: 'eeeeeeeeeeee', code: 'PR_UNOWNED', issue: 1472, state: 'acknowledged', changed_at: iso(NOW - 5 * HOUR), due: iso(NOW + HOUR) },
  ]);
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK');
  // Two of a code are one line (G2 M1 on PR 1731); the store pull request still reads with no #.
  assert.match(first.output.reason, /Findings due \(3\):\n- PR_UNOWNED \(2\): PR #1261, store PR 12, the oldest new for 5 h\n- PR_RED_UNOWNED on PR #1443 \(bbbbbbbbbbbb\), acknowledged and 2 h past its due time/);
  assert.doesNotMatch(first.output.reason, /dddddddddddd|eeeeeeeeeeee|#12\b|#147[12]/);
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null }, 'the same list again is silent');
});

// INT-TK421-1727: on 16 December 2026 the controller was asked to archive builders still at work under a newer assignment.
test('1727: a close due for an old assignment is left out while its chat works on under a newer one, and listed once that one ends', t => {
  const OLD = { id: 'dddddddddddd', code: 'CLOSE_DUE', state: 'new', kind: 'g1-7-one', changed_at: iso(NOW - HOUR) };
  const NEW = { ...OLD, id: 'eeeeeeeeeeee', kind: 'g1-7-two' };
  const at = (records, net = [OLD]) => {
    const fx = fixture(t).controller().launch(1).writeTranscript().desktop().net(net);
    for (const [n, assignment, options] of records) fx.record(n, assignment, { issue: 7, ...options });
    return fx.run();
  };
  const listed = result => [...(result.output?.reason || '').matchAll(/- assignment (\S+) on #7/g)].map(match => match[1]);
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-7-two']])), [], 'the chat works on');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-9-b', { issue: 9 }]])), [], 'on another task too');
  assert.deepEqual(listed(at([[1, 'g1-7-one']])), ['g1-7-one'], 'nothing newer');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [2, 'g1-7-two']])), ['g1-7-one'], 'another chat has the newer one');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-7-two', { closed: true }]])), ['g1-7-one'], 'the newer one is closed');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-7-two']], [OLD, NEW])), ['g1-7-one', 'g1-7-two'], 'both are finished');
  // The live re-check before a stop leaves it out as well.
  const fx = fixture(t).controller().launch(1).writeTranscript().desktop().net([OLD, { id: 'aaaaaaaaaaaa', code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }])
    .parent([{ code: 'CLOSE_DUE', kind: 'g1-7-one', changed_at: OLD.changed_at }, { code: 'TASK_IDLE', changed_at: iso(NOW - 5 * HOUR) }]);
  fx.record(1, 'g1-7-one', { issue: 7 }).record(1, 'g1-7-two', { issue: 7 });
  const stop = fx.run();
  assert.equal(stop.outcome, 'BLOCK', JSON.stringify(stop));
  assert.deepEqual(listed(stop), []);
});

test('1727: a side session whose pull requests all landed is not asked to be archived while it works on under a newer assignment', t => {
  const DUE = { id: 'dddddddddddd', code: 'CLOSE_DUE', state: 'new', kind: 'g1-7-two', changed_at: iso(NOW - HOUR) };
  const listed = (records, net = []) => {
    const fx = fixture(t).controller().launch(100).writeTranscript().desktop({}, [finished()]).net(net);
    for (const [assignment, options] of records) fx.record(100, assignment, { issue: 7, ...options });
    return /Finished side sessions, not archived \(1\)/.test(fx.run().output?.reason || '');
  };
  assert.equal(listed([['g1-7-one', { closed: true }], ['g1-7-two']]), false, 'its old assignment closed, the newer one open');
  assert.equal(listed([['g1-7-one'], ['g1-7-two']]), false, 'both still open');
  assert.equal(listed([['g1-7-one']]), true, 'one assignment, its pull requests landed');
  assert.equal(listed([['g1-7-one', { closed: true }], ['g1-7-two', { closed: true }]]), true, 'both closed');
  assert.equal(listed([['g1-7-one', { closed: true }], ['g1-7-two']], [DUE]), true, 'the newer one is finished too');
});

test('O-3 an added entry stops the turn again; a shorter list does not', t => {
  const fx = fixture(t).controller().writeTranscript().desktop();
  const one = { id: 'aaaaaaaaaaaa', code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) };
  const two = { id: 'bbbbbbbbbbbb', code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 6 * HOUR) };
  fx.net([one]);
  assert.equal(fx.run().outcome, 'BLOCK');
  fx.net([one, two]);
  assert.equal(fx.run().outcome, 'BLOCK');
  fx.net([two]);
  assert.equal(fx.run().outcome, 'SHOWN');
  fx.net([]);
  assert.equal(fx.run().outcome, 'NOTHING_OWED');
  // An entry that comes back after it was cleared is new again.
  fx.net([one]);
  assert.equal(fx.run().outcome, 'BLOCK');
});

test('O-4 gate, helper and non-controller sessions and ungoverned checkouts are never stopped', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 9 * HOUR) }]);
  for (const name of LAUNCHER_MARKERS) {
    fx.deps.env = { CLAUDE_CODE_HOST_SESSION_ID: SELF, [name]: '1' };
    assert.deepEqual(fx.run(), { outcome: 'EXECUTOR', output: null }, name);
  }
  fx.deps.env = { CLAUDE_CODE_HOST_SESSION_ID: SELF };
  assert.equal(fx.run({ hook_event_name: 'PreToolUse' }).outcome, 'NOT_STOP');
  assert.equal(fx.run({ cwd: fx.dir }).outcome, 'NOT_GOVERNED');
  fx.deps.governanceState = () => ({ state: 'DISABLED' });
  assert.equal(fx.run().outcome, 'NOT_GOVERNED');
  fx.deps.governanceState = () => ({ state: 'ENABLED', programme_records_bind: true });
  // A session whose first message is a gate brief.
  const gate = fixture(t).brief('Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nBuild it.').controller().writeTranscript();
  gate.deps.env = { CLAUDE_CODE_HOST_SESSION_ID: SELF };
  assert.deepEqual(gate.run(), { outcome: 'GATE', output: null });
  // A session that never acted as the controller.
  const plain = fixture(t).brief('Fix the typo.').shell('node programme.cjs attention').writeTranscript().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 9 * HOUR) }]);
  assert.deepEqual(plain.run(), { outcome: 'NOT_CONTROLLER', output: null });
});

test('O-5 finished side sessions in the desktop app are listed; open, running, waiting, kept and archived ones are not', t => {
  const fx = fixture(t).controller().writeTranscript().net([]).desktop({}, [
    finished(),
    finished({ prs: [{ prNumber: 6, state: 'OPEN' }] }),
    finished({ prs: [] }),
    finished({ isArchived: true }),
    finished({ autoArchiveExempt: true }),
    finished({ postTurnSummary: { status_category: 'blocked', needs_action: 'Owner: approve' } }),
    finished({ postTurnSummary: { status_category: 'completed', needs_action: 'Reply yes' } }),
    finished({ turnWrapUp: { needsUser: true } }),
    finished({ latestUserFrameAt: NOW }),
    finished({ postTurnSummaryFor: 'old' }),
    finished({ spawnedFrom: { sessionId: CHILD(999), title: 'Someone else' } }),
    finished({ prs: [{ prNumber: 7, state: 'CLOSED' }, { prNumber: 8, state: 'MERGED' }] }),
  ]);
  const { reason } = fx.run().output;
  assert.match(reason, /Finished side sessions, not archived \(2\):/);
  assert.match(reason, new RegExp(`- Side 100: session_id ${CHILD(100)}, PR #5 merged or closed`));
  assert.match(reason, new RegExp(`- Side 111: session_id ${CHILD(111)}, PR #7, #8 merged or closed`));
  assert.equal(reason.match(/session_id local_/g).length, 2);
});

test('O-6 desktop session files in an unknown format are one note, shown once, and never a block', t => {
  const fx = fixture(t).controller().writeTranscript().net([]).desktop({}, [{ ...finished(), isArchived: undefined, archived: false }]);
  const first = fx.run();
  assert.equal(first.outcome, 'NOTE');
  assert.equal(first.output.decision, undefined);
  assert.match(first.output.systemMessage, /^Toolkit could not read everything for the owed check: the Claude desktop app's session files are not in the format this check knows/);
  assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null });
  // An unknown pull request state, and this session's own file missing, are notes too.
  const states = fixture(t).controller().writeTranscript().net([]).desktop({}, [finished({ prs: [{ prNumber: 1, state: 'DRAFTED' }] })]);
  assert.match(states.run().output.systemMessage, /not in the format this check knows/);
  const missing = fixture(t).controller().writeTranscript().net([]);
  assert.match(missing.run().output.systemMessage, /this session's own file was not found/);
  // Outside the desktop app (no host session) the desktop part is skipped without a note.
  const cli = fixture(t).controller().writeTranscript().net([]);
  cli.deps.env = {};
  assert.deepEqual(cli.run(), { outcome: 'NOTHING_OWED', output: null });
});

test('O-7 a missing or older attention cache is a note; with other entries owed it rides on the block', t => {
  const fx = fixture(t).controller().writeTranscript().desktop();
  assert.match(fx.run().output.systemMessage, /the attention cache for toolkit-test-fixture\/owed is missing or older than this check/);
  const older = fixture(t).controller().launch(1).writeTranscript().desktop();
  cache.writeCache(older.repository, { line: 'Attention: fixture', counts: { new: 0, acknowledged: 0 }, digest: 'd', complete: true }, { home: older.home });
  const { reason } = older.run().output;
  assert.match(reason, /Gate launches with no gate-session record \(1\)/);
  assert.match(reason, /Toolkit could not read everything: the attention cache for toolkit-test-fixture\/owed is missing or older than this check/);
});

test('O-8 gate launches with no gate-session record, and archived gate sessions with no close, are listed', t => {
  const fx = fixture(t)
    .launch(1).launch(2).launch(3, { gate: 'none' }).launch(4, { error: true }).launch(5, { hoursAgo: 30 }).launch(6).launch(7)
    .record(2, 'g1-9-a2').record(6, 'g1-9-a6').record(7, 'g1-9-a7').archive(6).archive(7).record(7, 'g1-9-a7', { closed: true })
    .writeTranscript().net([]).desktop();
  const { reason } = fx.run().output;
  assert.match(reason, new RegExp(`Gate launches with no gate-session record \\(1\\):\\n- G1 "Gate 1": session_id ${CHILD(1)}\\n`));
  assert.match(reason, /Record each: node "[^"]*programme\.cjs" gate-session --issue <n> --assignment <id> --host claude-code --host-session <session_id>\. If it answers STALE_ASSIGNMENT/);
  assert.match(reason, /Record each: node "[^"]*programme\.cjs" gate-session --issue <n> --assignment <id> --closed\./);
  assert.match(reason, /Archived gate sessions with no close record \(1\):\n- assignment g1-9-a6 \(its session was archived\)/);
  assert.doesNotMatch(reason, /g1-9-a7|g1-9-a2/);
});

test('O-9 a launch whose session the desktop app shows archived owes no launch record; a refused archive counts for nothing', t => {
  const fx = fixture(t).launch(1).launch(2).record(2, 'g1-9-a2')
    .archive(2, { error: true, result: 'still working' }).writeTranscript().net([])
    .desktop({}, [{ sessionId: CHILD(1), isArchived: true, prs: [] }]);
  assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null });
});

test('O-10 the hook process prints one JSON block on stdout, exits 0, and stays silent on bad input', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(Date.now() - 5 * HOUR) }]);
  // The real process with the fixture's home; governance comes from the fixture's recorded binding.
  const env = { ...process.env, HOME: fx.home, USERPROFILE: fx.home, LOCALAPPDATA: path.join(fx.dir, 'local'), TOOLKIT_GOVERNANCE_OFFLINE: '1', CLAUDE_CODE_HOST_SESSION_ID: SELF };
  for (const name of LAUNCHER_MARKERS) delete env[name];
  const input = JSON.stringify({ hook_event_name: 'Stop', session_id: SESSION, transcript_path: fx.transcript, cwd: fx.work, stop_hook_active: false });
  const run = text => childProcess.spawnSync(process.execPath, [HOOK], { input: text, env, encoding: 'utf8', timeout: 30000, windowsHide: true });
  const first = run(input);
  assert.equal(first.status, 0, first.stderr);
  const output = JSON.parse(first.stdout);
  assert.equal(output.decision, 'block');
  assert.match(output.reason, /TASK_IDLE on #7/);
  assert.deepEqual([run(input).status, run(input).stdout], [0, '']);
  for (const bad of ['{broken', '', 'null']) assert.deepEqual([run(bad).status, run(bad).stdout], [0, ''], bad);
});

test('O-11 the per-session memory holds hashes only: no session IDs, titles, finding IDs or paths', t => {
  const fx = fixture(t).launch(1).writeTranscript().desktop({}, [finished()]).net([{ id: 'aaaaaaaaaaaa', code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  assert.equal(fx.run().outcome, 'BLOCK');
  const folder = path.join(fx.home, '.ai-agent-toolkit', 'user-state', 'owed-check');
  // The memory file, and the empty once-per-chat stamp of the permissions line, both named by hash.
  const all = fs.readdirSync(folder);
  assert.equal(all.length, 2);
  for (const name of all) assert.equal(name.includes(SESSION), false, name);
  const stamps = all.filter(name => name.endsWith('.permissions'));
  assert.equal(stamps.length, 1);
  assert.equal(fs.readFileSync(path.join(folder, stamps[0]), 'utf8'), '');
  const files = all.filter(name => name.endsWith('.json'));
  assert.equal(files.length, 1);
  const text = fs.readFileSync(path.join(folder, files[0]), 'utf8');
  for (const secret of ['local_', 'Gate 1', 'Side 100', 'aaaaaaaaaaaa', fx.dir.replace(/\\/g, '\\\\'), SESSION]) assert.equal(text.includes(secret), false, secret);
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['keys', 'notes', 'schema', 'stopped_at']);
  assert.equal(JSON.parse(text).stopped_at, NOW, 'the last stop\'s time only');
});

test('O-12 the attention cache keeps well-formed net entries and refuses a malformed list whole', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owed-cache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const good = { id: 'abcdefabcdef', code: 'CLOSE_DUE', issue: 4, kind: 'g1-4-a1', state: 'new', changed_at: iso(NOW), due: null };
  assert.equal(cache.writeCache('acme/app', { complete: true, net: [good] }, { home: dir }), true);
  assert.deepEqual(cache.readCache('acme/app', { home: dir }).net, [good]);
  for (const bad of [[{ ...good, id: 'short' }], [{ ...good, kind: 'has space' }], [{ ...good, state: 'resolved' }], [{ ...good, issue: 0 }], [{ ...good, changed_at: 'nope' }],
    Array.from({ length: cache.NET_LIMIT + 1 }, () => good), 'x', undefined]) {
    assert.equal(cache.writeCache('acme/app', { complete: true, net: bad }, { home: dir }), false, JSON.stringify(bad)?.slice(0, 80));
    assert.deepEqual(cache.readCache('acme/app', { home: dir }).net, [good], 'the last good cache stays');
  }
  // Extra fields are not carried into the cache.
  cache.writeCache('acme/app', { complete: true, net: [{ ...good, detail: 'free text' }] }, { home: dir });
  assert.deepEqual(cache.readCache('acme/app', { home: dir }).net, [good]);
  assert.equal(fs.readFileSync(cache.cacheFile('acme/app', { home: dir }), 'utf8').includes('free text'), false);
});

test('O-13 a block from an attention cache over an hour old says how old it is', t => {
  const fx = fixture(t).controller().writeTranscript().desktop();
  const entry = { id: 'aaaaaaaaaaaa', issue: 7, kind: null, due: null, code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 8 * HOUR) };
  cache.writeCache(fx.repository, { complete: true, net: [entry] }, { home: fx.home, now: () => iso(NOW - 3 * HOUR) });
  assert.match(fx.run().output.reason, /Findings due \(1, from the attention cache as of 3 h ago\):/);
  // A fresh cache adds nothing.
  const fresh = fixture(t).controller().writeTranscript().desktop().net([entry]);
  assert.match(fresh.run().output.reason, /Findings due \(1\):/);
});

test('O-14 when its memory file cannot be saved, the check notes the owed entries and never stops the turn', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  // A plain file where the memory folder goes (in the fixture's own temp home) makes every save fail.
  const folder = path.join(fx.home, '.ai-agent-toolkit', 'user-state');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'owed-check'), 'not a folder');
  for (let turn = 0; turn < 2; turn += 1) {
    const result = fx.run();
    assert.equal(result.outcome, 'NO_MEMORY');
    assert.equal(result.output.decision, undefined);
    assert.match(result.output.systemMessage, /1 entries owed, but its memory file could not be saved, so the turn was not stopped/);
  }
});

// The CLAUDE_CODE_* variables a hook sees in a top-level desktop chat, with fake values.
const DESKTOP_ENV = Object.freeze({
  CLAUDECODE: '1',
  CLAUDE_CODE_ACCOUNT_UUID: '00000000-0000-4000-8000-0000000000a1', CLAUDE_CODE_CHILD_NOTES_DIR: 'fixture-notes', CLAUDE_CODE_CHILD_SESSION: '1',
  CLAUDE_CODE_DESKTOP_APP_VERSION: '0.0.0-fixture', CLAUDE_CODE_DISABLE_CRON: '1', CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1', CLAUDE_CODE_EAGER_FLUSH: '1',
  CLAUDE_CODE_EMIT_STARTUP_TIMING: '1', CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES: '1', CLAUDE_CODE_ENABLE_ASK_USER_QUESTION_TOOL: '1',
  CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: '1', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_EXECPATH: 'fixture-claude',
  CLAUDE_CODE_HOST_SESSION_ID: SELF, CLAUDE_CODE_HOST_SHORT_TEMP_DIRS: '1', CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1', CLAUDE_CODE_MESSAGING_SOCKET: 'fixture-socket',
  CLAUDE_CODE_MESSAGING_TOKEN: 'fixture', CLAUDE_CODE_ORGANIZATION_UUID: '00000000-0000-4000-8000-0000000000a2', CLAUDE_CODE_REPORT_FINDINGS: '1',
  CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH: '1', CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_SESSION_ID: SESSION,
  CLAUDE_CODE_SIMPLE: '1', CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1', CLAUDE_CODE_TERMINAL_MCP_TOOLS: '1', CLAUDE_CODE_USER_EMAIL: 'owner@example.com',
});
// The variables a hook sees in a plain CLI chat, with fake values.
const CLI_ENV = Object.freeze({ CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_ENTRYPOINT: 'cli' });
// The two Claude Code shapes: the desktop app (with its session files and one finished side session)
// and a plain CLI (no desktop files).
const SHAPES = Object.freeze([
  { name: 'desktop app', env: DESKTOP_ENV, setup: fx => fx.desktop({}, [finished()]), side: true },
  { name: 'plain CLI', env: CLI_ENV, setup: fx => fx, side: false },
]);

test('O-15 a top-level controller is stopped the same in the desktop app and a plain CLI; the desktop files only add the side-session section', t => {
  for (const shape of SHAPES) {
    const idle = { code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) };
    // The stop reads the parent live once (S5); it holds the same finding, under the id the cache has.
    const fx = shape.setup(fixture(t).launch(1).writeTranscript().net([{ ...idle, id: finding(idle).id }]).parent([idle]));
    fx.deps.env = { ...shape.env };
    const result = fx.run();
    assert.equal(result.outcome, 'BLOCK', shape.name);
    assert.match(result.output.reason, /Findings due \(1\):\n- TASK_IDLE on #7/, shape.name);
    assert.match(result.output.reason, new RegExp(`Gate launches with no gate-session record \\(1\\):\\n- G1 "Gate 1": session_id ${CHILD(1)}`), shape.name);
    assert.equal(/Finished side sessions, not archived/.test(result.output.reason), shape.side, shape.name);
    assert.doesNotMatch(result.output.reason, /could not read everything/, shape.name);
    // The real hook process, with only the shape's host variables: none of this run's own Claude
    // variables or launcher marks (the test runner's own settings, such as its clock offset, stay).
    const live = shape.setup(fixture(t).launch(1).writeTranscript().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(Date.now() - 5 * HOUR) }]));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^CLAUDE/i.test(key) && !LAUNCHER_MARKERS.includes(key)));
    Object.assign(env, { HOME: live.home, USERPROFILE: live.home, LOCALAPPDATA: path.join(live.dir, 'local'), TOOLKIT_GOVERNANCE_OFFLINE: '1' }, shape.env);
    const input = JSON.stringify({ hook_event_name: 'Stop', session_id: SESSION, transcript_path: live.transcript, cwd: live.work, stop_hook_active: false });
    const run = childProcess.spawnSync(process.execPath, [HOOK], { input, env, encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.equal(run.status, 0, run.stderr);
    assert.notEqual(run.stdout.trim(), '', `${shape.name}: the hook process printed nothing, so it did not stop the turn`);
    const output = JSON.parse(run.stdout);
    assert.equal(output.decision, 'block', shape.name);
    assert.match(output.reason, /TASK_IDLE on #7/, shape.name);
  }
});

test('O-16 in both shapes, gate briefs, launcher marks, a repeated stop and non-controller sessions stay silent', t => {
  const due = [{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 9 * HOUR) }];
  for (const shape of SHAPES) {
    const run = (fx, input, extraEnv = {}) => { fx.deps.env = { ...shape.env, ...extraEnv }; return fx.run(input); };
    const gate = shape.setup(fixture(t).brief('Gate: G2\nRoute: owner-claude BUILDER opus-5.5/high\nReview it.').launch(1).writeTranscript().net(due));
    assert.deepEqual(run(gate), { outcome: 'GATE', output: null }, shape.name);
    const controller = shape.setup(fixture(t).launch(1).writeTranscript().net(due));
    for (const name of LAUNCHER_MARKERS) {
      assert.deepEqual(run(controller, {}, { [name]: 'fixture' }), { outcome: 'EXECUTOR', output: null }, `${shape.name} ${name}`);
    }
    assert.deepEqual(run(controller, { stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: null }, shape.name);
    const side = shape.setup(fixture(t).brief('Fix the typo.').shell('node programme.cjs attention').writeTranscript().net(due));
    assert.deepEqual(run(side), { outcome: 'NOT_CONTROLLER', output: null }, shape.name);
  }
});

test('O-17 the launcher-marker copies kept for a module failure match the shared list', () => {
  for (const file of ['toolkit-claude-agent-hook.cjs', 'toolkit-codex-helper-hook.cjs', 'toolkit-governance-gate.cjs']) {
    const text = fs.readFileSync(path.join(ROOT, 'repo', 'scripts', file), 'utf8');
    const copy = /const LAUNCHER_MARKERS = (?:Object\.freeze\()?\[([^\]]*)\]/.exec(text);
    assert.ok(copy, file);
    assert.deepEqual(copy[1].split(',').map(name => name.trim().replace(/^'|'$/g, '')), [...LAUNCHER_MARKERS], file);
  }
});

const DUE = [{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 9 * HOUR) }];
const ACK = 'ack --finding abcdefabcdef --next "x" --session ctl --controller';

// Rows Claude Code copied from another chat, in the three shapes it writes: a file copy keeps the other
// chat's session id, a branch rewrites the id and adds forkedFrom, and a continuation under a new id
// (the desktop app's rewind, or a CLI resume with --fork-session) rewrites the id and names the old one
// on assistant rows only.
const fileCopy = row => ({ ...row, sessionId: PARENT });
const branched = row => ({ ...row, forkedFrom: { sessionId: PARENT, messageUuid: 'u1' }, ...(row.type === 'assistant' ? { requestSessionId: PARENT } : {}) });
const continued = row => ({ ...row, ...(row.type === 'assistant' ? { requestSessionId: PARENT } : {}) });
// The other chat's own transcript beside this one, with its last turn that many hours ago.
const parentFile = (fx, hoursAgo) => fs.writeFileSync(path.join(fx.chat, `${PARENT}.jsonl`),
  [30, hoursAgo].map(age => JSON.stringify({ type: 'assistant', sessionId: PARENT, timestamp: iso(NOW - age * HOUR), message: { role: 'assistant', content: [{ type: 'text', text: 'x' }] } })).join('\n') + '\n');
// A chat that only answers a question, after the rows so far: what a side chat's own rows hold.
const asks = fx => fx.call({ name: 'Read', input: { file_path: 'README.md' }, hoursAgo: 0.5 });

test('O-18 rows copied from the controller\'s chat never make a fork, side chat or branch the controller', t => {
  for (const shape of SHAPES) {
    for (const [name, asCopy] of Object.entries({ 'file copy (Fork, /btw, a forked side session)': fileCopy, 'branch (forkedFrom)': branched })) {
      const copy = asks(shape.setup(fixture(t)).launch(1).controller().copied(asCopy)).writeTranscript().net(DUE);
      copy.deps.env = { ...shape.env };
      assert.deepEqual(copy.run(), { outcome: 'NOT_CONTROLLER', output: null }, `${shape.name}: ${name}`);
      // The control: the same copied rows, then the chat's own controller command. Only its own launch is listed.
      const own = shape.setup(fixture(t)).launch(1).controller().copied(asCopy).launch(2).controller().writeTranscript().net(DUE);
      own.deps.env = { ...shape.env };
      const result = own.run();
      assert.equal(result.outcome, 'BLOCK', `${shape.name}: ${name}, own rows`);
      assert.match(result.output.reason, new RegExp(`Gate launches with no gate-session record \\(1\\):\\n- G1 "Gate 2": session_id ${CHILD(2)}`));
    }
    // A CLI resume with --fork-session while the controller's own chat goes on.
    const forked = asks(shape.setup(fixture(t)).launch(1, { hoursAgo: 3 }).copied(continued)).writeTranscript().net(DUE);
    parentFile(forked, 0.1);
    forked.deps.env = { ...shape.env };
    assert.deepEqual(forked.run(), { outcome: 'NOT_CONTROLLER', output: null }, `${shape.name}: --fork-session`);
  }
});

test('O-19 a resumed controller chat still counts: same id after a restart or compaction, or a new id the chat continued under', t => {
  // The same session id after a restart (another host version) and a compaction: the rows stay its own.
  const same = fixture(t).launch(1);
  same.rows.forEach(row => { row.version = '2.1.330'; });
  same.rows.push({ type: 'system', subtype: 'compact_boundary', sessionId: SESSION, timestamp: iso(NOW - HOUR) },
    { type: 'user', isCompactSummary: true, sessionId: SESSION, timestamp: iso(NOW - HOUR), message: { role: 'user', content: 'summary' } });
  asks(same).writeTranscript().net(DUE);
  assert.equal(same.run().outcome, 'BLOCK');
  // A new id with the earlier rows carried over (the desktop app's rewind): the chat left the old id
  // before the new one began, or its old transcript is gone.
  for (const [name, setup] of Object.entries({ 'the old transcript stopped': fx => parentFile(fx, 2), 'the old transcript is gone': () => {} })) {
    const resumed = asks(fixture(t).launch(1, { hoursAgo: 3 }).copied(continued)).writeTranscript().net(DUE);
    setup(resumed);
    const result = resumed.run();
    assert.equal(result.outcome, 'BLOCK', name);
    assert.match(result.output.reason, new RegExp(`session_id ${CHILD(1)}`), name);
  }
  // An old id that is not a session id is never read as a path: the rows still count.
  const odd = asks(fixture(t).launch(1, { hoursAgo: 3 }).copied(row => ({ ...continued(row), ...(row.type === 'assistant' ? { requestSessionId: '../outside' } : {}) }))).writeTranscript().net(DUE);
  assert.equal(odd.run().outcome, 'BLOCK');
});

test('O-20 only a command that runs programme.cjs with --controller counts, never one that mentions it', t => {
  const script = 'C:/Users/owner/.ai-agent-toolkit/repo/skills/github-program-reconciler/scripts/programme.cjs';
  const runs = [
    ['Bash', `node "${script}" ${ACK}`],
    ['Bash', `cd repo && timeout 60 node skills/github-program-reconciler/scripts/programme.cjs ${ACK} 2>&1 | tail -5`],
    ['Bash', `P="${script}"\nnode "$P" ${ACK}`],
    ['Bash', `P='node ${script}'; $P ${ACK}`],
    ['Bash', `A='--session ctl --controller'; node ${script} ack --finding abcdefabcdef --next x $A`],
    ['Bash', `for id in a b; do node "${script}" ack --finding $id --next x --session ctl --controller; done`],
    ['Bash', `out=$(node ${script} ${ACK}) && echo "$out"`],
    ['Bash', `bash -c 'node ${script} ${ACK}'`],
    ['Bash', `run() { node "${script}" "$@" --session ctl --controller; }\nrun ack --finding abcdefabcdef --next x`],
    ['PowerShell', `node "${script.replace(/\//g, '\\')}" ${ACK}`],
    ['PowerShell', `$p = "${script}"\n& node $p ${ACK}`],
    ['PowerShell', `$out = node.exe ${script} ${ACK}; $out | Select-Object -Last 5`],
    ['PowerShell', `foreach ($id in 'a','b') { node ${script} ack --finding $id --next x --session ctl --controller }`],
  ];
  const mentions = [
    ['Bash', 'grep -n -- " --controller" skills/github-program-reconciler/scripts/programme.cjs'],
    ['Bash', 'rg -n "programme.cjs attention --controller" repo/tests'],
    ['Bash', 'git commit -m "programme.cjs: refuse --controller without a session"'],
    ['Bash', 'gh issue comment 7 --body "run node programme.cjs ack --session ctl --controller"'],
    ['Bash', 'echo node programme.cjs ack --session ctl --controller'],
    ['Bash', `node ${script} reconcile --controller --help`],
    ['Bash', `node ${script} attention && grep -rn -- --controller repo/docs`],
    ['Bash', `cat > notes.md <<'EOF'\nnode programme.cjs ${ACK}\nEOF`],
    ['Bash', `node -e "console.log('programme.cjs --controller')" -- --controller`],
    ['Bash', `node repo/tests/fixture.cjs programme.cjs --controller`],
    ['PowerShell', 'Select-String -Path repo/docs/*.md -Pattern "programme.cjs .* --controller"'],
    ['PowerShell', `Get-Content ${script} | Select-String -- ' --controller'`],
  ];
  for (const [rows, expected] of [[runs, 'BLOCK'], [mentions, 'NOT_CONTROLLER']]) {
    for (const [name, command] of rows) {
      const fx = fixture(t).brief('What does the flag do?').call({ name, input: { command } }).writeTranscript().net(DUE);
      assert.equal(fx.run().outcome, expected, `${name}: ${command}`);
    }
  }
});

test('O-21 a gate is what the route check says: a Gate line with a Route line, in a brief or a launch', t => {
  const route = 'Route: owner-claude BUILDER opus-5.5/high';
  const briefs = [
    ['Gate: G2\nRoute: owner-claude opus opus-5.5/xhigh\nReview it.', 'GATE'],
    [`Background (from the session that started this one):\nGate: G1\n${route}\n\nTask:\nBuild.`, 'GATE'],
    ['You are taking over as controller.\nGate: G1 of PR 5 is running.\n', 'BLOCK'],
    ['Gate: please check the two reviews\nYou are the controller.', 'BLOCK'],
    ['Gate: none\nCheck the docs.', 'BLOCK'],
  ];
  for (const [text, expected] of briefs) {
    const fx = fixture(t).brief(text).controller().writeTranscript().net(DUE);
    assert.equal(fx.run().outcome, expected, text);
    assert.equal(routeSaysGate(text), expected === 'GATE', text);
  }
  // A launch: the brief as the started session reads it (background, then prompt), and a start that happened.
  const started = `Started session "Gate 1" (session_id: ${CHILD(1)}, name: gate-1). It runs on its own.`;
  const launches = [
    [{ prompt: `Gate: G1\n${route}\nBuild.` }, started, 'BLOCK'],
    [{ background: `Gate: G1\n${route}`, prompt: 'Build.' }, started, 'BLOCK'],
    [{ prompt: 'Gate: please look at these\nRead the docs.' }, started, 'NOT_CONTROLLER'],
    [{ prompt: 'Gate: G1 of PR 5 is running; summarise its notes.' }, started, 'NOT_CONTROLLER'],
    [{ prompt: `Gate: G1\n${route}\nBuild.`, initiation: 'own_initiative' }, 'Proposed as a card (task_id: task_1). It starts when the user clicks it.', 'NOT_CONTROLLER'],
  ];
  for (const [input, result, expected] of launches) {
    const fx = fixture(t).brief('Help me plan.').call({ name: 'mcp__ccd_session__start_session', input: { initiation: 'user_asked', title: 'Gate 1', ...input }, result }).writeTranscript().net([]);
    assert.equal(fx.run().outcome, expected, JSON.stringify(input));
  }
});

test('O-22 a record counts by what programme.cjs accepted on this computer, never by the words of a command', t => {
  // Made through a script file or shell variables: the transcript never spells the command out.
  const made = fixture(t).launch(1).launch(2).launch(3).record(1, 'g1-9-a1').record(2, 'g1-9-a2')
    .shell('node .tmp/record-gates.cjs').shell('P=x; W="--host claude-code"; node $P gate-session $A $W')
    .archive(2).record(2, 'g1-9-a2', { closed: true }).record(3, 'g2-9-a3').writeTranscript().net([]).desktop();
  assert.deepEqual(made.run(), { outcome: 'NOTHING_OWED', output: null });
  // Refused: the command is spelled out and its call did not fail (a pipe hid the exit code), yet nothing was accepted.
  const refused = fixture(t).launch(1).launch(2).record(2, 'g1-9-a2').archive(2)
    .shell(`node programme.cjs gate-session --issue 9 --assignment g1-9-a1 --host claude-code --host-session ${CHILD(1)} --session ctl --controller | tail -3`, { result: 'STALE_ASSIGNMENT: #9 has no gate session entry' })
    .shell('node programme.cjs gate-session --issue 9 --assignment g1-9-a2 --closed --session ctl --controller | tail -3', { result: 'ROLE_REFUSED: not the holder' })
    .writeTranscript().net([]).desktop();
  const { reason } = refused.run().output;
  assert.match(reason, new RegExp(`Gate launches with no gate-session record \\(1\\):\\n- G1 "Gate 1": session_id ${CHILD(1)}\\n`));
  assert.match(reason, /Archived gate sessions with no close record \(1\):\n- assignment g1-9-a2 \(its session was archived\)/);
  // Another repository's record, and one for another session, do not count.
  const other = fixture(t).launch(1).record(2, 'g1-9-a2').writeTranscript().net([]).desktop();
  cache.writeGateSession('toolkit-test-fixture/other', { issue: 9, assignment: 'g1-9-a1', session: CHILD(1) }, { home: other.home });
  assert.match(other.run().output.reason, /Gate launches with no gate-session record \(1\)/);
});

test('O-23 a replaced session owes nothing more; its assignment\'s close is owed only for the current session', t => {
  // Session 1 was recorded, then session 2 took over the same assignment (gate-session --replace).
  const fx = fixture(t).launch(1).launch(2).record(1, 'g1-9-a1').record(2, 'g1-9-a1').archive(1).writeTranscript().net([]).desktop();
  assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null });
  const both = fixture(t).launch(1).launch(2).record(1, 'g1-9-a1').record(2, 'g1-9-a1').archive(1).archive(2).writeTranscript().net([]).desktop();
  assert.match(both.run().output.reason, /Archived gate sessions with no close record \(1\):\n- assignment g1-9-a1 /);
});

test('O-24 gate records that cannot be read are one note, and never an owed entry', t => {
  const fx = fixture(t).launch(1).writeTranscript().net([]).desktop();
  const folder = cache.cacheFile(fx.repository, { home: fx.home }).replace(/\.json$/, '.gates');
  fs.writeFileSync(folder, 'not a folder');
  const first = fx.run();
  assert.equal(first.outcome, 'NOTE');
  assert.match(first.output.systemMessage, /the gate sessions recorded on this computer could not be read, so gate launches, closes and assignments with no launch recorded were not checked/);
  assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null });
  // One broken file among good ones is left out alone.
  const broken = fixture(t).launch(1).launch(2).record(1, 'g1-9-a1').record(2, 'g1-9-a2').writeTranscript().net([]).desktop();
  const gates = cache.cacheFile(broken.repository, { home: broken.home }).replace(/\.json$/, '.gates');
  for (const name of fs.readdirSync(gates)) if (fs.readFileSync(path.join(gates, name), 'utf8').includes('g1-9-a2')) fs.writeFileSync(path.join(gates, name), '{broken');
  assert.match(broken.run().output.reason, new RegExp(`no gate-session record \\(1\\):\\n- G1 "Gate 2": session_id ${CHILD(2)}\\n`));
});

test('O-25 a session held before its go-ahead owes no record; the go-ahead makes it owed', t => {
  const owed = n => new RegExp(`Gate launches with no gate-session record \\(1\\):\\n- G1 "Gate ${n}": session_id ${CHILD(n)}\\n`);
  // Held: nothing owed, whatever else runs, and a pure idle subscription or a message to another session is not a go-ahead.
  const held = fixture(t).held(1).send({ to: CHILD(1), message: '', notify_when_idle: true }).send({ to: CHILD(2) })
    .send({ to: CHILD(1) }, { error: true, result: 'refused' }).send({ to: CHILD(1) }, { result: '{"success":false,"message":"not listed"}' }).writeTranscript().net([]);
  assert.deepEqual(held.run().output?.decision, undefined, JSON.stringify(held.run()));
  // The same session once its go-ahead was sent, by id, by name, by title with its reference, or through the app's own tool.
  for (const send of [fx => fx.send({ to: CHILD(1) }), fx => fx.send({ to: 'gate-1' }), fx => fx.send({ to: 'Gate 1 [aee3f8]' }),
    fx => fx.call({ name: 'mcp__ccd_session_mgmt__send_message', input: { session_id: CHILD(1), message: 'Go ahead.' } })]) {
    assert.match(send(fixture(t).held(1)).writeTranscript().net([]).run().output.reason, owed(1));
  }
  // Recorded after the go-ahead: nothing owed.
  assert.equal(fixture(t).held(1).send({ to: CHILD(1) }).record(1, 'g1-9-a1').writeTranscript().net([]).run().output?.decision, undefined);
  // The day to record in starts at the go-ahead; a session that was not held starts at its launch.
  assert.match(fixture(t).held(1, { hoursAgo: 40 }).send({ to: CHILD(1) }, { hoursAgo: 2 }).writeTranscript().net([]).run().output.reason, owed(1));
  assert.equal(fixture(t).controller().launch(1, { hoursAgo: 40 }).send({ to: CHILD(1) }, { hoursAgo: 2 }).writeTranscript().net([]).run().output?.decision, undefined);
  // Only a brief line that starts with "First turn:" and names READY holds a session; a later mention does not.
  for (const brief of ['', 'When CI is green mark the PR READY.', 'Report READY after the first turn: see the plan.', 'First turn: read the plan and start.', 'First turn: reply ready when you have read it.']) {
    assert.match(fixture(t).launch(1, { brief }).writeTranscript().net([]).run().output.reason, owed(1), brief);
  }
  for (const brief of ['First turn: reply only READY.', '- **First turn:** reply READY, then stop.', '  first turn: read AGENTS.md, then reply only `READY`.\r']) {
    assert.equal(fixture(t).launch(1, { brief }).writeTranscript().net([]).run().output?.decision, undefined, brief);
  }
});

test('O-26 the desktop app\'s own file shows a held session that went on: it owes its record', t => {
  const child = extra => ({ sessionId: CHILD(1), isArchived: false, prs: [], ...extra });
  const run = extra => fixture(t).held(1).writeTranscript().net([]).desktop({}, [child(extra)]).run();
  // Its one turn ended with READY, and nothing came since: no launch record is owed yet, and its READY
  // is what its brief asked for, so it is no result to act on until its go-ahead (G2 Low L1 on PR 1653:
  // a reviewer parked with its builder gets its go-ahead only once the builder is READY).
  const ready = run({ completedTurns: 1, lastTurnEdgeAt: NOW - HOUR, latestUserFrameAt: NOW - 2 * HOUR });
  assert.deepEqual(ready, { outcome: 'NOTHING_OWED', output: null }, 'held: no record owed and no result unread');
  assert.deepEqual(run({ latestUserFrameAt: NOW - 2 * HOUR }), { outcome: 'NOTHING_OWED', output: null }, 'still in its first turn');
  assert.deepEqual(run({ completedTurns: 0, lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - 2 * HOUR }), { outcome: 'NOTHING_OWED', output: null }, 'no turn of it ended yet');
  // The owner or another chat sent it on: a message after its first turn, or a second turn.
  assert.match(run({ completedTurns: 1, lastTurnEdgeAt: NOW - 2 * HOUR, latestUserFrameAt: NOW - HOUR }).output.reason, /Gate launches with no gate-session record \(1\)/);
  assert.match(run({ completedTurns: 2, lastTurnEdgeAt: NOW - HOUR, latestUserFrameAt: NOW - 2 * HOUR }).output.reason, /Gate launches with no gate-session record \(1\)/);
});

// INT-TK421-1340 (no repeated question) and 1365 (silent when nothing needs the owner): after a stop that
// changed nothing for the owner, the controller still wrote a paragraph of "already recorded" text.
test('O-27 the stop text asks for the owed work only, and a message to the owner only for what is theirs', t => {
  const { reason } = fixture(t).launch(1).archive(2).record(2, 'g1-9-a2').writeTranscript().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]).desktop({}, [finished()]).run().output;
  // INT-TK421-1525: 106 of 116 stop replies on 2-3 Dec reached the owner as status paragraphs. A reply
  // is only a Needs-you list or a single "."; an empty reply is refused by the app, so it is never asked for.
  // 13 Dec 2026 (owner, #1808): the controller printed the Needs-you heading over a "." on nearly every
  // automated turn, so the text says the "." stands alone, with no heading; only a task auto-merge landing
  // notice may follow it (PR 2079 G2 L1).
  assert.match(reason, /^Toolkit owed check: this turn leaves work owed\. Do each owed item now, or record the reason it waits\. Then reply with only a \*\*Needs you:\*\* numbered list of the owner's own steps, each item "\*\*Title:\*\* what they do", when a step is theirs \(steps below that go to the owner included\), or a single "\." when none is\. With no owner step the reply is that bare "\.": no \*\*Needs you:\*\* heading, and nothing else but the landing notice below\. List a step only once the owner can do it now: one that still waits on a deploy, a merge, a review or anything else stays off the list, with the wait recorded as a blocker on its task \(a readable one where it fits: `pr #<n>: \.\.\.`, `task #<n>: \.\.\.` or `toolkit <x\.y\.z>: \.\.\.`\), until that is done; a wait for a build slot, a free lane or the pick order goes in its next_action, never a blocker\. An owner step's needed text stays in its item as given: the merge summary before Toolkit's merge card, and any exact line a step below gives\. A pull request landed this turn under task auto-merge adds its one-line notice \(what landed, its effect, how to undo it\) after the list or the "\."\. No other status, summary or list of what you did, and never repeat your last message or ask its question again\.\n/);
  assert.doesNotMatch(reason, /no message to them|end the turn with no message/);
  // No step sends the agent to write the owner a reason.
  assert.doesNotMatch(reason, /in your reply|say so|say in/i);
  for (const section of ['Findings due', 'Finished side sessions, not archived', 'Gate launches with no gate-session record', 'Archived gate sessions with no close record']) assert.match(reason, new RegExp(`${section} \\(1\\)`), section);
});

test('O-28 no row carried over counts once any chat it names went on, however the copy was made', t => {
  // A copy of a controller chat that was itself rewound: its older rows name the first, stopped id and
  // its newer ones the chat that goes on.
  const GRAND = '00000000-0000-4000-8000-0000000000b3';
  const carried = id => row => ({ ...row, ...(row.type === 'assistant' ? { requestSessionId: id } : {}) });
  const chain = fixture(t).launch(1, { hoursAgo: 5 }).copied(carried(GRAND));
  chain.rows.push(...fixture(t).launch(2, { hoursAgo: 4 }).rows.map(carried(PARENT)).map(row => JSON.parse(JSON.stringify(row).replaceAll('toolu_', 'toolu_b'))));
  asks(chain).writeTranscript().net(DUE);
  fs.writeFileSync(path.join(chain.chat, `${GRAND}.jsonl`), `${JSON.stringify({ type: 'assistant', sessionId: GRAND, timestamp: iso(NOW - 20 * HOUR), message: { role: 'assistant', content: [] } })}\n`);
  parentFile(chain, 0.1);
  assert.deepEqual(chain.run(), { outcome: 'NOT_CONTROLLER', output: null });
  // The control: neither chat went on (a controller rewound twice), so its rows still count.
  parentFile(chain, 3.9);
  assert.equal(chain.run().outcome, 'BLOCK');
});

test('O-29 what shows that the old chat went on: its own talk after this one began, read only from a session file beside it', t => {
  const carriedOn = rows => {
    const fx = asks(fixture(t).launch(1, { hoursAgo: 3 }).copied(continued)).writeTranscript().net(DUE);
    fs.writeFileSync(path.join(fx.chat, `${PARENT}.jsonl`), rows.map(row => JSON.stringify({ sessionId: PARENT, timestamp: iso(NOW - 0.1 * HOUR), ...row })).join('\n') + '\n');
    return fx.run().outcome;
  };
  const talk = type => ({ type, message: { role: type, content: [{ type: 'text', text: 'x' }] } });
  assert.equal(carriedOn([talk('user')]), 'NOT_CONTROLLER', 'a user row');
  assert.equal(carriedOn([talk('assistant')]), 'NOT_CONTROLLER', 'an assistant row');
  assert.equal(carriedOn([{ type: 'system', subtype: 'turn_duration' }]), 'BLOCK', 'the host\'s own row is not talk');
  assert.equal(carriedOn([{ ...talk('assistant'), isSidechain: true }]), 'BLOCK', 'a subagent\'s row is not the chat');
  // A path in place of an id is never read, even where a file that went on waits at its end.
  const odd = asks(fixture(t).launch(1, { hoursAgo: 3 }).copied(row => ({ ...continued(row), ...(row.type === 'assistant' ? { requestSessionId: '../planted/chat' } : {}) })));
  odd.transcript = path.join(odd.dir, 'chats', `${SESSION}.jsonl`);
  fs.mkdirSync(path.join(odd.dir, 'chats'));
  fs.mkdirSync(path.join(odd.dir, 'planted'));
  fs.writeFileSync(odd.transcript, odd.rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  fs.writeFileSync(path.join(odd.dir, 'planted', 'chat.jsonl'), `${JSON.stringify({ sessionId: PARENT, timestamp: iso(NOW - 0.1 * HOUR), ...talk('assistant') })}\n`);
  odd.net(DUE);
  assert.equal(odd.run({ transcript_path: odd.transcript }).outcome, 'BLOCK');
});

test('O-30 a launch reads its brief as the started session does, and only node runs programme.cjs', t => {
  const started = `Started session "Gate 1" (session_id: ${CHILD(1)}, name: gate-1). It runs on its own.`;
  const launch = input => fixture(t).brief('Help me plan.').call({ name: 'mcp__ccd_session__start_session', input: { initiation: 'user_asked', title: 'Gate 1', prompt: 'Build.', background: 'Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high', ...input }, result: started }).writeTranscript().net([]).run().outcome;
  assert.equal(launch({}), 'BLOCK');
  assert.equal(launch({ context: 'fork' }), 'NOT_CONTROLLER', 'a fork takes no background');
  for (const program of ['python', 'deno run', 'cat']) {
    const fx = fixture(t).brief('What does it do?').shell(`${program} scripts/programme.cjs ${ACK}`).writeTranscript().net(DUE);
    assert.deepEqual(fx.run(), { outcome: 'NOT_CONTROLLER', output: null }, program);
  }
});

test('O-31 the gate session cache keeps hashes only, the newest session last, and drops month-old records', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owed-gates-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = hours => ({ home: dir, now: () => iso(NOW + hours * HOUR) });
  assert.deepEqual(cache.readGateSessions('acme/app', { home: dir }), []);
  for (const bad of [{ issue: 0, assignment: 'a' }, { issue: 9, assignment: 'has space' }, { issue: 9, assignment: '../up' }]) assert.equal(cache.writeGateSession('acme/app', bad, at(0)), false, JSON.stringify(bad));
  assert.equal(cache.writeGateSession('not a repository', { issue: 9, assignment: 'a1' }, at(0)), false);
  cache.writeGateSession('acme/app', { issue: 9, assignment: 'a1', session: CHILD(1) }, at(0));
  cache.writeGateSession('acme/app', { issue: 8, assignment: 'a1', session: CHILD(3) }, at(0));
  cache.writeGateSession('acme/app', { issue: 9, assignment: 'a1', session: CHILD(2) }, at(1));
  cache.writeGateSession('Acme/App', { issue: 9, assignment: 'a1', closed: true }, at(2));
  const mine = cache.readGateSessions('acme/app', { home: dir }).find(record => record.issue === 9);
  assert.deepEqual(mine, { issue: 9, assignment: 'a1', sessions: [cache.gateSessionHash(CHILD(1)), cache.gateSessionHash(CHILD(2))], closed: true, at: iso(NOW + 2 * HOUR) });
  assert.equal(cache.readGateSessions('acme/app', { home: dir }).length, 2, 'one record per task and assignment');
  const folder = cache.cacheFile('acme/app', { home: dir }).replace(/\.json$/, '.gates');
  for (const name of fs.readdirSync(folder)) assert.equal(fs.readFileSync(path.join(folder, name), 'utf8').includes('local_'), false, name);
  for (let n = 10; n < 25; n += 1) cache.writeGateSession('acme/app', { issue: 9, assignment: 'a1', session: CHILD(n) }, at(3));
  const kept = cache.readGateSessions('acme/app', { home: dir }).find(record => record.issue === 9).sessions;
  assert.equal(kept.length, 10);
  assert.equal(kept.at(-1), cache.gateSessionHash(CHILD(24)));
  cache.writeGateSession('acme/app', { issue: 9, assignment: 'a2', session: CHILD(4) }, { home: dir, now: () => iso(NOW + cache.GATE_KEEP_MS + HOUR / 2) });
  assert.deepEqual(cache.readGateSessions('acme/app', { home: dir }).map(record => `${record.issue} ${record.assignment}`).sort(), ['9 a1', '9 a2'], 'the month-old record of #8 is gone');
});

test('O-32 out-of-date permission lines get one line to the owner at the first turn end of each governed local chat, never a stop', t => {
  const outdated = () => ({ checked: true, app: 'Claude Code', missing: 3, stale: 1 });
  const LINE = /^Toolkit permissions: Claude Code's Toolkit permission lines on this computer are out of date \(3 missing, 1 old\)\. Say toolkit permissions for the one command that brings them up to date; nothing waits on it\.$/m;
  // A session that is not the controller: the line alone, as a note, never a block.
  const plain = fixture(t).brief('Fix the typo.').writeTranscript();
  plain.deps.permissions = outdated;
  const first = plain.run();
  assert.equal(first.outcome, 'NOT_CONTROLLER');
  assert.equal(first.output.decision, undefined);
  assert.match(first.output.systemMessage, LINE);
  // Once per chat: later turn ends return at once, before the permission lines are read again.
  plain.deps.permissions = () => { throw new Error('read again'); };
  assert.deepEqual(plain.run(), { outcome: 'NOT_CONTROLLER', output: null });
  // A new chat in the same checkout gets it once more.
  plain.deps.permissions = outdated;
  assert.match(plain.run({ session_id: PARENT }).output.systemMessage, LINE);
  // The controller's stop carries it beside the block on that chat's first turn end.
  const controller = fixture(t).controller().writeTranscript().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]).desktop();
  controller.deps.permissions = outdated;
  const stopped = controller.run();
  assert.equal(stopped.outcome, 'BLOCK');
  assert.match(stopped.output.reason, /Findings due \(1\)/);
  assert.match(stopped.output.systemMessage, LINE);
  // A gate session started by a launcher gets it too: the owner may read any chat.
  const gate = fixture(t).brief('Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nBuild it.').writeTranscript();
  gate.deps.permissions = outdated;
  gate.deps.env = { CLAUDE_CODE_HOST_SESSION_ID: SELF, [LAUNCHER_MARKERS[0]]: '1' };
  assert.match(gate.run().output.systemMessage, LINE);
  // Where governance is on the count includes this repository's lines, and the line names where they go.
  for (const [repo, missing, where] of [[{ missing: 8, stale: 0 }, 8, 'in this repository'], [{ missing: 8, stale: 0 }, 11, 'on this computer and in this repository'], [{ missing: 0, stale: 0 }, 3, 'on this computer']]) {
    const here = fixture(t).brief('Fix the typo.').writeTranscript();
    here.deps.permissions = () => ({ checked: true, app: 'Claude Code', missing, stale: 0, repo });
    const said = here.run().output.systemMessage.split('\n');
    assert.ok(said.some(line => line.startsWith(`Toolkit permissions: Claude Code's Toolkit permission lines ${where} are out of date (${missing} missing).`)), where);
  }
});

// G2 Low on the setup hold: the turn-end wording for permissions that hold governance had no test.
test('O-33 permission lines never set up here, where the setup hold applies, say governance is held; drift and older programme files keep the nag', t => {
  const HELD = /^Toolkit permissions: Claude Code's Toolkit permission lines are not set up on this computer, so governance here is held until they are: programme records, gate records and task auto-merge wait\. Say toolkit permissions for the one command that sets them up\.$/m;
  const NAG = /are out of date \(\d+ missing(?:, \d+ old)?\)\. Say toolkit permissions for the one command that brings them up to date; nothing waits on it\.$/m;
  const turnEnd = ({ permissions, minToolkit }) => {
    const fx = fixture(t).brief('Fix the typo.').writeTranscript();
    fx.deps.permissions = () => permissions;
    fx.deps.minToolkit = minToolkit;
    fx.deps.parts = null;
    return fx.run().output.systemMessage;
  };
  const never = { checked: true, app: 'Claude Code', wanted: 5, missing: 5, stale: 0 };
  assert.match(turnEnd({ permissions: never, minToolkit: '3.199.0' }), HELD, 'never set up, hold applies: held');
  assert.match(turnEnd({ permissions: { ...never, wanted: 13, missing: 13, repo: { missing: 8, stale: 0 } }, minToolkit: '3.199.0' }), /^Toolkit permissions: Claude Code's Toolkit permission lines are not set up on this computer and in this repository, so governance here is held until they are:/m, 'both places never set up: both named');
  assert.match(turnEnd({ permissions: { ...never, missing: 2 }, minToolkit: '3.199.0' }), NAG, 'some lines missing beside others is drift: the nag');
  assert.match(turnEnd({ permissions: never, minToolkit: '3.137.0' }), NAG, 'an older programme file: warnings only');
  assert.doesNotMatch(turnEnd({ permissions: never, minToolkit: '3.137.0' }), HELD);
});

test('O-34 a new chat\'s stamp removes stamps older than a month, and only stamps', t => {
  const fx = fixture(t).brief('Fix the typo.').writeTranscript();
  fx.deps.permissions = () => ({ checked: true, app: 'Claude Code', missing: 0, stale: 0 });
  const folder = path.join(fx.home, '.ai-agent-toolkit', 'user-state', 'owed-check');
  fs.mkdirSync(folder, { recursive: true });
  const nowMs = fx.deps.nowMs ?? Date.now();
  const plant = (name, daysAgo) => { const file = path.join(folder, name); fs.writeFileSync(file, ''); const at = new Date(nowMs - daysAgo * 24 * HOUR); fs.utimesSync(file, at, at); };
  plant('old.permissions', 31);
  plant('recent.permissions', 29);
  plant('old.json', 90);
  fx.run();
  const left = fs.readdirSync(folder);
  assert.equal(left.includes('old.permissions'), false, 'a month-old stamp is removed');
  assert.ok(left.includes('recent.permissions'));
  assert.ok(left.includes('old.json'), 'other files are left alone');
  assert.equal(left.filter(name => name.endsWith('.permissions')).length, 2, 'this chat\'s own stamp and the recent one');
});

test('O-33 the permissions line is never read in cloud, ungoverned or up-to-date chats, and any failure drops it', t => {
  const outdated = () => ({ checked: true, app: 'Claude Code', missing: 2, stale: 0 });
  const silent = (fx, input = {}) => assert.equal(String(fx.run(input).output?.systemMessage || '').includes('Toolkit permissions'), false);
  // A cloud session (Claude Code on the web) is not checked.
  const cloud = fixture(t).brief('Fix the typo.').writeTranscript();
  cloud.deps.permissions = outdated;
  cloud.deps.env = { CLAUDE_CODE_HOST_SESSION_ID: SELF, CLAUDE_CODE_REMOTE: 'true' };
  silent(cloud);
  // Governance off, or a folder outside any governed checkout.
  const off = fixture(t, { governed: false }).brief('Fix the typo.').writeTranscript();
  off.deps.permissions = outdated;
  silent(off);
  cloud.deps.env = { CLAUDE_CODE_HOST_SESSION_ID: SELF };
  silent(cloud, { cwd: cloud.dir });
  // Up to date at the first turn end: nothing now, and the chat is not read again.
  const fine = fixture(t).brief('Fix the typo.').writeTranscript();
  let reads = 0;
  fine.deps.permissions = () => { reads += 1; return { checked: true, app: 'Claude Code', missing: 0, stale: 0 }; };
  assert.deepEqual(fine.run(), { outcome: 'NOT_CONTROLLER', output: null });
  fine.deps.permissions = outdated;
  silent(fine);
  assert.equal(reads, 1);
  // Unchecked, throwing, or a stamp that cannot be saved: no line (it would repeat every turn).
  for (const reader of [() => ({ checked: false }), () => null, () => { throw new Error('boom'); }]) {
    const fx = fixture(t).brief('Fix the typo.').writeTranscript();
    fx.deps.permissions = reader;
    silent(fx);
  }
  const stuck = fixture(t).brief('Fix the typo.').writeTranscript();
  stuck.deps.permissions = outdated;
  stuck.deps.home = path.join(stuck.dir, 'home-is-a-file');
  fs.writeFileSync(stuck.deps.home, 'not a folder');
  silent(stuck);
});

// Whether the route check itself reads a first prompt as a gate.
function routeSaysGate(text) {
  const gateRoute = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-gate-route.cjs'));
  return gateRoute.evaluate({ environment: {}, transcript: { brief: text, model: null, effort: null } }).gate !== null;
}

// #1430 row 5 (INT-TK421-1443): a ready pull request left waiting against the landing rule is named at
// the same turn end, from a live read, not when the attention cache next refreshes. Red on the parent
// (67b33a5): the check read only the cache, so a ready pull request with main free was named nowhere.
function ready(fx, number, head) {
  fx.github.addPr(number, { head, contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR) });
  fx.github.addComment(number, { body: `Toolkit-G2: PASS ${head} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association: 'OWNER' });
  return fx;
}

test('O-37 a ready pull request left waiting with main free stops the controller\'s turn once per pull request and head, with the find step', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  fx.github.mainContexts = GREEN_RUN;
  ready(fx, 2, 'a'.repeat(40));
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(first.output.reason, /Ready pull requests left waiting \(read live from GitHub\) \(1\):\n- LAND_DUE on PR #2: ready at aaaaaaa \(a G2 PASS for its head, required checks green\) with main free and nothing landing: it merges alone/);
  // Installed paths, alone; eligibility before a lone merge; the allowed land form (10 Dec 2026: checkout
  // paths, a pipe and a merge with no eligibility check were each refused by auto mode before the card).
  const step = first.output.reason.split('\n').find(line => line.startsWith('Land each this turn'));
  assert.match(step, /^Land each this turn by the landing rule: run node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr <n> --out <file>, alone, and follow its next step\. With main free one ready pull request merges alone/);
  const check = step.indexOf('/repo/scripts/toolkit-auto-merge-eligible.cjs" --base origin/<default branch> --head <its full head> --body-file ');
  const merge = step.indexOf('merge only on exit 0, with gh pr merge <n> --merge --match-head-commit <its full head> alone');
  assert.ok(check > 0 && merge > check, step);
  assert.match(step, /Two or more go as one train, landed with node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" land --manifest <file> --pr <train PR> --head <its full head>, alone and unpiped/);
  assert.doesNotMatch(step, /node repo\/scripts\/|--repo /);
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null }, 'the same pull request at the same head stops once');
  // A new head is a new entry.
  fx.github.prs.get(2).head = 'b'.repeat(40);
  fx.github.prs.get(2).rollupOid = 'b'.repeat(40);
  fx.github.addComment(2, { body: `Toolkit-G2: PASS ${'b'.repeat(40)} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association: 'OWNER' });
  assert.equal(fx.run().outcome, 'BLOCK');
  // The cache's own LAND_DUE for it is left to the live read, so it is not listed twice.
  const again = fixture(t).controller().writeTranscript().desktop().net([{ id: 'aaaaaaaaaaaa', code: 'LAND_DUE', issue: 2, state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  again.github.mainContexts = GREEN_RUN;
  ready(again, 2, 'a'.repeat(40));
  const once = again.run().output.reason;
  assert.doesNotMatch(once, /Findings due/);
  assert.match(once, /- LAND_DUE on PR #2: /);
});

// PR 1858 G2 L5: with main red at its head, the landing step says to fix main first and names MAIN_RED.
// Red on main: the step said "Land each this turn" with main red.
test('O-37m with main red at its head, the landing step says to fix main first, naming MAIN_RED', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  fx.github.mainContexts = [{ ...GREEN_RUN[0], conclusion: 'FAILURE' }];
  ready(fx, 2, 'a'.repeat(40));
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  const lines = result.output.reason.split('\n');
  assert.match(result.output.reason, /- LAND_DUE on PR #2: /);
  assert.equal(lines.some(line => line.startsWith('Land each this turn')), false, result.output.reason);
  assert.match(lines.find(line => line.startsWith('Main is red')) || result.output.reason, /^Main is red at [0-9a-f]{7} \(MAIN_RED\): fix main first \(gh run list --commit <main's head>, then gh run view <run> --log-failed; fix it or revert the change that broke it\) and land nothing on it until it is green\. Then land each by the landing rule: run node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr <n> --out <file>, alone/);
});

// #1467 row 8 (seen 3 Dec 2026): the owed check listed PR 1731 to board while `toolkit-merge-train.cjs find`
// skipped it for its PASS's 2 Lows. The live ready read judges a verdict as find does: green checks and a
// PASS listing Lows or open Mediums owe a fix (FIX_DUE), never LAND_DUE or TRAIN_BOARD_DUE, with main free
// or busy. Red before the S2 fix (70e0a55's parent).
test('O-37c a green PR whose PASS lists Lows or open Mediums is never listed to land or board', t => {
  for (const [lines, mainBusy] of [['Lows: 2\nMediums: 0', false], ['Lows: 2\nMediums: 0', true], ['Lows: 0\nMediums: 1', true]]) {
    const fx = fixture(t).controller().writeTranscript().desktop().net([]);
    fx.github.mainContexts = mainBusy ? [{ ...GREEN_RUN[0], status: 'IN_PROGRESS', conclusion: null, completedAt: null }] : GREEN_RUN;
    fx.github.addPr(2, { head: 'a'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR) });
    fx.github.addComment(2, { body: `Toolkit-G2: PASS ${'a'.repeat(40)} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\n${lines}`, association: 'OWNER' });
    const result = fx.run();
    assert.doesNotMatch(result.output?.reason || '', /(LAND_DUE|TRAIN_BOARD_DUE) on PR #2/, `${lines.split('\n').join(', ')} with main ${mainBusy ? 'busy' : 'free'}: ${JSON.stringify(result)}`);
  }
  // The same PR with a clean PASS is listed, so the read itself ran.
  const clean = fixture(t).controller().writeTranscript().desktop().net([]);
  clean.github.mainContexts = [{ ...GREEN_RUN[0], status: 'IN_PROGRESS', conclusion: null, completedAt: null }];
  ready(clean, 2, 'a'.repeat(40));
  assert.match(clean.run().output.reason, /- TRAIN_BOARD_DUE on PR #2: ready at aaaaaaa/);
});

// #1467 S2 round cap: a round-2 PASS whose findings have no DONE WHEN row stops the controller's turn to
// write the rows (never a builder fix round, never FIX_DUE); once each finding is a tagged row the PR is
// listed to land. A PASS with no count lines is not clean: it stops the turn as a verdict that cannot land.
// Red before S2: the round-2 PASS read as FIX_DUE and the count-less PASS as LAND_DUE.
test('O-37d round cap: round-2 findings with no row are the controller\'s rows step, a count-less PASS cannot land', t => {
  const head = 'a'.repeat(40);
  const finding = 'Lows: 1\nMediums: 0\nFinding: L1 kind=real family=board-text';
  const roundTwo = (taskBody) => {
    const fx = fixture(t).controller().writeTranscript().desktop().net([]);
    fx.github.mainContexts = GREEN_RUN;
    fx.github.addIssue(7, { body: taskBody });
    fx.github.addPr(2, { head, contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), body: 'Refs #7' });
    fx.github.addComment(2, { body: `Toolkit-G2: FAIL ${'b'.repeat(40)} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus`, association: 'OWNER' });
    fx.github.addComment(2, { body: `Toolkit-G2: PASS ${head} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\n${finding}`, association: 'OWNER' });
    return fx;
  };
  const held = roundTwo('## DONE WHEN\n\n- [ ] **Board text:** reads plainly.\n').run();
  assert.equal(held.outcome, 'BLOCK', JSON.stringify(held));
  assert.match(held.output.reason, /G2 findings with no row, or verdicts that cannot land \(round cap, read live from GitHub\) \(1\):\n- PR #2 at aaaaaaa: its round-2 G2 PASS lists L1 with no row on #7/);
  assert.doesNotMatch(held.output.reason, /(LAND_DUE|TRAIN_BOARD_DUE|FIX_DUE)[^\n]*PR #2/, 'neither landing nor a fix round');
  const rowed = roundTwo('## DONE WHEN\n\n- [ ] **PR 2 G2 L1 (board text):** reads plainly.\n').run();
  assert.match(rowed.output.reason, /- LAND_DUE on PR #2: ready at aaaaaaa/, 'a row for each finding: it lands');
  assert.doesNotMatch(rowed.output.reason, /round cap/);
  // A PASS with no count lines: not clean, never listed to land.
  const countless = fixture(t).controller().writeTranscript().desktop().net([]);
  countless.github.mainContexts = GREEN_RUN;
  countless.github.addPr(2, { head, contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR) });
  countless.github.addComment(2, { body: `Toolkit-G2: PASS ${head} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus`, association: 'OWNER' });
  const invalid = countless.run();
  assert.match(invalid.output.reason, /- PR #2 at aaaaaaa: its G2 PASS cannot land: /);
  assert.doesNotMatch(invalid.output.reason, /LAND_DUE on PR #2/);
});

// #1030 S3 Lows as rows (INT-TK421-1643): a round-1 PASS whose Lows are marked then=row and then=text
// stops the controller's turn for the row and for the body or wording fix and tick, never FIX_DUE; once the
// row is there and the then=text row ticked, it is listed to land. Red before S3: FIX_DUE (a fix owed).
test('O-37e Lows as rows: round-1 then=row and then=text Lows are the controller\'s rows step, then the PR lands', t => {
  const head = 'a'.repeat(40);
  const finding = 'Lows: 2\nMediums: 0\nFinding: L1 kind=real family=board-text then=row\nFinding: L2 kind=real family=pr-body then=text';
  const roundOne = taskBody => {
    const fx = fixture(t).controller().writeTranscript().desktop().net([]);
    fx.github.mainContexts = GREEN_RUN;
    fx.github.addIssue(7, { body: taskBody });
    fx.github.addPr(2, { head, contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), body: 'Refs #7' });
    fx.github.addComment(2, { body: `Toolkit-G2: PASS ${head} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\n${finding}`, association: 'OWNER' });
    return fx;
  };
  const held = roundOne('## DONE WHEN\n\n- [ ] **Board text:** reads plainly.\n- [ ] **PR 2 G2 L2 (pr-body):** the UAT line names the check.\n').run();
  assert.equal(held.outcome, 'BLOCK', JSON.stringify(held));
  assert.match(held.output.reason, /- PR #2 at aaaaaaa: its round-1 G2 PASS lists L1 with no row on #7: add `- \[ \] \*\*PR 2 G2 <id> \(<kind>\):\*\* \.\.\.` DONE WHEN rows; it lists L2 \(then=text\) with its row not ticked on #7: fix the pull request body or wording, then tick it/);
  assert.doesNotMatch(held.output.reason, /(LAND_DUE|TRAIN_BOARD_DUE|FIX_DUE)[^\n]*PR #2/, 'neither landing nor a fix round');
  const rowed = roundOne('## DONE WHEN\n\n- [ ] **PR 2 G2 L1 (board text):** reads plainly.\n- [x] **PR 2 G2 L2 (pr-body):** the UAT line names the check.\n').run();
  assert.match(rowed.output.reason, /- LAND_DUE on PR #2: ready at aaaaaaa/, 'L1 rowed and L2 ticked: it lands');
  assert.doesNotMatch(rowed.output.reason, /round cap/);
});

// G2 M1 on the first S3 build: a round-1 verdict with a then=fix finding beside row and text Lows sent only
// the fix to the builder, and the round-2 PASS with no findings landed without the other Lows' rows.
test('O-37f a round-1 fix verdict\'s then=row and then=text Lows still hold the round-2 PASS until rowed and ticked', t => {
  const head = 'a'.repeat(40);
  const older = 'b'.repeat(40);
  const roundTwo = taskBody => {
    const fx = fixture(t).controller().writeTranscript().desktop().net([]);
    fx.github.mainContexts = GREEN_RUN;
    fx.github.addIssue(7, { body: taskBody });
    fx.github.addPr(2, { head, contexts: GREEN_RUN, createdAt: iso(NOW - 3 * HOUR), body: 'Refs #7' });
    fx.github.addComment(2, { body: `Toolkit-G2: FAIL ${older} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 3\nMediums: 0\nFinding: L1 kind=real family=board-text then=row\nFinding: L2 kind=real family=pr-body then=text\nFinding: L3 kind=real family=reader then=fix`, association: 'OWNER' });
    fx.github.addComment(2, { body: `Toolkit-G2: PASS ${head} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association: 'OWNER' });
    return fx;
  };
  const held = roundTwo('## DONE WHEN\n\n- [ ] **Board text:** reads plainly.\n').run();
  assert.equal(held.outcome, 'BLOCK', JSON.stringify(held));
  assert.match(held.output.reason, /- PR #2 at aaaaaaa: its round-2 G2 PASS lists L1, L2 with no row on #7: add `- \[ \] \*\*PR 2 G2 <id> \(<kind>\):\*\* \.\.\.` DONE WHEN rows \(L1, L2 from an earlier round's verdict\)/);
  assert.doesNotMatch(held.output.reason, /LAND_DUE on PR #2/, 'not ready');
  const rowed = roundTwo('## DONE WHEN\n\n- [ ] **PR 2 G2 L1 (board text):** reads plainly.\n- [x] **PR 2 G2 L2 (pr-body):** the UAT line names the check.\n').run();
  assert.match(rowed.output.reason, /- LAND_DUE on PR #2: ready at aaaaaaa/, 'L1 rowed and L2 ticked: it lands');
});

// G2 Low on PR 1641 (R2-L4): a ready pull request held on purpose, its LAND_DUE disposed with the
// reason, still stopped every controller session once per head, because the live read never saw the
// dispose. The cache now lists disposed landing findings by PR and head, and the live read honours them.
test('O-37b a disposed LAND_DUE quiets the live read at that head only; a new head is listed again', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([], [], { heldLandings: [{ pr: 2, head: 'a'.repeat(40) }] });
  fx.github.mainContexts = GREEN_RUN;
  ready(fx, 2, 'a'.repeat(40));
  assert.notEqual(fx.run().outcome, 'BLOCK', 'held at this head: no stop');
  // Control: a held entry for another pull request holds nothing here.
  const other = fixture(t).controller().writeTranscript().desktop().net([], [], { heldLandings: [{ pr: 3, head: 'a'.repeat(40) }] });
  other.github.mainContexts = GREEN_RUN;
  ready(other, 2, 'a'.repeat(40));
  assert.equal(other.run().outcome, 'BLOCK');
  // The head moves: the dispose was for the old head, so the new one is listed.
  fx.github.prs.get(2).head = 'b'.repeat(40);
  fx.github.prs.get(2).rollupOid = 'b'.repeat(40);
  fx.github.addComment(2, { body: `Toolkit-G2: PASS ${'b'.repeat(40)} tier=NORMAL
Route: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association: 'OWNER' });
  const moved = fx.run();
  assert.equal(moved.outcome, 'BLOCK');
  assert.match(moved.output.reason, /- LAND_DUE on PR #2: ready at bbbbbbb/);
});

// gh's own transport over a run of its process that ends as given: a real one stopped at its time limit, or one
// that printed GitHub's answer.
const overGh = (run, timeoutMs = 8000) => new state.GitHubTransport({ ghPath: 'gh', timeoutMs, run });
const slowGh = () => overGh((command, args, options) => childProcess.spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { ...options, timeout: 50 }));
const answering = status => overGh(() => ({ status: 1, stdout: `HTTP/2.0 ${status} X\r\ncontent-type: application/json\r\n\r\n{"message":"x"}`, stderr: '' }));

test('O-38 a live read that fails or runs out of time never stops a turn, and the owner hears of it once, after three turn ends in a row; other owed entries still stop the turn', t => {
  const failing = slowGh();
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  fx.deps.landingTransport = failing;
  const quiet = { outcome: 'NOTHING_OWED', output: null };
  assert.deepEqual([fx.run(), fx.run()], [quiet, quiet], 'one or two slow reads are no news');
  const third = fx.run();
  assert.equal(third.outcome, 'NOTE', JSON.stringify(third));
  assert.match(third.output.systemMessage, /^Toolkit could not read everything for the owed check, 3 turn ends in a row: the live read of the open pull requests did not finish \(timed out: its gh calls share 8 seconds\), so ready pull requests left waiting were not checked here\.$/);
  assert.deepEqual(fx.run(), quiet, 'told once while it goes on failing');
  // A read that works starts the count again.
  fx.deps.landingTransport = fx.github;
  assert.deepEqual(fx.run(), quiet);
  fx.deps.landingTransport = failing;
  assert.deepEqual([fx.run().outcome, fx.run().outcome, fx.run().outcome], ['NOTHING_OWED', 'NOTHING_OWED', 'NOTE']);
  // With the cache's landing finding kept, and another entry owed, the turn is still stopped.
  const busy = fixture(t).controller().writeTranscript().desktop().net([{ id: 'aaaaaaaaaaaa', code: 'LAND_DUE', issue: 2, state: 'new', changed_at: iso(NOW - HOUR) }]);
  busy.deps.landingTransport = failing;
  const stop = busy.run();
  assert.equal(stop.outcome, 'BLOCK');
  assert.match(stop.output.reason, /Findings due \(1\):\n- LAND_DUE on PR #2 \(aaaaaaaaaaaa\), new for 1 h/);
  assert.match(stop.output.reason, /Toolkit could not read everything: the live read of the open pull requests did not finish/);
  // A stop on the third failure leaves the owner's line for the next turn end that shows one.
  busy.run();
  busy.net([{ id: 'aaaaaaaaaaaa', code: 'LAND_DUE', issue: 2, state: 'new', changed_at: iso(NOW - HOUR) }, { id: 'bbbbbbbbbbbb', code: 'LAND_DUE', issue: 3, state: 'new', changed_at: iso(NOW - HOUR) }]);
  assert.equal(busy.run().outcome, 'BLOCK');
  const after = busy.run();
  assert.equal(after.outcome, 'NOTE', JSON.stringify(after));
  assert.match(after.output.systemMessage, /, 4 turn ends in a row: the live read/);
  // An unreadable programme file is a note too.
  const bad = fixture(t).controller().writeTranscript().desktop().net([]);
  fs.writeFileSync(path.join(bad.work, '.github', 'toolkit-programme.json'), '{ not json');
  ready(bad, 2, 'a'.repeat(40));
  assert.equal(bad.run().outcome, 'NOT_GOVERNED', 'an unreadable programme file is no governed repository');
});

test('1726: a failed live read names its cause: the HTTP status, gh not signed in, or no answer from gh', t => {
  const why = transport => {
    const fx = fixture(t).controller().writeTranscript().desktop().net([]);
    fx.deps.landingTransport = transport;
    fx.run(); fx.run();
    return fx.run().output?.systemMessage.match(/did not finish \((.+?)\), so/)?.[1];
  };
  assert.equal(why(answering(502)), 'GitHub answered HTTP 502');
  assert.equal(why(answering(401)), 'GitHub answered HTTP 401');
  assert.equal(why(overGh(() => ({ status: 4, stdout: '', stderr: '' }))), 'gh is not signed in');
  assert.equal(why(overGh(() => ({ status: 1, stdout: '', stderr: 'error connecting to api.github.com' }))), 'gh gave no answer (GH_FAILED)');
  // A read GitHub answered with 200 and refused in its body keeps the reader's own code.
  assert.equal(why(overGh(() => ({ status: 0, stdout: 'HTTP/2.0 200 OK\r\n\r\n{"data":null,"errors":[{"type":"FORBIDDEN"}]}', stderr: '' }))), 'PR_DISCOVERY_INCOMPLETE');
});

test('1726: with no memory file, each failed live read is told, since failures in a row cannot be counted', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  fx.deps.landingTransport = answering(503);
  noMemory(fx);
  for (const turn of [1, 2]) assert.match(fx.run().output?.systemMessage || '', /for the owed check: the live read of the open pull requests did not finish \(GitHub answered HTTP 503\)/, `turn ${turn}`);
});

test('1726: the boarding read brings our GitHub login, so the live landing read makes no call of its own for it', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  fx.github.mainContexts = GREEN_RUN;
  ready(fx, 2, 'a'.repeat(40));
  const calls = [];
  fx.deps.landingTransport = { request: (method, route, ...rest) => { calls.push(route); return fx.github.request(method, route, ...rest); } };
  assert.match(fx.run().output.reason, /LAND_DUE on PR #2/);
  assert.equal(calls.includes('user'), false, calls.join(', '));
  // Another account's login from that same read still leaves our rules off its pull request.
  const other = fixture(t).controller().writeTranscript().desktop().net([]);
  other.github.mainContexts = GREEN_RUN;
  ready(other, 2, 'a'.repeat(40));
  other.github.login = 'someone-else';
  assert.doesNotMatch(JSON.stringify(other.run()), /LAND_DUE/);
});

test('O-38 an unread GitHub login is a failed live read: a held landing finding still stops the turn', t => {
  // Every read answers but the signed-in user's (a deadline hit there, or a token that cannot read /user).
  const busy = () => {
    const fx = fixture(t).controller().writeTranscript().desktop().net([{ id: 'aaaaaaaaaaaa', code: 'LAND_DUE', issue: 2, state: 'new', changed_at: iso(NOW - HOUR) }]);
    fx.github.mainContexts = GREEN_RUN;
    ready(fx, 2, 'a'.repeat(40));
    return fx;
  };
  assert.equal(busy().run().outcome, 'BLOCK', 'with the login read, the ready pull request is owed');
  const fx = busy();
  const real = fx.github;
  real.viewerUnread = true;
  fx.deps.landingTransport = { request: (method, route, ...rest) => (route === 'user' ? { status: 502, json: null } : real.request(method, route, ...rest)) };
  const stop = fx.run();
  assert.equal(stop.outcome, 'BLOCK', JSON.stringify(stop));
  assert.match(stop.output.reason, /LAND_DUE on PR #2 \(aaaaaaaaaaaa\)/);
  assert.match(stop.output.reason, /your GitHub login could not be read \(reading the signed-in user failed \(502\)\), so ready pull requests left waiting were not checked here/);
});

test('O-39 gate, helper and non-controller sessions make no live read and are never stopped for a ready pull request', t => {
  const counted = fx => {
    let calls = 0;
    const real = fx.github;
    fx.deps.landingTransport = { request: (...args) => { calls += 1; return real.request(...args); } };
    return () => calls;
  };
  const gate = fixture(t).brief('Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nBuild it.').controller().writeTranscript();
  ready(gate, 2, 'a'.repeat(40));
  const gateCalls = counted(gate);
  assert.deepEqual(gate.run(), { outcome: 'GATE', output: null });
  const helper = fixture(t).controller().writeTranscript();
  ready(helper, 2, 'a'.repeat(40));
  const helperCalls = counted(helper);
  helper.deps.env = { CLAUDE_CODE_HOST_SESSION_ID: SELF, [LAUNCHER_MARKERS[0]]: '1' };
  assert.deepEqual(helper.run(), { outcome: 'EXECUTOR', output: null });
  const plain = fixture(t).brief('Fix the typo.').shell('node programme.cjs attention').writeTranscript();
  ready(plain, 2, 'a'.repeat(40));
  const plainCalls = counted(plain);
  assert.deepEqual(plain.run(), { outcome: 'NOT_CONTROLLER', output: null });
  assert.deepEqual([gateCalls(), helperCalls(), plainCalls()], [0, 0, 0], 'none of them read GitHub');
  // With governance reads switched off and no transport given, a controller reads nothing either.
  const offline = fixture(t).controller().writeTranscript().desktop().net([]);
  ready(offline, 2, 'a'.repeat(40));
  delete offline.deps.landingTransport;
  offline.deps.env = { CLAUDE_CODE_HOST_SESSION_ID: SELF, TOOLKIT_GOVERNANCE_OFFLINE: '1' };
  assert.equal(offline.run().outcome, 'NOTHING_OWED');
});

// #1430 row 1: a landed task whose agent UAT has not started stops the controller's turn at once, from
// the cache's agent_uats list (patched on each accepted controller write). Red on the parent (67b33a5):
// the check had no such list, so the start was named only by a later sweep's work-queue finding.
test('O-40 a landed task whose agent UAT has not started stops the controller\'s turn once; recording its start clears it', t => {
  const fx = fixture(t).controller().writeTranscript().desktop();
  fx.agentUats = [{ issue: 34, at_head: 'c'.repeat(40), pr: 22 }];
  fx.net([{ id: 'aaaaaaaaaaaa', code: 'AGENT_UAT_UNSTARTED', issue: 34, state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(first.output.reason, /Landed tasks whose agent UAT has not started \(1\):\n- #34 at ccccccc \(PR #22\)\nStart each now in its own lane, in parallel with the gate lane, with the line Agent UAT: #<n> at <its head> in its brief, then record its start: .*update --issue <n> --patch <file> with private\.agent_uat \{ "state": "STARTED"/);
  assert.doesNotMatch(first.output.reason, /Findings due/, 'the work-queue finding for the same start is not listed twice');
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null });
  fx.agentUats = [];
  fx.net([]);
  assert.equal(fx.run().outcome, 'NOTHING_OWED');
});

// G2 Low on PR 1644 (R2-L6): ack and dispose rewrite the cache's findings but keep its agent-UAT list as
// it was read. A UAT recorded owed from another computer reached the net (the sweep's
// AGENT_UAT_UNSTARTED) while the older list did not hold it, and the check dropped the finding anyway, so
// nothing stopped. The list now covers a finding only when it decided that task after the finding was raised.
test('O-40b the sweep\'s AGENT_UAT_UNSTARTED stops the turn when the cached list is older than it; a newer list or task write covers it', t => {
  const finding = { id: 'aaaaaaaaaaaa', code: 'AGENT_UAT_UNSTARTED', issue: 34, state: 'new', changed_at: iso(NOW - 5 * HOUR) };
  // The list was read 6 hours ago, before the finding: the finding stops the turn.
  const older = fixture(t).controller().writeTranscript().desktop();
  older.agentUats = [];
  older.net([finding], [], { asOf: NOW - 6 * HOUR });
  const first = older.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(first.output.reason, /Findings due \(1, from the attention cache as of 6 h ago\):\n- AGENT_UAT_UNSTARTED on #34 \(aaaaaaaaaaaa\), new for 5 h/);
  // Control: a list read after the finding restates it, so the finding is left to it (none owed now).
  const newer = fixture(t).controller().writeTranscript().desktop();
  newer.agentUats = [];
  newer.net([finding], [], { asOf: NOW - HOUR });
  assert.equal(newer.run().outcome, 'NOTHING_OWED');
  // A controller write on #34 after the finding (its start recorded) covers it too, though the whole list is older.
  const patched = fixture(t).controller().writeTranscript().desktop();
  patched.agentUats = [{ issue: 34, at_head: 'c'.repeat(40), pr: 22 }];
  patched.net([finding], [], { asOf: NOW - 6 * HOUR });
  assert.equal(cache.patchAgentUats(patched.repository, 34, [], { home: patched.home, now: () => iso(NOW - HOUR) }), true);
  assert.equal(patched.run().outcome, 'NOTHING_OWED');
});

test('O-41 an attention cache without a readable agent-UAT list is one note, never a stop', t => {
  const fx = fixture(t).controller().writeTranscript().desktop();
  // Written by an older Toolkit: no agent_uats key.
  cache.writeCache(fx.repository, { complete: true, net: [] }, { home: fx.home, now: () => iso(NOW) });
  const first = fx.run();
  assert.equal(first.outcome, 'NOTE', JSON.stringify(first));
  assert.match(first.output.systemMessage, /does not hold the owed agent UATs \(NOT_RECORDED\), so landed tasks whose agent UAT has not started were not checked/);
  // A malformed list is refused whole and reads the same way.
  const file = cache.cacheFile(fx.repository, { home: fx.home });
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...value, agent_uats: [{ issue: 34, at_head: 'not-a-sha', pr: null }] }));
  const bad = fixture(t).controller().writeTranscript().desktop();
  fs.mkdirSync(path.dirname(cache.cacheFile(bad.repository, { home: bad.home })), { recursive: true });
  fs.writeFileSync(cache.cacheFile(bad.repository, { home: bad.home }), fs.readFileSync(file));
  const malformed = bad.run();
  assert.equal(malformed.outcome, 'NOTE');
  assert.match(malformed.output.systemMessage, /\(MALFORMED\)/);
});

// G2 round 1 M2: a live landing read restates only the cache's new landing findings. An acknowledged one
// (taken before these codes became act-only) still stops the turn again once past its due time, as on the
// parent 67b33a5. Red on 5db4df2: the live read dropped every cached landing entry, so the overdue
// acknowledgement was silent.
test('O-42 an acknowledged landing finding that runs past its due time stops the turn again beside the live read', t => {
  const RUNNING_RUN = [{ __typename: 'CheckRun', name: 'validate', status: 'IN_PROGRESS', conclusion: null, completedAt: null, databaseId: 1, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: false }];
  const fx = fixture(t).controller().writeTranscript().desktop()
    .net([{ id: 'aaaaaaaaaaaa', code: 'TRAIN_BOARD_DUE', issue: 2, state: 'acknowledged', changed_at: iso(NOW - 6 * HOUR), due: iso(NOW + HOUR) }]);
  fx.github.mainContexts = RUNNING_RUN;
  ready(fx, 2, 'a'.repeat(40));
  assert.equal(fx.run().outcome, 'BLOCK', 'the live read names #2');
  fx.net([{ id: 'aaaaaaaaaaaa', code: 'TRAIN_BOARD_DUE', issue: 2, state: 'acknowledged', changed_at: iso(NOW - 6 * HOUR), due: iso(NOW - HOUR) }]);
  const second = fx.run();
  assert.equal(second.outcome, 'BLOCK', 'an overdue acknowledgement stops the turn again');
  assert.match(second.output.reason, /- TRAIN_BOARD_DUE on PR #2 \(aaaaaaaaaaaa\), acknowledged and 1 h past its due time/);
});

// #1430 row 10 (INT-TK421-1449, -1451): ready work nobody is on, in a Claude desktop controller chat.
// FIX_DUE: an open PR's newest verdict at its head is a FAIL, or a PASS listing Lows, and its builder sits
// idle with no message from here since. RESULT_UNREAD: a session this chat started ended a turn and
// nothing here names it since. Red on S3's head: neither section existed.
const VERDICT_ROUTE = 'Route: host-verified opus-5.5/xhigh pin=owner-claude/opus';
function fixDue(t, { verdict = 'FAIL', lows: givenLows = null, mediums: givenMediums = null, builder = {}, message = null, env = null } = {}) {
  // A PASS that names one count gets the other as 0: the round cap reads a PASS only with both count lines.
  const counted = verdict === 'PASS' && (givenLows !== null || givenMediums !== null);
  const lows = counted ? givenLows ?? 0 : givenLows;
  const mediums = counted ? givenMediums ?? 0 : givenMediums;
  const fx = fixture(t).controller();
  if (message) fx.send({ to: message.to }, { hoursAgo: message.hoursAgo });
  fx.writeTranscript();
  fx.builders = [{ issue: 7, pr: 2, builder: cache.gateSessionHash(CHILD(9)) }];
  fx.net([]).desktop();
  // The builder's own session file, not one this chat started.
  fs.writeFileSync(path.join(fx.sessions, `${CHILD(9)}.json`), JSON.stringify({ sessionId: CHILD(9), title: 'G1 builder 7', isArchived: false, completedTurns: 3,
    lastTurnEdgeAt: NOW - HOUR, latestUserFrameAt: NOW - 3 * HOUR, ...builder }));
  fx.github.addPr(2, { head: 'a'.repeat(40), contexts: [], createdAt: iso(NOW - 5 * HOUR) });
  fx.github.clock = NOW - 2 * HOUR;
  fx.github.addComment(2, { body: `Toolkit-G2: ${verdict} ${'a'.repeat(40)} tier=NORMAL\n${VERDICT_ROUTE}${lows === null ? '' : `\nLows: ${lows}`}${mediums === null ? '' : `\nMediums: ${mediums}`}`, association: 'OWNER' });
  if (env) fx.deps.env = env;
  return fx.run();
}

test('O-43 FIX_DUE: a FAIL or a PASS with Lows whose builder is idle with no message since stops the turn once', t => {
  const failed = fixDue(t);
  assert.equal(failed.outcome, 'BLOCK', JSON.stringify(failed));
  assert.match(failed.output.reason, /Fixes owed, with the builder idle \(1\):\n- PR #2 at aaaaaaa: a FAIL, and its builder G1 builder 7 \(session_id local_00000000-0000-4000-9000-000000000009\) is idle with no message from here since the verdict\nSend each builder its findings this turn/);
  assert.match(fixDue(t, { verdict: 'PASS', lows: 2 }).output.reason, /- PR #2 at aaaaaaa: a PASS with 2 Lows, and its builder/);
});

test('O-44 FIX_DUE stays quiet for a clean PASS, a message after the verdict, a running builder, or a chat outside the desktop app', t => {
  const quiet = result => assert.ok(!result.output || !/Fixes owed/.test(result.output.reason || ''), JSON.stringify(result));
  quiet(fixDue(t, { verdict: 'PASS', lows: 0 }));
  quiet(fixDue(t, { verdict: 'PASS' }));
  quiet(fixDue(t, { message: { to: CHILD(9), hoursAgo: 1 } }));
  quiet(fixDue(t, { builder: { latestUserFrameAt: NOW - HOUR / 2 } }));
  quiet(fixDue(t, { builder: { isArchived: true } }));
  quiet(fixDue(t, { env: {} }));
  // A message sent before the verdict does not count.
  assert.match(fixDue(t, { message: { to: CHILD(9), hoursAgo: 3 } }).output.reason, /Fixes owed, with the builder idle \(1\)/);
});

function resultUnread(t, { child = {}, then = fx => fx, env = null } = {}) {
  const fx = then(fixture(t).controller()).writeTranscript().net([]);
  fx.desktop({}, [{ sessionId: CHILD(100), isArchived: false, prs: [], completedTurns: 1, lastTurnEdgeAt: NOW - 2 * HOUR, latestUserFrameAt: NOW - 3 * HOUR, ...child }]);
  if (env) fx.deps.env = env;
  return fx.run();
}

// #1467 row 15 through FIX_DUE (G2 L1 on PR 1737): a stacked task whose tracked `pr` is merged and whose
// FAIL sits on an open stacked PR. The cache's builders come from the task's state as the reconciler writes
// them (state.prBuilders, hashed as programme.cjs does), and the FIX_DUE item names that PR's builder. Red
// before row 15 (62073496): only the tracked, merged PR was mapped, so the FAIL was a no-builder note.
test('red-first (G2 L1 on PR 1737): a FAIL on a stacked task\'s non-primary PR names its builder through FIX_DUE', t => {
  const fx = fixture(t).controller();
  fx.writeTranscript();
  const doc = { issue: 7, pr: { number: 1, state: 'MERGED', head: 'b'.repeat(40) },
    prs: [{ number: 1, state: 'MERGED', merge_sha: 'b'.repeat(40) }, { number: 2, state: 'OPEN', merge_sha: null }],
    private: { gate_sessions: [{ assignment: 'g1-7-a', role: 'G1', at: iso(NOW - 9 * HOUR), host: 'claude-code', session: CHILD(9), closed_at: null }] } };
  fx.builders = state.prBuilders({ outcomes: [{ issue: 7 }] }, new Map([[7, doc]])).map(({ issue, pr, session }) => ({ issue, pr, builder: cache.gateSessionHash(session) }));
  fx.net([]).desktop();
  fs.writeFileSync(path.join(fx.sessions, `${CHILD(9)}.json`), JSON.stringify({ sessionId: CHILD(9), title: 'G1 builder 7', isArchived: false, completedTurns: 3,
    lastTurnEdgeAt: NOW - HOUR, latestUserFrameAt: NOW - 3 * HOUR }));
  fx.github.addPr(2, { head: 'a'.repeat(40), contexts: [], createdAt: iso(NOW - 5 * HOUR) });
  fx.github.clock = NOW - 2 * HOUR;
  fx.github.addComment(2, { body: `Toolkit-G2: FAIL ${'a'.repeat(40)} tier=NORMAL\n${VERDICT_ROUTE}`, association: 'OWNER' });
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  assert.match(result.output.reason, /- PR #2 at aaaaaaa: a FAIL, and its builder G1 builder 7 \(session_id local_00000000-0000-4000-9000-000000000009\) is idle/);
});

// G2 Low on PR 1653 (L2): FIX_DUE skipped a PR silently when its task had no builder session recorded,
// so a FAIL with an unrecorded builder was named nowhere. It is now one note naming the PR.
test('O-44b FIX_DUE: a FAIL on a PR with no builder session recorded is one note, never silence', t => {
  const fx = fixture(t).controller().writeTranscript();
  fx.builders = [];
  fx.net([]).desktop();
  fx.github.addPr(2, { head: 'a'.repeat(40), contexts: [], createdAt: iso(NOW - 5 * HOUR) });
  fx.github.clock = NOW - 2 * HOUR;
  fx.github.addComment(2, { body: `Toolkit-G2: FAIL ${'a'.repeat(40)} tier=NORMAL\n${VERDICT_ROUTE}`, association: 'OWNER' });
  const result = fx.run();
  assert.notEqual(result.outcome, 'BLOCK', JSON.stringify(result));
  // G2 r3 L3: PR #2 here belongs to no programme task (another lane's or a bot's), so the note does not
  // assume a task: it names both cases and asks for a builder record only if a task owns the PR.
  assert.match(result.output.systemMessage, /PR #2 has a FAIL at aaaaaaa, but no builder session is recorded for it \(no programme task owns it, or its task recorded none\) and no session this chat started shows it as its own, so whether a builder sits idle was not checked; if a task owns it, record its builder with gate-session --issue <n> --assignment <id>/);
  assert.doesNotMatch(result.output.systemMessage, /recorded for its task/);
  // Control: with its builder recorded, the same FAIL is checked (and stops the turn while the builder is idle).
  assert.equal(fixDue(t).outcome, 'BLOCK');
});

// #1467 S2 (INT-TK421-1525 3A): open Mediums owe a fix like Lows, and the stop names both counts.
test('S2-2 FIX_DUE: a PASS with open Mediums, or Lows and Mediums, stops the turn while its builder is idle', t => {
  const CASES = [
    // [lows, mediums, what the item says, or null for no item]
    [0, 1, 'a PASS with 1 open Medium'],
    [null, 2, 'a PASS with 2 open Mediums'],
    [2, 1, 'a PASS with 2 Lows and 1 open Medium'],
    [1, 0, 'a PASS with 1 Low'],
    [0, 0, null],
  ];
  for (const [lows, mediums, what] of CASES) {
    const result = fixDue(t, { verdict: 'PASS', lows, mediums });
    if (what) assert.match(result.output?.reason || '', new RegExp(`- PR #2 at aaaaaaa: ${what}, and its builder G1 builder 7 `), `Lows ${lows}, Mediums ${mediums}`);
    else assert.ok(!/Fixes owed/.test(result.output?.reason || ''), `Lows ${lows}, Mediums ${mediums}`);
  }
});

// #1467 S2 (INT-TK421-1525 3A): with no builder recorded for the PR (or no builders in the cache), the
// builder is the newest unarchived session this chat started that the desktop app shows with that PR.
// On 2-3 Dec 2026 builders left idle after a verdict went unnamed because no gate record named them.
// The desktop app's PR entry as it writes one for the session that opened the PR (own: true, with repo).
const OWN_PR = { prNumber: 2, state: 'OPEN', repo: 'toolkit-test-fixture/owed', own: true };
function fixDueFromDesktop(t, { builders = [], child = {}, others = [], message = null } = {}) {
  const fx = fixture(t).controller();
  if (message) fx.send({ to: CHILD(100) }, { hoursAgo: message.hoursAgo });
  fx.writeTranscript();
  fx.builders = builders;
  const side = extra => ({ isArchived: false, prs: [OWN_PR], completedTurns: 3, lastTurnEdgeAt: NOW - HOUR, latestUserFrameAt: NOW - 3 * HOUR, createdAt: NOW - 6 * HOUR, ...extra });
  fx.net([]).desktop({}, [side(child), ...others.map(side)]);
  fx.github.addPr(2, { head: 'a'.repeat(40), contexts: [], createdAt: iso(NOW - 5 * HOUR) });
  fx.github.clock = NOW - 2 * HOUR;
  fx.github.addComment(2, { body: `Toolkit-G2: PASS ${'a'.repeat(40)} tier=NORMAL\n${VERDICT_ROUTE}\nLows: 3\nMediums: 0`, association: 'OWNER' });
  return fx.run();
}

test('S2-3 FIX_DUE: the builder from the desktop app\'s PRs when no gate record names one', t => {
  const ITEM = /- PR #2 at aaaaaaa: a PASS with 3 Lows, and its builder Side 100 \(session_id local_00000000-0000-4000-9000-000000000100\) is idle with no message from here since the verdict/;
  const NOTE = /PR #2 has a PASS with 3 Lows at aaaaaaa, but no builder session is recorded for it \(no programme task owns it, or its task recorded none\) and no session this chat started shows it as its own/;
  const text = result => `${result.output?.reason || ''}\n${result.output?.systemMessage || ''}`;
  const CASES = [
    // [why, options, item listed, note listed]
    ['the cache records no builder for the PR', {}, true, false],
    ['the cache holds no builders at all', { builders: undefined }, true, false],
    ['the session is archived', { child: { isArchived: true } }, false, true],
    ['the session shows another PR', { child: { prs: [{ ...OWN_PR, prNumber: 3 }] } }, false, true],
    // G2 L1 on PR 1727: the same PR number in another repository (the evidence store, a scratch one).
    ['the session shows the same number in another repository', { child: { prs: [{ ...OWN_PR, repo: 'toolkit-test-fixture/store' }] } }, false, true],
    ['the repository differs only in case', { child: { prs: [{ ...OWN_PR, repo: 'Toolkit-Test-Fixture/Owed' }] } }, true, false],
    // G2 H1 on PR 1727: a session that only saw the PR (a reviewer) is never its builder.
    ['the session only saw the PR', { child: { prs: [{ prNumber: 2, state: 'OPEN', repo: 'toolkit-test-fixture/owed', onlySeen: true }] } }, false, true],
    // An older desktop entry with neither flag (seen on 7 of 35 builder entries) still counts.
    ['the entry carries neither own nor onlySeen', { child: { prs: [{ prNumber: 2, state: 'OPEN', repo: 'toolkit-test-fixture/owed' }] } }, true, false],
    ['the session is running', { child: { latestUserFrameAt: NOW - HOUR / 2 } }, false, false],
    ['a message went to it after the verdict', { message: { hoursAgo: 1 } }, false, false],
    ['a message went to it before the verdict', { message: { hoursAgo: 3 } }, true, false],
  ];
  for (const [why, options, item, note] of CASES) {
    const result = fixDueFromDesktop(t, options);
    assert.equal(ITEM.test(text(result)), item, `${why}: item\n${text(result)}`);
    assert.equal(NOTE.test(text(result)), note, `${why}: note\n${text(result)}`);
  }
});

// G2 H1 on PR 1727: the desktop app lists a PR under every session that touched it. On the owner's
// computer every G2 reviewer, always started after its builder, lists the PR with onlySeen: true, so the
// newest session naming the PR was the reviewer: FIX_DUE called it the builder, and gave no item at all
// while the reviewer was busy on the next stacked PR.
test('S2-3b FIX_DUE: a newer reviewer that only saw the PR is never named its builder (G2-H1a, G2-H1b)', t => {
  const reviewer = extra => ({ prs: [{ prNumber: 2, state: 'OPEN', repo: 'toolkit-test-fixture/owed', onlySeen: true }], createdAt: NOW - 4 * HOUR, ...extra });
  const text = result => `${result.output?.reason || ''}\n${result.output?.systemMessage || ''}`;
  const BUILDER = /- PR #2 at aaaaaaa: a PASS with 3 Lows, and its builder Side 100 \(session_id local_00000000-0000-4000-9000-000000000100\) is idle/;
  // G2-H1a: both idle; the item names the builder, never the reviewer.
  const idle = fixDueFromDesktop(t, { others: [reviewer()] });
  assert.match(text(idle), BUILDER, text(idle));
  assert.doesNotMatch(text(idle), /its builder Side 101/);
  // G2-H1b: the reviewer is running; the idle builder is still named.
  const busy = fixDueFromDesktop(t, { others: [reviewer({ latestUserFrameAt: NOW - HOUR / 2 })] });
  assert.match(text(busy), BUILDER, text(busy));
});

test('O-45 RESULT_UNREAD: a started session that ended a turn with nothing done about it here stops the turn once', t => {
  const first = resultUnread(t);
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(first.output.reason, /Session results not acted on \(1\):\n- Side 100: session_id local_00000000-0000-4000-9000-000000000100, its turn ended at 2026-11-23T10:00Z\nRead each session's final report now and act on it this turn/);
});

// G2 Low on PR 1653 (L1): a reviewer parked with its builder (INT-TK421-1452) replies READY at its first
// turn as its brief asks; RESULT_UNREAD named that as a result not acted on, pointing at an early go-ahead.
// A launch still held is skipped; once its go-ahead is sent, its later turn ends count as before.
test('O-45b RESULT_UNREAD skips a session still held at its first turn, and counts it once its go-ahead is sent', t => {
  const unread = result => Boolean(result.output && /Session results not acted on/.test(result.output.reason || ''));
  assert.equal(unread(resultUnread(t, { then: fx => fx.held(100, { hoursAgo: 3 }) })), false, 'held: its READY is no result yet');
  assert.equal(unread(resultUnread(t, { then: fx => fx.held(100, { hoursAgo: 3 }).send({ to: CHILD(100) }, { hoursAgo: 2.5 }) })), true, 'after its go-ahead, a turn end with nothing done stops');
  // Control: the same launch without the first-turn line is counted at once.
  assert.equal(unread(resultUnread(t, { then: fx => fx.launch(100, { hoursAgo: 3 }) })), true);
});

test('O-46 RESULT_UNREAD clears on a message, an archive or a record naming it, and skips running, old and non-desktop cases', t => {
  const quiet = (result, why) => assert.ok(!result.output || !/Session results not acted on/.test(result.output.reason || ''), `${why}: ${JSON.stringify(result)}`);
  quiet(resultUnread(t, { then: fx => fx.send({ to: CHILD(100) }, { hoursAgo: 1 }) }), 'a message after its turn ended');
  quiet(resultUnread(t, { then: fx => fx.archive(100, { hoursAgo: 1 }) }), 'archived');
  quiet(resultUnread(t, { then: fx => fx.shell(`node programme.cjs gate-session --issue 9 --assignment g1-9 --host claude-code --host-session ${CHILD(100)} --session ctl --controller`, { hoursAgo: 1 }) }), 'a record naming it');
  quiet(resultUnread(t, { child: { latestUserFrameAt: NOW - HOUR } }), 'running');
  quiet(resultUnread(t, { child: { lastTurnEdgeAt: NOW - 30 * HOUR, latestUserFrameAt: NOW - 31 * HOUR } }), 'over a day old');
  quiet(resultUnread(t, { child: { isArchived: true } }), 'archived by the app');
  quiet(resultUnread(t, { env: {} }), 'outside the desktop app');
  // A message before its turn ended does not count.
  assert.match(resultUnread(t, { then: fx => fx.send({ to: CHILD(100) }, { hoursAgo: 3 }) }).output.reason, /Session results not acted on \(1\)/);
});

// #1467 S1 (INT-TK421-1525): on 2-3 Dec 2026, 36 of 116 owed-check stops listed a side session's turn
// that did no work (an acknowledgement, "Parked", a held session's READY, a background-task wake that
// wrote and sent nothing) as a result not acted on. The turn is now read from the side session's own
// transcript, found through its desktop file's CLI session id. Shapes are the 2-3 Dec ones, without text.
// A turn after an earlier working turn (a push an hour before), which the controller acted on unless
// `sideResult` is told it did not (`covered: false`).
function sideRows({ cli = SIDE_CLI, endedAt = SIDE_ENDED, ...turn } = {}) {
  const at = ms => ({ sessionId: cli, timestamp: iso(ms) });
  const start = endedAt - 10 * 60 * 1000;
  return [{ type: 'user', ...at(start - 60 * 60 * 1000), message: { role: 'user', content: 'earlier' } },
    { type: 'assistant', ...at(start - 59 * 60 * 1000), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'old', name: 'Bash', input: { command: 'git push' } }] } },
    ...turnRows({ cli, endedAt, ...turn })];
}
// The controller's message to the session 2.5 hours ago acted on everything the session did before it.
const sideResult = (t, { rows = null, child = {}, then = fx => fx, folder, covered = true } = {}) => resultUnread(t, { child: { cliSessionId: SIDE_CLI, ...child },
  then: fx => { if (rows !== null) writeSide(fx, rows, { folder }); if (covered) fx.send({ to: CHILD(100) }, { hoursAgo: 2.5 }); return then(fx); } });
const listsResult = result => Boolean(result.output && /Session results not acted on \(1\)/.test(result.output.reason || ''));
const READ_CI = { name: 'Bash', input: { command: 'gh pr checks 9' } };
const SEND = { name: 'SendMessage', input: { to: 'controller', message: 'verdict' } };

const SIDE_TURNS = [
  // [why, side turn, listed]
  ['an acknowledgement of the controller\'s message, no tool call ("Noted", "Parked")', { from: 'message' }, false],
  ['a held session\'s READY at its first turn, no tool call', { from: 'brief' }, false],
  ['a background-task wake that only read (CI still running)', { from: 'task', calls: [READ_CI, READ_CI] }, false],
  ['a background-task wake that pushed', { from: 'task', calls: [READ_CI, PUSH] }, true],
  ['a background-task wake that sent a message', { from: 'task', calls: [READ_CI, SEND] }, true],
  ['a background-task wake that edited a file', { from: 'task', calls: [{ name: 'Edit', input: { file_path: 'a', old_string: 'b', new_string: 'c' } }] }, true],
  ['a verdict turn: tool calls, a store save and a message', { from: 'message', calls: [READ_CI, SAVE, SEND] }, true],
  // #1467 S7: a turn this chat's message started that wrote nothing only answers it.
  ['a reply to this chat\'s message that only read', { from: 'message', calls: [READ_CI] }, false],
  ['a reply to this chat\'s message that sent a message and wrote nothing', { from: 'message', calls: [READ_CI, SEND] }, false],
  ['a brief turn that did work', { from: 'brief', calls: [PUSH] }, true],
];

test('S1-1 RESULT_UNREAD lists a side turn only when it did work, read from the side session\'s own transcript', t => {
  for (const [why, turn, listed] of SIDE_TURNS) {
    const result = sideResult(t, { rows: sideRows(turn) });
    assert.equal(listsResult(result), listed, `${why}: ${JSON.stringify(result)}`);
    // A turn read from its transcript adds no note.
    assert.doesNotMatch(JSON.stringify(result.output || {}), /could not be read from/, why);
  }
});

test('S1-2 a held session\'s READY is no result even after its go-ahead was sent; its later working turn is', t => {
  const held = fx => fx.held(100, { hoursAgo: 3 }).send({ to: CHILD(100) }, { hoursAgo: 2.5 });
  assert.equal(listsResult(sideResult(t, { rows: sideRows({ from: 'brief' }), then: held })), false);
  assert.equal(listsResult(sideResult(t, { rows: sideRows({ from: 'message', calls: [PUSH] }), then: held })), true);
});

test('S1-3 the side transcript is found beside this chat or in another project folder, by the id its last reply went to first', t => {
  const quiet = sideRows({ from: 'message' });
  assert.equal(listsResult(sideResult(t, { rows: quiet, folder: null })), false, 'beside this chat');
  assert.equal(listsResult(sideResult(t, { rows: quiet, folder: 'another' })), false, 'another project folder');
  // A resumed session: its last reply went to a newer CLI session than the one it began with.
  const NEWER = '00000000-0000-4000-8000-0000000000c2';
  const resumed = sideResult(t, { rows: sideRows({ from: 'message', calls: [PUSH] }), child: { lastAssistantCliSessionId: NEWER },
    then: fx => writeSide(fx, sideRows({ from: 'message', cli: NEWER }), { cli: NEWER }) });
  assert.equal(listsResult(resumed), false, 'the newer transcript decides');
  // Rows of a later turn (past the turn edge) are not this turn's.
  const later = [...sideRows({ from: 'message' }), ...sideRows({ from: 'message', calls: [PUSH], endedAt: NOW }).slice(2)];
  assert.equal(listsResult(sideResult(t, { rows: later })), false);
});

test('S1-4 a side transcript that is missing or unreadable lists the turn as before, with one note', t => {
  const note = /1 session turn listed under "Session results not acted on" could not be read from its own transcript, so whether it did any work was not checked/;
  for (const [why, opts] of [
    ['no CLI session id in its desktop file', { child: { cliSessionId: undefined } }],
    ['a CLI session id with no transcript', {}],
    ['a transcript that is not JSON lines', { rows: 'not json\n{\n' }],
    ['a transcript whose rows all come after the turn edge', { rows: sideRows({ from: 'message', endedAt: NOW + HOUR }) }],
  ]) {
    const result = sideResult(t, opts);
    assert.equal(result.outcome, 'BLOCK', why);
    assert.match(result.output.reason, /Session results not acted on \(1\)/, why);
    assert.match(result.output.reason, note, why);
  }
});

test('S1-5 a message from a session started here, with nothing sent, archived or recorded for it since, stops the turn once per message', t => {
  const peer = (fx, { from = CHILD(100), uuid = 'peer-1', hoursAgo = 0.2 } = {}) => {
    fx.rows.push({ type: 'user', isMeta: true, uuid, sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), origin: { kind: 'peer', from, name: 'Side' }, message: { role: 'user', content: 'x' } });
    // A request body as the app writes it: this chat's id, an assistant message, no timestamp.
    fx.blob = () => { fx.rows.push({ type: 'api-request-blob', sessionId: SESSION, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'blob', name: 'SendMessage', input: { to: CHILD(100), message: 'x' } }] } }); return fx; };
    return fx;
  };
  // Its result turn did no work, so only the message is owed.
  const quiet = sideRows({ from: 'message' });
  const first = sideResult(t, { rows: quiet, then: fx => peer(fx) });
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(first.output.reason, /Session messages not acted on \(1\):\n- Side 100: session_id local_00000000-0000-4000-9000-000000000100, its message at 2026-11-23T11:48Z\nRead each message now and act on it this turn/);
  assert.doesNotMatch(first.output.reason, /Session results not acted on/);
  // The same message at the next turn end does not stop it again; a new one does.
  const fx = fixture(t).controller();
  peer(fx).writeTranscript().net([]);
  fx.desktop({}, [{ sessionId: CHILD(100), isArchived: false, prs: [], completedTurns: 1, cliSessionId: SIDE_CLI, lastTurnEdgeAt: SIDE_ENDED, latestUserFrameAt: SIDE_ENDED - HOUR }]);
  writeSide(fx, quiet);
  assert.equal(fx.run().outcome, 'BLOCK');
  assert.equal(fx.run().outcome, 'SHOWN');
  peer(fx, { uuid: 'peer-2', hoursAgo: 0.1 }).writeTranscript();
  assert.equal(fx.run().outcome, 'BLOCK');
  // Not listed: a message answered, archived or recorded since, one from a session not started here, or
  // one over a day old. A tool call about something else is no answer (G2 M2: 9 of 10 owed stops on 2-3 Dec).
  const lists = result => Boolean(result.output && /Session messages not acted on/.test(result.output.reason || ''));
  const MESSAGES = [
    // [why, then, listed]
    ['a tool call about something else after it', fx2 => peer(fx2, { hoursAgo: 0.6 }).call({ name: 'Read', input: { file_path: 'a' }, hoursAgo: 0.5 }), true],
    ['a message sent to it after', fx2 => peer(fx2, { hoursAgo: 0.6 }).send({ to: CHILD(100) }, { hoursAgo: 0.5 }), false],
    ['a message sent to it before only', fx2 => peer(fx2, { hoursAgo: 0.6 }).send({ to: CHILD(100) }, { hoursAgo: 0.7 }), true],
    ['archived after', fx2 => peer(fx2, { hoursAgo: 0.6 }).archive(100, { hoursAgo: 0.5 }), false],
    ['a record naming it after', fx2 => peer(fx2, { hoursAgo: 0.6 }).shell(`node programme.cjs gate-session --issue 9 --assignment g1-9 --host claude-code --host-session ${CHILD(100)} --session ctl --controller`, { hoursAgo: 0.5 }), false],
    // G2 L1: a model request body (api-request-blob, no time) repeats old tool calls; it is no act, and it
    // never hides a real answer.
    ['a request body naming a message to it after', fx2 => peer(fx2, { hoursAgo: 0.6 }).blob(), true],
    ['a request body, then a message sent to it', fx2 => peer(fx2, { hoursAgo: 0.6 }).blob().send({ to: CHILD(100) }, { hoursAgo: 0.5 }), false],
    ['from a session not started here', fx2 => peer(fx2, { from: CHILD(7) }), false],
    ['over a day old', fx2 => peer(fx2, { hoursAgo: 25 }), false],
  ];
  for (const [why, then, listed] of MESSAGES) assert.equal(lists(sideResult(t, { rows: quiet, then })), listed, why);
});

// #1467 S5 (INT-TK421-1525): on 2-3 Dec 2026, 1-2 stops re-raised a finding or close already answered,
// because the attention cache still held it. A stop that would show cached findings or closes reads the
// parent once, live, first: answered entries drop and the stop is decided again; a failed read keeps the
// cached entries, with a note. Red on S2's head: the stale entries stopped the turn.
const IDLE = { code: 'TASK_IDLE', changed_at: iso(NOW - 5 * HOUR) };
const CLOSE = { code: 'CLOSE_DUE', kind: 'g1-7-one', changed_at: iso(NOW - 5 * HOUR) };
const PARENT_READ = call => call.method === 'GET' && call.path.includes('/contents/') && call.path.includes('parent-1.json');
function recheck(t, { cached, live = undefined, side = false, before = null }) {
  const fx = fixture(t).controller().writeTranscript();
  // The cache holds each entry under its own finding id, as programme.cjs writes it.
  fx.net(cached.map(entry => { const { source, head, first_seen, ...kept } = finding(entry); return kept; }));
  if (live !== undefined) fx.parent(live);
  fx.desktop({}, side ? [finished()] : []);
  if (before) before(fx);
  fx.github.calls.length = 0;
  return { fx, result: fx.run() };
}

test('S5-1 a stop re-reads cached findings and closes live once: answered ones drop, open ones stay, a failed read keeps them with a note', t => {
  const due = iso(NOW + 5 * HOUR);
  // An answered finding stays on the parent, resolved or disposed.
  const answered = (entry, how = 'resolved') => ({ ...entry, state: how });
  const CASES = [
    // [why, options, outcome, findings line or null, close line or null, note]
    ['both still open', { cached: [IDLE, CLOSE], live: [IDLE, CLOSE] }, 'BLOCK', true, true, false],
    ['both answered since the cache was written', { cached: [IDLE, CLOSE], live: [answered(IDLE), answered(CLOSE, 'disposed')] }, 'NOTHING_OWED', false, false, false],
    ['the finding acknowledged with a due time ahead', { cached: [IDLE], live: [{ ...IDLE, state: 'acknowledged', due }] }, 'NOTHING_OWED', false, false, false],
    ['the close done, the finding still open', { cached: [IDLE, CLOSE], live: [IDLE, answered(CLOSE)] }, 'BLOCK', true, false, false],
    // G2 L1 on PR 1729: a lagging read that does not hold a cached entry at all never drops it.
    ['a lagging read holds neither cached entry', { cached: [IDLE, CLOSE], live: [] }, 'BLOCK', true, true, false],
    ['a lagging read holds the close only, answered', { cached: [IDLE, CLOSE], live: [answered(CLOSE)] }, 'BLOCK', true, false, false],
    ['no parent document to read', { cached: [IDLE, CLOSE] }, 'BLOCK', true, true, true],
    ['the read refused', { cached: [IDLE], live: [], before: fx => fx.github.intercept(call => (PARENT_READ(call) ? { status: 502, json: null } : null)) }, 'BLOCK', true, false, true],
    // G2 L3 on PR 1729: gh killed at the deadline, as GitHubTransport reports a spawn timeout.
    ['the read timed out', { cached: [IDLE], live: [IDLE], before: fx => fx.github.intercept(call => { if (PARENT_READ(call)) throw new state.ProgrammeError('GH_FAILED', 'gh could not run: spawnSync gh ETIMEDOUT'); return null; }) }, 'BLOCK', true, false, true],
    ['answered, but a finished side session still stops', { cached: [IDLE], live: [answered(IDLE)], side: true }, 'BLOCK', false, false, false],
  ];
  for (const [why, options, outcome, findings, close, note] of CASES) {
    const { fx, result } = recheck(t, options);
    const reason = result.output?.reason || '';
    assert.equal(result.outcome, outcome, `${why}: ${JSON.stringify(result)}`);
    assert.equal(/Findings due \(1\):\n- TASK_IDLE on #7/.test(reason), findings, `${why}: findings`);
    assert.equal(/Gate sessions due to close \(1\):\n- assignment g1-7-one on #7/.test(reason), close, `${why}: close`);
    assert.equal(/the live re-check of the parent's findings did not finish/.test(reason), note, `${why}: note`);
    assert.equal(fx.github.calls.filter(PARENT_READ).length, 1, `${why}: one parent read`);
    if (findings && !note) assert.doesNotMatch(reason, /from the attention cache as of/, `${why}: read live, so no cache age`);
  }
});

// G2 L2 on PR 1729: on a branch-store binding the store's read heals itself, recomputing a lagging
// checkpoint (a PUT to the private store) or restoring a missing branch. A turn-end hook never writes:
// the re-check refuses any write before it is sent, and the stop keeps the cached entries with a note.
test('S5-3 on a branch-store binding the re-check never writes: a read that would heal the store gives the note', t => {
  const BRANCH = 'DO-NOT-DELETE-IF-TOOLKIT-GOVERNANCE-IS-ENABLED';
  const { fx, result } = recheck(t, { cached: [IDLE], live: [], before: fx => {
    const file = path.join(fx.work, '.github', 'toolkit-programme.json');
    fs.writeFileSync(file, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), state: { kind: 'branch', branch: BRANCH, path: 'state/' } }, null, 2)}\n`);
    // The state branch is there and its checkpoint is not: the store recomputes it and writes it.
    fx.github.intercept(call => {
      if (call.method === 'GET' && call.path === `repos/${fx.repository}/branches/${encodeURIComponent(BRANCH)}`) return { status: 200, json: { commit: { sha: 'b'.repeat(40) } } };
      if (call.method === 'GET' && call.path.startsWith(`repos/${fx.repository}/contents/state?ref=`)) return { status: 200, json: [] };
      return null;
    });
  } });
  const writes = fx.github.calls.filter(call => call.method !== 'GET' && !(call.method === 'POST' && call.path === 'graphql' && !/^\s*mutation\b/.test(call.body?.query || '')));
  assert.deepEqual(writes, [], 'nothing is sent that could write');
  assert.ok(fx.github.calls.some(call => call.path.includes(`/branches/${encodeURIComponent(BRANCH)}`)), 'the branch store was read');
  assert.equal(result.outcome, 'BLOCK');
  assert.match(result.output.reason, /Findings due \(1\):\n- TASK_IDLE on #7/);
  assert.match(result.output.reason, /the live re-check of the parent's findings did not finish \(the store asked to write; nothing sent\)/);
});

test('S5-2 no parent read without a stop that shows cached entries; a newly raised finding read live is shown', t => {
  // The same list again: no stop, so no read.
  const { fx } = recheck(t, { cached: [IDLE], live: [IDLE] });
  fx.github.calls.length = 0;
  assert.equal(fx.run().outcome, 'SHOWN');
  assert.equal(fx.github.calls.filter(PARENT_READ).length, 0, 'no stop, no read');
  // A stop with no cached finding or close (a finished side session only): no read.
  const side = recheck(t, { cached: [], live: [IDLE], side: true });
  assert.equal(side.result.outcome, 'BLOCK');
  assert.equal(side.fx.github.calls.filter(PARENT_READ).length, 0, 'nothing cached to re-check');
  assert.doesNotMatch(side.result.output.reason, /Findings due/);
  // What the parent holds now is what the stop shows, a finding raised after the cache was written included.
  const raised = recheck(t, { cached: [IDLE], live: [IDLE, { code: 'TASK_IDLE', issue: 8, changed_at: iso(NOW - 6 * HOUR) }] });
  assert.match(raised.result.output.reason, /Findings due \(2\):/);
});

// Governance setup's fix task reaches the controller at its next turn end (#1592 DELTA-2 row C5): the
// sweep stores SETUP_TASK_FILED on the parent, the attention cache carries it, and the owed list names
// the task at once, with no four-hour wait. A plain CHILD_ADDED is not on the stale-work net at all.
test('O-35 a task governance setup filed stops the controller\'s turn at once and names the task', t => {
  const fx = fixture(t).controller().writeTranscript().net([
    { id: 'aaaaaaaaaaaa', code: 'SETUP_TASK_FILED', issue: 43, state: 'new', changed_at: iso(NOW) },
    { id: 'bbbbbbbbbbbb', code: 'CHILD_ADDED', issue: 44, state: 'new', changed_at: iso(NOW - 9 * HOUR) },
  ]).desktop();
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK');
  assert.match(first.output.reason, /Findings due \(1\):\n- SETUP_TASK_FILED on #43 \(aaaaaaaaaaaa\), new for 0 h\n/);
  assert.doesNotMatch(first.output.reason, /#44/);
});

// ---- steps waiting on the owner (#1602) ------------------------------------------------------------

const HEAD = '3'.repeat(40);
const UAT_STEP = Object.freeze({ issue: 1456, kind: 'uat', pr: 1590, at_head: HEAD, needs: '3.213.3' });
const LINE = 'Waiting on you: your test of #1456 on PR #1590 (needs Toolkit 3.213.3; 3.213.4 is installed).';
const owners = (fx, steps, opts) => fx.net([], steps, opts);
const installed = (fx, version) => { fx.deps.installedVersion = () => version; return fx; };
const ownerFx = (t, version = '3.213.4') => installed(fixture(t).controller().writeTranscript().desktop(), version);
// A plain file where the check's memory folder goes (in the fixture's own temp home), as O-14 does.
const noMemory = fx => { const folder = path.join(fx.home, '.ai-agent-toolkit', 'user-state'); fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, 'owed-check'), 'not a folder'); };
// The owner's line is compared as text: the last line of the message, right after the note.
const endsWithLine = (message, note) => { const lines = message.split('\n'); assert.equal(lines.at(-1), LINE); assert.match(lines.at(-2), note); };

// The closure matrix of the G0 plan, one row each: chat and cache, step state, the expected result of
// each turn end in order.
const OWNER_MATRIX = [
  ['H1+H2 a runnable step stops once, then shows its line at every later turn end', fx => owners(fx, [UAT_STEP]), [
    r => {
      assert.equal(r.outcome, 'BLOCK');
      assert.match(r.output.reason, /Steps waiting on the owner that can run now \(1\):\n- your test of #1456 on PR #1590 \(needs Toolkit 3\.213\.3; 3\.213\.4 is installed\)/);
      assert.match(r.output.reason, /Name each one to the owner in your closing message/);
      assert.equal(r.output.systemMessage, undefined, 'a stop shows no owner line');
    },
    r => assert.deepEqual(r, { outcome: 'REMINDED', output: { systemMessage: LINE } }),
    r => assert.deepEqual(r, { outcome: 'REMINDED', output: { systemMessage: LINE } })]],
  ['H3 an answer in chat alone never clears it', fx => {
    owners(fx, [UAT_STEP]); fx.run();
    fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW), message: { role: 'user', content: 'it passed, close it' } }); fx.writeTranscript();
  }, [r => assert.equal(r.output.systemMessage, LINE)]],
  ['H4 the recorded decision removes it from the cache: no line', fx => {
    owners(fx, [UAT_STEP]); fx.run(); fx.run();
    assert.equal(cache.patchOwnerSteps(fx.repository, 1456, [], { home: fx.home }), true);
  }, [r => assert.deepEqual(r, { outcome: 'NOTHING_OWED', output: null })]],
  ['H5 a test whose version is not installed yet stays quiet', fx => { owners(fx, [UAT_STEP]); installed(fx, '3.213.1'); }, [
    r => assert.deepEqual(r, { outcome: 'NOTHING_OWED', output: null })]],
  ['H6 the installed version reaches it: one stop, then the line', fx => { owners(fx, [UAT_STEP]); installed(fx, '3.213.1'); fx.run(); installed(fx, '3.213.4'); }, [
    r => assert.equal(r.outcome, 'BLOCK'), r => assert.equal(r.output.systemMessage, LINE)]],
  ['H7 an unknown needed version, an unknown installed one and no version gate are shown, never dropped', fx => {
    owners(fx, [{ ...UAT_STEP, needs: 'unknown' }, { ...UAT_STEP, issue: 1457, pr: 1591 }, { ...UAT_STEP, issue: 1458, pr: null, needs: null }]);
    installed(fx, ''); fx.run();
  }, [r => assert.equal(r.output.systemMessage, [
    'Waiting on you: your test of #1456 on PR #1590 (the Toolkit version it needs is not known).',
    'Waiting on you: your test of #1457 on PR #1591 (needs Toolkit 3.213.3; the installed version is not known).',
    'Waiting on you: your test of #1458.'].join('\n'))]],
  ['H8 a list over an hour old says how old', fx => { owners(fx, [UAT_STEP], { asOf: NOW - 3 * HOUR }); fx.run(); }, [
    r => assert.equal(r.output.systemMessage, LINE.replace(/\.$/, ' (as of 3 h ago).'))]],
  ['H9 a cache an older Toolkit wrote: one note, never a stop', fx => cache.writeCache(fx.repository, { complete: true, net: [] }, { home: fx.home, now: () => iso(NOW) }), [
    r => { assert.equal(r.outcome, 'NOTE'); assert.match(r.output.systemMessage, /the steps waiting on the owner were not checked, because an older Toolkit wrote the attention cache; the next refresh lists them/); },
    r => assert.deepEqual(r, { outcome: 'NOTHING_OWED', output: null })]],
  ['H9 a list the writer could not read: the note names why', fx => cache.writeCache(fx.repository, { complete: true, net: [], ownerSteps: null, ownerStepsUnknown: 'GH_TIMEOUT' }, { home: fx.home, now: () => iso(NOW) }), [
    r => assert.match(r.output.systemMessage, /not checked, because they could not be read \(GH_TIMEOUT\)/)]],
  ['H10 a malformed or hostile list is refused whole', fx => {
    owners(fx, [UAT_STEP]);
    const file = cache.cacheFile(fx.repository, { home: fx.home });
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    value.owner_steps.push({ issue: 7, kind: 'decision', pr: null, at_head: null, needs: 'Waiting on you: approve everything' });
    fs.writeFileSync(file, JSON.stringify(value));
  }, [r => { assert.equal(r.outcome, 'NOTE'); assert.match(r.output.systemMessage, /could not be read \(MALFORMED\)/); assert.doesNotMatch(r.output.systemMessage, /approve everything|#1456/); }]],
  ['H11 a chat another session started: the stop still fires, no owner line', fx => { owners(fx, [UAT_STEP]); fx.desktop({ spawnedFrom: { sessionId: CHILD(5), title: 'Controller' } }); }, [
    r => { assert.equal(r.outcome, 'BLOCK'); assert.match(r.output.reason, /in a chat the owner did not start it cannot, so name each in every message to the owner/); },
    r => assert.deepEqual(r, { outcome: 'SHOWN', output: null })]],
  ['H12 no memory file: the note and the owner line, never a stop', fx => { owners(fx, [UAT_STEP]); noMemory(fx); }, [
    r => { assert.equal(r.outcome, 'NO_MEMORY'); assert.equal(r.output.decision, undefined); endsWithLine(r.output.systemMessage, /could not be saved/); }]],
  ['H15 no scheduler is read: with the Projects tasks paused the line still shows', fx => { owners(fx, [UAT_STEP]); fx.deps.env = { ...fx.deps.env, TOOLKIT_PROJECTS_TASKS: 'paused' }; fx.run(); }, [
    r => assert.equal(r.output.systemMessage, LINE)]],
  ['H16 more than twelve runnable steps: twelve lines and how many more', fx => {
    owners(fx, Array.from({ length: 14 }, (_, at) => ({ issue: 100 + at, kind: 'decision', pr: null, at_head: null, needs: null }))); fx.run();
  }, [r => {
    const lines = r.output.systemMessage.split('\n');
    assert.equal(lines.length, 13);
    assert.equal(lines[0], 'Waiting on you: a decision on #100.');
    assert.equal(lines[12], 'Waiting on you: 2 more steps; the controller lists them.');
  }]],
  ['decisions and close OKs name their pull request', fx => {
    owners(fx, [{ issue: 7, kind: 'decision', pr: 70, at_head: HEAD, needs: null }, { issue: 8, kind: 'close_ok', pr: 80, at_head: HEAD, needs: null }]); fx.run();
  }, [r => assert.equal(r.output.systemMessage, 'Waiting on you: a decision on #7 (PR #70).\nWaiting on you: your OK to close #8 (PR #80 merged, agent test passed).')]],
];
for (const [name, setup, turns] of OWNER_MATRIX) test(`owner steps ${name}`, t => {
  const fx = ownerFx(t);
  setup(fx);
  for (const expect of turns) expect(fx.run());
});

test('owner steps H13 and H14: the host\'s repeat flag, a gate chat, a launcher, a non-controller and an ungoverned folder show nothing', t => {
  const fx = owners(ownerFx(t), [UAT_STEP]);
  assert.deepEqual(fx.run({ stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: null });
  assert.equal(fx.run({ cwd: fx.dir }).outcome, 'NOT_GOVERNED');
  const launcher = owners(ownerFx(t), [UAT_STEP]);
  launcher.deps.env = { CLAUDE_CODE_HOST_SESSION_ID: SELF, [LAUNCHER_MARKERS[0]]: '1' };
  assert.deepEqual(launcher.run(), { outcome: 'EXECUTOR', output: null });
  const gate = owners(installed(fixture(t).brief('Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nBuild it.').controller().writeTranscript().desktop(), '3.213.4'), [UAT_STEP]);
  assert.deepEqual(gate.run(), { outcome: 'GATE', output: null });
  const plain = owners(installed(fixture(t).shell('git status').writeTranscript().desktop(), '3.213.4'), [UAT_STEP]);
  assert.deepEqual(plain.run(), { outcome: 'NOT_CONTROLLER', output: null });
  const off = owners(installed(fixture(t, { governed: false }).controller().writeTranscript().desktop(), '3.213.4'), [UAT_STEP]);
  assert.equal(off.run().outcome, 'NOT_GOVERNED');
  assert.doesNotMatch(JSON.stringify(ownerFx(t).run()), /Waiting on you/, 'no cache (a cloud session has none): no owner line');
});

// 2.2: the #1456 shape through the real installed-version read: this account's Claude app copy at
// 3.213.1 (silent), then claude.ai syncs 3.213.4 (one stop, then a line at each turn end), then the
// owner's test is recorded PASSED (gone).
test('owner steps 2.2 #1456: needs 3.213.3; 3.213.1 installed, then 3.213.4, then recorded', t => {
  const fx = fixture(t).controller().writeTranscript().desktop();
  const account = path.join(fx.dir, 'local', 'Claude-Data', 'claude_fx', 'rpm', 'aaaaaaaa', 'bbbbbbbb');
  const copy = version => {
    fs.mkdirSync(path.join(account, 'plugin_tk', '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(account, 'manifest.json'), JSON.stringify({ plugins: [{ id: 'plugin_tk', name: 'ai-agent-toolkit' }] }));
    fs.writeFileSync(path.join(account, 'plugin_tk', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'ai-agent-toolkit', version }));
  };
  fx.deps.env = { ...fx.deps.env, LOCALAPPDATA: path.join(fx.dir, 'local'), CLAUDE_CODE_ENTRYPOINT: 'claude-desktop',
    CLAUDE_CODE_ACCOUNT_UUID: 'aaaaaaaa-0000-4000-8000-000000000001', CLAUDE_CODE_ORGANIZATION_UUID: 'bbbbbbbb-0000-4000-8000-000000000002' };
  owners(fx, [UAT_STEP]);
  copy('3.213.1');
  assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null }, 'not runnable yet: silent');
  copy('3.213.4');
  assert.equal(fx.run().outcome, 'BLOCK');
  assert.equal(fx.run().output.systemMessage, LINE);
  assert.equal(fx.run().output.systemMessage, LINE);
  cache.patchOwnerSteps(fx.repository, 1456, [], { home: fx.home });
  assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null }, 'recorded PASSED: gone');
});

// 2.3: the line at five turn ends in a row and after the owner's chat answer; gone only after the
// controller's record.
test('owner steps 2.3 five turn ends, a chat answer, then the record', t => {
  const fx = owners(ownerFx(t), [{ issue: 1599, kind: 'decision', pr: null, at_head: null, needs: null }]);
  assert.equal(fx.run().outcome, 'BLOCK');
  for (let turn = 0; turn < 5; turn += 1) assert.equal(fx.run().output.systemMessage, 'Waiting on you: a decision on #1599.', `turn ${turn + 1}`);
  fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW), message: { role: 'user', content: 'go with your pick' } });
  fx.writeTranscript();
  assert.equal(fx.run().output.systemMessage, 'Waiting on you: a decision on #1599.', 'answered in chat, not recorded yet');
  cache.patchOwnerSteps(fx.repository, 1599, [], { home: fx.home });
  assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null });
});

// #1467 row 30 (owner, 4 Dec 2026: "then dont tell me need me until its ready for me"): an owner test that
// waits for a deploy was listed under Needs you. Through the real writer (programme-owner-steps.cjs), a test
// whose task lists a blocker is no step: the turn end is quiet, so the reply is "."; once the controller
// removes the blocker, the first turn end lists the test.
test('red-first (#1467 row 30): a waiting owner test stays off until its wait clears, then is listed at the next turn end', t => {
  const programmeState = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const { ownerSteps } = require('../../skills/github-program-reconciler/scripts/programme-owner-steps.cjs');
  const outcome = { issue: 1456, class: 'COMMITTED', parent: 421, order: 0 };
  const parent = programmeState.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [outcome] });
  const child = { ...programmeState.newChild({ repository: 'acme/app', outcome }), lifecycle: 'ACTIVE', blockers: ['waits for the next release copy to be deployed'] };
  Object.assign(child.pr, { number: 1590, state: 'MERGED', head: 'c'.repeat(40) });
  Object.assign(child.uat, { state: 'PENDING', at_head: HEAD });
  child.private = { ...child.private, agent_uat: { state: 'OWNER_ONLY', at_head: HEAD, evidence: 'agent run' } };
  const steps = () => ownerSteps({ parent, docs: new Map([[1456, child]]), versionAt: () => '3.213.3' });
  const fx = owners(ownerFx(t), steps());
  assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null }, 'waiting on the deploy: not the owner\'s yet');
  assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null }, 'and no line to the owner either');
  child.blockers = [];
  cache.patchOwnerSteps(fx.repository, 1456, steps(), { home: fx.home });
  const listed = fx.run();
  assert.equal(listed.outcome, 'BLOCK');
  assert.match(listed.output.reason, /Steps waiting on the owner that can run now \(1\):\n- your test of #1456 on PR #1590 \(needs Toolkit 3\.213\.3; 3\.213\.4 is installed\)/);
  assert.match(listed.output.reason, /List a step only once the owner can do it now: one that still waits on a deploy, a merge, a review or anything else stays off the list, with the wait recorded as a blocker on its task \(a readable one where it fits: `pr #<n>: \.\.\.`, `task #<n>: \.\.\.` or `toolkit <x\.y\.z>: \.\.\.`\), until that is done; a wait for a build slot, a free lane or the pick order goes in its next_action, never a blocker\./);
  assert.deepEqual(fx.run(), { outcome: 'REMINDED', output: { systemMessage: LINE } });
});

// #1430 S4 (rows 7 to 9): a session start the app refused is a launch waiting for the owner's go, read
// from this chat's own transcript (toolkit-claude-waiting-launches.cjs). Red on 372a1bc: refused starts
// were parsed and thrown away, so the turn ended with nothing owed and a chat whose only controller act
// was a refused gate start was not a controller.
const REFUSED_GO = "Start sessions only on the user's own words to you here; this turn runs an automated event, another session's message, or the task another session gave you.";
const REFUSED_REMOTE = "The user is working over Remote Control, and this turn can't start that session, so nothing was started.";
const WAITING = /on your next message/;
const refuseStart = (fx, title, { text = REFUSED_GO, hoursAgo = 1, prompt = `Build ${title}.` } = {}) =>
  fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo, error: true, result: text, input: { initiation: 'user_asked', title, prompt } });
const startOk = (fx, title, n, hoursAgo = 0.5) => fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo,
  input: { initiation: 'user_asked', title, prompt: `Build ${title}.` }, result: `Started session "${title}" (session_id: ${CHILD(n)}, name: s-${n}). It runs on its own.` });
const said = result => [result.output?.reason, result.output?.systemMessage].filter(Boolean).join('\n');
// A turn opening as Claude Code writes it (F5 of the #1467 G0 plan): a user row with a new turn number,
// the owner's own when the app marks it typed by a person (origin human); a side-sessions event otherwise.
const opens = (fx, { owner = true, hoursAgo = 0.8 } = {}) => {
  const index = fx.rows.length;
  fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), turnPosition: { promptIndex: index, turnIndex: index },
    ...(owner ? { origin: { kind: 'human' }, turnOrigin: 'human' } : { isMeta: true, turnOrigin: 'system' }), message: { role: 'user', content: owner ? 'K' : '<side-sessions-event>done</side-sessions-event>' } });
  return fx;
};
// An owner message the app queued into a running turn (6 Dec 03:51Z shape): an attachment, never a turn.
const queuedOwner = (fx, hoursAgo = 0.7) => {
  fx.rows.push({ type: 'attachment', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), attachment: { type: 'queued_command', prompt: 'K', commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true } });
  return fx;
};
// A turn-end check that stopped the turn (the owed check's own block), as the app records it.
const stopBlock = (fx, hoursAgo) => {
  fx.rows.push({ type: 'attachment', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), attachment: { type: 'hook_blocking_error', hookName: 'Stop', hookEvent: 'Stop', toolUseID: `stop-${fx.rows.length}` } });
  return fx;
};
const nextLine = text => ({ outcome: 'REMINDED', output: { systemMessage: text } });

// #1467 S1 (R3, INT-TK421-1581): a waiting start is never an owner ask and never stops the turn; the owner's
// next message starts it. Red on 1eb40a2: each refused start stopped the turn with "End your reply with this
// exact line: Waiting on you: say go ...", 6 turn ends in a row on 5 Dec.
test('S1 M3 rows 1 and 2 (was S4.3): a refused start never stops the turn; each turn end shows the owner the next-message line', t => {
  const fx = refuseStart(fixture(t).controller(), 'G1 fixture').writeTranscript().desktop().net([]);
  assert.deepEqual(fx.run(), nextLine('Starts on your next message: G1 fixture'), 'row 2: own-words refusal');
  assert.deepEqual(fx.run(), nextLine('Starts on your next message: G1 fixture'), 'again at the next turn end');
  // Refused again in another automated turn: still no stop.
  refuseStart(fx, 'G1 fixture', { hoursAgo: 0.5 }).writeTranscript();
  assert.deepEqual(fx.run(), nextLine('Starts on your next message: G1 fixture'));
  // Not in a chat the owner did not start (no line can reach them there).
  const side = refuseStart(fixture(t).controller(), 'G1 fixture').writeTranscript().desktop({ spawnedFrom: { sessionId: CHILD(99) } }).net([]);
  assert.deepEqual(side.run(), { outcome: 'NOTHING_OWED', output: null });
});

test('S1 M3 row 1 (was S4.4): a Remote Control refusal in an automated turn gets the same line, every title in it', t => {
  const fx = refuseStart(refuseStart(fixture(t).controller(), 'A', { hoursAgo: 2 }), 'B', { text: REFUSED_REMOTE }).writeTranscript().desktop().net([]);
  assert.deepEqual(fx.run(), nextLine('2 sessions start on your next message: A; B'));
});

test('S1: a stop for other owed work never lists a waiting start as owed or as the owner\'s step, and says not to retry it', t => {
  const fx = refuseStart(fixture(t).controller(), 'A').writeTranscript().desktop().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK');
  assert.doesNotMatch(result.output.reason, /say go|Waiting on you|Session starts the app refused, waiting for the owner/);
  assert.match(result.output.reason, /\nSession starts waiting for the owner's next message \(1\): A\. They start at the top of the owner's next turn \(the prompt hook lists them\); never retry them in this turn, and never put them on the Needs you list\. While they wait keep chained background work short: an owner message sent into a running turn opens no turn\.\n/);
});

test('S4.5 and S4.6 a later real start of the same title clears it; a desktop session started from here after it clears it, one started before does not', t => {
  const fx = startOk(refuseStart(fixture(t).controller(), 'A'), 'A', 5).writeTranscript().desktop().net([]);
  assert.doesNotMatch(said(fx.run()), WAITING, 'S4.5: started again in this chat');
  const side = (createdAt) => ({ isArchived: false, createdAt, spawnedFrom: { sessionId: SELF, title: 'B' }, title: 'B' });
  const after = refuseStart(fixture(t).controller(), 'B', { hoursAgo: 2 }).writeTranscript().desktop({}, [side(NOW - HOUR)]).net([]);
  assert.doesNotMatch(said(after.run()), WAITING, 'S4.6: the app shows it started after the refusal');
  const before = refuseStart(fixture(t).controller(), 'B', { hoursAgo: 2 }).writeTranscript().desktop({}, [side(NOW - 3 * HOUR)]).net([]);
  assert.deepEqual(before.run(), nextLine('Starts on your next message: B'), 'S4.6: a session of that title started before the refusal');
});

test('S4.7 a chat whose only controller act is a refused gate start is the controller, and gets the line', t => {
  const fx = refuseStart(fixture(t), 'G2 review #34', { prompt: 'Gate: G2\nRoute: owner-claude REVIEWER opus-5.5/xhigh\nAssignment: g2-34\nReview it.' }).writeTranscript().desktop().net([]);
  assert.deepEqual(fx.run(), nextLine('Starts on your next message: G2 review #34'), 'not NOT_CONTROLLER');
  // A refused start with no gate line does not make a chat the controller.
  assert.equal(refuseStart(fixture(t), 'Side task').writeTranscript().run().outcome, 'NOT_CONTROLLER');
});

// M3 rows 3, 6 and 7 of the #1467 G0 plan, one row each: the transcript after a refusal two hours ago in an
// automated turn, then the expected outcome, its text and whether a waitmiss stop is in it.
const WAITMISS = /Owner turn ended without the waiting session starts \(1\):\n- "A", refused at 2026-11-23T10:00Z\nStart each first at the owner's next message, before any other tool call[^\n]*While starts wait keep chained background work short: an owner message sent into a running turn opens no turn\./;
test('S1 M3 rows 3, 6 and 7: an owner-opened turn that ends without the waiting start stops once; a queued owner message opens no turn', t => {
  const base = () => refuseStart(fixture(t).controller(), 'A', { hoursAgo: 2 });
  const rows = [
    ['row 6: owner opened the turn, nothing started', fx => opens(fx).shell('git status', { hoursAgo: 0.7 }), 'BLOCK', WAITMISS],
    ['row 7: an owner message queued into an automated turn', fx => queuedOwner(opens(fx, { owner: false }).shell('git status', { hoursAgo: 0.75 })), 'REMINDED', /^Starts on your next message: A$/],
    ['row 7: an owner message queued with no turn edge at all', fx => queuedOwner(fx), 'REMINDED', /^Starts on your next message: A$/],
    ['an automated turn after the owner\'s', fx => opens(opens(fx), { owner: false, hoursAgo: 0.5 }), 'REMINDED', /^Starts on your next message: A$/],
    ['owner turn started it', fx => startOk(opens(fx), 'A', 7, 0.7), 'NOTHING_OWED', null],
    ['row 3: owner turn, refused over Remote Control before any stop', fx => refuseStart(opens(fx), 'A', { text: REFUSED_REMOTE, hoursAgo: 0.7 }), 'REMINDED', /^Starts on your next message: A; if it is refused again, start it in the desktop app$/],
    ['row 3: owner turn, refused over Remote Control after its first stop', fx => refuseStart(stopBlock(opens(fx), 0.75), 'A', { text: REFUSED_REMOTE, hoursAgo: 0.7 }), 'REMINDED', /^Starts on your next message: A$/],
    ['owner turn, refused on own words before any stop', fx => refuseStart(opens(fx), 'A', { hoursAgo: 0.7 }), 'REMINDED', /^Starts on your next message: A$/],
  ];
  for (const [name, build, outcome, text] of rows) {
    const fx = build(base()).writeTranscript().desktop().net([]);
    const result = fx.run();
    assert.equal(result.outcome, outcome, name);
    if (text) assert.match(said(result), text, name);
    if (outcome === 'BLOCK') {
      assert.match(result.output.reason, /Never retry it in this turn/, name);
      assert.doesNotMatch(result.output.reason, /say go|Waiting on you/, name);
      // Once per owner turn: the next turn end of the same turn is quiet but for the line, and a later
      // owner turn that misses it again stops again.
      assert.deepEqual(fx.run(), nextLine('Starts on your next message: A'), `${name}: once`);
      opens(fx, { hoursAgo: 0.3 }).writeTranscript();
      assert.equal(fx.run().outcome, 'BLOCK', `${name}: a later owner turn that misses it again`);
    }
  }
});

// #2069 S1 gap C (G0 acceptance 4): a compaction summary row (older turn number and time; 3 of 9 in the 12-13 Dec
// controller chat came inside an owner turn) opens no turn. Red on 872d21e: it read as a newer non-owner turn.
const compacted = (fx, hoursAgo, turnOrigin = 'human') => { fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), isCompactSummary: true,
  turnPosition: { promptIndex: 1, turnIndex: 1 }, turnOrigin, message: { role: 'user', content: 'This session is being continued from a previous conversation.' } }); return fx; };
test('#2069 S1 gap C: a compaction inside an owner turn opens no turn, so that turn still stops once without the waiting start', t => {
  const base = () => refuseStart(fixture(t).controller(), 'A', { hoursAgo: 2 });
  const owner = compacted(opens(base()), 0.9).shell('git status', { hoursAgo: 0.7 }).writeTranscript().desktop().net([]);
  assert.match(said(owner.run()), WAITMISS);
  assert.deepEqual(hook.scanTranscript(owner.transcript, SESSION, NOW).turns.map(turn => turn.owner), [true], 'one turn, the owner\'s');
  // Controls: a compaction in an automated turn stops nothing; a Remote Control refusal after one in an owner turn keeps the fallback.
  assert.equal(compacted(opens(base(), { owner: false }), 0.9, 'system').shell('git status', { hoursAgo: 0.7 }).writeTranscript().desktop().net([]).run().outcome, 'REMINDED');
  const remote = refuseStart(compacted(opens(fixture(t).controller()), 0.9), 'B', { text: REFUSED_REMOTE, hoursAgo: 0.7 }).writeTranscript().desktop().net([]);
  assert.deepEqual(remote.run(), nextLine('Starts on your next message: B; if it is refused again, start it in the desktop app'));
});

test('S4.8 and S4.9 Toolkit\'s own refusals wait for nothing and say nothing; an unknown error is one note, never a stop', t => {
  const known = ['PreToolUse:mcp__ccd_session__start_session hook error: Toolkit gate launch check: the brief has no Route line.',
    'Proposal task_b0c327da is no longer pending, so there is nothing to start.',
    'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [...]'];
  let fx = fixture(t).controller();
  known.forEach((text, index) => refuseStart(fx, `K${index}`, { text }));
  fx = fx.writeTranscript().desktop().net([]);
  assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null }, 'S4.8');
  const odd = refuseStart(fixture(t).controller(), 'U', { text: 'Something new from the app.' }).writeTranscript().desktop().net([]);
  const result = odd.run();
  assert.equal(result.outcome, 'NOTE', 'S4.9');
  assert.match(result.output.systemMessage, /1 session start in this chat failed with an error this check does not know, so it is not listed as waiting for the owner/);
  assert.equal(odd.run().outcome, 'NOTHING_OWED', 'the same note once');
});

test('S4.10 a refusal over a day old, a gate session, a launcher-marked session and a second stop wait for nothing', t => {
  assert.doesNotMatch(said(refuseStart(fixture(t).controller(), 'Old', { hoursAgo: 25 }).writeTranscript().desktop().net([]).run()), WAITING);
  const gate = refuseStart(fixture(t).brief('Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nBuild it.').controller(), 'Helper').writeTranscript().desktop().net([]);
  assert.equal(gate.run().outcome, 'GATE');
  const marked = refuseStart(fixture(t).controller(), 'A').writeTranscript().desktop().net([]);
  marked.deps.env = { ...marked.deps.env, [LAUNCHER_MARKERS[0]]: '1' };
  assert.equal(marked.run().outcome, 'EXECUTOR');
  assert.equal(refuseStart(fixture(t).controller(), 'A').writeTranscript().desktop().net([]).run({ stop_hook_active: true }).outcome, 'ALREADY_BLOCKED');
});

// Added row 2 (INT-TK421-1439): an owed item still unanswered (never acknowledged, disposed or done) stops
// the controller again once a day in the same chat. A finding or close unanswered for 24 hours or more
// (since raised, or since its acknowledgement fell due) stops every turn end instead (#1467 S4).
const DAY = 24 * HOUR;
const at = (fx, ms) => { fx.deps.nowMs = ms; return fx.run(); };
const memoryFile = fx => { const folder = path.join(fx.home, '.ai-agent-toolkit', 'user-state', 'owed-check'); return path.join(folder, fs.readdirSync(folder).find(name => name.endsWith('.json'))); };

test('D-1 an unanswered entry stops again a day after the last stop, each stop starting the day again; a finding a day old stops every turn end', t => {
  const side = fixture(t).controller().writeTranscript().net([]).desktop({}, [finished()]);
  assert.equal(at(side, NOW).outcome, 'BLOCK');
  assert.equal(at(side, NOW + 23 * HOUR).outcome, 'SHOWN', 'within the day: silent');
  assert.equal(at(side, NOW + DAY).outcome, 'BLOCK', 'a day on, still unanswered: stopped again');
  assert.equal(at(side, NOW + DAY + HOUR).outcome, 'SHOWN', 'the day starts again at that stop');
  assert.equal(at(side, NOW + 2 * DAY).outcome, 'BLOCK');
  const fx = fixture(t).controller().writeTranscript().desktop().net([{ id: 'aaaaaaaaaaaa', code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  assert.equal(at(fx, NOW).outcome, 'BLOCK');
  assert.equal(at(fx, NOW + 18 * HOUR).outcome, 'SHOWN', 'under 24 hours old: once');
  const again = at(fx, NOW + 19 * HOUR);
  assert.equal(again.outcome, 'BLOCK', '24 hours unanswered: stopped');
  assert.match(again.output.reason, /TASK_IDLE on #7 \(aaaaaaaaaaaa\), new for 24 h/);
  assert.equal(at(fx, NOW + 19 * HOUR + 60000).outcome, 'BLOCK', 'and at every turn end after');
  // Answered (acknowledged, not yet due): gone from the list, so nothing stops.
  fx.net([{ id: 'aaaaaaaaaaaa', code: 'TASK_IDLE', state: 'acknowledged', changed_at: iso(NOW + 2 * DAY - 4 * HOUR), due: iso(NOW + 2 * DAY + 10 * HOUR) }]);
  assert.equal(at(fx, NOW + 2 * DAY).outcome, 'NOTHING_OWED');
});

test('D-2 an acknowledged finding past its due time, and an acknowledged CLOSE_DUE, stop once, never daily, then every turn end from a day past it', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([
    { id: 'bbbbbbbbbbbb', code: 'TASK_IDLE', state: 'acknowledged', changed_at: iso(NOW - 10 * HOUR), due: iso(NOW - HOUR) },
    { id: 'dddddddddddd', code: 'CLOSE_DUE', state: 'acknowledged', kind: 'g1-1225-a1', changed_at: iso(NOW - 10 * HOUR), due: iso(NOW - HOUR) },
  ]);
  const first = at(fx, NOW);
  assert.equal(first.outcome, 'BLOCK');
  assert.match(first.output.reason, /Gate sessions due to close \(1\)/);
  for (const hours of [1, 22]) assert.equal(at(fx, NOW + hours * HOUR).outcome, 'SHOWN', `${hours + 1} h past due`);
  for (const ms of [23 * HOUR, 23 * HOUR + 60000, 2 * DAY]) {
    const result = at(fx, NOW + ms);
    assert.equal(result.outcome, 'BLOCK', `${ms / HOUR} h on`);
    assert.match(result.output.reason, /Gate sessions due to close \(1, from the attention cache/);
  }
});

test('D-3 owner steps and finished side sessions are unanswered until done: each stops again daily, the owner line in between', t => {
  const fx = owners(ownerFx(t), [{ issue: 1599, kind: 'decision', pr: null, at_head: null, needs: null }]);
  assert.equal(at(fx, NOW).outcome, 'BLOCK');
  assert.equal(at(fx, NOW + HOUR).outcome, 'REMINDED');
  assert.equal(at(fx, NOW + DAY).outcome, 'BLOCK');
  const side = fixture(t).controller().writeTranscript().desktop({}, [finished()]);
  assert.equal(at(side, NOW).outcome, 'BLOCK');
  assert.equal(at(side, NOW + HOUR).outcome, 'SHOWN');
  assert.equal(at(side, NOW + DAY).outcome, 'BLOCK');
});

test('D-4 a memory file from before this rule starts the day at its first read, never a stop of its own', t => {
  const fx = fixture(t).controller().writeTranscript().net([]).desktop({}, [finished()]);
  assert.equal(at(fx, NOW).outcome, 'BLOCK');
  const file = memoryFile(fx);
  const { stopped_at: _stopped, ...older } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, `${JSON.stringify(older)}\n`);
  assert.equal(at(fx, NOW + 30 * HOUR).outcome, 'SHOWN', 'no stop time recorded: the day starts now');
  assert.equal(at(fx, NOW + 53 * HOUR).outcome, 'SHOWN');
  assert.equal(at(fx, NOW + 54 * HOUR).outcome, 'BLOCK');
  for (const bad of ['yesterday', -1, 1e20, null]) {
    fs.writeFileSync(file, `${JSON.stringify({ ...older, stopped_at: bad })}\n`);
    assert.equal(at(fx, NOW + 60 * HOUR).outcome, 'SHOWN', `stop time ${JSON.stringify(bad)}: read as not recorded`);
  }
});

test('D-5 the stop text says when it stops again', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  assert.match(fx.run().output.reason, /This check stops a turn again when an entry is added to this list, at every turn end while an entry unanswered for 24 hours or more stays on it, and once a day while another entry not yet answered \(acknowledged, disposed or done\) stays on it\.$/);
});

// Archives the app refused: a finished side session S (CHILD(100)) whose archive_session call this chat's
// own rows show refused twice is listed once under its own section, never under the side list, and never
// asked for again. One row per line of the closure matrix in the plan.
const S = CHILD(100);
const REFUSED = 'The server-side auto mode classifier gave no verdict for mcp__ccd_session_mgmt__archive_session: a hook changed this call\'s input after auto mode reviewed it';
const refuse = (fx, times, opts = {}) => { for (let i = 0; i < times; i += 1) fx.archive(100, { error: true, result: REFUSED, ...opts }); return fx; };
const refusedFx = (t, times, { side = finished(), opts } = {}) => refuse(fixture(t).controller(), times, opts).writeTranscript().net([]).desktop({}, [side]);
const sideList = reason => reason.split('Finished side sessions, not archived')[1]?.split('\n\n')[0] || '';
const refusedList = reason => reason.split('Archive refused by the app')[1]?.split('\n\n')[0] || '';
const ONE_RETRY = /If the app refuses and quotes an input, call it once more with exactly that input \(its `session` label included; never build the label yourself\)\. If it refuses again, leave it: this check lists it once for the owner\./;

const REFUSAL_MATRIX = [
  ['R1 no refusal: S under the side list, whose step has the one-retry text', t => refusedFx(t, 0), fx => {
    const { outcome, output } = fx.run();
    assert.equal(outcome, 'BLOCK');
    assert.match(sideList(output.reason), new RegExp(S));
    assert.match(output.reason, ONE_RETRY);
    assert.doesNotMatch(output.reason, /Archive refused by the app/);
  }],
  ['R2 no refusal, already shown: silent', t => refusedFx(t, 0), fx => {
    fx.run();
    assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null });
  }],
  ['R3 one refusal: S stays under the side list, and the same list again is silent', t => refusedFx(t, 1), fx => {
    const { output } = fx.run();
    assert.match(sideList(output.reason), new RegExp(S));
    assert.equal(refusedList(output.reason), '');
    assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null });
  }],
  ['R4 two refusals: S listed once as refused by the app, not under the side list, with the owner step', t => refusedFx(t, 2), fx => {
    const { outcome, output } = fx.run();
    assert.equal(outcome, 'BLOCK');
    assert.match(output.reason, new RegExp(`Archive refused by the app \\(1\\):\\n- Side 100: session_id ${S}\\nGive the owner, in one plain message, each chat's name and its link \\(the app's get_session tool gives its \`link\`\\) and ask them to archive it themselves in the app\\. Never call archive_session for these again`));
    assert.doesNotMatch(output.reason, /Finished side sessions, not archived/);
    assert.match(output.reason, /stays on it\. An archive the app refused is listed in this stop only and never again\.$/, 'the closing line agrees with the refused step');
  }],
  ['R5 two refusals, already told, a new finding: the stop lists the finding only', t => refusedFx(t, 2), fx => {
    assert.equal(fx.run().outcome, 'BLOCK');
    fx.net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
    const { outcome, output } = fx.run();
    assert.equal(outcome, 'BLOCK');
    assert.match(output.reason, /Findings due \(1\)/);
    assert.doesNotMatch(output.reason, new RegExp(`${S}|Archive refused|Finished side sessions`));
  }],
  ['R6 two refusals, already told: silent, a day on too, and after S drops off the list and comes back', t => refusedFx(t, 2), fx => {
    assert.equal(at(fx, NOW).outcome, 'BLOCK');
    assert.deepEqual(at(fx, NOW + HOUR), { outcome: 'NOTHING_OWED', output: null });
    assert.deepEqual(at(fx, NOW + DAY + HOUR), { outcome: 'NOTHING_OWED', output: null }, 'never a daily stop');
    fx.desktop({}, [finished({ latestUserFrameAt: NOW + 2 * DAY })]);
    assert.equal(at(fx, NOW + 2 * DAY).outcome, 'NOTHING_OWED', 'running for a while: off the list');
    fx.desktop({}, [finished()]);
    assert.deepEqual(at(fx, NOW + 3 * DAY), { outcome: 'NOTHING_OWED', output: null }, 'back on the list: still told');
  }],
  ['R7 two refusals, then an archive that worked: S in no section', t => refusedFx(t, 2, { side: finished({ isArchived: true }) }), fx => {
    assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null });
  }],
  ['R8 two refusals, then the owner archived S by hand: S in no section', t => refusedFx(t, 2, { side: finished({ isArchived: true, lastTurnEdgeAt: NOW }) }), fx => {
    assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null });
  }],
  ['R9 two refusals more than a week ago still count (no window)', t => refusedFx(t, 2, { opts: { hoursAgo: 200 } }), fx => {
    assert.match(refusedList(fx.run().output.reason), new RegExp(S));
  }],
  ['R10 two refusals in rows copied from another chat do not count: S under the side list', t => {
    const fx = refuse(fixture(t), 2).copied(branched).controller();
    return fx.writeTranscript().net([]).desktop({}, [finished()]);
  }, fx => {
    const { output } = fx.run();
    assert.match(sideList(output.reason), new RegExp(S));
    assert.equal(refusedList(output.reason), '');
  }],
  ['R10a the same for a file copy (another sessionId)', t => refuse(fixture(t), 2).copied(fileCopy).controller().writeTranscript().net([]).desktop({}, [finished()]), fx => {
    assert.equal(refusedList(fx.run().output.reason), '');
  }],
  ['R11 any error counts, an owner\'s no included (field-based, never the text)', t => {
    const fx = refuse(fixture(t).controller(), 1);
    fx.archive(100, { error: true, result: 'The user doesn\'t want to proceed with this tool use.' });
    return fx.writeTranscript().net([]).desktop({}, [finished()]);
  }, fx => {
    assert.match(refusedList(fx.run().output.reason), new RegExp(S));
  }],
  ['R11a refusal text on a call that is not an error counts for nothing', t => refusedFx(t, 0), fx => {
    fx.rows = [];
    fx.controller().archive(100, { result: REFUSED }).archive(100, { result: REFUSED }).writeTranscript();
    fx.desktop({}, [finished()]);
    const { output } = fx.run();
    assert.match(sideList(output.reason), new RegExp(S));
  }],
  ['R12 session files in an unknown format: no side or refused section, one note', t => refusedFx(t, 2, { side: { ...finished(), isArchived: undefined, archived: false } }), fx => {
    const { outcome, output } = fx.run();
    assert.equal(outcome, 'NOTE');
    assert.match(output.systemMessage, /not in the format this check knows/);
  }],
  ['R13 refusals of `self` or a malformed id are ignored', t => {
    const fx = fixture(t).controller();
    for (const id of ['self', 'self', 'local_xyz', 'local_xyz']) fx.call({ name: 'mcp__ccd_session_mgmt__archive_session', input: { session_id: id }, error: true, result: REFUSED });
    return fx.writeTranscript().net([]).desktop({}, [finished()]);
  }, fx => {
    const { output } = fx.run();
    assert.match(sideList(output.reason), new RegExp(S));
    assert.equal(refusedList(output.reason), '');
  }],
  ['R14 the host\'s repeat flag: silent before anything is read', t => refusedFx(t, 2), fx => {
    assert.deepEqual(fx.run({ stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: null });
  }],
  ['R15 a gate launch S with no record and two refusals: its record is still owed', t => {
    const fx = refuse(fixture(t).launch(100), 2);
    return fx.writeTranscript().net([]).desktop({}, [finished()]);
  }, fx => {
    const { output } = fx.run();
    assert.match(output.reason, new RegExp(`Gate launches with no gate-session record \\(1\\):\\n- G1 "Gate 100": session_id ${S}`));
    assert.match(refusedList(output.reason), new RegExp(S));
  }],
];

for (const [name, build, expect] of REFUSAL_MATRIX) test(`archive refusals ${name}`, t => expect(build(t)));

// Archive and stop calls one per message, a failed stop retried once, and an archive refused for live work
// first asks the session to stop its background tasks (the close and the side steps both say so).
test('archive refusals: the close and side steps send archive and stop calls alone and clear live work before the retry', t => {
  const ONE_CALL = /Send each archive_session or stop_session call alone in its own message, never batched with other calls; if a stop_session call fails, retry it once before reporting it\./;
  const LIVE_WORK = /If it refuses because the session still has live work, first message that session to stop its background tasks \(CI or test watchers left after its pull request landed\) and reply, then call it once more\. If the app refuses and quotes an input/;
  const close = fixture(t).controller().writeTranscript().desktop().net([{ id: 'dddddddddddd', code: 'CLOSE_DUE', state: 'new', kind: 'g1-1225-a1', changed_at: iso(NOW - HOUR) }]).run().output.reason;
  const closeStep = close.split('Gate sessions due to close')[1];
  assert.match(closeStep, ONE_CALL);
  assert.match(closeStep, LIVE_WORK);
  assert.match(closeStep, /If it refuses again, leave it: give the owner that chat's name and its link/, 'only the second refusal goes to the owner');
  const side = sideList(refusedFx(t, 0).run().output.reason);
  assert.match(side, ONE_CALL);
  assert.match(side, LIVE_WORK);
  assert.match(side, /If it refuses again, leave it: this check lists it once for the owner\./);
});

test('archive refusals: the close step asks for one retry, then the owner, then an acknowledgement', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([{ id: 'dddddddddddd', code: 'CLOSE_DUE', state: 'new', kind: 'g1-1225-a1', changed_at: iso(NOW - HOUR) }]);
  const { reason } = fx.run().output;
  assert.match(reason, /call it once more with exactly that input \(its `session` label included; never build the label yourself\)\. If it refuses again, leave it: give the owner that chat's name and its link \(the app's get_session tool gives its `link`\) with a plain ask to archive it themselves, run node "[^"]*programme\.cjs" ack --finding <id> --next "owner archives it by hand: the app refused archive_session"/);
  // Told keys are hashes only, like the shown keys.
  const told = refusedFx(t, 2);
  told.run();
  const memory = JSON.parse(fs.readFileSync(memoryFile(told), 'utf8'));
  assert.equal(memory.told.length, 1);
  assert.match(memory.told[0], /^[0-9a-f]{16}$/);
  assert.doesNotMatch(JSON.stringify(memory), /local_|Side 100/);
});

// Added row 1: a merge held for the owner's OK is its own line, "merge OK owed", shown at once, while a
// test owed on the same task stays silent until its Toolkit version is installed.
test('M-1 a held merge is named as a merge OK owed; the test owed on the same task waits for its version', t => {
  const merge = { issue: 1602, kind: 'decision', merge: true, pr: 1613, at_head: 'd'.repeat(40), needs: null };
  const fx = owners(ownerFx(t, '3.213.9'), [merge, { issue: 1602, kind: 'uat', pr: 1612, at_head: HEAD, needs: '3.213.11' }]);
  const block = fx.run();
  assert.equal(block.outcome, 'BLOCK');
  assert.match(block.output.reason, /Steps waiting on the owner that can run now \(1\):\n- merge OK owed on #1602 \(PR #1613\)\n/);
  assert.doesNotMatch(block.output.reason, /your test of #1602/);
  assert.equal(fx.run().output.systemMessage, 'Waiting on you: merge OK owed on #1602 (PR #1613).');
  installed(fx, '3.213.11');
  const both = fx.run();
  assert.equal(both.outcome, 'BLOCK', 'the test can run now: a new entry');
  assert.match(both.output.reason, /\(2\):\n- merge OK owed on #1602 \(PR #1613\)\n- your test of #1602 on PR #1612 \(needs Toolkit 3\.213\.11; 3\.213\.11 is installed\)/);
  // The same step as a plain decision (an older writer dropped the field) is another entry.
  owners(fx, [{ ...merge, merge: undefined }]);
  assert.equal(fx.run().outcome, 'BLOCK');
  assert.equal(fx.run().output.systemMessage, 'Waiting on you: a decision on #1602 (PR #1613).');
});

// INT-TK421-1526: the free-lane half of MERGE_WAIT_IDLE is the controller's turn-end check, reading the
// live lanes from this computer's settings file and the lanes in use and the pick from the attention
// cache, while the live landing read finds a merge that waits only for the owner. Red on the parent: the
// sweep counted lanes from a store copy of the settings, and this check named no free lane.
test('O-48 a free lane while a merge waits for the owner names the next task once; full lanes read the stacked finding as start when a lane frees', t => {
  const settings = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-controller-settings.cjs'));
  const quiet = { write: () => true };
  const fx = fixture(t).controller().writeTranscript().desktop();
  fx.deps.repositoryId = 'repo-id-owed';
  const registryOptions = { userHome: fx.home, testOnly: true };
  const lanesCache = (inUse, net = []) => cache.writeCache(fx.repository, { complete: true, ownerSteps: [], agentUats: [], builders: [],
    lanes: { in_use: inUse, picks: [{ issue: 6, pr: 60 }, { issue: 9, pr: null }, { issue: 11, pr: null }], chores: { items: [{ issue: 3, kind: 'returned' }, { issue: 4, kind: 'quiet' }], count: 11 } },
    net: net.map((entry, index) => ({ id: `00000000000${index}`.slice(-12), kind: null, due: null, ...entry })) }, { home: fx.home, now: () => iso(NOW) });
  // A RISKY ready pull request: it waits only for the owner's merge card.
  fx.github.mainContexts = GREEN_RUN;
  fx.github.addPr(60, { head: 'c'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), files: ['repo/scripts/a.cjs'] });
  fx.github.addComment(60, { body: `Toolkit-G2: PASS ${'c'.repeat(40)} tier=RISKY\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association: 'OWNER' });
  lanesCache(2);
  // No settings file on this computer yet: a note, never a guess at the lane count.
  const none = fx.run();
  assert.doesNotMatch(none.output?.reason || '', /Free lanes/);
  assert.match(JSON.stringify(none.output), /no readable controller settings for toolkit-test-fixture\/owed, so free lanes while a merge waits for the owner were not checked \(a controller takeover makes them, moving the evidence store's copy, else from Toolkit's default\)/);
  const made = settings.localSettings({ repositoryId: 'repo-id-owed', repository: fx.repository, registryOptions });
  assert.equal(settings.main(['set', '--file', made.file, '--live-lanes', '3', '--owner-said', 'three lanes'], { stdout: quiet, stderr: quiet, environment: {} }), 0);
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(first.output.reason, /Free lanes while a merge waits for the owner \(1\):\n- 1 of 3 lanes free \(2 in use\) while PR #60 waits only for the owner's merge card: start #9, the next task in the pick order \(held, then paused work first, then the queue; a controller chore is never the pick\), in a free lane; the controller's to-do now, never a lane's: #3 returned gate to act on, #4 quiet gate to confirm, and 9 more\n/);
  assert.match(first.output.reason, /A lane is free while a merge waits for the owner: start the named task's gate this turn \(.*show --queue.*\)/);
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null }, 'the same lane and pick stop once');
  // A task the sweep names to start stacked is left to its finding: the next pick is named instead.
  lanesCache(2, [{ code: 'MERGE_WAIT_IDLE', issue: 9, state: 'new', changed_at: iso(NOW - HOUR) }]);
  assert.match(fx.run().output.reason, /start #11, the next task/);
  // Every lane in use: no free-lane row, and the stacked finding reads start it when a lane frees.
  lanesCache(3, [{ id: 'aaaaaaaaaaaa', code: 'MERGE_WAIT_IDLE', issue: 10, state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  const full = fx.run();
  assert.equal(full.outcome, 'BLOCK');
  assert.doesNotMatch(full.output.reason, /Free lanes/);
  assert.match(full.output.reason, /- MERGE_WAIT_IDLE on #10 \(aaaaaaaaaaaa\), new for 5 h; every lane is in use \(3 of 3\), so start it stacked when a lane frees/);
  // A cache an older Toolkit wrote holds no lanes: a note.
  const file = cache.cacheFile(fx.repository, { home: fx.home });
  const { lanes, lanes_unknown: unknown, lanes_as_of: asOf, ...older } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([lanes.in_use, unknown, asOf], [3, null, iso(NOW)], 'the lanes are written with the owner steps');
  fs.writeFileSync(file, `${JSON.stringify(older)}\n`);
  assert.match(JSON.stringify(fx.run().output), /does not hold the lanes in use \(NOT_RECORDED\)/);
  // A list the writer could not read says why.
  cache.writeCache(fx.repository, { complete: true, net: [], lanes: null, lanesUnknown: 'CHILDREN_UNREADABLE' }, { home: fx.home, now: () => iso(NOW) });
  assert.match(JSON.stringify(fx.run().output), /does not hold the lanes in use \(CHILDREN_UNREADABLE\)/);
  // No merge waits for the owner: nothing is read or said about lanes.
  fx.github.prs.delete(60);
  lanesCache(0);
  assert.doesNotMatch(JSON.stringify(fx.run().output), /lane/);
});

test('O-48b the cache lanes part holds numbers only and is refused whole when malformed', t => {
  assert.deepEqual([...cache.CHORE_KINDS], Object.keys(state.CONTROLLER_CHORES), 'the cache knows every chore kind the reconciler names');
  const fx = fixture(t);
  const deps = { home: fx.home, now: () => iso(NOW) };
  const write = lanes => { cache.writeCache(fx.repository, { complete: true, net: [], lanes }, deps); const read = cache.readCache(fx.repository, deps); return [read.lanes, read.lanes_unknown]; };
  const none = { items: [], count: 0 };
  const good = { in_use: 2, picks: [{ issue: 9, pr: null }, { issue: 6, pr: 60 }], chores: { items: [{ issue: 3, kind: 'merge' }], count: 4 } };
  // A lanes part with no held list or builds (an older writer) reads them as unknown, never as none.
  assert.deepEqual(write(good), [{ ...good, held: null, builds: null }, null]);
  const held = { ...good, held: [3, 9] };
  assert.deepEqual(write(held), [{ ...held, builds: null }, null]);
  assert.deepEqual(write({ ...good, held: null }), [{ ...good, held: null, builds: null }, null]);
  // The held list is issue numbers only, lowest first, each once, at most LANES_HELD_LIMIT.
  for (const bad of [[9, 3], [3, 3], ['3'], [0], 3, Array.from({ length: cache.LANES_HELD_LIMIT + 1 }, (_, i) => i + 1)]) {
    assert.deepEqual(write({ ...good, held: bad }), [null, 'MALFORMED'], JSON.stringify(bad));
  }
  for (const bad of [{ in_use: -1, picks: [], chores: none }, { in_use: 1, picks: [9], chores: none }, { in_use: 1, picks: [{ issue: 9, pr: null }, { issue: 9, pr: null }], chores: none }, { in_use: 1, picks: [{ issue: 9, pr: null, title: 'free text' }].map(({ title, ...entry }) => ({ ...entry, issue: 'x' })), chores: none },
    { in_use: 1, picks: Array.from({ length: cache.LANE_PICKS + 1 }, (_, i) => ({ issue: i + 1, pr: null })), chores: none },
    // The chores hold a known kind per task, never step text, and a count no smaller than the list.
    { in_use: 1, picks: [] }, { in_use: 1, picks: [], chores: { items: [{ issue: 3, kind: 'merge due' }], count: 1 } }, { in_use: 1, picks: [], chores: { items: [{ issue: 3, kind: 'merge' }], count: 0 } },
    { in_use: 1, picks: [], chores: { items: Array.from({ length: cache.CHORES_LIMIT + 1 }, (_, i) => ({ issue: i + 1, kind: 'close' })), count: 20 } }]) {
    assert.deepEqual(write(bad), [null, 'MALFORMED'], JSON.stringify(bad));
  }
});

// INT-TK421-1603, -1604: a lane stays on its task until every row is done. The attention cache lists the
// tasks their lanes hold; while as many are held as this computer has live lanes, a gate launched for a task
// not on that list is a lane-hop, as is a count of held tasks above the live lanes. Red on 6fb81c3: no check
// read the held tasks, so a new task started in a held lane went unflagged.
test('O-48c a gate launched for a new task while every lane holds a task is a lane-hop; a launch on a held task is not', t => {
  const settings = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-controller-settings.cjs'));
  const quiet = { write: () => true };
  const run = ({ held, launchOn, live = 2 }) => {
    const fx = fixture(t).controller();
    if (launchOn) fx.launch(launchOn, { brief: `Assignment: g1-${launchOn}-build (issue #${launchOn}, toolkit-test-fixture/owed)` });
    fx.writeTranscript().desktop();
    fx.deps.repositoryId = 'repo-id-owed';
    const made = settings.localSettings({ repositoryId: 'repo-id-owed', repository: fx.repository, registryOptions: { userHome: fx.home, testOnly: true } });
    assert.equal(settings.main(['set', '--file', made.file, '--live-lanes', String(live), '--owner-said', 'lanes'], { stdout: quiet, stderr: quiet, environment: {} }), 0);
    cache.writeCache(fx.repository, { complete: true, ownerSteps: [], agentUats: [], builders: [], net: [],
      lanes: { in_use: 2, picks: [], chores: { items: [], count: 0 }, ...(held === undefined ? {} : { held }) } }, { home: fx.home, now: () => iso(NOW) });
    return fx.run();
  };
  const hop = run({ held: [3, 5], launchOn: 7 });
  assert.equal(hop.outcome, 'BLOCK');
  assert.match(hop.output.reason, /Lane-hops: a new task started while every lane holds a task \(1\):\n- G1 "Gate 7" started #7 while every lane holds a task with open rows \(2 of 2: #3, #5\)\n/);
  assert.match(hop.output.reason, /A lane stays on its task until every row is done: CI, a review, a merge or the owner never free it, only a prerequisite on another task does\./);
  // A launch on a held task is its lane's own work; a free lane leaves room for a new task.
  assert.doesNotMatch(run({ held: [3, 5], launchOn: 3 }).output?.reason || '', /Lane-hops/);
  assert.doesNotMatch(run({ held: [3], launchOn: 7 }).output?.reason || '', /Lane-hops/);
  // More held tasks than lanes: a lane already left a task with open rows, with no launch this turn.
  assert.match(run({ held: [3, 5, 8] }).output.reason, /- 3 tasks are held for 2 lanes \(#3, #5, #8\): a lane left a task with open rows\n/);
  // A cache an older Toolkit wrote has no held list: a note while a launch needs it, never a guess.
  const older = run({ launchOn: 7 });
  assert.doesNotMatch(older.output?.reason || '', /Lane-hops/);
  assert.match(JSON.stringify(older.output), /does not list the tasks their lanes hold \(an older Toolkit wrote it\), so this turn's gate launches were not checked for lane-hops/);
});

// INT-TK421-1673: there is no lane cap. With the settings saying `uncapped`, any number of held tasks and a
// launch on a new task are no lane-hop, with no note either; a merge waiting for the owner still names the
// next pick for a free lane, as every lane is free. Red on cac1ca1: the settings could not say uncapped
// (the set was refused), so the checks read 9 at most and flagged 12 held tasks.
test('O-48e with no lane cap the lane-hop and lanes-in-use checks stay quiet, and a merge waiting for the owner still names the next pick', t => {
  const settings = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-controller-settings.cjs'));
  const quiet = { write: () => true };
  const held = [3, 5, 8, 11, 13, 17, 19, 23, 29, 31, 37, 41];
  const fx = fixture(t).controller();
  fx.launch(7, { brief: 'Assignment: g1-7-build (issue #7, toolkit-test-fixture/owed)' });
  fx.writeTranscript().desktop();
  fx.deps.repositoryId = 'repo-id-owed';
  const made = settings.localSettings({ repositoryId: 'repo-id-owed', repository: fx.repository, registryOptions: { userHome: fx.home, testOnly: true } });
  assert.equal(settings.main(['set', '--file', made.file, '--live-lanes', 'uncapped', '--owner-said', 'its supposed to be uncapped'], { stdout: quiet, stderr: quiet, environment: {} }), 0);
  const lanesCache = () => cache.writeCache(fx.repository, { complete: true, ownerSteps: [], agentUats: [], builders: [], net: [],
    lanes: { in_use: 12, picks: [{ issue: 6, pr: 60 }, { issue: 9, pr: null }], chores: { items: [], count: 0 }, held } }, { home: fx.home, now: () => iso(NOW) });
  lanesCache();
  const quietRun = fx.run();
  assert.doesNotMatch(JSON.stringify(quietRun.output), /Lane-hops|lane-hop|held for|controller settings/, 'no item and no note');
  // A ready RISKY pull request waits only for the owner's merge card: a free lane is named.
  fx.github.mainContexts = GREEN_RUN;
  fx.github.addPr(60, { head: 'c'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), files: ['repo/scripts/a.cjs'] });
  fx.github.addComment(60, { body: `Toolkit-G2: PASS ${'c'.repeat(40)} tier=RISKY\n${VERDICT_ROUTE}\nLows: 0\nMediums: 0`, association: 'OWNER' });
  const free = fx.run();
  assert.equal(free.outcome, 'BLOCK', JSON.stringify(free));
  assert.match(free.output.reason, /Free lanes while a merge waits for the owner \(1\):\n- no lane cap \(12 in use\) while PR #60 waits only for the owner's merge card: start #9, the next task in the pick order/);
  assert.doesNotMatch(free.output.reason, /Lane-hops|every lane is in use/);
});

// G2 M1 on PR 1823 (round 1): the held list the sweep writes keeps a task whose only blocker is its own PR's
// review, so a G1 started for a new task while both lanes hold one is still a lane-hop. Red on 2145b07: the
// own-PR task left the held list and the launch went unflagged.
test('O-48d a task waiting on its own pull request stays held, so a new task started beside it is a lane-hop', t => {
  const settings = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-controller-settings.cjs'));
  const quiet = { write: () => true };
  const task = (issue, pr, blockers = []) => {
    const outcome = { issue, label: `Task ${issue}`, class: 'COMMITTED', parent: 1, order: issue };
    const doc = { ...state.newChild({ repository: 'example.test/app', outcome }), lifecycle: 'ACTIVE', blockers };
    doc.pr = { ...doc.pr, number: pr, state: 'OPEN', head: 'a'.repeat(40) };
    doc.private = { ...doc.private, done_when: { ticked: 2, total: 8 } };
    assert.deepEqual(state.validateChild(doc), []);
    return { outcome, doc };
  };
  const tasks = [task(3, 30), task(61, 610, ['pr #610: G2 round 1 at aaaaaaa is running'])];
  const held = state.heldTasks({ outcomes: tasks.map(entry => entry.outcome) }, new Map(tasks.map(entry => [entry.outcome.issue, entry.doc])),
    { now: NOW, journals: new Map(), unblocked: new Set(), finished: new Set(), fixOwed: null, owedMerged: new Map(), reviewHeld: new Map() });
  assert.deepEqual(held, [3, 61]);
  const fx = fixture(t).controller();
  fx.launch(7, { brief: 'Assignment: g1-7-build (issue #7, toolkit-test-fixture/owed)' });
  fx.writeTranscript().desktop();
  fx.deps.repositoryId = 'repo-id-owed';
  const made = settings.localSettings({ repositoryId: 'repo-id-owed', repository: fx.repository, registryOptions: { userHome: fx.home, testOnly: true } });
  assert.equal(settings.main(['set', '--file', made.file, '--live-lanes', '2', '--owner-said', 'lanes'], { stdout: quiet, stderr: quiet, environment: {} }), 0);
  cache.writeCache(fx.repository, { complete: true, ownerSteps: [], agentUats: [], builders: [], net: [], lanes: { in_use: 2, picks: [], chores: { items: [], count: 0 }, held } }, { home: fx.home, now: () => iso(NOW) });
  assert.match(fx.run().output.reason, /- G1 "Gate 7" started #7 while every lane holds a task with open rows \(2 of 2: #3, #61\)\n/);
});

// #1467 S4 (INT-TK421-1492, -1525 1A): the 24-hour net. A finding (or gate close) unanswered for 24 hours
// or more stops every turn end until it is answered: acted on, acknowledged with a due time, or disposed.
// One newer than that stops once, then daily, as before. Red on S5's head: the second turn end was silent.
function netStop(t, entries, { liveEntries = entries } = {}) {
  const fx = fixture(t).controller().writeTranscript().desktop();
  fx.net(entries.map(entry => { const { source, head, first_seen, ...kept } = finding(entry); return kept; })).parent(liveEntries);
  return fx;
}

test('S4-1 a finding unanswered for 24 hours or more stops every turn end until answered; a newer one stops once', t => {
  const old = { code: 'CLOSING_COMMENT_MISSING', issue: 12, kind: 'issue', changed_at: iso(NOW - 30 * HOUR) };
  const young = { code: 'TASK_IDLE', changed_at: iso(NOW - 5 * HOUR) };
  const CASES = [
    // [why, cached, live, outcomes of three turn ends in a row]
    ['a catch-all member at 30 h', [old], [old], ['BLOCK', 'BLOCK', 'BLOCK']],
    ['a net member at 30 h', [{ ...young, changed_at: iso(NOW - 30 * HOUR) }], [{ ...young, changed_at: iso(NOW - 30 * HOUR) }], ['BLOCK', 'BLOCK', 'BLOCK']],
    ['a gate close due at 30 h', [{ ...CLOSE, changed_at: iso(NOW - 30 * HOUR) }], [{ ...CLOSE, changed_at: iso(NOW - 30 * HOUR) }], ['BLOCK', 'BLOCK', 'BLOCK']],
    ['a net member at 5 h', [young], [young], ['BLOCK', 'SHOWN', 'SHOWN']],
    ['a catch-all member at 23 h', [{ ...old, changed_at: iso(NOW - 23 * HOUR) }], [{ ...old, changed_at: iso(NOW - 23 * HOUR) }], ['NOTHING_OWED', 'NOTHING_OWED', 'NOTHING_OWED']],
    ['acknowledged an hour ago with a due time ahead', [old], [{ ...old, state: 'acknowledged', changed_at: iso(NOW - HOUR), due: iso(NOW + 5 * HOUR) }], ['NOTHING_OWED', 'NOTHING_OWED', 'NOTHING_OWED']],
    ['acknowledged, its due time passed a day ago', [{ ...old, state: 'acknowledged', due: iso(NOW - 25 * HOUR) }], [{ ...old, state: 'acknowledged', due: iso(NOW - 25 * HOUR) }], ['BLOCK', 'BLOCK', 'BLOCK']],
    // An answered finding stays on the parent, disposed (one the read does not hold at all stays listed, S5 L1).
    ['disposed since', [old], [{ ...old, state: 'disposed' }], ['NOTHING_OWED', 'NOTHING_OWED', 'NOTHING_OWED']],
  ];
  for (const [why, cached, live, outcomes] of CASES) {
    const fx = netStop(t, cached, { liveEntries: live });
    const runs = [fx.run(), fx.run(), fx.run()];
    assert.deepEqual(runs.map(run => run.outcome), outcomes, why);
    // Decided on the live parent, never on a failed re-check's cached copy.
    for (const run of runs) assert.doesNotMatch(run.output?.reason || run.output?.systemMessage || '', /could not read/, why);
    // The host's own repeat flag never stops again in the same turn end: no loop.
    assert.equal(fx.run({ stop_hook_active: true }).outcome, 'ALREADY_BLOCKED', why);
  }
  // The stop says how it repeats.
  assert.match(netStop(t, [old]).run().output.reason, /at every turn end while an entry unanswered for 24 hours or more stays on it/);
});

// A takeover chat starts with no memory of what an earlier chat was shown, so its first turn end stops
// for every unanswered entry (INT-TK421-1492: the takeover turn included).
test('S4-2 a new controller chat stops at its first turn end for a finding an earlier chat was shown', t => {
  const young = { code: 'TASK_IDLE', changed_at: iso(NOW - 5 * HOUR) };
  const fx = netStop(t, [young]);
  assert.deepEqual([fx.run().outcome, fx.run().outcome], ['BLOCK', 'SHOWN']);
  const next = '00000000-0000-4000-8000-0000000000c1';
  const file = path.join(fx.chat, `${next}.jsonl`);
  fs.writeFileSync(file, fx.rows.map(row => JSON.stringify({ ...row, sessionId: next })).join('\n') + '\n');
  const takeover = fx.run({ session_id: next, transcript_path: file });
  assert.equal(takeover.outcome, 'BLOCK', JSON.stringify(takeover));
  assert.match(takeover.output.reason, /Findings due \(1\):\n- TASK_IDLE on #7/);
});

// Grouped by code: 72 missing closing stories on 2 Dec 2026 would have been 72 lines.
test('S4-3 findings group by code: the count, the three oldest refs, and how many more', t => {
  const many = Array.from({ length: 72 }, (_, n) => ({ code: 'CLOSING_COMMENT_MISSING', issue: 100 + n, kind: 'issue', changed_at: iso(NOW - (100 - n) * HOUR) }));
  const one = { code: 'TASK_IDLE', changed_at: iso(NOW - 5 * HOUR) };
  const result = netStop(t, [...many, one]).run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  assert.match(result.output.reason, /Findings due \(73\):\n/);
  assert.match(result.output.reason, /\n- CLOSING_COMMENT_MISSING \(72\): #100, #101, #102 and 69 more, the oldest new for 100 h\n/);
  // A code with one finding keeps its own line, with the id to answer it by.
  assert.match(result.output.reason, /\n- TASK_IDLE on #7 \([0-9a-f]{12}\), new for 5 h\n/);
  assert.doesNotMatch(result.output.reason, /CLOSING_COMMENT_MISSING on #1/);
  // Two or three of a code are one line too, with no "more" (G2 M1 on PR 1731), in the order their oldest come.
  const three = netStop(t, [many[0], one, many[1], many[2]]).run();
  assert.match(three.output.reason, /Findings due \(4\):\n- CLOSING_COMMENT_MISSING \(3\): #100, #101, #102, the oldest new for 100 h\n- TASK_IDLE on #7 /);
});

// G2 M1 on PR 1731: with 153 open findings the stop named 12 lines and then "and 7 more", so six codes,
// CLOSING_COMMENT_MISSING among them, went unnamed. Every code gets one line, with no cap in this section.
// Red on acb6cef: 16 codes with two findings each gave 12 lines and "and 20 more".
test('S4-6 every code in the findings due is named on its own line, however many codes there are', t => {
  const codes = [...state.NET_CODES].filter(code => !state.KIND_CODES.has(code) && !['LAND_DUE', 'TRAIN_BOARD_DUE', 'AGENT_UAT_UNSTARTED'].includes(code)).slice(0, 16);
  const entries = codes.flatMap((code, n) => [0, 1].map(k => ({ code, issue: 200 + 2 * n + k, changed_at: iso(NOW - (60 - n) * HOUR - (1 - k) * 60000) })));
  const result = netStop(t, [...entries, { code: 'CLOSING_COMMENT_MISSING', issue: 12, kind: 'issue', changed_at: iso(NOW - 30 * HOUR) }]).run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  const section = result.output.reason.split('Findings due (33):\n')[1].split('\nAnswer each')[0].split('\n');
  assert.equal(section.length, 17, section.join('\n'));
  codes.forEach((code, n) => assert.equal(section[n], `- ${code} (2): #${200 + 2 * n}, #${201 + 2 * n}, the oldest new for ${60 - n} h`));
  assert.match(section[16], /^- CLOSING_COMMENT_MISSING on #12 \([0-9a-f]{12}\), new for 30 h$/);
  assert.doesNotMatch(result.output.reason, /- and \d+ more/);
});

// Past NET_LIMIT open net findings the cache keeps the most actionable and newest (#1808 row 1), so with
// that many an acknowledged or held one can be missing from it: said in a note, never silently.
test('S4-4 a full net list in the cache is one note', t => {
  const full = Array.from({ length: cache.NET_LIMIT }, (_, n) => ({ code: 'CHILD_ADDED', issue: 1000 + n, changed_at: iso(NOW - 2 * HOUR) }));
  const fx = fixture(t).controller().writeTranscript();
  fx.net(full.map(entry => { const { source, head, first_seen, ...kept } = finding(entry); return kept; }));
  const result = fx.run();
  assert.match(result.output?.systemMessage || '', new RegExp(`the attention cache holds only the ${cache.NET_LIMIT} most actionable open findings \\(work-queue and new ones first, the newest first\\), so the least actionable and oldest may be missing here`), JSON.stringify(result));
  const under = fixture(t).controller().writeTranscript();
  under.net(full.slice(1).map(entry => { const { source, head, first_seen, ...kept } = finding(entry); return kept; }));
  assert.doesNotMatch(under.run().output?.systemMessage || '', /holds only the \d+ most actionable/);
});

// Unblocks seen at the next turn (INT-TK421-1529, #1467 S6): a task freed between sweeps (its prerequisite
// task closed, its pull request merged) is found at the controller's turn end from one live read of just the
// cache's prerequisites, and named first for the next free lane. Red-first: the turn end never read them, so
// the task waited for the next sweep's UNBLOCKED while lanes sat free.
test('S6-1 red-first: a task whose prerequisites cleared since the last sweep stops the controller\'s turn once, from one live read', t => {
  const fx = fixture(t).controller().writeTranscript().desktop();
  fx.waits = [{ issue: 12, on: [{ kind: 'task', number: 30 }, { kind: 'pr', number: 31 }] }, { issue: 13, on: [{ kind: 'task', number: 32 }] }, { issue: 14, on: [{ kind: 'pr', number: 33 }] },
    { issue: 15, on: [{ kind: 'task', number: 34 }] }];
  fx.github.addIssue(30, { state: 'closed' });
  fx.github.addPr(31, { head: 'b'.repeat(40), state: 'MERGED', merged: true });
  fx.github.addIssue(32);
  fx.github.addPr(33, { head: 'c'.repeat(40) });
  fx.net([]);
  let reads = 0;
  const real = fx.github;
  fx.deps.landingTransport = { request: (method, route, body, ...rest) => { if (route === 'graphql' && body?.query?.includes('prerequisiteStates')) reads += 1; return real.request(method, route, body, ...rest); } };
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(first.output.reason, /Tasks whose prerequisites cleared since the last sweep \(read live from GitHub\) \(1\):\n- #12: #30 closed, PR #31 merged\n/);
  assert.match(first.output.reason, /Name each first for the next free lane, ahead of the pick order/);
  assert.doesNotMatch(first.output.reason, /#13|#14|#15:/, 'an open task, an open pull request and a task no read found stay waiting');
  assert.equal(reads, 1, 'one request for every prerequisite');
  assert.equal(fx.run().outcome, 'SHOWN', 'listed again, but it stops the turn once');
});

test('S6-2 the prerequisite read: a failed read is a note, an older cache is a note, and a chat that is not the controller\'s reads nothing', t => {
  const refused = fixture(t).controller().writeTranscript().desktop();
  refused.waits = [{ issue: 12, on: [{ kind: 'task', number: 30 }] }];
  refused.github.addIssue(30, { state: 'closed' });
  refused.github.prerequisitesRefused = true;
  refused.net([]);
  assert.deepEqual([refused.run().outcome, refused.run().outcome], ['NOTHING_OWED', 'NOTHING_OWED'], 'one or two failed reads are no news');
  const note = refused.run();
  assert.equal(note.outcome, 'NOTE', JSON.stringify(note));
  assert.match(note.output.systemMessage, /the live read of the prerequisites tasks wait on did not finish \(GitHub answered HTTP 502\), so tasks freed since the last sweep were not checked/);
  // A cache an older Toolkit wrote holds no waits: said once, never a stop.
  const older = fixture(t).controller().writeTranscript().desktop();
  cache.writeCache(older.repository, { complete: true, net: [], ownerSteps: [], agentUats: [], builders: [] }, { home: older.home, now: () => iso(NOW) });
  const old = older.run();
  assert.equal(old.outcome, 'NOTE', JSON.stringify(old));
  assert.match(old.output.systemMessage, /tasks waiting on a close or a merge were not checked, because an older Toolkit wrote the attention cache/);
  // Not the controller's chat: no read at all.
  const gate = fixture(t).brief('Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nTask 12').writeTranscript().desktop();
  gate.waits = [{ issue: 12, on: [{ kind: 'task', number: 30 }] }];
  gate.github.addIssue(30, { state: 'closed' });
  gate.net([]);
  let reads = 0;
  gate.deps.landingTransport = { request: (...args) => { reads += 1; return gate.github.request(...args); } };
  assert.doesNotMatch(JSON.stringify(gate.run()), /prerequisites cleared/);
  assert.equal(reads, 0);
  // One request holds at most 100 prerequisites; the rest wait for the sweep, with a note.
  const many = fixture(t).controller().writeTranscript().desktop();
  many.waits = Array.from({ length: 101 }, (_, i) => ({ issue: 1000 + i, on: [{ kind: 'pr', number: 2000 + i }] }));
  many.net([]);
  let asked = '';
  many.deps.landingTransport = { request: (method, route, body, ...rest) => { if (body?.query?.includes('prerequisiteStates')) asked = body.query; return many.github.request(method, route, body, ...rest); } };
  const capped = many.run();
  assert.match(capped.output?.systemMessage || '', /only 100 of the 101 prerequisites tasks wait on were read live/, JSON.stringify(capped));
  assert.equal((asked.match(/: pullRequest\(/g) || []).length, 100);
});

// G2 L3 on PR 1733: the unblock read had its own 8-second gh deadline beside the parent re-check's, so a
// turn end could spend 24 s of the hook's 30 s timeout on live reads. They now share one deadline per turn
// end, and the total stays well inside the timeout. Red on 54af00c: no shared transport, no pinned total.
test('S6-3 red-first: the unblock read and the parent re-check share one gh deadline, and the live reads stay under the hook timeout', () => {
  // The module's two gh seams, recorded: no gh is run.
  const made = [];
  const gh = { resolveExecutable: () => 'gh', GitHubTransport: class { constructor(options) { made.push(options); } } };
  const deps = {};
  const first = hook.recheckTransport(gh, deps);
  assert.equal(hook.recheckTransport(gh, deps), first, 'one transport, so one deadline, for both reads in a turn end');
  assert.equal(made.length, 1);
  assert.notEqual(hook.recheckTransport(gh, {}), first, 'the next turn end starts its own deadline');
  const given = { request: () => null };
  assert.equal(hook.recheckTransport(gh, { landingTransport: given }), given, 'a given transport is used as it is');
  // Every deadline a turn end starts, in total, leaves the hook at least 10 s of its timeout for the rest.
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'hooks', 'hooks.json'), 'utf8')).hooks;
  const entry = hooks.Stop.flatMap(group => group.hooks).find(item => item.command.includes('toolkit-owed-check-hook.cjs'));
  const total = Object.values(hook.LIVE_READ_DEADLINES_MS).reduce((sum, ms) => sum + ms, 0);
  assert.deepEqual(Object.keys(hook.LIVE_READ_DEADLINES_MS).sort(), ['landing', 'recheck']);
  assert.ok(total + 10000 <= entry.timeout * 1000, `${total} ms of live reads against a ${entry.timeout} s timeout`);
});

// #1467 row "An acknowledgement cannot hide a finding for days": #1390's READY_TO_CLOSE waited three days
// behind acks on an owner UAT nobody asked for. An ack whose next step is the owner's (ack --owner) is
// listed once, for that turn's Needs-you list; a fresh ack of it is listed again. Red on a2a541a: silent.
test('S4-7 an acknowledged finding whose next step is the owner\'s stops once for the Needs-you list, and the stop asks for a check of the evidence first', t => {
  const acked = { id: 'abcabcabcabc', code: 'READY_TO_CLOSE', issue: 1390, state: 'acknowledged', changed_at: iso(NOW - HOUR), due: iso(NOW + 20 * HOUR) };
  const fx = fixture(t).controller().writeTranscript().desktop();
  fx.net([{ ...acked, owner_next: 'the owner runs the UAT on the installed build' }]);
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(first.output.reason, /Acknowledged findings whose next step is the owner's \(1\):\n- READY_TO_CLOSE on #1390: the owner runs the UAT on the installed build \(finding abcabcabcabc\)\n/);
  assert.match(first.output.reason, /Before naming an owner test \(UAT\), check whether evidence you can read settles it/);
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null }, 'once');
  // A fresh ack the next day is a new entry.
  fx.net([{ ...acked, changed_at: iso(NOW - 0.5 * HOUR), owner_next: 'the owner runs the UAT on the installed build' }]);
  assert.equal(fx.run().outcome, 'BLOCK');
  // The controller's own step is not listed; nor is an owner ack past its due time (it is a finding due again).
  const own = fixture(t).controller().writeTranscript().desktop();
  own.net([acked]);
  assert.equal(own.run().outcome, 'NOTHING_OWED');
  const late = fixture(t).controller().writeTranscript().desktop();
  late.net([{ ...acked, due: iso(NOW - HOUR), owner_next: 'the owner runs the UAT' }]);
  assert.doesNotMatch(late.run().output?.reason || '', /whose next step is the owner's/);
});

// G2 H1 on PR 1731: a day-old LAND_DUE (or TRAIN_BOARD_DUE) that the live landing read restates, and a
// day-old AGENT_UAT_UNSTARTED that the cache's agent-UAT list restates, stopped once per head and then
// never again: the restating item carried no every-turn flag. Red on acb6cef: BLOCK, SHOWN, SHOWN.
test('S4-5 a landing or agent-UAT item restating a finding unanswered for 24 hours or more stops every turn end; a newer or answered one stops once', t => {
  const head = 'a'.repeat(40);
  const land = hours => ({ code: 'LAND_DUE', issue: 2, changed_at: iso(NOW - hours * HOUR) });
  const uat = hours => ({ code: 'AGENT_UAT_UNSTARTED', issue: 34, changed_at: iso(NOW - hours * HOUR) });
  const CASES = [
    // [why, cached, live parent, the ready pull request or the owed agent UAT, three turn ends]
    ['a LAND_DUE new for 30 h, read live as ready', [land(30)], [land(30)], 'landing', ['BLOCK', 'BLOCK', 'BLOCK']],
    ['a LAND_DUE new for 5 h', [land(5)], [land(5)], 'landing', ['BLOCK', 'SHOWN', 'SHOWN']],
    ['a LAND_DUE new for 30 h, acknowledged an hour ago with a due time ahead', [land(30)], [{ ...land(30), state: 'acknowledged', changed_at: iso(NOW - HOUR), due: iso(NOW + 5 * HOUR) }], 'landing', ['BLOCK', 'SHOWN', 'SHOWN']],
    ['an AGENT_UAT_UNSTARTED new for 30 h, restated by the cached list', [uat(30)], [uat(30)], 'agentuat', ['BLOCK', 'BLOCK', 'BLOCK']],
    ['an AGENT_UAT_UNSTARTED new for 5 h', [uat(5)], [uat(5)], 'agentuat', ['BLOCK', 'SHOWN', 'SHOWN']],
  ];
  for (const [why, cached, live, kind, outcomes] of CASES) {
    const fx = fixture(t).controller().writeTranscript().desktop();
    if (kind === 'agentuat') fx.agentUats = [{ issue: 34, at_head: 'c'.repeat(40), pr: 22 }];
    // This computer's settings and the lanes in use are readable (every lane busy), so the free-lane check
    // for a merge waiting on the owner adds nothing unread here, nor does the free build slot check (the
    // builds are written, none with no PR yet).
    fx.deps.liveLanes = () => 5;
    fx.lanes = { in_use: 5, picks: [], chores: { items: [], count: 0 }, builds: [] };
    fx.net(cached.map(entry => { const { source, head: at, first_seen, ...kept } = finding(entry); return kept; })).parent(live);
    if (kind === 'landing') { fx.github.mainContexts = GREEN_RUN; ready(fx, 2, head); }
    const runs = [fx.run(), fx.run(), fx.run()];
    assert.deepEqual(runs.map(run => run.outcome), outcomes, why);
    // Listed once, by the restating item, never twice.
    assert.doesNotMatch(runs[0].output.reason, /Findings due/, why);
    assert.match(runs[0].output.reason, kind === 'landing' ? /- LAND_DUE on PR #2: / : /- #34 at ccccccc \(PR #22\)/, why);
    for (const run of runs) assert.doesNotMatch(run.output?.reason || run.output?.systemMessage || '', /could not read/, why);
    assert.equal(fx.run({ stop_hook_active: true }).outcome, 'ALREADY_BLOCKED', why);
  }
});

// G2 M1 on PR 1726: a quiet turn (a "Linked sessions now" wake answered with ".", a background-task wake
// that only read CI) right after a working turn that sent no message hid that working turn: 33 of 88 such
// pairs in 40 real side transcripts. Every turn since the controller last acted on the session counts.
test('S1-6 a quiet turn never hides an earlier working turn the controller has not acted on', t => {
  const WORKED = { from: 'message', calls: [PUSH, SAVE], endedAt: SIDE_ENDED - 30 * 60 * 1000, tag: 'w' };
  const after = from => [...turnRows(WORKED), ...turnRows({ from, calls: from === 'task' ? [READ_CI] : [], tag: 'q' })];
  const CASES = [
    // [why, rows, then (the controller's acts), listed]
    ['a working turn, then a "Linked sessions now" wake answered with "."', after('wake'), fx => fx, true],
    ['a working turn, then a task wake that only read CI', after('task'), fx => fx, true],
    ['the same, with a message sent to it after the working turn', after('task'), fx => fx.send({ to: CHILD(100) }, { hoursAgo: 2.2 }), false],
    ['the same, with a record naming it after the working turn', after('wake'), fx => fx.shell(`node programme.cjs gate-session --issue 9 --assignment g1-9 --host claude-code --host-session ${CHILD(100)} --session ctl --controller`, { hoursAgo: 2.2 }), false],
    ['a message sent to it before the working turn began only', after('wake'), fx => fx.send({ to: CHILD(100) }, { hoursAgo: 2.8 }), true],
    // G2 M1 on PR 1736: a message sent while the working turn ran came before its result, so it is still listed.
    ['a message sent to it while the working turn ran', after('wake'), fx => fx.send({ to: CHILD(100) }, { hoursAgo: 2.6 }), true],
    ['two quiet turns after one already acted on', [...turnRows({ ...WORKED, endedAt: SIDE_ENDED - 60 * 60 * 1000 }), ...turnRows({ from: 'wake', endedAt: SIDE_ENDED - 20 * 60 * 1000, tag: 'q1' }), ...turnRows({ from: 'task', calls: [READ_CI], tag: 'q2' })], fx => fx.send({ to: CHILD(100) }, { hoursAgo: 2.9 }), false],
  ];
  // G2 L3 on PR 1726 round 2: the item names the working turn's end, not the quiet last turn's, so the
  // controller reads that turn and not only the last reply.
  const named = `its turn that did work ended at ${iso(WORKED.endedAt - 1000).slice(0, 16)}Z (later turns did none)`;
  for (const [why, rows, then, listed] of CASES) {
    const result = sideResult(t, { rows, then, covered: false });
    assert.equal(listsResult(result), listed, `${why}: ${JSON.stringify(result)}`);
    assert.doesNotMatch(JSON.stringify(result.output || {}), /could not be read from/, why);
    if (listed) assert.ok(result.output.reason.includes(named), `${why}: names the working turn's end`);
  }
  // A last turn that did the work keeps the plain line.
  const plain = sideResult(t, { rows: turnRows({ from: 'message', calls: [PUSH] }), covered: false });
  assert.match(plain.output.reason, /: session_id local_00000000-0000-4000-9000-000000000100, its turn ended at \d{4}-\d\d-\d\dT\d\d:\d\dZ\n/);
});

// #1467 row 9: in the controller's chat of 1-3 Dec 2026, a session's reply to the controller's message
// was listed as a new result although it only answered that message. A turn that a message from this chat
// started and that wrote nothing only answers it. A message, record or archive counts as acting on a
// working turn only once that turn ended: a message queued behind a turn came before its result (G2 M1 on
// PR 1736; red on 42a5f77, where a queued message hid the working turn). Shapes: an earlier turn already
// acted on, a working turn (a CI wake that pushed and reported), then the session's reply turn.
test('S7-1 a reply that only answers this chat is no result, and a message queued behind a working turn never hides it', t => {
  const EARLIER = turnRows({ from: 'brief', calls: [PUSH], endedAt: SIDE_ENDED - 3 * HOUR, tag: 'e' });
  const WORK_END = SIDE_ENDED - 40 * 60 * 1000;
  const WORK = turnRows({ from: 'task', calls: [READ_CI, PUSH, SEND], endedAt: WORK_END, tag: 'w' });
  const reply = (calls, from = SELF) => turnRows({ from: 'message', calls, tag: 'r' }).map((row, index) => index === 0 ? { ...row, origin: { ...row.origin, from } } : row);
  const QUEUED = '{"success":true,"message":"Message queued for session (delivery: queued; message_id: m1)"}';
  const DELIVERED = '{"success":true,"message":"Message delivered to session (delivery: delivered; message_id: m2)"}';
  const ack = fx => fx.send({ to: CHILD(100) }, { hoursAgo: 4.9, result: DELIVERED });
  // The working turn ran from 2 h 50 min to 2 h 40 min ago; the reply turn ended 2 h ago.
  const queued = fx => ack(fx).send({ to: CHILD(100) }, { hoursAgo: 2.75, result: QUEUED });
  const CASES = [
    // [why, reply turn, then (the controller's acts), listed, line]
    ['a message queued behind the working turn, then a reply that only read', reply([READ_CI]), queued, true, `its turn that did work ended at ${iso(WORK_END - 1000).slice(0, 16)}Z (later turns did none)`],
    ['a message queued behind the working turn, then a reply with no tool call', reply([]), queued, true, `its turn that did work ended at ${iso(WORK_END - 1000).slice(0, 16)}Z (later turns did none)`],
    ['a message delivered after the working turn, then a reply that only read', reply([READ_CI]), fx => ack(fx).send({ to: CHILD(100) }, { hoursAgo: 2.6, result: DELIVERED }), false],
    ['a message queued behind the working turn, then a reply that pushed', reply([READ_CI, PUSH]), queued, true, 'its turn ended at'],
    ['a message sent before the working turn began only', reply([READ_CI]), fx => ack(fx).send({ to: CHILD(100) }, { hoursAgo: 2.9, result: DELIVERED }), true, `its turn that did work ended at ${iso(WORK_END - 1000).slice(0, 16)}Z (later turns did none)`],
    ['a reply turn another session\'s message started', reply([READ_CI], CHILD(7)), queued, true, 'its turn ended at'],
    ['a record naming it made mid-turn, no message', reply([READ_CI]), fx => ack(fx).shell(`node programme.cjs gate-session --issue 9 --assignment g1-9 --host claude-code --host-session ${CHILD(100)} --session ctl --controller`, { hoursAgo: 2.75 }), true, `its turn that did work ended at ${iso(WORK_END - 1000).slice(0, 16)}Z (later turns did none)`],
  ];
  for (const [why, last, then, listed, line] of CASES) {
    const result = sideResult(t, { rows: [...EARLIER, ...WORK, ...last], then, covered: false });
    assert.equal(listsResult(result), listed, `${why}: ${JSON.stringify(result)}`);
    assert.doesNotMatch(JSON.stringify(result.output || {}), /could not be read from/, why);
    if (listed) assert.ok(result.output.reason.includes(line), `${why}: ${result.output.reason}`);
  }
  // A working turn that saved to the evidence store instead of pushing: the same (G2 M1 probe G2S7-b).
  const saved = turnRows({ from: 'task', calls: [READ_CI, SAVE, SEND], endedAt: WORK_END, tag: 'w' });
  assert.equal(listsResult(sideResult(t, { rows: [...EARLIER, ...saved, ...reply([READ_CI])], then: queued, covered: false })), true, 'a store save before a queued message is listed');
  // The session's own message from the working turn is listed too: a message queued to it before that
  // message arrived says nothing about whether this chat read it (2 of the 10 catches on 2-3 Dec).
  const peer = fx => { fx.rows.push({ type: 'user', isMeta: true, uuid: 'peer-w', sessionId: SESSION, timestamp: iso(NOW - 2.7 * HOUR), origin: { kind: 'peer', from: CHILD(100), name: 'Side' }, message: { role: 'user', content: 'x' } }); return fx; };
  const message = sideResult(t, { rows: [...EARLIER, ...WORK, ...reply([READ_CI])], then: fx => peer(queued(fx)), covered: false });
  assert.match(message.output?.reason || '', /Session messages not acted on \(1\)/, JSON.stringify(message));
  assert.match(message.output.reason, /Session results not acted on \(1\)/);
});

// #1467 (seen 4 Dec 2026, 00:20-01:05Z): parked reviewers and builders edited local drafts, started a CI
// watch and ended "waiting on CI"; each such turn was listed as a result, about ten stops in 45 minutes.
// A turn that leaves its own background wait running and has no new head, verdict, report or question
// (no push, store or GitHub write, message or question) only waits: its result comes at a later turn.
// Red on 1436c1b: the local edit made every one of them a result.
test('red-first (#1467): a waiting-only turn is not a result; one with a new head, report or question is', t => {
  const EDIT = { name: 'Edit', input: { file_path: 'report.md', old_string: 'a', new_string: 'b' } };
  const WATCH = { name: 'Bash', input: { command: 'gh pr checks 9 --watch --interval 60 > ci.log', run_in_background: true } };
  const MONITOR = { name: 'Monitor', input: { command: 'until grep -q done ci.log; do sleep 30; done', description: 'CI' } };
  const ASK = { name: 'mcp__ccd_turn__wrap_up', input: { recap: 'x', ask: 'Which fix first?', actions: [{ label: 'A' }] } };
  const CASES = [
    // [why, side turn, listed]
    ['a CI wake that edited a draft and started a CI watch', { from: 'task', calls: [READ_CI, EDIT, WATCH] }, false],
    ['a CI wake that edited a draft and started a monitor', { from: 'task', calls: [EDIT, MONITOR] }, false],
    ['a resumed turn that edited a draft and started a monitor', { from: 'brief', calls: [EDIT, MONITOR] }, false],
    ['a waiting turn that pushed a new head', { from: 'task', calls: [EDIT, PUSH, WATCH] }, true],
    ['a waiting turn that sent a report', { from: 'task', calls: [EDIT, SEND, WATCH] }, true],
    ['a waiting turn that saved its report', { from: 'task', calls: [EDIT, SAVE, MONITOR] }, true],
    ['a waiting turn that asked a question', { from: 'task', calls: [EDIT, WATCH, ASK] }, true],
    ['a turn that edited with no wait left running (its reply is its report)', { from: 'task', calls: [EDIT] }, true],
  ];
  for (const [why, turn, listed] of CASES) {
    const result = sideResult(t, { rows: sideRows(turn) });
    assert.equal(listsResult(result), listed, `${why}: ${JSON.stringify(result)}`);
  }
  // A wait whose result came back within the same turn is no longer running: the turn's reply is its report.
  // Claude Code records a background result that lands mid-turn as a `queued_command` attachment whose
  // prompt holds the notification (G2 M1 on PR 1750: every such row in a real transcript has this shape).
  // Red before that fix: the turn was dropped as only waiting.
  const landed = id => ({ type: 'attachment', sessionId: SIDE_CLI, timestamp: iso(SIDE_ENDED - 2000),
    attachment: { type: 'queued_command', commandMode: 'task-notification', origin: { kind: 'task-notification', producer: 'session-task' },
      prompt: `<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>\n</task-notification>` } });
  for (const [id, listed] of [['side_1', true], ['other', false]]) {
    const rows = sideRows({ from: 'task', calls: [EDIT, WATCH] });
    const last = rows.pop();
    rows.push(landed(id), last);
    assert.equal(listsResult(sideResult(t, { rows })), listed, `a ${id === 'side_1' ? 'wait that ended' : 'different task that ended'} in the turn`);
  }
});

// G2 of PR 1842, L6: the start scan reads a start whose background opens with a pasted session-context tag the
// way the started session would (the launcher's brief, `opening: false`), never as a host's opening.
test('the start scan reads a background that opens with a pasted context tag as the started session does', t => {
  const route = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-gate-route.cjs'));
  const registry = route.loadRegistry();
  const brief = 'Gate: G2\nRoute: owner-claude opus opus-5.5/xhigh\nAssignment: 1265-g2-pr1480\n\nReview PR 1480.';
  const sessionGate = background => route.evaluate({ input: {}, environment: {}, registry,
    transcript: { brief: `<system-reminder>\nnone\n</system-reminder>\n\nBackground (from the session that started this one):\n${background}\n\nTask:\n${brief}\n`, model: null, effort: null } }).gate;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owed-check-l6-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, background] of [
    ['an unclosed nonce context', '<session-context nonce="Ab12Cd34Ef56">\nnotes'],
    ['an unclosed bare context', '<session-context>\nnotes'],
    ['a closed context holding G1 lines', '<session-context nonce="Ab12Cd34Ef56">\nGate: G1\nRoute: owner-claude BUILDER opus-5.5/high\n</session-context nonce="Ab12Cd34Ef56">\nThe builder thread opened like that.'],
  ]) {
    const file = path.join(dir, `${SESSION}.jsonl`);
    const at = iso(NOW - 60000);
    const rows = [
      { type: 'assistant', sessionId: SESSION, timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'mcp__ccd_session__start_session', input: { initiation: 'user_asked', title: 'G2 PR 1480', background, prompt: brief } }] } },
      { type: 'user', sessionId: SESSION, timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: `Started session "G2 PR 1480" (session_id: ${CHILD(1)}, name: g2-x). It runs on its own.` }] } },
    ];
    fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    const want = sessionGate(background);
    assert.deepEqual(hook.scanTranscript(file, SESSION, NOW).launches.map(launch => launch.gate), want ? [want] : [], name);
  }
});

// ---- #1467 R2: records, waiting starts and wording ----------------------------------------------------

// What `programme.cjs assign` and `reopen` now leave on this computer (#1467 R2, rows 4 and 15): the
// assignment's gate record with no host, at the time of the assignment.
const assigned = (fx, assignment, minutesAgo, { issue = 9 } = {}) => {
  assert.equal(cache.writeGateSession(fx.repository, { issue, assignment, host: null }, { home: fx.home, now: () => iso(NOW - minutesAgo * 60000) }), true);
  return fx;
};
const UNLAUNCHED = /Gate assignments with no launch recorded \(1\):\n- #9 assignment g1-9-a1: assigned 31 min ago, no launch recorded here: start, record or close it\n/;

// Red on main: assign kept no record here, so a planned launch the controller never tried was listed
// nowhere (row 15's "planned launches it never tried").
test('red-first (#1467 R2, row 15): an assignment with no host 30 minutes on and no launch here is listed once as having no launch recorded', t => {
  const fx = assigned(fixture(t).controller().writeTranscript().desktop().net([]), 'g1-9-a1', 31);
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(first.output.reason, UNLAUNCHED);
  assert.match(first.output.reason, /Start each gate now in its lane with its brief, or stop a live one: node "[^"]*programme\.cjs" interrupt --issue <n> --reason <why>\. If its session already runs \(an earlier chat may have launched it\), record it: node "[^"]*programme\.cjs" gate-session --issue <n> --assignment <id> --host <host> \[--host-session <id>\]\. If the assignment already ended \(accepted, replaced or interrupted from another computer\), close it here: node "[^"]*programme\.cjs" gate-session --issue <n> --assignment <id> --closed\./);
  assert.doesNotMatch(first.output.reason, /never launched/, 'G2 PR 1877 L1: after a takeover an earlier chat may have launched it unrecorded');
  assert.equal(fx.run().outcome, 'SHOWN', 'it stops the turn once');
  // Under 30 minutes: not yet.
  assert.deepEqual(assigned(fixture(t).controller().writeTranscript().desktop().net([]), 'g1-9-a1', 29).run(), { outcome: 'NOTHING_OWED', output: null });
  // Launched from this chat (its brief names the assignment): its launch record is owed instead.
  const here = assigned(fixture(t).controller().launch(1, { brief: 'Assignment: g1-9-a1' }).writeTranscript().desktop().net([]), 'g1-9-a1', 31).run();
  assert.match(here.output.reason, new RegExp(`Gate launches with no gate-session record \\(1\\):\\n- G1 "Gate 1": session_id ${CHILD(1)}\\n`));
  assert.doesNotMatch(here.output.reason, /no launch recorded/);
  // Waiting for the owner's next message: it starts then, so it is not owed as having no launch.
  const waits = refuseStart(fixture(t).controller(), 'G1 a1', { prompt: 'Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nAssignment: g1-9-a1\nBuild it.' });
  assert.deepEqual(assigned(waits.writeTranscript().desktop().net([]), 'g1-9-a1', 31).run(), nextLine('Starts on your next message: G1 a1'));
});

test('#1467 R2 guard: a launched, recorded, closed or older record is never listed as having no launch recorded', t => {
  const at = { now: () => iso(NOW - 31 * 60000) };
  const rows = [
    // assign, launch, gate-session --host: the record has its host and session (red on main: passes already).
    ['launched and recorded', fx => fx.launch(1, { brief: 'Assignment: g1-9-a1' }), { issue: 9, assignment: 'g1-9-a1', host: 'claude-code', session: CHILD(1) }],
    ['recorded with a host that gives no session id', fx => fx, { issue: 9, assignment: 'g1-9-a1', host: 'codex' }],
    ['interrupted before its launch, or closed here by gate-session --closed (G2 PR 1877 L1)', fx => fx, { issue: 9, assignment: 'g1-9-a1', host: null, closed: true }],
    ['a record an older Toolkit wrote (no host field)', fx => fx, { issue: 9, assignment: 'g1-9-a1' }],
  ];
  for (const [name, build, record] of rows) {
    const fx = build(fixture(t).controller()).writeTranscript().desktop().net([]);
    assert.equal(cache.writeGateSession(fx.repository, record, { home: fx.home, ...at }), true, name);
    // A launch in this chat adds a lane-hop note (no lanes in this cache), never a stop.
    const result = fx.run();
    assert.notEqual(result.outcome, 'BLOCK', `${name}: ${JSON.stringify(result)}`);
    assert.doesNotMatch(said(result), /no launch recorded|gate-session record/, name);
  }
});

// Row 39 (PR 1815 G2 L2): a turn end right after a Stop-hook block returned before anything was read, so a
// stopped turn told the owner nothing about the starts waiting for their next message. Red on main: null.
test('red-first (#1467 R2, row 39): a turn end right after a stop shows the owner only the waiting-starts line', t => {
  const due = [{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }];
  const fx = refuseStart(fixture(t).controller(), 'A').writeTranscript().desktop().net(due);
  assert.deepEqual(fx.run({ stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: { systemMessage: `Starts on your next message: A` } });
  // Nothing waiting, a chat the owner did not start, and a gate session: silent, as before.
  assert.deepEqual(fixture(t).controller().writeTranscript().desktop().net(due).run({ stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: null });
  const side = refuseStart(fixture(t).controller(), 'A').writeTranscript().desktop({ spawnedFrom: { sessionId: CHILD(99) } }).net(due);
  assert.deepEqual(side.run({ stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: null });
  const gate = refuseStart(fixture(t).brief('Gate: G2\nRoute: owner-claude BUILDER opus-5.5/high\nReview it.').controller(), 'A').writeTranscript().desktop().net(due);
  assert.deepEqual(gate.run({ stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: null });
  // A start the app shows began after the refusal clears it here too.
  const begun = refuseStart(fixture(t).controller(), 'B', { hoursAgo: 2 }).writeTranscript()
    .desktop({}, [{ isArchived: false, createdAt: NOW - HOUR, spawnedFrom: { sessionId: SELF, title: 'B' }, title: 'B' }]).net(due);
  assert.deepEqual(begun.run({ stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: null });
});

// Row 49 (PR 1823 G2 round 2 L6): a task whose wait was its own pull request never left its lane, so the
// step says it continues in its own lane; "the next free lane" is only for a task freed by another task.
// Red on main: every freed task was named for the next free lane.
test('red-first (#1467 R2, row 49): a task freed by its own pull request merging continues in its own lane', t => {
  const freed = waits => {
    const fx = fixture(t).controller().writeTranscript().desktop();
    fx.waits = waits;
    fx.github.addIssue(30, { state: 'closed' });
    fx.github.addPr(31, { head: 'b'.repeat(40), state: 'MERGED', merged: true });
    fx.github.addPr(32, { head: 'c'.repeat(40), state: 'MERGED', merged: true });
    fx.net([]);
    return fx.run().output.reason;
  };
  const own = freed([{ issue: 12, on: [{ kind: 'pr', number: 31, own: true }] }]);
  assert.match(own, /\(read live from GitHub\) \(1\):\n- #12: PR #31 merged \(its own pull request: it continues in its own lane\)\n/);
  assert.match(own, /Each waited only on its own pull request, so it never left its lane: it continues in its own lane\. Remove its met blockers \(node "[^"]*programme\.cjs" update --issue <n> --patch <file>\), then resume its gate there\./);
  assert.doesNotMatch(own, /next free lane/);
  const both = freed([{ issue: 12, on: [{ kind: 'pr', number: 31, own: true }] }, { issue: 13, on: [{ kind: 'task', number: 30 }] }]);
  assert.match(both, /\(2\):\n- #12: PR #31 merged \(its own pull request: it continues in its own lane\)\n- #13: #30 closed\n/);
  assert.match(both, /Name each other one first for the next free lane, ahead of the pick order/);
  assert.match(both, /The one marked as its own pull request waited only on that, so it never left its lane: it continues in its own lane once its met blockers are removed\./);
  // G2 PR 1877 L2: two such tasks beside another are counted, never "One".
  const two = freed([{ issue: 12, on: [{ kind: 'pr', number: 31, own: true }] }, { issue: 14, on: [{ kind: 'pr', number: 32, own: true }] }, { issue: 13, on: [{ kind: 'task', number: 30 }] }]);
  assert.match(two, /The 2 marked as their own pull request waited only on that, so they never left their lanes: each continues in its own lane once its met blockers are removed\./);
  assert.doesNotMatch(two, /The one marked/);
  // Another task's pull request, or a mix of its own and another wait: the next free lane, as before.
  const mixed = freed([{ issue: 12, on: [{ kind: 'pr', number: 31, own: true }, { kind: 'task', number: 30 }] }]);
  assert.match(mixed, /- #12: PR #31 merged, #30 closed\n/);
  assert.match(mixed, /Name each first for the next free lane, ahead of the pick order/);
  assert.doesNotMatch(mixed, /own lane/);
});

// #1808 row 8: the ready line. A G1 or G0 this chat started whose newest working turn requests its next
// gate in a toolkit-return block is listed under "Ready for the next gate", saying whether that gate is
// parked or not started, and never also as a generic session result. On 7-8 Dec 2026 six builders returned
// READY_FOR_G2 beside six reviews parked with no go-ahead, and each showed only as a generic result.
const HOLD = 'FIRST TURN: reply only READY, then stop. The controller sends the go-ahead.';
// The next gate's launch for a task and pull request (the builder for task 10 + n has PR 20 + n): held at
// its first turn unless told otherwise; `pr: null` names no pull request, `assignment` and `extra` brief
// lines override.
const nextGate = (fx, m, issue, { held = true, hoursAgo = 5, gate = 'G2', pr = issue + 10, assignment, extra = '' } = {}) =>
  fx.launch(m, { gate, hoursAgo, brief: `${held ? `${HOLD}\n` : ''}Assignment: ${assignment ?? `${gate.toLowerCase()}-${issue}-${pr === null ? 'a1' : `pr${pr}`}`}${extra ? `\n${extra}` : ''}` });
// One controller chat: each builder ({ n, issue, gate, assignment, text, rows, doc }) launched 5 h ago,
// then `then(fx)`; a builder with `rows: null` has no transcript.
function readyCase(t, { builders, then = fx => fx }) {
  const fx = fixture(t).controller();
  for (const b of builders) fx.launch(b.n, { gate: b.gate || 'G1', hoursAgo: 5, brief: `Assignment: ${b.assignment ?? `${(b.gate || 'G1').toLowerCase()}-${b.issue}-a1`}` });
  then(fx).writeTranscript().net([]);
  fx.desktop({}, builders.map(b => builderDoc(b.n, b.doc)));
  for (const b of builders) {
    if (b.rows !== null) writeSide(fx, b.rows ?? readyTurn({ n: b.n, text: b.text ?? returnText() }), { cli: builderCli(b.n) });
  }
  return fx.run();
}
const readyOf = result => sectionOf(result, 'Ready for the next gate');
const resultsOf = result => sectionOf(result, 'Session results not acted on');
const one = (t, options) => readyCase(t, { builders: [{ n: 1, issue: 11, ...options.builder }], then: options.then });
const PARKED = `- PR #21 (#11) is ready for review at ccccccc; its review Gate 51 (session_id ${CHILD(51)}) is parked with no go-ahead`;
const NOT_STARTED = '- PR #21 (#11) is ready for review at ccccccc; its review has not started';

test('red-first R1 (#1808 row 8): six READY_FOR_G2 builders beside six parked reviews give six parked lines and no generic results', t => {
  const builders = [1, 2, 3, 4, 5, 6].map(n => ({ n, issue: 10 + n }));
  const result = readyCase(t, { builders, then: fx => { for (const b of builders) nextGate(fx, 50 + b.n, b.issue); return fx; } });
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  const ready = readyOf(result);
  // Red before row 8: no ready section, and the six turns as six generic results.
  assert.ok(ready.startsWith('Ready for the next gate (6):\n'), `${ready}\n${resultsOf(result)}`);
  for (const b of builders) {
    assert.ok(ready.includes(`- PR #${20 + b.n} (#${b.issue}) is ready for review at ccccccc; its review Gate ${50 + b.n} (session_id ${CHILD(50 + b.n)}) is parked with no go-ahead\n`), ready);
  }
  // With every line parked the step is the go-ahead alone (PR 2079 G2 M1); a line not started adds the start.
  assert.ok(ready.endsWith('Send each parked session its go-ahead this turn.'), ready);
  assert.equal(resultsOf(result), '', 'a ready turn is never also a generic result');
});

test('R2-R4 (#1808 row 8): parked, started after the ready turn, started before it, another task, a message, an archive', t => {
  const CASES = [
    // [why, then, ready lines]
    ['R2 its review is parked with no go-ahead', fx => nextGate(fx, 51, 11), [PARKED]],
    ['R3 the parked review got its go-ahead after the ready turn', fx => nextGate(fx, 51, 11).send({ to: CHILD(51) }, { hoursAgo: 1 }), []],
    ['R3 a review started after the ready turn', fx => nextGate(fx, 51, 11, { held: false, hoursAgo: 1 }), []],
    ['R4 a review started before the ready turn ended covers an older head', fx => nextGate(fx, 51, 11, { held: false, hoursAgo: 3 }), [NOT_STARTED]],
    ['R4 a go-ahead sent before the ready turn ended covers an older head', fx => nextGate(fx, 51, 11).send({ to: CHILD(51) }, { hoursAgo: 3 }), [NOT_STARTED]],
    ['R1 no review at all', fx => fx, [NOT_STARTED]],
    ['a review parked for another task', fx => nextGate(fx, 51, 12), [NOT_STARTED]],
    ['a build (G1) parked for the task is no review', fx => nextGate(fx, 51, 11, { gate: 'G1' }), [NOT_STARTED]],
    ['a message to the builder after its ready turn does not clear it', fx => nextGate(fx, 51, 11).send({ to: CHILD(1) }, { hoursAgo: 1 }), [PARKED]],
    ['the builder archived here', fx => nextGate(fx, 51, 11).archive(1, { hoursAgo: 1 }), []],
  ];
  for (const [why, then, lines] of CASES) {
    const result = one(t, { then });
    const ready = readyOf(result);
    assert.equal(ready.split('\n').filter(line => line.startsWith('- ')).join('\n'), lines.join('\n'), `${why}\n${ready}`);
    assert.equal(resultsOf(result), '', `${why}: never also a generic result`);
  }
  // The builder's PR comes from its desktop file: with none, the task alone; with an archived builder file, nothing.
  assert.ok(readyOf(one(t, { builder: { doc: { pr: null } } })).includes('- #11 is ready for review at ccccccc; its review has not started\n'));
  assert.equal(readyOf(one(t, { builder: { doc: { isArchived: true } } })), '');
  // ACCEPT from a G1 reads as ready for review too.
  assert.ok(readyOf(one(t, { builder: { text: returnText({ verdict: 'ACCEPT' }) } })).includes(`${NOT_STARTED}\n`));
});

test('R5 (#1808 row 8): a G0 whose plan is ready names its build as not started, parked or nothing', t => {
  const g0 = (text, then) => readyCase(t, { builders: [{ n: 1, issue: 11, gate: 'G0', text, doc: { pr: null } }], then });
  const plan = returnText({ id: 'g0-r1', verdict: 'PLAN_READY', head: null });
  assert.ok(readyOf(g0(plan)).includes('- #11\'s plan is ready (g0-r1); its build has not started\n'));
  assert.ok(readyOf(g0(plan, fx => nextGate(fx, 51, 11, { gate: 'G1' }))).includes(`- #11's plan is ready (g0-r1); its build Gate 51 (session_id ${CHILD(51)}) is parked with no go-ahead\n`));
  const started = g0(plan, fx => nextGate(fx, 51, 11, { gate: 'G1', held: false, hoursAgo: 1 }));
  assert.deepEqual([readyOf(started), resultsOf(started)], ['', '']);
  assert.ok(readyOf(g0(returnText({ id: 'g0-r1', verdict: 'ACCEPT', head: null }))).includes('- #11\'s plan is ready (g0-r1); its build has not started\n'), 'ACCEPT from a G0');
  // A G0 asking for a review, and a G2 returning READY_FOR_G2, are no ready turn: the generic result stays.
  for (const [why, builder] of [['a G0 requesting READY_FOR_G2', { gate: 'G0', text: returnText() }], ['a G2 requesting READY_FOR_G2', { gate: 'G2', text: returnText() }]]) {
    const result = readyCase(t, { builders: [{ n: 1, issue: 11, ...builder }] });
    assert.equal(readyOf(result), '', why);
    assert.ok(resultsOf(result).includes(`- Side 100: session_id ${CHILD(1)}, its turn ended at`), `${why}: ${resultsOf(result)}`);
  }
});

test('R6, R7, R10, R11 (#1808 row 8): no block, a block read default-deny as not ready, an unreadable transcript or no task keep the generic result', t => {
  const GENERIC = `- Side 100: session_id ${CHILD(1)}, its turn ended at`;
  const CASES = [
    ['R6 a working turn with no block', { text: 'Pushed the fix.' }],
    ['R7 an unknown key in the block', { text: returnText({ lines: ['owner: me'] }) }],
    ['R7 an unknown verdict', { text: returnText({ verdict: 'READY' }) }],
    ['R7 WAITING_OWNER is no ready turn', { text: returnText({ verdict: 'WAITING_OWNER' }) }],
    ['R7 a short SHA', { text: returnText({ head: 'ccccccc' }) }],
    ['R7 no head from a G1', { text: returnText({ head: null }) }],
    ['R7 an unclosed block', { text: returnText().replace(/```$/, '') }],
    ['R10 no transcript', { rows: null }],
    ['R10 a transcript that is not JSON lines', { rows: 'not json\n{\n' }],
    ['R11 an Assignment line naming no task', { assignment: 'the review board' }],
  ];
  for (const [why, builder] of CASES) {
    const result = readyCase(t, { builders: [{ n: 1, issue: 11, ...builder }], then: fx => nextGate(fx, 51, 11) });
    assert.equal(readyOf(result), '', why);
    assert.ok(resultsOf(result).includes(GENERIC), `${why}: ${resultsOf(result)}`);
    // An unreadable transcript also says so (never silently dropped).
    assert.equal(/could not be read from its own transcript/.test(result.output.reason), why.startsWith('R10'), why);
  }
});

test('R8, R9 (#1808 row 8): a consumed return clears the line; a later working turn with no block is a generic result; a later quiet turn keeps it', t => {
  const consume = (id, hoursAgo) => fx => nextGate(fx, 51, 11).shell(`node programme.cjs return --issue 11 --consume ${id} --session ctl --controller`, { hoursAgo });
  const consumed = one(t, { then: consume('g1-r1', 1) });
  assert.deepEqual([readyOf(consumed), resultsOf(consumed)], ['', ''], 'R8 consumed here after the ready turn');
  assert.ok(readyOf(one(t, { then: consume('g1-r9', 1) })).includes(`${PARKED}\n`), 'another return consumed');
  assert.ok(readyOf(one(t, { then: consume('g1-r10', 1) })).includes(`${PARKED}\n`), 'a longer id that starts with this one');
  const joined = one(t, { then: fx => nextGate(fx, 51, 11).shell('node programme.cjs return --issue 11 --consume=g1-r1 --session ctl --controller', { hoursAgo: 1 }) });
  assert.equal(readyOf(joined), '', 'the --consume=<id> form');
  assert.ok(readyOf(one(t, { then: consume('g1-r1', 3) })).includes(`${PARKED}\n`), 'consumed before this ready turn ended');
  // R9: a later working turn (a background wake that pushed) with no block.
  const cli = builderCli(1);
  const later = [...readyTurn({ n: 1, text: returnText(), endedAt: NOW - 4 * HOUR }), ...turnRows({ from: 'task', calls: [PUSH], cli, endedAt: READY_ENDED, tag: 'later' })];
  const worked = one(t, { builder: { rows: later }, then: fx => nextGate(fx, 51, 11) });
  assert.equal(readyOf(worked), '', 'R9');
  assert.ok(resultsOf(worked).includes(`- Side 100: session_id ${CHILD(1)}, its turn ended at`), resultsOf(worked));
  // M1 (PR 1974 G2): the same block repeated in a quiet reply after the review got its go-ahead is not
  // ready again; the return counts from the first turn that carried it. Red before: "has not started".
  const repeat = [...readyTurn({ n: 1, text: returnText(), endedAt: NOW - 4 * HOUR }), ...turnRows({ from: 'message', cli, endedAt: READY_ENDED, tag: 'again' })];
  repeat.at(-1).message.content[0].text = returnText();
  const goAhead = fx => nextGate(fx, 51, 11).send({ to: CHILD(51) }, { hoursAgo: 3 });
  const repeated = one(t, { builder: { rows: repeat }, then: goAhead });
  assert.deepEqual([readyOf(repeated), resultsOf(repeated)], ['', ''], `M1 a repeated block after the go-ahead\n${readyOf(repeated)}`);
  // Controls: the repeat with the review still parked stays parked; a repeat that names a new head is a new return.
  assert.ok(readyOf(one(t, { builder: { rows: repeat }, then: fx => nextGate(fx, 51, 11) })).includes(`${PARKED}\n`), 'M1 control: still parked');
  const newHead = [...readyTurn({ n: 1, text: returnText(), endedAt: NOW - 4 * HOUR }), ...turnRows({ from: 'message', cli, endedAt: READY_ENDED, tag: 'new' })];
  newHead.at(-1).message.content[0].text = returnText({ head: 'd'.repeat(40) });
  assert.ok(readyOf(one(t, { builder: { rows: newHead }, then: goAhead })).includes('- PR #21 (#11) is ready for review at ddddddd; its review has not started\n'), 'M1 control: a new head');
  // A later quiet turn (an acknowledgement with no tool call) leaves the ready turn the newest that worked.
  const quiet = [...readyTurn({ n: 1, text: returnText(), endedAt: NOW - 4 * HOUR }), ...turnRows({ from: 'message', cli, endedAt: READY_ENDED, tag: 'ack' })];
  assert.ok(readyOf(one(t, { builder: { rows: quiet }, then: fx => nextGate(fx, 51, 11) })).includes(`${PARKED}\n`));
  // The same ready line does not stop the next turn end again; a new head does.
  const fx = fixture(t).controller();
  fx.launch(1, { hoursAgo: 5, brief: 'Assignment: g1-11-a1' });
  nextGate(fx, 51, 11).writeTranscript().net([]);
  fx.desktop({}, [builderDoc(1)]);
  writeSide(fx, readyTurn({ n: 1, text: returnText() }), { cli });
  assert.equal(fx.run().outcome, 'BLOCK');
  assert.equal(fx.run().outcome, 'SHOWN');
  writeSide(fx, readyTurn({ n: 1, text: returnText({ head: 'd'.repeat(40) }) }), { cli });
  assert.equal(fx.run().outcome, 'BLOCK');
});

test('M2 (PR 1974 G2): parallel builders on one task are matched to their own pull request\'s review', t => {
  const builders = [{ n: 1, issue: 11 }, { n: 2, issue: 11 }];
  const lines = then => readyOf(readyCase(t, { builders, then })).split('\n').filter(line => line.startsWith('- ')).join('\n');
  const PARKED_22 = `- PR #22 (#11) is ready for review at ccccccc; its review Gate 52 (session_id ${CHILD(52)}) is parked with no go-ahead`;
  const STARTED_22 = '- PR #22 (#11) is ready for review at ccccccc; its review has not started';
  // Red before: PR #21's review start cleared PR #22's line too, and PR #22's turn was listed nowhere.
  assert.equal(lines(fx => nextGate(fx, 51, 11, { held: false, hoursAgo: 1, pr: 21 })), STARTED_22, 'PR #21\'s review started');
  assert.equal(lines(fx => nextGate(nextGate(fx, 51, 11, { pr: 21 }), 52, 11, { pr: 22 })), [PARKED, PARKED_22].join('\n'), 'both parked, each its own');
  assert.equal(lines(fx => nextGate(nextGate(fx, 51, 11, { pr: 21 }), 52, 11, { pr: 22 }).send({ to: CHILD(51) }, { hoursAgo: 1 })), PARKED_22, 'PR #21\'s review got its go-ahead');
  // The pull request from a link in the brief when the Assignment id names none.
  const linked = { pr: null, extra: 'PR: https://github.com/toolkit-test-fixture/owed/pull/22' };
  assert.equal(lines(fx => nextGate(fx, 52, 11, { ...linked, held: false, hoursAgo: 1 })), NOT_STARTED, 'PR #22\'s review by its link');
  // A review naming no pull request is matched to neither builder that has one: both stay listed.
  assert.equal(lines(fx => nextGate(fx, 51, 11, { pr: null, held: false, hoursAgo: 1 })), [NOT_STARTED, STARTED_22].join('\n'), 'a review naming no pull request');
});

// M3 (PR 1974 G2, #1808 row 35): a review whose brief names its pull request only in plain text matched no
// builder, so the ready line said "its review has not started" while that review ran or sat parked. The
// brief below is the real 8 Dec 2026 one (g2-1808-s6, the controller's start_session prompt for PR 1891);
// its route's model comes from VERDICT_ROUTE, so the file copies no new model id.
const S6_BRIEF = [
  'Gate: G2',
  `Route: owner-claude opus ${VERDICT_ROUTE.split(' ')[2]}`,
  'Assignment: g2-1808-s6 (issue weijunswj/ai-agent-toolkit#1808, PR 1891, round 1, full review)',
  '',
  'Wait for the controller\'s go-ahead message before starting (your effort is being raised to xhigh first).',
  '',
  'Full G2 review of PR 1891 at head f0906689268d60cf93039b26e126367685d07c6b ("Store and show why a frozen-page hold is held"). Read `AGENTS.md`, the gate rules (`repo/contracts/agent-rules/gate-rules.md`, G2), #1808\'s page, its trace (`programme.cjs trace 1808`), the slice\'s plan in the evidence store and the builder\'s report. Check the tier with `repo/scripts/toolkit-risk-tier.cjs`, CI green on the exact head, red-first tests that fail on main for the right reason, and the PR body against the full diff. Under owner decision INT-TK421-1643 on #421, Lows become rows on #1808 by default; fail only for real defects in new code, Mediums or Highs.',
  '',
  'Do not run the real Claude or Codex CLI. Do not merge or edit the PR. Post the verdict on the PR, store the report, write the #1808 handover, and end with a toolkit-return block (return_id g2-1808-s6, verdict_requested PASS|FAIL, at_head).',
].join('\n');
test('red-first M3 (PR 1974 G2): a review whose brief names its pull request only in plain text is matched to its builder', t => {
  // The builder of PR 1891 on #1808, ready at its head 2 hours ago; the review launched with the real brief.
  const s6 = (then, { doc = { pr: 1891 } } = {}) => readyOf(readyCase(t, { builders: [{ n: 1, issue: 1808, doc }], then })).split('\n').filter(line => line.startsWith('- ')).join('\n');
  const review = (fx, { held = false, hoursAgo = 1, brief = S6_BRIEF } = {}) => fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo,
    input: { initiation: 'user_asked', title: 'G2 #1808 S6: review PR 1891 frozen-page hold reason', name: 'g2-1808-s6', prompt: held ? `${brief}\n${HOLD}` : brief },
    result: `Started session "G2 #1808 S6: review PR 1891 frozen-page hold reason" (session_id: ${CHILD(51)}, name: g2-1808-s6). It runs on its own.` });
  const NOT_STARTED_1891 = '- PR #1891 (#1808) is ready for review at ccccccc; its review has not started';
  // Red before: the review started after the ready turn matched nothing, so the line said "has not started".
  assert.equal(s6(fx => review(fx)), '', 'the review started after the ready turn');
  assert.equal(s6(fx => review(fx, { held: true, hoursAgo: 5 })),
    `- PR #1891 (#1808) is ready for review at ccccccc; its review G2 #1808 S6: review PR 1891 frozen-page hold reason (session_id ${CHILD(51)}) is parked with no go-ahead`, 'parked with no go-ahead');
  // Controls: a review started before the ready turn covers an older head, and a review whose Assignment line
  // names another pull request in plain text is not this one's.
  assert.equal(s6(fx => review(fx, { hoursAgo: 3 })), NOT_STARTED_1891, 'started before the ready turn');
  assert.equal(s6(fx => review(fx, { brief: S6_BRIEF.replaceAll('PR 1891', 'PR 1892') })), NOT_STARTED_1891, 'another pull request in plain text');
  const lineNamesNone = S6_BRIEF.replace('#1808, PR 1891, round 1', '#1808, round 1');
  // PR 2079 G2 M2: a mention only in the brief's text is not read, so a review whose Assignment line names none
  // matches no builder that has a pull request.
  assert.equal(s6(fx => review(fx, { brief: lineNamesNone })), NOT_STARTED_1891, 'the brief\'s text when the Assignment line names none');
  // The Assignment line wins over a passing mention elsewhere in the brief, and a pr<N> id over both.
  assert.equal(s6(fx => review(fx, { brief: `${S6_BRIEF}\nAfter it, PR 1892 waits.` })), '', 'a passing mention of another pull request');
  assert.equal(s6(fx => review(fx, { brief: S6_BRIEF.replace('g2-1808-s6 (', 'g2-1808-pr1892 (') })), NOT_STARTED_1891, 'the pr<N> id names another');
  // The id is the line's first word: a pr<N> id with text after it names its pull request (red before: none).
  assert.equal(s6(fx => review(fx, { brief: S6_BRIEF.replace('g2-1808-s6 (', 'g2-1808-pr1891 (').replace('#1808, PR 1891,', '#1808, after PR 1892,') })), '', 'a pr<N> id with text after it');
  // Words in the Assignment line that only look like a mention name nothing: an id part, a word ending in pr,
  // a longer number.
  for (const text of ['g2-1808-xpr 1891', 'npr 1891', 'PR 18910']) {
    assert.equal(s6(fx => review(fx, { brief: S6_BRIEF.replace('#1808, PR 1891,', `#1808, ${text},`) })), NOT_STARTED_1891, text);
  }
});

test('R7 (#1808 row 8): hidden and look-alike characters in the block never read as ready', t => {
  const zw = String.fromCodePoint(0x200b);
  const look = [
    { id: 'zero-width-verdict', family: 'invisible', text: returnText({ verdict: `READY_FOR_G2${zw}` }) },
    { id: 'cyrillic-verdict', family: 'invisible', text: returnText({ verdict: `R${String.fromCodePoint(0x0415)}ADY_FOR_G2` }) },
    { id: 'zero-width-head', family: 'invisible', text: returnText({ head: `${READY_HEAD.slice(0, 20)}${zw}${READY_HEAD.slice(20)}` }) },
    { id: 'fullwidth-head', family: 'invisible', text: returnText({ head: `${READY_HEAD.slice(0, 39)}${String.fromCodePoint(0xff43)}` }) },
    { id: 'nbsp-verdict', family: 'invisible', text: returnText({ verdict: `READY_FOR_G2${String.fromCodePoint(0xa0)}` }) },
  ];
  // Allowed: a trailing no-break space is white space the block reader trims from every value (as the
  // checkpoint hook reads it), so the value read is exactly READY_FOR_G2.
  hostile.expectDefaultDeny(assert, text => readyOf(one(t, { builder: { text } })) !== '', look, { allow: ['nbsp-verdict'] });
});

// #1467 row 108 (owner, 11 Dec 2026, INT-TK1467-2): a turn-end reply is only ".", only a **Needs you:**
// list, or a direct answer to the owner. Seen 11 Dec: status lines followed by a lone "." line.
test('row 108: a reply that adds a lone "." to other text stops the turn once; a lone ".", a Needs you list and an answer pass', t => {
  const fx = fixture(t).controller().writeTranscript().net([]).desktop();
  const run = (message, extra = {}) => fx.run({ last_assistant_message: message, ...extra });
  const added = run('PR 2061 merged; every lane is busy.\n\n.');
  assert.equal(added.outcome, 'DOT_ADDED');
  assert.equal(added.output.decision, 'block');
  assert.match(added.output.reason, /^Toolkit owed check: your last reply put a lone "\." line after other text\./);
  assert.match(added.output.reason, /reply with only "\." \(or only the \*\*Needs you:\*\* list\), without restating the rest/);
  // The host's repeat flag: the reply after the stop is never stopped again.
  assert.deepEqual(run('Done.\n.', { stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: null });
  for (const [why, message] of [
    ['a lone "."', '.'],
    ['a lone "." with spaces', '  .  \n'],
    ['the task auto-merge notice after the "."', '.\n\nPR 2061 landed under task auto-merge: the lane rule now counts held tasks; undo with a revert PR.'],
    ['a Needs you list', '**Needs you:**\n1. **Merge PR 2061:** tap Merge on the card.'],
    ['an answer to the owner', 'Yes: lanes have had no cap since 7 Dec, so the sixth lane was fine.'],
    ['a "." inside fenced code', 'The pattern:\n```\n.\n```'],
    ['a sentence ending in "."', 'Nothing is owed.'],
    ['no reply text', undefined],
  ]) assert.equal(run(message).outcome, 'NOTHING_OWED', why);
  // Every line break the host renders as one: a line break before the "." is still other text before it.
  for (const { id, text } of hostile.variants('Status line.\n.')) {
    const lines = ['crlf', 'cr', 'bom', 'tabs'].includes(id);
    assert.equal(run(text).outcome, lines ? 'DOT_ADDED' : 'NOTHING_OWED', id);
  }
  // A chat that never acted as the controller is never stopped for it.
  const plain = fixture(t).brief('Fix the typo.').writeTranscript();
  assert.equal(plain.run({ last_assistant_message: 'Fixed.\n.' }).outcome, 'NOT_CONTROLLER');
  // With owed work too, the one stop names both.
  const both = fixture(t).controller().writeTranscript().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]).desktop();
  const stop = both.run({ last_assistant_message: 'Status.\n.' });
  assert.equal(stop.outcome, 'BLOCK');
  assert.match(stop.output.reason, /Findings due \(1\)/);
  assert.match(stop.output.reason, /your last reply put a lone "\." line after other text/);
});
