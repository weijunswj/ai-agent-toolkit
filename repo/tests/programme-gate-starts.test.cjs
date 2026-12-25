'use strict';

// A gate start records its own session (#2366 row 4, INT-TK421-1765): on 18 Dec 2026 each of six starts needed a
// `programme.cjs gate-session` written by hand, and the turn-end check stopped the controller until all were done.
// Every test drives the real launch hook, the real programme commands on a fake GitHub (support/lane-world.cjs) and,
// for the turn end, the real owed check (support/owed-check-fixture.cjs). The background write is caught as the
// command the hook would start and then run through programme.cjs itself; one test starts the real process.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const hook = require('../scripts/toolkit-claude-gate-launch-hook.cjs');
const route = require('../scripts/toolkit-gate-route.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { LaneWorld, REPOSITORY } = require('./support/lane-world.cjs');
const owed = require('./support/owed-check-fixture.cjs');
// Loaded where a test needs it, so the rest of this file also runs on a Toolkit without it.
const gateStarts = () => require('../../skills/github-program-reconciler/scripts/programme-gate-starts.cjs');

const registry = route.loadRegistry();
const BUILDER = registry.profiles['owner-claude'].routes.BUILDER;
const TOOL = 'mcp__ccd_session__start_session';
const chat = n => `local_00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const CONTROLLER = chat(900);
const OTHER_CHAT = chat(901);
const GOVERNED = () => ({ state: 'ENABLED', programme_records_bind: true });

const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-starts-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// A checkout the hook reads as governed, naming `repository`.
function checkout(repository) {
  const root = tmp();
  fs.mkdirSync(path.join(root, '.git'));
  fs.mkdirSync(path.join(root, '.github'));
  fs.writeFileSync(path.join(root, '.github', 'toolkit-programme.json'), JSON.stringify({ repository }));
  return root;
}
const said = (title, session) => `Started session "${title}" (session_id: ${session}, name: gate). It runs on its own.`;
const contextOf = output => output?.hookSpecificOutput?.additionalContext || '';
// The folder one repository's start notes are kept in, beside its cache file.
const notesFolder = (repository, deps) => cache.cacheFile(repository, deps).replace(/\.json$/, '.starts');

// One controller chat on one computer: the programme on a fake GitHub, and the launch hook beside it.
class Starts {
  constructor() {
    this.world = new LaneWorld({ tasks: [5, 6, 7] });
    // The desktop app's data folder, on every platform, empty until a test writes a chat's file.
    this.appData = tmp();
    this.world.localAppData = this.appData;
    this.world.environment = this.environment(CONTROLLER);
    this.root = checkout(REPOSITORY);
    this.spawned = [];
  }

  environment(self) { return { CLAUDE_CODE_HOST_SESSION_ID: self, APPDATA: this.appData, LOCALAPPDATA: this.appData, XDG_CONFIG_HOME: this.appData, HOME: this.appData, USERPROFILE: this.appData }; }
  // A chat's file as the desktop app keeps it.
  appFile(session, text) {
    const folder = path.join(this.appData, 'Claude-Data', 'claude_fx', 'claude-code-sessions', 'a', 'b');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${session}.json`), text);
  }
  archive(session) { this.appFile(session, JSON.stringify({ sessionId: session, isArchived: true })); }
  // Cuts off every note of one kind.
  spoil(kind) {
    const folder = notesFolder(REPOSITORY, { attentionDir: this.world.attentionDir });
    for (const name of fs.existsSync(folder) ? fs.readdirSync(folder) : []) if (name.includes(`.${kind}.`)) fs.writeFileSync(path.join(folder, name), '{"schema":');
  }

  // The launch hook's own files and clock. `pid` is the background write's process: this test's own unless one is named.
  hookDeps(pid = process.pid) { return { attentionDir: this.world.attentionDir, localAppData: this.appData, now: () => this.world.now(), spawn: args => { this.spawned.push(args); return pid; } }; }
  // A start the app took (or, with `refused`, did not), as the hook gets it: the agent's note.
  start(assignment, session, { by = CONTROLLER, title = `G1 ${assignment}`, prompt = 'Build it.', response = said(title, session), refused = false, input = {}, call = {}, pid, governance = GOVERNED } = {}) {
    const event = { tool_name: TOOL, cwd: this.root, session_id: '00000000-0000-4000-8000-0000000000aa', effort: { level: 'high' },
      tool_input: { initiation: 'user_asked', title, model: `claude-${BUILDER.model.replace(/\./g, '-')}`, effort: BUILDER.reasoning, background: 'b'.repeat(90),
        prompt: `Gate: G1\nRoute: owner-claude BUILDER ${BUILDER.model}/${BUILDER.reasoning}\nAssignment: ${assignment}\n\n${prompt}`, ...call }, ...input };
    const options = { environment: this.environment(by), registry, governanceState: governance, starts: this.hookDeps(pid) };
    if (refused) return contextOf(hook.postToolUseFailure({ ...event, error: 'Start sessions only on the user\'s own words to you here; this turn runs an automated event.' }, options));
    return contextOf(hook.postToolUse({ ...event, tool_response: [{ type: 'text', text: response }] }, options));
  }
  // Runs what the hook started in the background, as that process would.
  settle() {
    const run = this.spawned.splice(0);
    for (const args of run) { this.world.github.clock += 60000; cli.main(args, { ...this.world.deps(), repoRoot: undefined }); }
    return run.length;
  }
  // One assign, by the chat `by`: what it says of the session.
  assign(issue, assignment, { by = CONTROLLER, command = null } = {}) {
    this.world.environment = this.environment(by);
    const { result, error } = command ? this.world.run(command, '--reason', 'again') : this.world.start(issue, 'G1', assignment);
    this.world.environment = this.environment(CONTROLLER);
    assert.equal(error, null, error?.message);
    return result.gate_session;
  }
  // The record of an assignment as the task holds it: its session, or null, and undefined for no entry at all.
  session(issue, assignment) { return this.entry(issue, assignment)?.session; }
  entry(issue, assignment) { return (this.world.child(issue).private.gate_sessions || []).find(item => item.assignment === assignment); }
  revision(issue) { return this.world.child(issue).revision; }
}
const BY_HAND = (issue, assignment, session) => `gate-session --issue ${issue} --assignment ${assignment} --host claude-code --host-session ${session}`;

