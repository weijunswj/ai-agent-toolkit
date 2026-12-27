'use strict';

// Whether a controller's turn end stops, and what a pass after a stop sends back (#1808, INT-TK421-1733 and
// -1735; repo/scripts/toolkit-owed-turn-end.cjs). 16 Dec 2026: 34 of 50 stops with new entries and nothing done
// were answered with a bare ".", failed reads went to the owner, and the host cut four checks off at 30 seconds
// with nothing said. Each test runs the check over its own temp home, checkout, transcript, desktop files and
// fake GitHub, in this process with a set clock, or as the real hook process.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs');
const hook = require(HOOK);
const { pinnedModel } = require('../scripts/toolkit-hook-pack.cjs');
const { LAUNCHER_MARKERS } = require('../scripts/toolkit-governed-repo.cjs');
const { ChatMemory } = require('../scripts/toolkit-owed-turn-end.cjs');
const { SESSION, SELF, CHILD, NOW, HOUR, iso, fixture, finished, SIDE_CLI, turnRows, writeSide, PUSH, GREEN_RUN, READY_HEAD, returnText, reads, ready, noMemory, sectionOf } = require('./support/owed-check-fixture.cjs');

const MINUTE = 60000;
const idle = (n, ms = NOW) => ({ id: String(n).repeat(12), code: 'TASK_IDLE', issue: n, state: 'new', changed_at: iso(ms - 5 * HOUR) });
const SIDES = 'Finished side sessions, not archived';
const GATE_BRIEF = `Gate: G1\nRoute: owner-claude BUILDER ${pinnedModel('owner-claude', 'BUILDER')}/high\nBuild it.`;

// One controller chat moved along a clock: the rows the host writes, and the turn ends between them.
class Chat {
  constructor(fx, at) { this.fx = fx; this.ms = at; fx.deps.nowMs = at; }
  static make(t, at = NOW) { const chat = new Chat(fixture(t).controller().writeTranscript().desktop(), at); return chat.net([]); }
  wait(ms) { this.ms += ms; this.fx.deps.nowMs = this.ms; return this; }
  row(row) { this.fx.rows.push({ sessionId: SESSION, timestamp: iso(this.ms), ...row }); this.fx.writeTranscript(); return this.wait(1000); }
  // A turn opening, the owner's own or the app's, as Claude Code writes it.
  open({ owner = true } = {}) {
    const index = this.fx.rows.length;
    return this.row({ type: 'user', turnPosition: { promptIndex: index, turnIndex: index }, ...(owner ? { origin: { kind: 'human' }, turnOrigin: 'human' } : { isMeta: true, turnOrigin: 'system' }), message: { role: 'user', content: 'x' } });
  }
  call(name, input = {}, { error = false, sidechain = false } = {}) {
    const id = `t${this.fx.rows.length}`;
    const side = sidechain ? { isSidechain: true } : {};
    this.row({ type: 'assistant', ...side, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    return this.row({ type: 'user', ...side, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...(error ? { is_error: true } : {}) }] } });
  }
  // The row the host writes when it ends a hook on its time limit (the shape of 16 Dec 2026).
  cutOff({ ms = 31146, event = 'Stop', timedOut = true } = {}) {
    return this.row({ type: 'attachment', attachment: { type: 'hook_cancelled', hookName: event, toolUseID: 'x', hookEvent: event, command: 'command hook 2', durationMs: ms, timedOut, timeoutMs: 30000 } });
  }
  stopped() { return this.row({ type: 'attachment', attachment: { type: 'hook_blocking_error', hookName: 'Stop', hookEvent: 'Stop', toolUseID: `stop-${this.fx.rows.length}` } }); }
  // A turn end; a stop leaves the host's own row.
  end(reply = '.', { after = false } = {}) {
    const result = this.fx.raw({ last_assistant_message: reply, stop_hook_active: after });
    this.wait(1000);
    if (result.output?.decision === 'block') this.stopped();
    return result;
  }
  after(reply) { return this.end(reply, { after: true }); }
  record(args) {
    const out = { code: 0, text: '' };
    const write = text => { out.text += text; };
    out.code = hook.waitMain(args, { ...this.fx.deps, env: { CLAUDE_CODE_SESSION_ID: SESSION }, stdout: { write }, stderr: { write } });
    return out;
  }
  net(entries) { this.fx.net(entries, [], { asOf: this.ms }); return this; }
  desktop(children) { this.fx.desktop({}, children); return this; }
  // `count` finished side sessions of this clock.
  sides(count) { return this.desktop(Array.from({ length: count }, () => this.side())); }
  side() { return finished({ lastTurnEdgeAt: this.ms - HOUR, latestUserFrameAt: this.ms - 2 * HOUR }); }
}
const SILENT = { outcome: 'SHOWN', output: null };
const PASSED = { outcome: 'ALREADY_BLOCKED', output: null };
const refs = result => [...(result.output?.reason || '').matchAll(/\(ref ([0-9a-f]{6})\)$/gm)].map(match => match[1]);

