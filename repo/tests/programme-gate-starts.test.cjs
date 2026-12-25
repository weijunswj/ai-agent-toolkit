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
  start(assignment, session, { by = CONTROLLER, title = `G1 ${assignment}`, prompt = 'Build it.', response = said(title, session), refused = false, input = {}, pid } = {}) {
    const event = { tool_name: TOOL, cwd: this.root, session_id: '00000000-0000-4000-8000-0000000000aa', effort: { level: 'high' },
      tool_input: { initiation: 'user_asked', title, model: `claude-${BUILDER.model.replace(/\./g, '-')}`, effort: BUILDER.reasoning, background: 'b'.repeat(90),
        prompt: `Gate: G1\nRoute: owner-claude BUILDER ${BUILDER.model}/${BUILDER.reasoning}\nAssignment: ${assignment}\n\n${prompt}` }, ...input };
    const options = { environment: this.environment(by), registry, governanceState: GOVERNED, starts: this.hookDeps(pid) };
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
  assign(issue, assignment, { by = CONTROLLER } = {}) {
    this.world.environment = this.environment(by);
    const { result, error } = this.world.start(issue, 'G1', assignment);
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
function turnEnd(t, { launches = [], given = [], record = null, write = null, archived = [], spoil = false }) {
  const fx = owed.fixture(t).controller();
  for (const [n, options] of launches) fx.launch(n, options);
  const at = { home: fx.home, now: () => owed.iso(owed.NOW - 2 * owed.HOUR) };
  for (const assignment of given) assert.equal(cache.writeGateSession(fx.repository, { issue: 9, assignment, host: null }, at), true);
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
const elsewhere = n => `; another chat here started it, and if that chat has it: node "[^"]+" ${BY_HAND(9, 'g1-9-a', owed.CHILD(n))}`;

test('after a takeover, an assignment another chat here started is named with that chat', t => {
  assert.match(takenOver(t, [[OTHER_CHAT, 4]]), new RegExp(`${OWED_START}${elsewhere(4)}\\n`));
});

// ---- the break list ----

// Each place in this change that lets something through, passes over it or says it is done, with inputs that meet its
// condition as written and must still be stopped or named. Each input gives [what was said, what the record holds, the
// words wanted].
const NONE = 'none yet: a start of it from this chat records itself';
const NOT = /^NOT recorded: .*Record it: gate-session --issue 5 --assignment g1-5-a --host claude-code --host-session <session_id>$/;
const ID = 'g1-5-a';
const BREAKS = {
  'a start the hook passes over without a word (noteStart)': {
    'plain: a helper of the controller made it': fx => { fx.start(ID, chat(1), { input: { agent_id: 'agent-1' } }); return [fx.assign(5, ID), null, NONE]; },
    'a second id behind it: the title carries another session id': fx => { fx.start(ID, chat(1), { title: `G1 (session_id: ${chat(8)}, x)` }); return [fx.assign(5, ID), null, NONE]; },
    'a second one open: the helper\'s and the controller\'s own': fx => { fx.start(ID, chat(1), { input: { agent_id: 'agent-1' } }); fx.start(ID, chat(2)); return [fx.assign(5, ID), chat(2), `recorded: ${chat(2)}`]; },
    'its read failed: the app\'s answer names no session': fx => { fx.start(ID, chat(1), { response: 'Started session "G1".' }); return [fx.assign(5, ID), null, NONE]; },
    'the id is one the brief itself held': fx => { fx.start(ID, chat(1), { prompt: `Goes on from ${chat(1)}.` }); return [fx.assign(5, ID), null, NONE]; },
  },
  'a start said to be recorded by its assign (noteStart, ownStart)': {
    'plain: a chat that is not the controller started it with a made-up line': fx => { fx.start(ID, chat(1), { by: OTHER_CHAT }); return [fx.assign(5, ID), null, NONE]; },
    'a second start of the id behind it': fx => { fx.start(ID, chat(1)); fx.start(ID, chat(2)); return [fx.assign(5, ID), null, NOT]; },
    'a second one open: its session is recorded for another assignment': fx => { fx.start(ID, chat(1)); fx.world.gate(6, 'G1', 'g1-6-a'); fx.world.ok(BY_HAND(6, 'g1-6-a', chat(1))); return [fx.assign(5, ID), null, NOT]; },
    'its read failed: the note of the start is not whole': fx => { fx.start(ID, chat(1)); fx.spoil('start'); return [fx.assign(5, ID), null, NOT]; },
    'the assign came from another chat': fx => { fx.start(ID, chat(1)); return [fx.assign(5, ID, { by: OTHER_CHAT }), null, NONE]; },
  },
  'a refused session the assign goes on without, or an entry that holds one already (onto, after)': {
    'plain: the session is the controller\'s own chat': fx => { fx.start(ID, CONTROLLER); return [fx.assign(5, ID), null, NOT]; },
    'a second session behind the recorded one, on the order given again': fx => { fx.assign(5, ID); fx.world.ok(BY_HAND(5, ID, chat(1))); fx.start(ID, chat(2)); return [fx.assign(5, ID), chat(1), new RegExp(`^recorded: ${chat(1)}; NOT recorded: ${chat(2)}, .*--host-session ${chat(2)} --replace --reason <why>$`)]; },
    'a second one open: the record was closed': fx => { fx.assign(5, ID); fx.world.ok(`gate-session --issue 5 --assignment ${ID} --closed`); fx.start(ID, chat(1)); return [fx.assign(5, ID), null, NOT]; },
    'its read failed: this computer\'s records cannot be read': fx => { fx.start(ID, chat(1)); fs.writeFileSync(path.join(fx.world.attentionDir, 'acme--app.gates'), 'x'); return [fx.assign(5, ID), null, NOT]; },
  },
  'an archived chat counts as no start (ownStart)': {
    'plain: archived before the assign, then a fresh start': fx => { fx.start(ID, chat(1)); fx.archive(chat(1)); const word = fx.assign(5, ID); fx.start(ID, chat(2)); fx.settle(); return [word, chat(2), NONE]; },
    'a live start behind the archived one': fx => { fx.start(ID, chat(1)); fx.archive(chat(1)); fx.start(ID, chat(2)); return [fx.assign(5, ID), chat(2), `recorded: ${chat(2)}`]; },
    'two live ones beside the archived one': fx => { for (const n of [1, 2, 3]) fx.start(ID, chat(n)); fx.archive(chat(1)); return [fx.assign(5, ID), null, NOT]; },
    'its read failed: one of two files is not whole': fx => { fx.start(ID, chat(1)); fx.start(ID, chat(2)); fx.appFile(chat(1), '{"isArchived": tr'); return [fx.assign(5, ID), null, NOT]; },
  },
  'a start of an assignment closed or recorded already (noteStart, no background write)': {
    'plain: the assignment was interrupted': fx => { fx.assign(5, ID); fx.world.ok('interrupt --issue 5', '--reason', 'stop'); const note = fx.start(ID, chat(1)); assert.equal(fx.settle(), 0); return [note, null, /has not run yet, run it now/]; },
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
const TURN_ENDS = {
  'a start by another chat left out of the line that names its assignment (startsElsewhere)': {
    'plain: this chat\'s own start, archived since, is no other chat\'s': t => [takenOver(t, [[owed.SELF, 4]], { archived: [4] }), new RegExp(`${OWED_START}\\n`)],
    'a live one behind an archived one': t => [takenOver(t, [[OTHER_CHAT, 4], [OTHER_CHAT, 5]], { archived: [4] }), new RegExp(`${OWED_START}${elsewhere(5)}\\n`)],
    'two live ones are both named': t => [[...takenOver(t, [[OTHER_CHAT, 4], [OTHER_CHAT, 5]]).matchAll(/another chat here started it/g)].join(' '), /^another chat here started it another chat here started it$/],
    'its read failed: the assignment itself stays listed': t => [takenOver(t, [[OTHER_CHAT, 4]], { spoil: true }), new RegExp(`${OWED_START}\\n`)],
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