test('the start came first: the assign records its session in the one write it makes anyway', () => {
  const fx = new Starts();
  const plain = fx.revision(6);
  fx.world.gate(6, 'G1', 'g1-6-a');
  const cost = fx.revision(6) - plain;

  const note = fx.start('g1-5-a', chat(1));
  assert.equal(fx.entry(5, 'g1-5-a'), undefined, 'a start alone writes nothing');
  assert.equal(fx.spawned.length, 0);
  const before = fx.revision(5);
  fx.world.gate(5, 'G1', 'g1-5-a');
  assert.equal(fx.session(5, 'g1-5-a'), chat(1));
  assert.equal(fx.entry(5, 'g1-5-a').host, 'claude-code');
  assert.equal(fx.revision(5) - before, cost, 'no write more than an assign with no start');
  assert.match(note, /that assign records this session too, so no gate-session is needed/);
  // This computer's own record holds it, so the turn-end check has nothing to list; the command by hand changes nothing.
  const kept = cache.readGateSessions(REPOSITORY, { attentionDir: fx.world.attentionDir }).find(item => item.assignment === 'g1-5-a');
  assert.deepEqual([kept.host, kept.sessions], ['claude-code', [cache.gateSessionHash(chat(1))]]);
  const settled = fx.revision(5);
  assert.equal(fx.world.ok(BY_HAND(5, 'g1-5-a', chat(1))).outcome, 'NOOP');
  assert.equal(fx.revision(5), settled);
});

test('the assign came first: the start writes the record itself, in the background, once', () => {
  const fx = new Starts();
  fx.world.gate(5, 'G1', 'g1-5-a');
  assert.equal(fx.session(5, 'g1-5-a'), null);
  const before = fx.revision(5);
  const note = fx.start('g1-5-a', chat(1));
  assert.equal(fx.spawned.length, 1, note);
  assert.match(note, /Its session is being recorded in the background/);
  assert.doesNotMatch(note, /has not run yet, run it now/, 'the assign ran already');
  assert.equal(fx.session(5, 'g1-5-a'), null, 'the hook itself never waits for the write');
  fx.settle();
  assert.equal(fx.session(5, 'g1-5-a'), chat(1));
  assert.equal(fx.revision(5) - before, 1);
  // The same order again starts nothing.
  fx.start('g1-5-a', chat(1));
  assert.equal(fx.spawned.length, 0);
});

test('a refused start records nothing, and the one that goes through later is recorded, whichever side the assign fell', () => {
  const fx = new Starts();
  fx.start('g1-5-a', chat(1), { refused: true });
  fx.world.gate(5, 'G1', 'g1-5-a');
  assert.equal(fx.session(5, 'g1-5-a'), null, 'nothing started, so nothing is recorded');
  assert.equal(fx.spawned.length, 0);
  fx.start('g1-5-a', chat(2));
  fx.settle();
  assert.equal(fx.session(5, 'g1-5-a'), chat(2));
  // Refused, started at the owner's next message, then assigned.
  fx.start('g1-6-a', chat(3), { refused: true });
  fx.start('g1-6-a', chat(4));
  fx.world.gate(6, 'G1', 'g1-6-a');
  assert.equal(fx.session(6, 'g1-6-a'), chat(4));
  assert.equal(fx.spawned.length, 0);
});

test('a parked start is recorded when its assign comes hours later', () => {
  const fx = new Starts();
  fx.start('g1-5-a', chat(1), { prompt: 'First turn: reply only READY, then stop. The controller sends the go-ahead.' });
  fx.world.github.clock += 30 * 3600000;
  fx.world.gate(5, 'G1', 'g1-5-a');
  assert.equal(fx.session(5, 'g1-5-a'), chat(1));
});