test('red-first: a stop answered "." with nothing done goes back once; an acting call or the entry gone ends it', t => {
  const stopped = () => { const chat = Chat.make(t).open().sides(1); assert.equal(chat.end().outcome, 'BLOCK'); return chat; };
  const ignored = stopped();
  const back = ignored.after();
  assert.equal(back.outcome, 'SENT_BACK', JSON.stringify(back));
  assert.match(back.output.reason, /\n\n1 entry of the last stop was passed over: still owed, with nothing done since and no wait recorded\. Do each now, or record why it waits\.\n/);
  assert.match(sectionOf(back, SIDES), new RegExp(CHILD(100)));
  // Once: the same entry does not go back again, in this turn or within the day.
  assert.deepEqual(ignored.after(), PASSED);
  assert.deepEqual(ignored.wait(2 * HOUR).open().net([]).end(), SILENT);

  for (const [why, act, sent] of [
    ['an acting call that worked', chat => chat.call('Bash', { command: 'gh pr list' }), false],
    ['a call that failed', chat => chat.call('Bash', { command: 'gh pr list' }, { error: true }), true],
    ['only reading', chat => chat.call('Read', { file_path: 'a' }).call('Grep', { pattern: 'x' }).call('mcp__ccd_turn__update_plan'), true],
    ['a subagent\'s own call', chat => chat.call('Bash', { command: 'ls' }, { sidechain: true }), true],
    ['the entry gone', chat => chat.desktop([{ ...chat.side(), isArchived: true }]), false],
  ]) {
    const chat = stopped();
    act(chat);
    assert.equal(chat.after().outcome, sent ? 'SENT_BACK' : 'ALREADY_BLOCKED', why);
  }
});

test('red-first: a wait is recorded by ref, lasts a day or until the entry changes, and is said in a later stop', t => {
  const chat = Chat.make(t).open().sides(2);
  const [first, second] = refs(chat.end());
  assert.ok(first && second, 'every entry shows its ref');
  // What cannot be recorded is refused, with nothing saved.
  for (const [args, text] of [[[first], /^Not saved: say why with --because/], [[first, '--because', '  '], /^Not saved: say why/], [['ffffff', '--because', 'x'], /^Not saved: ffffff names no entry of the last owed check/], [[], /^Usage: /], [[first, '--force'], /^Usage: /]]) {
    const refused = chat.record(args);
    assert.equal(refused.code, 1);
    assert.match(refused.text, text);
  }
  assert.deepEqual(chat.record([first, '--because', 'its report is not stored yet']), { code: 0, text: 'Saved: 1 entry waits (its report is not stored yet), for 24 hours or until it changes.\n' });
  const back = chat.after();
  assert.equal(back.outcome, 'SENT_BACK', 'the other entry was still passed over');
  assert.deepEqual(refs(back), [second]);
  assert.match(back.output.reason, /\n\nHeld back by a wait you recorded \(1\):\n- Side \d+: session_id [^\n]+ \(wait recorded: its report is not stored yet\)\n/);
  assert.equal(chat.record(['all', '--because', 'both wait']).code, 0);
  assert.equal(chat.wait(23 * HOUR).open().net([]).end().outcome, 'SHOWN', 'within the day');
  const later = chat.wait(2 * HOUR).open().net([]).end();
  assert.equal(later.outcome, 'BLOCK', 'the waits ended');
  assert.equal(refs(later).length, 2);
  // Findings are answered on the parent, never by a wait kept on this computer.
  const finding = Chat.make(t).open().net([idle(7)]);
  finding.fx.parent([{ code: 'TASK_IDLE', issue: 7, changed_at: idle(7).changed_at }]);
  assert.deepEqual(refs(finding.end()), []);
  assert.match(finding.record(['all', '--because', 'x']).text, /^Not saved: the last owed check listed nothing that can wait\. Findings take ack or dispose/);
});

test('red-first: an agent that ignores everything gets at most three stops in a turn, and passed-over entries go back once an hour', t => {
  const chat = Chat.make(t).open();
  let count = 0;
  for (let pass = 0; pass < 8; pass += 1) {
    // One more finished session every pass, and a reply that breaks the format every time.
    chat.sides(pass + 1);
    if (chat.end('Done.\n\n.', { after: pass > 0 }).output?.decision === 'block') count += 1;
  }
  assert.equal(count, 3);
  // Inside the hour a second passed-over stop does not go back: it is left, and the first turn end after the hour lists it.
  const hour = Chat.make(t).open().sides(1);
  hour.end();
  assert.equal(hour.after().outcome, 'SENT_BACK');
  hour.wait(10 * MINUTE).open().sides(2);
  assert.equal(hour.end().outcome, 'BLOCK', 'a new entry');
  assert.deepEqual(hour.after(), PASSED, 'inside the hour');
  assert.deepEqual(hour.wait(10 * MINUTE).open().end(), SILENT, 'still inside it');
  const left = hour.wait(HOUR).open().end();
  assert.equal(left.outcome, 'BLOCK');
  assert.match(left.output.reason, /1 entry of the last stop was passed over/);
});