test('a second assignment given by message: the assign that names its chat records it, in one write', () => {
  const fx = new Starts();
  fx.start('g1-21', chat(1));
  fx.world.built(5, 21);
  assert.equal(fx.session(5, 'g1-21'), chat(1));
  fx.world.reviewed(5, 21, 'FAIL');
  // The same builder chat gets the fix round by message: there is no start, so the assign is told which chat has it.
  const before = fx.revision(5);
  fx.world.ok(`assign --issue 5 --role G1 --assignment g1-21-r2 --for-pr 21 --supersede --host claude-code --host-session ${chat(1)}`, '--reason', 'fix round');
  assert.equal(fx.session(5, 'g1-21-r2'), chat(1));
  assert.equal(fx.revision(5) - before, 1);
  assert.equal(fx.session(5, 'g1-21'), chat(1), 'its first round keeps its own record');
  assert.equal(fx.spawned.length, 0);
});

test('starts beside each other: each assignment gets its own session', () => {
  const fx = new Starts();
  fx.start('g1-5-a', chat(1));
  fx.start('g1-6-a', chat(2));
  fx.world.gate(6, 'G1', 'g1-6-a');
  fx.world.gate(5, 'G1', 'g1-5-a');
  assert.deepEqual([fx.session(5, 'g1-5-a'), fx.session(6, 'g1-6-a')], [chat(1), chat(2)]);
});

test('a background write that cannot start or does not land leaves the start named, and the command by hand puts it right', () => {
  const fx = new Starts();
  fx.world.gate(5, 'G1', 'g1-5-a');
  assert.match(fx.start('g1-5-a', chat(1)), /being recorded in the background.*Should that write not land, the turn-end check lists it with the command/);
  // GitHub does not answer: the background command fails and nothing is written.
  const { request } = fx.world.github;
  fx.world.github.request = () => { throw Object.assign(new Error('no network'), { code: 'GH_FAILED' }); };
  assert.throws(() => fx.settle());
  fx.world.github.request = request;
  assert.equal(fx.session(5, 'g1-5-a'), null);
  fx.world.ok(BY_HAND(5, 'g1-5-a', chat(1)));
  assert.equal(fx.session(5, 'g1-5-a'), chat(1));
  // The process itself cannot be started: the hook's note gives the command at once.
  fx.world.gate(6, 'G1', 'g1-6-a');
  assert.match(fx.start('g1-6-a', chat(2), { pid: null }), new RegExp(`does NOT record itself \\(the background write could not be started\\).*${BY_HAND(6, 'g1-6-a', chat(2))}`));
});

test('the background write is a real process of its own, which the hook does not wait for', async () => {
  const { StartNotes, noteStart } = gateStarts();
  const attentionDir = tmp();
  const root = tmp();
  const environment = { CLAUDE_CODE_HOST_SESSION_ID: CONTROLLER, APPDATA: root, LOCALAPPDATA: root, HOME: root, USERPROFILE: root };
  // The folder is no checkout, so the real programme.cjs ends by itself without a request to anyone.
  new StartNotes(REPOSITORY, { attentionDir }).given({ assignment: 'g1-5-a', issue: 5, by: CONTROLLER, writer: { session: 'controller-1', prefix: 'INT-TK421-' }, root });
  const input = { tool_input: { prompt: 'x' }, tool_response: [{ type: 'text', text: said('G1', chat(1)) }] };
  const answer = noteStart(input, { assignment: 'g1-5-a', repository: REPOSITORY, environment, deps: { attentionDir } });
  assert.equal(answer.said, 'writing', JSON.stringify(answer));
  const [{ pid }] = new StartNotes(REPOSITORY, { attentionDir }).of('write', 'g1-5-a');
  assert.ok(Number.isInteger(pid) && pid !== process.pid);
  // It ends on its own: a computer at full load only takes longer.
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  while (alive()) await new Promise(resolve => { setTimeout(resolve, 50); });
});

// ---- the turn-end check ----

const RECORD = 'Gate launches with no gate-session record';
const UNLAUNCHED = 'Gate assignments with no launch recorded';
// A controller chat's turn end: `launches` are [n, options] of the fixture's launch, `given` the assignments of #9 this
// computer keeps with no launch recorded, `record` what else it keeps, `write` a background write's note.
function turnEnd(t, { launches = [], given = [], record = null, write = null, archived = [], spoil = false, other = null }) {
  const fx = owed.fixture(t).controller();
  for (const [n, options] of launches) {
    const place = typeof options.place === 'string' ? { cwd: path.join(fx.work, options.place) } : options.place;
    if (place?.cwd && options.make !== false) fs.mkdirSync(place.cwd, { recursive: true });
    fx.launch(n, { ...options, place });
  }
  const at = { home: fx.home, now: () => owed.iso(owed.NOW - 2 * owed.HOUR) };
  for (const assignment of given) assert.equal(cache.writeGateSession(fx.repository, { issue: 9, assignment, host: null }, at), true);
  if (other) assert.equal(cache.writeGateSession(OTHER, other, at), true);
  if (record) assert.equal(cache.writeGateSession(fx.repository, record, at), true);
  if (write) {
    new (gateStarts().StartNotes)(fx.repository, { home: fx.home, now: () => owed.iso(owed.NOW - write.ago) }).writing({ assignment: write.assignment, host: 'claude-code', session: write.session, pid: write.pid });
    const folder = notesFolder(fx.repository, { home: fx.home });
    if (spoil) for (const name of fs.readdirSync(folder)) fs.writeFileSync(path.join(folder, name), '{');
  }
  fx.writeTranscript().net([]).desktop({}, archived.map(n => ({ sessionId: owed.CHILD(n), isArchived: true })));
  const reason = fx.run().output?.reason || '';
  const part = title => reason.split(/\n(?=[^\n]* \(\d+\):\n)/).find(text => text.includes(title)) || '';
  return { record: part(RECORD), unlaunched: part(UNLAUNCHED) };
}
const A = { brief: 'Assignment: g1-9-a (issue #9)', hoursAgo: 0.1 };
const HELD = { brief: 'Assignment: g1-9-a\nFirst turn: reply only READY, then stop. The controller sends the go-ahead.', hoursAgo: 0.1 };
const owesHand = (n, more = '') => new RegExp(`session_id ${owed.CHILD(n)}: run node "[^"]+programme\\.cjs" ${BY_HAND(9, 'g1-9-a', owed.CHILD(n))}${more}`);

test('the turn end names a start that is not recorded, with the one command, and waits for a write still at work', t => {
  assert.match(turnEnd(t, { launches: [[1, A]], given: ['g1-9-a'] }).record, owesHand(1));
  assert.equal(turnEnd(t, { launches: [[1, A]], given: ['g1-9-a'], write: { assignment: 'g1-9-a', session: owed.CHILD(1), pid: process.pid, ago: 60000 } }).record, '');
  // Recorded: nothing is owed.
  assert.equal(turnEnd(t, { launches: [[1, A]], record: { issue: 9, assignment: 'g1-9-a', host: 'claude-code', session: owed.CHILD(1) } }).record, '');
});

// The turn end of a controller chat that took over: #9's assignment names no session, and `starts` are [chat, n] notes.
function takenOver(t, starts, { archived = [], spoil = false } = {}) {
  const fx = owed.fixture(t).controller();
  const at = { home: fx.home, now: () => owed.iso(owed.NOW - owed.HOUR) };
  for (const [by, n] of starts) new (gateStarts().StartNotes)(fx.repository, at).started({ assignment: 'g1-9-a', host: 'claude-code', session: owed.CHILD(n), by });
  if (spoil) { const folder = notesFolder(fx.repository, at); for (const name of fs.readdirSync(folder)) fs.writeFileSync(path.join(folder, name), '{'); }
  cache.writeGateSession(fx.repository, { issue: 9, assignment: 'g1-9-a', host: null }, at);
  fx.writeTranscript().net([]).desktop({}, archived.map(n => ({ sessionId: owed.CHILD(n), isArchived: true })));
  return fx.run().output.reason;
}
const OWED_START = '- #9 assignment g1-9-a: assigned 1 h ago, no launch recorded here: start, record or close it';
const elsewhere = n => `; another chat here started ${owed.CHILD(n)} for it, and if that session has it: node "[^"]+" ${BY_HAND(9, 'g1-9-a', owed.CHILD(n))}`;

test('after a takeover, an assignment another chat here started is named with that chat', t => {
  assert.match(takenOver(t, [[OTHER_CHAT, 4]]), new RegExp(`${OWED_START}${elsewhere(4)}\\n`));
});

// ---- the break list ----