test('red-first: with its memory unwritable the controller is stopped once per turn the owner opens, and the owner sees nothing', t => {
  const chat = Chat.make(t);
  noMemory(chat.fx);
  for (let turn = 0; turn < 3; turn += 1) {
    const stop = chat.open().net([idle(7, chat.ms)]).end();
    assert.equal(stop.output?.decision, 'block', `turn ${turn}`);
    assert.equal(stop.output.systemMessage, undefined);
    assert.match(stop.output.reason, /TASK_IDLE on #7/);
    assert.match(reads(stop), /- what this check already told you could not be saved\. Do the list now, then check that \S+owed-check can be written/);
    for (let pass = 0; pass < 4; pass += 1) assert.deepEqual(chat.after('Done.\n\n.'), PASSED);
  }
  // A turn the app opened on its own never stops for it: nothing would end the chain.
  assert.deepEqual(chat.open({ owner: false }).end(), SILENT);
});

test('red-first: a session result that lands while the controller works on a stop waits for the next turn end', t => {
  const chat = Chat.make(t).open().net([idle(7)]);
  assert.equal(chat.end().outcome, 'BLOCK');
  chat.call('Bash', { command: 'node programme.cjs ack' });
  const done = chat.ms;
  writeSide(chat.fx, turnRows({ calls: [PUSH], endedAt: done }));
  chat.desktop([{ isArchived: false, completedTurns: 2, cliSessionId: SIDE_CLI, title: 'Side 100', prs: [], lastTurnEdgeAt: done, latestUserFrameAt: done - HOUR, createdAt: done - 5 * HOUR }]);
  assert.deepEqual(chat.wait(MINUTE).after(), PASSED);
  const next = chat.open({ owner: false }).end();
  assert.equal(next.outcome, 'BLOCK');
  assert.match(next.output.reason, /Session results not acted on \(1\)/);
  // Any other new entry goes back at once.
  const other = Chat.make(t).open().net([idle(7)]);
  other.end();
  other.call('Bash', { command: 'node programme.cjs ack' }).sides(1);
  assert.equal(other.after().outcome, 'SENT_BACK');
});

test('red-first: a reply that breaks the format after a stop goes back', t => {
  const chat = Chat.make(t).open().net([idle(7)]);
  chat.end();
  chat.call('Bash', { command: 'node programme.cjs ack' });
  const back = chat.after('Answered the finding.\n\n.');
  assert.equal(back.outcome, 'DOT_ADDED');
  assert.doesNotMatch(back.output.reason, /this turn leaves work owed/, 'about the reply alone');
  assert.deepEqual(chat.after('.'), PASSED);
});

// What each pass of one turn did, to the first that does not stop; `each` runs before every pass.
function passes(chat, { reply = 'Done.\n\n.', each = () => {}, owner = true, most = 8 } = {}) {
  chat.open({ owner });
  let stops = 0;
  for (let pass = 0; pass < most; pass += 1) {
    each(pass);
    if (chat.end(reply, { after: pass > 0 }).output?.decision !== 'block') break;
    stops += 1;
  }
  return stops;
}

test('red-first: a clock that moves back in a turn lifts no limit and hides no work done', t => {
  // The stops and calls of a turn count by their place in the transcript, so a later one with an earlier time counts.
  const back = chat => pass => { if (pass === 1) chat.wait(-10 * MINUTE); };
  const format = Chat.make(t).net([idle(7)]);
  assert.equal(passes(format, { each: back(format) }), 3, 'a reply that breaks the format every time');
  const more = Chat.make(t);
  assert.equal(passes(more, { reply: '.', each: pass => { back(more)(pass); more.sides(pass + 1); } }), 3, 'one more finished session at each pass');
  const acted = Chat.make(t).open().sides(1);
  assert.equal(acted.end().outcome, 'BLOCK');
  assert.deepEqual(acted.wait(-10 * MINUTE).call('Bash', { command: 'gh pr list' }).after(), PASSED, 'the call came after the stop');
  // A check the host cut off after the step back is still made up.
  const cut = Chat.make(t).open();
  cut.end();
  cut.wait(MINUTE).open().wait(-HOUR).cutOff().open().sides(1);
  assert.match(cut.end().output.reason, /The last check was cut off by the host's time limit/);
});

test('red-first: a computer clock far ahead of its file times never costs the check its own save', t => {
  // The first turn end of a chat also clears month-old leftovers; by that clock the save being made looked a year old.
  const chat = Chat.make(t, Date.now() + 400 * 24 * HOUR).open().sides(1);
  assert.equal(chat.end().outcome, 'BLOCK');
  chat.open({ owner: false });
  assert.deepEqual(chat.end(), SILENT, 'what it told is remembered');
});

test('red-first: a memory that already holds the last stop is not behind when the host\'s row for it has not landed', t => {
  // An earlier stop of this turn is on file; the row of the next one lands late.
  const chat = Chat.make(t).open().sides(1).stopped();
  assert.equal(chat.fx.raw({ last_assistant_message: '.', stop_hook_active: false }).outcome, 'BLOCK');
  chat.wait(1000);
  const back = chat.fx.raw({ last_assistant_message: '.', stop_hook_active: true });
  assert.equal(back.outcome, 'SENT_BACK', 'the list passed over still goes back');
  assert.doesNotMatch(back.output.reason, /could not be saved/);
});

test('red-first: two hooks that stop the same turn end are one stop of that turn', t => {
  // The host writes one row per hook with the id of that turn end (1,867 of 1,867 rows on one computer, 17 Dec 2026).
  const chat = Chat.make(t).open().sides(1);
  chat.end();
  chat.fx.rows.push({ ...chat.fx.rows.at(-1) });
  chat.fx.writeTranscript();
  assert.equal(chat.after().outcome, 'SENT_BACK', 'its own stop is still remembered');
  assert.equal(chat.sides(2).after('Done.\n\n.').output?.decision, 'block', 'the third');
  assert.equal(chat.sides(3).after('Done.\n\n.').output, null);
});

test('red-first: a memory file that cannot be replaced is noticed: one stop in a turn the owner opens, none in others', t => {
  const broken = [
    ['something that is no file stands in its place', chat => {
      const folder = path.join(chat.fx.home, '.ai-agent-toolkit', 'user-state', 'owed-check');
      const file = path.join(folder, fs.readdirSync(folder).find(name => name.endsWith('.json')));
      fs.rmSync(file);
      fs.mkdirSync(file);
    }],
    // The save beside it works and the move fails, as when a program locks the file in between.
    ['the move fails after the answer is out', () => {
      const real = fs.renameSync;
      t.mock.method(fs, 'renameSync', (from, to) => {
        if (String(from) !== String(to) && path.basename(path.dirname(String(to))) === 'owed-check') throw Object.assign(new Error('locked'), { code: 'EPERM' });
        return real(from, to);
      });
    }],
  ];
  for (const [why, breakIt] of broken) {
    const chat = Chat.make(t).net([idle(7)]).sides(1);
    passes(chat, { reply: '.' });
    breakIt(chat);
    // The first turn may stop before it can know; from then on the limit holds.
    const seen = [0, 1, 2, 3].map(turn => { chat.wait(MINUTE).sides(turn + 2); return passes(chat, { reply: '.', owner: turn % 2 === 0 }); });
    assert.deepEqual(seen, [1, 0, 1, 0], why);
    assert.equal(passes(chat.wait(MINUTE), { owner: false }), 1, `${why}: a reply that breaks the format, once`);
    const told = chat.wait(MINUTE).open().sides(9).end();
    assert.match(reads(told), /- what this check already told you could not be saved\. Do the list now/, why);
    t.mock.restoreAll();
  }
  // A save that works again heals it.
  const healed = Chat.make(t).sides(1);
  passes(healed, { reply: '.' });
  broken[1][1](healed);
  passes(healed.wait(MINUTE).sides(2), { reply: '.' });
  t.mock.restoreAll();
  passes(healed.wait(MINUTE).sides(3), { reply: '.' });
  healed.wait(MINUTE).open({ owner: false }).sides(4);
  assert.equal(healed.end().outcome, 'BLOCK');
});

test('red-first: two checks of one chat at once keep their saves apart, and a check cut off leaves the memory as it was', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owed-memory-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'chat.json');
  const [first, second] = [new ChatMemory(file, 1), new ChatMemory(file, 1)];
  assert.equal(first.prepare({ by: 'first' }), true);
  assert.equal(second.prepare({ by: 'second' }), true);
  assert.equal(first.commit(), true);
  assert.deepEqual(second.read(), { schema: 1, by: 'first' }, 'each saved its own');
  assert.equal(second.commit(), true);
  assert.deepEqual(first.read(), { schema: 1, by: 'second' });
  assert.deepEqual(fs.readdirSync(dir), ['chat.json'], 'nothing left beside it');
  assert.equal(first.prepare({ by: 'cut off' }), true);
  assert.deepEqual(second.read(), { schema: 1, by: 'second' });
});