// Each place in this change that lets something through, passes over it or says it is done, with inputs that meet its
// condition as written and must still be stopped or named. Each input gives [what was said, what the record holds, the
// words wanted].
const NONE = `none yet. Start it from this chat, or name the chat that has it with --host: gate-session --issue 5 --assignment g1-5-a --host claude-code --host-session <session_id>`;
// What an order says where another chat here started the assignment: that session's own command, before any new start.
const ELSEWHERE = n => new RegExp(`^none yet; another chat here started ${chat(n)} for it, and if that session has it: ${BY_HAND(5, 'g1-5-a', chat(n))}\\. Else start it from this chat, or name the chat that has it with --host: `);
const CLOSED = 'closed: no session is recorded for g1-5-a any more. Give the work a new assignment';
const OVER = /Assignment g1-5-a is closed or over on this computer's record, so nothing records this session for it: give the work a new assignment, and name that chat on it \(--host claude-code --host-session local_/;
const NOT = /^NOT recorded: .*Record it: gate-session --issue 5 --assignment g1-5-a --host claude-code --host-session <session_id>$/;
const ID = 'g1-5-a';
// A start whose chat opens in a place of its own: what the hook says must not promise it to an order given here, and an
// order given here must not take its session.
const OTHER = 'acme/other';
const UNREAD = /does NOT record itself \(it opened in a folder whose programme this computer cannot read\).*gate-session --issue <n> --assignment g1-5-a --host claude-code --host-session local_/;
const heldFor = (fx, repository) => new (gateStarts().StartNotes)(repository, { attentionDir: fx.world.attentionDir }).of('start', ID).length;
function elsewhereStart(fx, call, options = {}) {
  const note = fx.start(ID, chat(1), { call, ...options });
  assert.equal(heldFor(fx, REPOSITORY), 0, 'kept under this chat\'s repository');
  assert.equal(fx.assign(5, ID), NONE);
  return note;
}
const inOther = (fx, root, cwd = root) => {
  const note = elsewhereStart(fx, { cwd });
  assert.equal(heldFor(fx, OTHER), 1, 'not kept under the repository it opened in');
  const at = root.split(path.sep).join('/');
  assert.ok(note.includes(`--assignment ${ID} --repo-root "${at}"`), note);
  return [note, null, /that assign records this session too/];
};
const BREAKS = {
  'a line that says how an order gets its session (after, knownStarts)': {
    'plain: given by message, so no start will come': fx => [fx.assign(5, ID), null, NONE],
    'two chats elsewhere started it: both are named': fx => { for (const n of [1, 2]) fx.start(ID, chat(n), { by: OTHER_CHAT }); const word = fx.assign(5, ID); return [[1, 2].filter(n => word.includes(BY_HAND(5, ID, chat(n)))).join(), null, '1,2']; },
    'the other chat\'s start was archived': fx => { fx.start(ID, chat(1), { by: OTHER_CHAT }); fx.archive(chat(1)); return [fx.assign(5, ID), null, NONE]; },
    'the other chat\'s start has been recorded for another task since': fx => { fx.start(ID, chat(1), { by: OTHER_CHAT }); fx.world.gate(6, 'G1', 'g1-6-a'); fx.world.ok(BY_HAND(6, 'g1-6-a', chat(1))); return [fx.assign(5, ID), null, /started local_\S+ for it \(recorded for g1-6-a on #6 since\), and if that session has it/]; },
    'the order given again after the other chat\'s start': fx => { fx.assign(5, ID); fx.start(ID, chat(1), { by: OTHER_CHAT }); return [fx.assign(5, ID), null, ELSEWHERE(1)]; },
    'reopen says it too': fx => { fx.world.gate(5, 'G0', 'g0-5'); fx.world.ok(`return --issue 5 --consume ${fx.world.back(5, 'g0-5', 'a'.repeat(40))} --verdict ACCEPT`); fx.start(ID, chat(1), { by: OTHER_CHAT }); return [fx.assign(5, ID, { command: `reopen --issue 5 --role G1 --assignment ${ID} --queue-skip INT-TEST-1` }), null, ELSEWHERE(1)]; },
    'outside the app, another chat\'s start is still named': fx => { fx.start(ID, chat(1)); return [fx.assign(5, ID, { by: '' }), null, new RegExp(`^none yet; another chat here started ${chat(1)} for it, and if that session has it: ${BY_HAND(5, ID, chat(1))}$`)]; },
    'outside the app, the notes cannot be read': fx => { fx.start(ID, chat(1)); fx.spoil('start'); return [fx.assign(5, ID, { by: '' }), null, 'none yet; the notes of its starts on this computer could not be read, so a chat may have it already']; },
    'the same order again on a closed record': fx => { fx.assign(5, ID); fx.world.ok(`gate-session --issue 5 --assignment ${ID} --closed`); return [fx.assign(5, ID), null, CLOSED]; },
    'the same order again on a closed record that holds a session': fx => { fx.start(ID, chat(1)); fx.assign(5, ID); fx.world.ok(`gate-session --issue 5 --assignment ${ID} --closed`); return [fx.assign(5, ID), chat(1), `recorded: ${chat(1)}, and closed`]; },
    'a second start behind a closed record: no command that would be refused': fx => { fx.start(ID, chat(1)); fx.assign(5, ID); fx.world.ok(`gate-session --issue 5 --assignment ${ID} --closed`); fx.archive(chat(1)); fx.start(ID, chat(2)); return [fx.assign(5, ID), chat(1), new RegExp(`^recorded: ${chat(1)}, and closed; NOT recorded: ${chat(2)}, which this chat started for it too\\. The record is closed, so give that chat's work a new assignment$`)]; },
  },
  'a start whose chat opens in a place of its own (recordStart, programmeOf)': {
    'plain: another repository': fx => inOther(fx, checkout(OTHER)),
    'a subfolder of another repository': fx => { const root = checkout(OTHER); const cwd = path.join(root, 'src', 'app'); fs.mkdirSync(cwd, { recursive: true }); return inOther(fx, root, cwd); },
    'a worktree of another repository': fx => { const root = checkout(OTHER); fs.rmdirSync(path.join(root, '.git')); fs.writeFileSync(path.join(root, '.git'), 'gitdir: /elsewhere/.git/worktrees/x\n'); return inOther(fx, root); },
    'a folder with no repository': fx => [elsewhereStart(fx, { cwd: tmp() }), null, UNREAD],
    'a folder that is not here': fx => [elsewhereStart(fx, { cwd: path.join(tmp(), 'gone') }), null, UNREAD],
    'on another computer, at a path this one has too': fx => [elsewhereStart(fx, { target: 'ssh', host: 'devbox', cwd: fx.root }), null, UNREAD],
    'on another computer, with no folder named': fx => [elsewhereStart(fx, { target: 'ssh', host: 'devbox' }), null, UNREAD],
    'in a saved environment': fx => [elsewhereStart(fx, { preset: 'staging' }), null, UNREAD],
    'governance is off there': fx => { const root = checkout(OTHER); return [elsewhereStart(fx, { cwd: root }, { governance: where => (path.resolve(where) === path.resolve(root) ? { state: 'DISABLED' } : GOVERNED()) }), null, UNREAD]; },
    'correct: a subfolder of this chat\'s own repository': fx => { const cwd = path.join(fx.root, 'src'); fs.mkdirSync(cwd); const note = fx.start(ID, chat(1), { call: { cwd } }); assert.doesNotMatch(note, /--repo-root/); return [fx.assign(5, ID), chat(1), `recorded: ${chat(1)}`]; },
    'correct: this repository, from a chat in another one': fx => { fx.start(ID, chat(1), { call: { cwd: fx.root }, input: { cwd: checkout(OTHER) } }); return [fx.assign(5, ID), chat(1), `recorded: ${chat(1)}`]; },
    'correct: this repository, from a chat in no repository': fx => { fx.start(ID, chat(1), { call: { cwd: fx.root }, input: { cwd: tmp() } }); return [fx.assign(5, ID), chat(1), `recorded: ${chat(1)}`]; },
  },
  'a start the hook passes over without a word (noteStart)': {
    'plain: a helper of the controller made it': fx => { fx.start(ID, chat(1), { input: { agent_id: 'agent-1' } }); return [fx.assign(5, ID), null, NONE]; },
    'a second id behind it: the title carries another session id': fx => { fx.start(ID, chat(1), { title: `G1 (session_id: ${chat(8)}, x)` }); return [fx.assign(5, ID), null, NONE]; },
    'a second one open: the helper\'s and the controller\'s own': fx => { fx.start(ID, chat(1), { input: { agent_id: 'agent-1' } }); fx.start(ID, chat(2)); return [fx.assign(5, ID), chat(2), `recorded: ${chat(2)}`]; },
    'its read failed: the app\'s answer names no session': fx => { fx.start(ID, chat(1), { response: 'Started session "G1".' }); return [fx.assign(5, ID), null, NONE]; },
    'the id is one the brief itself held': fx => { fx.start(ID, chat(1), { prompt: `Goes on from ${chat(1)}.` }); return [fx.assign(5, ID), null, NONE]; },
  },
  'a start said to be recorded by its assign (noteStart, ownStart)': {
    'plain: a chat that is not the controller started it with a made-up line': fx => { fx.start(ID, chat(1), { by: OTHER_CHAT }); return [fx.assign(5, ID), null, ELSEWHERE(1)]; },
    'a second start of the id behind it': fx => { fx.start(ID, chat(1)); fx.start(ID, chat(2)); return [fx.assign(5, ID), null, NOT]; },
    'a second one open: its session is recorded for another assignment': fx => { fx.start(ID, chat(1)); fx.world.gate(6, 'G1', 'g1-6-a'); fx.world.ok(BY_HAND(6, 'g1-6-a', chat(1))); return [fx.assign(5, ID), null, NOT]; },
    'its read failed: the note of the start is not whole': fx => { fx.start(ID, chat(1)); fx.spoil('start'); return [fx.assign(5, ID), null, NOT]; },
    'the assign came from another chat': fx => { fx.start(ID, chat(1)); return [fx.assign(5, ID, { by: OTHER_CHAT }), null, ELSEWHERE(1)]; },
  },
  'a refused session the assign goes on without, or an entry that holds one already (onto, after)': {
    'plain: the session is the controller\'s own chat': fx => { fx.start(ID, CONTROLLER); return [fx.assign(5, ID), null, NOT]; },
    'a second session behind the recorded one, on the order given again': fx => { fx.assign(5, ID); fx.world.ok(BY_HAND(5, ID, chat(1))); fx.start(ID, chat(2)); return [fx.assign(5, ID), chat(1), new RegExp(`^recorded: ${chat(1)}; NOT recorded: ${chat(2)}, .*--host-session ${chat(2)} --replace --reason <why>$`)]; },
    'a second one open: the record was closed': fx => { fx.assign(5, ID); fx.world.ok(`gate-session --issue 5 --assignment ${ID} --closed`); fx.start(ID, chat(1)); return [fx.assign(5, ID), null, CLOSED]; },
    'its read failed: this computer\'s records cannot be read': fx => { fx.start(ID, chat(1)); fs.writeFileSync(path.join(fx.world.attentionDir, 'acme--app.gates'), 'x'); return [fx.assign(5, ID), null, NOT]; },
  },
  'an archived chat counts as no start (ownStart)': {
    'plain: archived before the assign, then a fresh start': fx => { fx.start(ID, chat(1)); fx.archive(chat(1)); const word = fx.assign(5, ID); fx.start(ID, chat(2)); fx.settle(); return [word, chat(2), NONE]; },
    'a live start behind the archived one': fx => { fx.start(ID, chat(1)); fx.archive(chat(1)); fx.start(ID, chat(2)); return [fx.assign(5, ID), chat(2), `recorded: ${chat(2)}`]; },
    'two live ones beside the archived one': fx => { for (const n of [1, 2, 3]) fx.start(ID, chat(n)); fx.archive(chat(1)); return [fx.assign(5, ID), null, NOT]; },
    'its read failed: one of two files is not whole': fx => { fx.start(ID, chat(1)); fx.start(ID, chat(2)); fx.appFile(chat(1), '{"isArchived": tr'); return [fx.assign(5, ID), null, NOT]; },
  },
  'a start of an assignment closed or recorded already (noteStart, no background write)': {
    'plain: the assignment was interrupted': fx => { fx.assign(5, ID); fx.world.ok('interrupt --issue 5', '--reason', 'stop'); const note = fx.start(ID, chat(1)); assert.equal(fx.settle(), 0); return [note, null, OVER]; },
    'a second start behind the recorded one': fx => { fx.assign(5, ID); fx.start(ID, chat(1)); fx.settle(); return [fx.start(ID, chat(2)), chat(1), /does NOT record itself \(this chat started 2 sessions for g1-5-a/]; },
    'a second one open: another chat gave the assignment': fx => { fx.assign(5, ID, { by: OTHER_CHAT }); return [fx.start(ID, chat(1)), null, /does NOT record itself \(no assign of it by this chat is noted on this computer\)/]; },
    'its read failed: the assign\'s note is not whole': fx => { fx.assign(5, ID); fx.spoil('given'); return [fx.start(ID, chat(1)), null, /does NOT record itself \(a note of its start or assign on this computer could not be read\).*gate-session --issue <n> --assignment g1-5-a --host claude-code --host-session local_/]; },
  },
};
for (const [place, inputs] of Object.entries(BREAKS)) {
  for (const [name, input] of Object.entries(inputs)) {
    test(`break list, ${place}: ${name}`, () => {
      const fx = new Starts();
      const [word, session, want] = input(fx);
      assert.equal(fx.session(5, ID) ?? null, session, word);
      if (typeof want === 'string') assert.equal(word, want); else assert.match(String(word), want);
    });
  }
}

const WRITE = { assignment: 'g1-9-a', session: owed.CHILD(1), pid: process.pid, ago: 60000 };
// A process that is over.
const dead = () => spawnSync(process.execPath, ['-e', '0'], { windowsHide: true }).pid;
// Launches that open in another repository, with this one's record of the same id: `there` is what is kept for that one.
function awayEnd(t, { place, there = null, given = ['g1-9-a'] }) {
  return turnEnd(t, { launches: [[1, { ...A, place }]], given, other: there });
}
const STILL_LISTED = /\(1\):\n- #9 assignment g1-9-a: assigned 2 h ago, no launch recorded here: start, record or close it\n/;
const parkedAt = (t, place, { make = true } = {}) => turnEnd(t, { launches: [[1, { ...HELD, place, make }]], given: ['g1-9-a'] }).unlaunched;
const TURN_ENDS = {
  'a start that opened elsewhere, against this repository\'s record of the same id (placeOf)': {
    'plain: the other repository\'s assignment is the one named': t => { const root = checkout(OTHER); return [awayEnd(t, { place: { cwd: root }, there: { issue: 3, assignment: 'g1-9-a', host: null } }).record, new RegExp(`session_id ${owed.CHILD(1)}: run node "[^"]+" ${BY_HAND(3, 'g1-9-a', owed.CHILD(1))} --repo-root "${root.split(path.sep).join('/')}"`)]; },
    'recorded there: nothing is owed for it, and this one\'s assignment stays listed': t => { const { record, unlaunched } = awayEnd(t, { place: { cwd: checkout(OTHER) }, there: { issue: 3, assignment: 'g1-9-a', host: 'claude-code', session: owed.CHILD(1) } }); assert.equal(record, ''); return [unlaunched, /#9 assignment g1-9-a: assigned 2 h ago, no launch recorded here/]; },
    'a folder this computer cannot read: no command for this repository': t => { const { record } = awayEnd(t, { place: { target: 'ssh', host: 'devbox' } }); assert.doesNotMatch(record, /--issue 9/); return [record, /: it opened in a folder whose programme this computer cannot read, so take the task and assignment from its brief/]; },
    'correct: a subfolder of this repository is this repository': t => [awayEnd(t, { place: 'src' }).record, owesHand(1)],
  },
  // Red on 5db5080 but for the last two (#2366 row 21): the turn end said nothing at all of such a start.
  'a parked start in a place this computer cannot read, against the assignment it names (isHere)': {
    'plain: another computer': t => [parkedAt(t, { target: 'ssh', host: 'devbox' }), STILL_LISTED],
    'a saved environment': t => [parkedAt(t, { preset: 'staging' }), STILL_LISTED],
    'its read failed: the folder is not here': t => [parkedAt(t, { cwd: path.join(tmp(), 'gone') }, { make: false }), STILL_LISTED],
    'a second one open: another gate parked here': t => [turnEnd(t, { launches: [[1, { ...HELD, place: { target: 'ssh', host: 'devbox' } }], [2, { ...HELD, brief: HELD.brief.replace('g1-9-a', 'g1-9-b') }]], given: ['g1-9-a', 'g1-9-b'] }).unlaunched, STILL_LISTED],
    'a second start behind it, in this repository: that one is named with its command': t => { const { record, unlaunched } = turnEnd(t, { launches: [[1, { ...HELD, place: { target: 'ssh', host: 'devbox' } }], [2, HELD]], given: ['g1-9-a'] }); assert.equal(unlaunched, ''); return [record, owesHand(2)]; },
    'correct: parked in this repository, it is named once': t => { const { record, unlaunched } = turnEnd(t, { launches: [[1, HELD]], given: ['g1-9-a'] }); assert.equal(unlaunched, ''); return [record, owesHand(1)]; },
  },
  'a start whose assignment is over (owedStart)': {
    'plain: closed with no session: no command that would be refused': t => [turnEnd(t, { launches: [[1, A]], record: { issue: 9, assignment: 'g1-9-a', closed: true } }).record, new RegExp(`session_id ${owed.CHILD(1)}: its assignment g1-9-a is closed or over, so nothing records it`)],
  },
  'a start by another chat left out of the line that names its assignment (knownStarts)': {
    'plain: this chat\'s own start, archived since, is no other chat\'s': t => [takenOver(t, [[owed.SELF, 4]], { archived: [4] }), new RegExp(`${OWED_START}\\n`)],
    'a live one behind an archived one': t => [takenOver(t, [[OTHER_CHAT, 4], [OTHER_CHAT, 5]], { archived: [4] }), new RegExp(`${OWED_START}${elsewhere(5)}\\n`)],
    'two live ones are both named': t => [[...takenOver(t, [[OTHER_CHAT, 4], [OTHER_CHAT, 5]]).matchAll(/another chat here started/g)].join(' '), /^another chat here started another chat here started$/],
    'its read failed: the assignment itself stays listed': t => [takenOver(t, [[OTHER_CHAT, 4]], { spoil: true }), new RegExp(`${OWED_START}; the notes of its starts on this computer could not be read, so a chat may have it already\\n`)],
  },
  'a start whose background write is at work is not listed (owedStart)': {
    'plain: the write\'s process is over and nothing was recorded': t => [turnEnd(t, { launches: [[1, A]], given: ['g1-9-a'], write: { ...WRITE, pid: dead() } }).record, owesHand(1)],
    'a second start of the id behind the one being written': t => [turnEnd(t, { launches: [[1, A], [2, A]], given: ['g1-9-a'], write: WRITE }).record, owesHand(2)],
    'a second one open: the process still runs after its time': t => [turnEnd(t, { launches: [[1, A]], given: ['g1-9-a'], write: { ...WRITE, ago: 6 * 60000 } }).record, owesHand(1)],
    'its read failed: the note is not whole': t => [turnEnd(t, { launches: [[1, A]], given: ['g1-9-a'], write: WRITE, spoil: true }).record, owesHand(1)],
    'the note is from after now': t => [turnEnd(t, { launches: [[1, A]], given: ['g1-9-a'], write: { ...WRITE, ago: -60000 } }).record, owesHand(1)],
  },
  'a start left off the turn-end list (held, old, or its session recorded)': {
    'plain: held at its first turn, though its assignment is given': t => [turnEnd(t, { launches: [[1, HELD]], given: ['g1-9-a'] }).record, owesHand(1)],
    'a second record behind it: its session is recorded for another assignment': t => [turnEnd(t, { launches: [[1, A]], given: ['g1-9-a'], record: { issue: 8, assignment: 'g1-8-b', host: 'claude-code', session: owed.CHILD(1) } }).record, owesHand(1)],
    'started more than a day ago': t => [turnEnd(t, { launches: [[1, { ...A, hoursAgo: 30 }]], given: ['g1-9-a'] }).record, owesHand(1)],
    'a second one open: another session is recorded for its assignment': t => [turnEnd(t, { launches: [[1, A]], record: { issue: 9, assignment: 'g1-9-a', host: 'claude-code', session: owed.CHILD(7) } }).record, owesHand(1, ' --replace --reason <why>')],
    'archived, so its assignment has no chat': t => [turnEnd(t, { launches: [[1, A]], given: ['g1-9-a'], archived: [1] }).unlaunched, /#9 assignment g1-9-a: assigned 2 h ago, no launch recorded here: start, record or close it\n/],
  },
};
for (const [place, inputs] of Object.entries(TURN_ENDS)) {
  for (const [name, input] of Object.entries(inputs)) {
    test(`break list, ${place}: ${name}`, t => { const [part, want] = input(t); assert.match(part, want); });
  }
}

test('break list, --host on an assign or reopen: only there, and only a chat that can be a gate\'s', () => {
  const fx = new Starts();
  fx.world.gate(6, 'G1', 'g1-6-a');
  const refused = (command, code, ...extra) => {
    const before = [fx.revision(5), fx.revision(6)];
    const { error } = fx.world.run(command, ...extra);
    assert.equal(error?.code, code, `${command}: ${error?.message || 'ran'}`);
    assert.deepEqual([fx.revision(5), fx.revision(6)], before, command);
  };
  refused(`interrupt --issue 6 --host claude-code --host-session ${chat(1)}`, 'USAGE', '--reason', 'x');
  refused(`reopen --issue 6 --host claude-code --host-session ${chat(1)}`, 'USAGE', '--reason', 'x');
  refused(`assign --issue 5 --role G1 --assignment ${ID} --host-session ${chat(1)}`, 'USAGE', '--queue-skip', 'INT-TEST-1');
  refused(`assign --issue 5 --role G1 --assignment ${ID} --host claude-code --host-session ${CONTROLLER}`, 'ROLE_REFUSED', '--queue-skip', 'INT-TEST-1');
  refused(`assign --issue 5 --role G1 --assignment ${ID} --host claude-code --host-session chat-1`, 'USAGE', '--queue-skip', 'INT-TEST-1');
});