// ---- time (INT-TK421-1735): a clock the test sets, never real waiting ---------------------------------

const timedOut = () => { throw Object.assign(new Error('x'), { code: 'GH_FAILED', details: { timed_out: true } }); };
// Counts the requests a chat's live reads make, each answered by `answer`, or by the fake GitHub.
function counted(chat, answer = null) {
  const count = { calls: 0 };
  const real = chat.fx.github;
  chat.fx.deps.landingTransport = { request: (...args) => { count.calls += 1; return answer ? answer() : real.request(...args); } };
  return count;
}

test('red-first: local work that took over 15 seconds starts no live read, and the list still comes out', t => {
  const chat = Chat.make(t).open().net([idle(7)]).sides(1);
  const count = counted(chat, timedOut);
  chat.fx.deps.startedAt = chat.ms - 20000;
  const stop = chat.end();
  assert.equal(count.calls, 0);
  assert.match(stop.output.reason, /TASK_IDLE on #7/);
  assert.match(sectionOf(stop, SIDES), new RegExp(CHILD(100)));
  assert.match(reads(stop), /This computer ran out of time \(the local checks alone took over 15 seconds, so it was not started\); that is not a GitHub fault/);
});

test('red-first: after one live read runs out of time no other starts, and the list comes from the last good answer', t => {
  const chat = Chat.make(t).open();
  chat.fx.waits = [{ issue: 12, on: [{ kind: 'task', number: 30 }] }];
  chat.net([idle(7)]);
  const count = counted(chat, timedOut);
  const stop = chat.end();
  assert.equal(count.calls, 1, 'one read ran out of time, and neither the prerequisite read nor the parent re-check started');
  assert.match(stop.output.reason, /TASK_IDLE on #7/);
  assert.match(reads(stop), /\(1\):\n- Not checked live: the open pull requests [^;]+; the prerequisites tasks wait on; whether the findings and closes here are still open on the parent\./, 'one entry for all of them');
});

test('red-first: an entry lost to a failed live read and read again is nothing new', t => {
  const chat = Chat.make(t).open();
  chat.fx.github.mainContexts = GREEN_RUN;
  ready(chat.fx, 2, 'a'.repeat(40));
  assert.match(chat.end().output.reason, /LAND_DUE on PR #2/);
  chat.call('Bash', { command: 'gh pr view 2' }).after();
  const real = chat.fx.github;
  chat.fx.deps.landingTransport = { request: timedOut };
  assert.doesNotMatch(chat.wait(MINUTE).open().end().output?.reason || '', /LAND_DUE/, 'not read');
  chat.call('Bash', { command: 'gh pr list' }).after();
  chat.fx.deps.landingTransport = real;
  assert.deepEqual(chat.wait(20 * MINUTE).open().end(), SILENT, 'read again: told already');
});

test('red-first: a check the host cut off is made up at the next turn end, twice in a row too, with no live read', t => {
  const chat = Chat.make(t).open();
  assert.equal(chat.end().outcome, 'NOTHING_OWED');
  chat.wait(5 * MINUTE).open().sides(1);
  const count = counted(chat);
  // Two turns whose check the host ended at its limit: nothing reached this chat and nothing was saved.
  chat.wait(40000).cutOff().wait(MINUTE).open().wait(40000).cutOff().wait(MINUTE).open();
  const stop = chat.end();
  assert.equal(count.calls, 0);
  assert.match(stop.output.reason, /\n\nThe last check was cut off by the host's time limit, so this list covers both turns\.\n/);
  assert.match(sectionOf(stop, SIDES), new RegExp(CHILD(100)));
  // Finished now, so the next turn end is an ordinary one; live reads rest for 15 minutes first.
  chat.call('Bash', { command: 'ls' }).after();
  assert.deepEqual(chat.wait(MINUTE).open().end(), SILENT);
  assert.equal(count.calls, 0);
  chat.wait(20 * MINUTE).open().end();
  assert.ok(count.calls > 0);
  // Another event's hook, one not ended by time, and one that ended before this check last finished say nothing.
  for (const row of [{ event: 'PreToolUse' }, { timedOut: false }]) {
    assert.doesNotMatch(Chat.make(t).open().cutOff(row).sides(1).end().output.reason, /cut off/);
  }
  const earlier = Chat.make(t).open();
  earlier.wait(40000).cutOff().end();
  assert.doesNotMatch(earlier.wait(MINUTE).open().sides(1).end().output.reason, /cut off/);
});

test('red-first: with every live read failing, a fresh cache still lists the landing, the moved head and the freed task', t => {
  const fresh = (id, code, issue) => ({ id: id.repeat(12), code, issue, state: 'new', changed_at: iso(NOW - 10 * MINUTE) });
  const chat = Chat.make(t).open();
  chat.fx.deps.landingTransport = { request: timedOut };
  chat.fx.waits = [{ issue: 12, on: [{ kind: 'task', number: 30 }] }];
  const { output } = chat.net([fresh('a', 'LAND_DUE', 2), fresh('b', 'PR_HEAD_MOVED', 11), fresh('c', 'UNBLOCKED', 12)]).wait(8 * MINUTE).end();
  for (const line of [/LAND_DUE on PR #2/, /PR_HEAD_MOVED on #11/, /UNBLOCKED on #12/, /the last good answer, 8 min old/]) assert.match(output.reason, line);
  // A review started since the head moved answers it.
  const reviewed = new Chat(fixture(t).controller().launch(5, { gate: 'G2', hoursAgo: 0.1, brief: 'Assignment: g2-11-pr21' }).record(5, 'g2-11-pr21', { issue: 11 }).writeTranscript().desktop(), NOW);
  reviewed.fx.deps.landingTransport = { request: timedOut };
  assert.doesNotMatch(reviewed.open().net([fresh('b', 'PR_HEAD_MOVED', 11)]).end().output.reason, /PR_HEAD_MOVED/);
});

test('gh is ended at its limit even when a process it started holds its output open', () => {
  // PR 2130's review measured live reads of 12.7 to 16 s against an 8 s limit: two reads in one check, each at its
  // own limit. One gh call cannot pass its limit, which is what lets "no second read after a slow one" hold.
  const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const script = 'require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { stdio: "inherit" }); setTimeout(() => {}, 20000);';
  const gh = new state.GitHubTransport({ ghPath: 'gh', timeoutMs: 1000, run: (command, args, options) => childProcess.spawnSync(process.execPath, ['-e', script], options) });
  const started = Date.now();
  assert.throws(() => gh.request('GET', 'user'), error => error.details?.timed_out === true);
  assert.ok(Date.now() - started < 15000, 'it did not wait for the process that held the output');
});

// ---- a pause or a result (#1808 F6) ------------------------------------------------------------------

test('red-first: a builder waiting on its own background work, or already on a newer turn, is no result; a return block, a verdict, a question or nothing running is', t => {
  const WATCH = { name: 'Bash', input: { command: 'gh pr checks 9 --watch', run_in_background: true } };
  const ASK = { name: 'mcp__ccd_turn__wrap_up', input: { recap: 'x', ask: 'Which first?', actions: [{ label: 'A' }] } };
  const ENDED = NOW - HOUR;
  const turn = (calls, { text = 'x', endedAt = ENDED, tag = 'a' } = {}) => {
    const rows = turnRows({ calls, endedAt, tag });
    rows.at(-1).message.content[0].text = text;
    return rows;
  };
  const back = { type: 'user', sessionId: SIDE_CLI, timestamp: iso(ENDED - 30 * MINUTE), origin: { kind: 'task-notification', producer: 'p', runId: 'r' },
    message: { role: 'user', content: '<task-notification>\n<tool-use-id>early_0</tool-use-id>\n<status>completed</status>\n</task-notification>' } };
  const early = turn([WATCH], { endedAt: ENDED - 45 * MINUTE, tag: 'early' });
  const newer = [{ type: 'user', sessionId: SIDE_CLI, timestamp: iso(ENDED + MINUTE), message: { role: 'user', content: 'go on' } }];
  const run = (rows, { at = NOW, gate = null } = {}) => {
    const fx = fixture(t).controller();
    if (gate) fx.launch(100, { gate, hoursAgo: 5, brief: 'Assignment: g2-9-pr9' }).record(100, 'g2-9-pr9');
    writeSide(fx.writeTranscript().net([]), rows);
    fx.desktop({}, [{ isArchived: false, completedTurns: 2, cliSessionId: SIDE_CLI, title: 'Side 100', prs: [], lastTurnEdgeAt: ENDED, latestUserFrameAt: ENDED - HOUR, createdAt: NOW - 6 * HOUR }]);
    fx.deps.nowMs = at;
    return sectionOf(fx.run(), 'Session results not acted on');
  };
  for (const [why, rows, listed, options] of [
    ['pushed, then waits on CI', turn([PUSH, WATCH]), false],
    ['a job from an earlier turn still runs', [...early, ...turn([PUSH])], false],
    ['already on a newer message', [...turn([PUSH]), ...newer], false],
    ['a return block while a job still runs', turn([PUSH, WATCH], { text: returnText({ head: READY_HEAD }) }), true],
    ['a reviewer\'s verdict while a job still runs', turn([PUSH, WATCH], { text: 'Verdict: PASS.' }), true, { gate: 'G2' }],
    ['a question to the owner', turn([PUSH, WATCH, ASK]), true],
    ['no block and nothing running', turn([PUSH]), true],
    ['the earlier job came back', [...early, back, ...turn([PUSH])], true],
  ]) {
    const section = run(rows, options);
    if (listed) assert.match(section, / its turn ended at /, why);
    else assert.equal(section, '', why);
  }
  // A pause of two hours is listed as one, in case its job ended in silence.
  assert.match(run(turn([PUSH, WATCH]), { at: ENDED + 2 * HOUR + MINUTE }), new RegExp(`- Side 100: session_id ${CHILD(100)}, paused for 2 hours on its own background work: check it is still running\\n`));
});

// ---- the owner's own lines --------------------------------------------------------------------------

const UAT_STEP = { issue: 1456, kind: 'uat', pr: 1590, at_head: 'a'.repeat(40), needs: null };
const REMOTE = 'Not started: The user is working over Remote Control, and this turn did not start from their message.';

test('red-first: a refused start with no title is named, and the other owner lines stay', t => {
  // A start by proposal id alone carries no title: 14 of 3,815 starts in one computer's 30 days.
  const chat = new Chat(fixture(t).controller().writeTranscript().desktop(), NOW);
  chat.fx.net([], [UAT_STEP], { asOf: chat.ms });
  chat.open();
  assert.match(chat.end().output.reason, /your test of #1456 on PR #1590/);
  chat.fx.call({ name: 'mcp__ccd_session__start_session', input: { proposal_id: 'task_b0c327da' }, error: true, result: REMOTE, hoursAgo: 0 });
  for (let turn = 0; turn < 3; turn += 1) {
    const shown = chat.wait(MINUTE).open({ owner: false }).end();
    assert.equal(shown.output?.systemMessage, 'Waiting on you: your test of #1456 on PR #1590.\nStarts on your next message: a session with no title', `turn ${turn}`);
  }
  // In the owner's own turn the controller is told which proposal to start again.
  assert.match(chat.wait(MINUTE).open().end().output.reason, /- a session with no title \(proposal_id task_b0c327da\), refused over Remote Control at /);
});

test('red-first: an owner line that cannot be built costs no other, and goes on the controller\'s list with its text', t => {
  const file = require.resolve('../scripts/toolkit-claude-waiting-launches.cjs');
  const real = require.cache[file].exports;
  t.after(() => { require.cache[file].exports = real; });
  require.cache[file].exports = { ...real, line: () => 'A session waits' };
  const chat = new Chat(fixture(t).controller().writeTranscript().desktop(), NOW);
  chat.fx.net([], [UAT_STEP], { asOf: chat.ms });
  chat.open().end();
  chat.fx.call({ name: 'mcp__ccd_session__start_session', input: { title: 'G1 #7' }, error: true, result: REMOTE, hoursAgo: 0 });
  const stop = chat.wait(MINUTE).open({ owner: false }).end();
  assert.equal(stop.output.decision, 'block');
  assert.match(reads(stop), /\(1\):\n- a line for the owner could not be shown to them: "A session waits"\. Tell the owner yourself/);
  const quiet = chat.wait(MINUTE).open({ owner: false }).end();
  assert.deepEqual(quiet.output, { systemMessage: 'Waiting on you: your test of #1456 on PR #1590.' });
});

// ---- what else reaches the controller ----------------------------------------------------------------

test('red-first: a slow CI file, a gate chat\'s lost turn record and an old cache are steps in the controller\'s chat, and nothing in a gate chat', t => {
  const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
  const { SlowCiRecord } = require('../scripts/toolkit-slow-ci.cjs');
  const SLOW = { level: 'GAP', check: 'speed.shards', path: '.github/workflows/ci.yml', message: 'm', fix: '', facts: { job: 'CI / Validate app', seconds: 2880, shards: 5, tests: 142 } };
  // This computer's own records, written as the daily check and a gate chat's failed turn end write them.
  const build = fx => {
    const record = new SlowCiRecord({ registryOptions: { testOnly: true, userHome: fx.home }, environment: { TOOLKIT_GOVERNANCE_OFFLINE: '1' } });
    record.record(fx.work, { schema: 'ci-checkup-report/v1', items: [SLOW] });
    fx.deps.slowCi = record;
    const given = { home: fx.home, now: () => iso(NOW - HOUR) };
    const gate = checkpoint.sessionHash('00000000-0000-4000-8000-0000000000d1');
    checkpoint.writeLocalBinding({ session_hash: gate, repo_root: fx.work, repository: fx.repository, issue: 9, assignment: 'g1-9-a1' }, given);
    checkpoint.recordError(gate, 'GH_TIMEOUT', 'x', given);
    fx.net([], [], { asOf: NOW - 4 * HOUR });
    return fx;
  };
  const fx = build(fixture(t).controller().writeTranscript().desktop());
  const stop = fx.run();
  assert.equal(stop.output.systemMessage, undefined);
  assert.match(sectionOf(stop, 'This repository\'s own CI is slow'), /\(1\):\n- [^\n]+'s CI would gain from shards: CI \/ Validate app [^\n]+\nNothing waits on it: put the slow file on its CI task/);
  assert.match(sectionOf(stop, 'Gate chats whose last turn was not recorded'), /\(1\):\n- #9, assignment g1-9-a1, at 2026-11-23T11:00Z: the record of that turn was not saved \(the save failed\); its name is record-[0-9a-f]{16}-20261123110000000\. It is not known which return was lost, so none recorded by hand ends the line\.\nCheck each chat's work.* dispose --finding <its name> --reason "<what you found>" ends it\./);
  assert.match(reads(stop), /- the attention cache is 4 h old, though a background refresh should run every hour\. Run node "[^"]+" attention; if this stays, read why the background refresh fails in \S+/);
  assert.deepEqual(fx.run(), SILENT, 'once');
  assert.deepEqual(build(fixture(t).brief(GATE_BRIEF).controller().writeTranscript().desktop()).run(), { outcome: 'GATE', output: null });
});

// Red before: the note was one entry named by every job in it, so a wait lapsed as soon as another shard was the slowest (one
// answer given twice in half an hour, 20 December 2026), and a new slow job beside it had no entry of its own.
test('a wait on lopsided shards holds its 24 hours while only the numbers or the slowest shard change, and a new slow job still shows', t => {
  const { SlowCiRecord } = require('../scripts/toolkit-slow-ci.cjs');
  const chat = Chat.make(t);
  const record = new SlowCiRecord({ registryOptions: { testOnly: true, userHome: chat.fx.home }, environment: { TOOLKIT_GOVERNANCE_OFFLINE: '1' } });
  chat.fx.deps.slowCi = record;
  const split = (slow, seconds) => ({ level: 'GAP', check: 'speed.shards-lopsided', path: '.github/workflows/ci.yml', message: 'm', fix: '', facts: { slow: `CI / Tests (windows-${slow})`, slow_seconds: seconds, fast: 'CI / Tests (windows-9)', fast_seconds: 300 } });
  const job = { level: 'GAP', check: 'speed.shards', path: '.github/workflows/ci.yml', message: 'm', fix: '', facts: { job: 'CI / Validate app', seconds: 900, shards: 2, tests: 142 } };
  const run = (...items) => record.record(chat.fx.work, { schema: 'ci-checkup-report/v1', items });
  run(split(1, 700));
  const stop = chat.open().end();
  assert.equal(refs(stop).length, 1);
  assert.equal(chat.record([refs(stop)[0], '--because', 'the next slice rebalances them']).code, 0);
  run(split(4, 1100));
  assert.deepEqual(chat.wait(MINUTE).open().end(), SILENT, 'another shard is the slowest, with other times');
  run(split(2, 800), job);
  const added = chat.wait(MINUTE).open().end();
  assert.match(sectionOf(added, 'This repository\'s own CI is slow'), /^[^\n]*\(1\):\n- [^\n]+CI \/ Validate app took up to 15 min with no sharding/);
  assert.match(added.output.reason, /Held back by a wait you recorded \(1\):\n- [^\n]+windows-2[^\n]+\(wait recorded: the next slice rebalances them\)/);
  run(split(2, 800));
  assert.match(sectionOf(chat.wait(24 * HOUR).net([]).open().end(), 'This repository\'s own CI is slow'), /windows-2/, 'and is listed again a day later');
});

test('red-first: when the check itself fails, a chat it knew as a controller\'s is stopped once a day, and no other chat ever is', t => {
  const run = (fx, input = {}) => {
    const out = [];
    const deps = { ...fx.deps, slowCi: { current: () => { throw new TypeError('broken'); } }, stdout: { write: text => out.push(text) },
      stdin: JSON.stringify({ hook_event_name: 'Stop', session_id: SESSION, transcript_path: fx.transcript, cwd: fx.work, stop_hook_active: false, ...input }) };
    assert.equal(hook.main(deps), 0);
    assert.ok(out.length <= 1, 'never two answers');
    return out.length ? JSON.parse(out[0]) : null;
  };
  const chat = Chat.make(t).open();
  assert.equal(run(chat.fx), null, 'never seen as a controller\'s chat: silent');
  chat.end();
  assert.equal(run(chat.fx, { stop_hook_active: true }), null, 'never after a stop');
  const told = run(chat.fx);
  assert.equal(told.decision, 'block');
  assert.equal(told.systemMessage, undefined);
  assert.match(told.reason, /^Toolkit owed check: the check itself failed \(TypeError at [\w.-]+\.cjs:\d+\), so nothing owed at this turn end was listed\. Run node "[^"]+" attention for the findings and check this chat's sessions yourself/);
  assert.equal(run(chat.fx), null, 'once a day');
  chat.wait(25 * HOUR);
  assert.equal(run(chat.fx)?.decision, 'block');
});

// ---- the real process --------------------------------------------------------------------------------

// The check as the host runs it, over a chat whose clock is this computer's.
function host(chat) {
  const env = { ...process.env, HOME: chat.fx.home, USERPROFILE: chat.fx.home, LOCALAPPDATA: path.join(chat.fx.dir, 'local'), TOOLKIT_GOVERNANCE_OFFLINE: '1', CLAUDE_CODE_HOST_SESSION_ID: SELF, CLAUDE_CODE_SESSION_ID: SESSION };
  for (const name of LAUNCHER_MARKERS) delete env[name];
  const start = (args, input) => childProcess.spawnSync(process.execPath, [HOOK, ...args], { input, env, encoding: 'utf8', windowsHide: true });
  return {
    command: args => start(args, ''),
    end(after = false) {
      const done = start([], JSON.stringify({ hook_event_name: 'Stop', session_id: SESSION, transcript_path: chat.fx.transcript, cwd: chat.fx.work, stop_hook_active: after, last_assistant_message: '.' }));
      assert.equal(done.status, 0, done.stderr);
      const output = done.stdout ? JSON.parse(done.stdout) : null;
      chat.ms = Date.now();
      if (output?.decision === 'block') chat.stopped();
      return { output };
    },
  };
}

test('red-first: as the real process, the check sends an ignored list back and the wait command ends it', t => {
  const chat = Chat.make(t, Date.now()).open().sides(1);
  const real = host(chat);
  const first = real.end();
  assert.match(sectionOf(first, SIDES), new RegExp(CHILD(100)));
  assert.match(real.end(true).output.reason, /1 entry of the last stop was passed over/);
  const saved = real.command(['wait', refs(first)[0], '--because', 'its report comes first']);
  assert.deepEqual([saved.status, saved.stdout], [0, 'Saved: 1 entry waits (its report comes first), for 24 hours or until it changes.\n'], saved.stderr);
  assert.equal(real.end(true).output, null);
});

test('the list comes out of the real process with every CPU core busy', t => {
  const chat = Chat.make(t, Date.now()).open().sides(1);
  const busy = os.cpus().map(() => childProcess.spawn(process.execPath, ['-e', 'for (;;) {}'], { stdio: 'ignore', windowsHide: true }));
  try {
    assert.match(sectionOf(host(chat).end(), SIDES), new RegExp(CHILD(100)));
  } finally { for (const child of busy) child.kill(); }
});

// ---- a session still at work (#1808, SQAG 14 Dec 2026) ----------------------------------------------

// A builder this chat started, with one more finished turn at each call: `calls` is what the turn did and `text` its
// last reply. The wait of PR 2139 held one turn's result, so each later turn of a working builder was listed again.
class Builder {
  #chat; #rows = [];
  constructor(chat) { this.#chat = chat; }
  turn({ calls = [PUSH], text = 'Still on it.', from = 'message' } = {}) {
    const endedAt = this.#chat.ms - MINUTE;
    const rows = turnRows({ from, calls, endedAt, tag: `b${endedAt}` });
    rows.at(-1).message.content[0].text = text;
    this.#rows.push(...rows);
    writeSide(this.#chat.fx, this.#rows);
    this.#chat.desktop([{ sessionId: CHILD(1), isArchived: false, prs: [], completedTurns: 1, cliSessionId: SIDE_CLI, lastTurnEdgeAt: endedAt, latestUserFrameAt: endedAt - 10 * MINUTE }]);
    return this.#chat;
  }
}
const RESULTS = 'Session results not acted on';
const listed = result => sectionOf(result, RESULTS) !== '';
function marked(t, args = ['--check', '6h']) {
  const chat = Chat.make(t);
  const builder = new Builder(chat);
  builder.turn().open();
  const [ref] = refs(chat.end());
  assert.ok(ref, 'the first result is listed with its ref');
  return { chat, builder, ref, said: chat.record([ref, '--because', 'its tests run', ...args]) };
}

test('red-first (#1808): a builder marked still at work stays off the list over its later turns, until its next check', t => {
  const { chat, builder, ref, said } = marked(t);
  assert.deepEqual(said, { code: 0, text: `Saved: 1 session is still at work (its tests run). This check lists it again at ${iso(chat.ms + 6 * HOUR).slice(0, 16)}Z, or sooner once it returns its work or asks something.\n` });
  for (const hours of [1, 2, 2]) {
    chat.wait(hours * HOUR);
    builder.turn({ from: 'task' }).open();
    assert.equal(listed(chat.net([]).end()), false, 'a working builder');
  }
  chat.wait(2 * HOUR).open();
  const due = chat.net([]).end();
  assert.equal(listed(due), true, 'its next check time came');
  assert.match(due.output.reason, /mark it with `wait <ref> --because "<reason>" --check <hours>h`/);
  // A mark made again holds it again.
  assert.equal(chat.record([refs(due)[0], '--because', 'CI', '--check', '2h']).code, 0);
  assert.equal(listed(chat.wait(HOUR).open().net([]).end()), false);
  assert.notEqual(refs(due)[0], ref);
});

test('red-first (#1808): a builder parked on purpose comes back at its check time, though its turn is over a day old', t => {
  const { chat } = marked(t, ['--check', '24h']);
  assert.equal(listed(chat.wait(23 * HOUR).open().net([]).end()), false, 'parked');
  assert.equal(listed(chat.wait(2 * HOUR).open().net([]).end()), true, 'due');
});

test('red-first (#1808): a builder that reports is listed at once, though it was marked', t => {
  for (const [why, turn, shown] of [
    ['a return that is not ready', { text: returnText({ verdict: 'BLOCKED' }) }, true],
    ['a question', { calls: [PUSH, { name: 'mcp__ccd_turn__wrap_up', input: { recap: 'x', ask: 'Which one?', actions: [{ label: 'A' }] } }] }, true],
    ['another working turn', {}, false],
  ]) {
    const { chat, builder } = marked(t);
    chat.wait(HOUR);
    builder.turn(turn).open();
    assert.equal(listed(chat.net([]).end()), shown, why);
  }
  // A later quiet turn does not hide the report.
  const { chat, builder } = marked(t);
  chat.wait(HOUR);
  builder.turn({ text: returnText({ verdict: 'BLOCKED' }) });
  chat.wait(HOUR);
  builder.turn({ calls: [], from: 'task' }).open();
  assert.equal(listed(chat.net([]).end()), true);
});

test('#1808: a next check is refused, with nothing saved, for a bad time or an entry that is no session result', t => {
  for (const hours of ['0h', '25h', 'soon', '']) {
    const { said } = marked(t, ['--check', hours]);
    assert.equal(said.code, 1, hours);
    assert.match(said.text, /^Not saved: --check takes the hours until the next check, 1h to 24h\./);
  }
  const chat = Chat.make(t).open().sides(1);
  const [ref] = refs(chat.end());
  const said = chat.record([ref, '--because', 'x', '--check', '6h']);
  assert.equal(said.code, 1);
  assert.match(said.text, /^Not saved: --check marks a session still at work, so it takes refs of session results only\./);
});
