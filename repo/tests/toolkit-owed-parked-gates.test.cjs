'use strict';

// Gates that start with no owner turn (#1808 row 18, #1030 row 37; repo/scripts/toolkit-owed-parked-gates.cjs). The
// Claude desktop app starts a session only in a turn the owner opened, or a side-session event right after one, but
// lets a message to an open one through in any turn. So the controller is told to park each next gate early and to
// send its go-ahead once the work is ready. On 19 Dec 2026 a pull request failed its first review at night with
// nobody parked for its recheck. Each test runs the real turn-end check, the real waiter or the real start and
// message advice over a temp home, checkout, transcripts and desktop files (support/owed-check-fixture.cjs).

const assert = require('node:assert/strict');
const test = require('node:test');

const waiting = require('../scripts/toolkit-claude-waiting-launches.cjs');
const { main } = require('../scripts/toolkit-claude-session-waiter.cjs');
const { SESSION, SELF, CHILD, NOW, HOUR, READY_HEAD, iso, fixture, builderCli, builderDoc, readyTurn, returnText, sectionOf, turnRows, writeSide } = require('./support/owed-check-fixture.cjs');

const HOLD = 'First turn: reply only READY, then stop. The controller sends the go-ahead.';
const PARK = 'Gates to start now, parked, so each begins with no owner turn';
const READY = 'Ready for the next gate';
const SIDE = 'Finished side sessions, not archived';
const START = 'mcp__ccd_session__start_session';
const RAISE = 'mcp__ccd_session_mgmt__set_session_effort';
const REFUSED = "Start sessions only on the user's own words to you here; this turn runs an automated event, another session's message, or the task another session gave you.";
const REMOTE = "Not started: The user is working over Remote Control, and this turn didn't begin with a message from them.";

// How the app writes the row that opens a turn, by who opened it (shapes from 2.1.353).
const OPENERS = {
  owner: { origin: { kind: 'human' }, turnOrigin: 'human', text: 'K' },
  event: { turnOrigin: 'host_synthetic', text: '<system-reminder>\nLinked sessions now.\n</system-reminder>\n<side-sessions-event>Gate 1 finished a turn.</side-sessions-event>' },
  peer: { isMeta: true, origin: { kind: 'peer', from: CHILD(1) }, turnOrigin: 'peer', text: '<cross-session-message>done</cross-session-message>' },
  task: { origin: { kind: 'task-notification' }, turnOrigin: 'task_notification', text: '<task-notification>CI done</task-notification>' },
};
const opens = (fx, by, hoursAgo) => {
  const index = fx.rows.length;
  const { text, ...fields } = OPENERS[by];
  fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), turnPosition: { promptIndex: index, turnIndex: index }, ...fields, message: { role: 'user', content: text } });
  return fx;
};
const idle = fx => { fx.rows.push({ type: 'assistant', sessionId: SESSION, timestamp: iso(NOW), message: { role: 'assistant', content: [{ type: 'text', text: '.' }] } }); return fx; };
const AT_WORK = { lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - HOUR };
const gate = (fx, n, kind, id, { held = false, hoursAgo = 4, extra = '' } = {}) => fx.launch(n, { gate: kind, hoursAgo, brief: `${held ? `${HOLD}\n` : ''}Assignment: ${id}\n${extra}` });
// Builder `n` of task 10 + n as the app shows it: at work, or ready once its turn returned.
const builder = (n, extra = {}) => builderDoc(n, { spawnedFrom: { sessionId: SELF, title: `Gate ${n}` }, ...extra });
const isReady = (fx, n) => writeSide(fx, readyTurn({ n, text: returnText() }), { cli: builderCli(n), folder: `g${n}` });
const isWorking = (fx, n) => writeSide(fx, turnRows({ from: 'brief', cli: builderCli(n), endedAt: NOW - 3 * HOUR }), { cli: builderCli(n), folder: `g${n}` });
// A review's chat: at work, or ended with a verdict.
const review = (fx, n, verdict = null) => {
  if (!verdict) { isWorking(fx, n); return builder(n, { prs: [], ...AT_WORK }); }
  writeSide(fx, readyTurn({ n, text: `Done.\n\n\`\`\`toolkit-return\nreturn_id: g2-r${n}\nverdict_requested: ${verdict}\nat_head: ${READY_HEAD}\nnext_action: none\nblockers: none\n\`\`\`` }), { cli: builderCli(n), folder: `g${n}` });
  return builder(n, { prs: [] });
};
const items = section => section.split('\n').filter(line => line.startsWith('- ')).join('\n');
const env = fx => ({ ...fx.deps.env, CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: fx.dir });
const message = (fx, text, { row = null, id = 'p1' } = {}) => {
  if (row) { opens(fx, row, 0); fx.rows.at(-1).promptId = id; }
  fx.writeTranscript();
  return waiting.promptContext({ cwd: fx.work, session_id: SESSION, prompt_id: id, prompt: text, transcript_path: fx.transcript },
    { environment: {}, nowMs: NOW, home: fx.home, localAppData: fx.deps.localAppData, governanceState: fx.deps.governanceState });
};

// ---- (b) and #1030 row 37: the go-ahead reaches the parked reviewer with no owner turn ----

test('red-first (b): a READY return reaches the reviewer parked before its pull request existed, with no owner turn', { timeout: 60000 }, async t => {
  const fx = opens(fixture(t).controller(), 'owner', 5);
  gate(fx, 1, 'G1', 'g1-11-a1');
  gate(fx, 51, 'G2', 'g2-11-1', { held: true, extra: 'Job: review next' });
  fx.record(1, 'g1-11-a1', { issue: 11 }).net([]);
  opens(fx, 'task', 1).writeTranscript().desktop({}, [builder(1, AT_WORK), builder(51, { prs: [], completedTurns: 1 })]);
  isWorking(fx, 1);
  fx.run();
  // The builder returns while the controller is quiet: the waiter's end opens an automated turn.
  isReady(fx, 1);
  fx.desktop({}, [builder(1), builder(51, { prs: [], completedTurns: 1 })]);
  let text = '';
  assert.equal(await main({ env: env(fx), cwd: fx.work, deps: fx.deps, stdout: { write: part => { text += part; } }, settleMs: 50, limitMs: 20000 }), 0);
  const line = `PR #21 (#11) is ready for review at ccccccc; its review Gate 51 (session_id ${CHILD(51)}) is parked with no go-ahead`;
  assert.ok(text.includes(`- ${line}\n`), text);
  assert.match(text, /A message to an open chat needs no owner turn, so do this now, in any turn, for each parked session: raise it to its brief's Route effort \(set_session_effort/);
  // The turn it opens lists the same step, never a session start.
  const ready = sectionOf(fx.run(), READY);
  assert.equal(items(ready), `- ${line}`);
  assert.match(ready, /raise it .* assign its id to the task, then send its go-ahead with `Job: PR <n> at <full head SHA>`/);
  assert.doesNotMatch(ready, /Start each gate/);
  // Once raised and told to go, in that same automated turn, nothing is owed for it.
  fx.call({ name: RAISE, input: { session_id: CHILD(51), effort: 'high' }, hoursAgo: 0.2 });
  fx.send({ to: CHILD(51), message: `Go ahead.\nJob: PR 21 at ${READY_HEAD}` }, { hoursAgo: 0.1 }).record(51, 'g2-11-1', { issue: 11 }).writeTranscript();
  assert.equal(sectionOf(fx.run(), READY), '');
});

test('(b): one parked review serves one builder, and a go-ahead that names a pull request is for that one only', t => {
  const run = then => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    for (const n of [1, 2]) gate(fx, n, 'G1', `g1-11-a${n}`);
    gate(fx, 51, 'G2', 'g2-11-1', { held: true });
    then(fx).writeTranscript().net([]).desktop({}, [builder(1), builder(2), builder(51, { prs: [] })]);
    for (const n of [1, 2]) isReady(fx, n);
    return items(sectionOf(fx.run(), READY));
  };
  const parked = n => `- PR #${n} (#11) is ready for review at ccccccc; its review Gate 51 (session_id ${CHILD(51)}) is parked with no go-ahead`;
  const none = n => `- PR #${n} (#11) is ready for review at ccccccc; its review has not started`;
  assert.equal(run(fx => fx), [parked(21), none(22)].join('\n'));
  assert.equal(run(fx => fx.send({ to: CHILD(51), message: 'Go: review PR 22 now.' }, { hoursAgo: 1 })), none(21));
});

test('red-first (#1030 row 37): a parked gate told to go below its pinned effort is reported until it is raised', t => {
  const run = calls => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    fx.call({ name: START, hoursAgo: 4, input: { title: 'Review 51', effort: 'medium', prompt: `Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: g2-11-pr21\n${HOLD}` },
      result: `Started session "Review 51" (session_id: ${CHILD(51)}, name: review-51).` });
    for (const call of calls) fx.call({ name: RAISE, input: { session_id: CHILD(51), effort: call.effort || 'xhigh' }, hoursAgo: 2, error: call.error === true });
    fx.send({ to: CHILD(51), message: 'Go ahead.' }, { hoursAgo: 1 }).record(51, 'g2-11-pr21', { issue: 11 }).writeTranscript().net([]).desktop({}, [review(fx, 51)]);
    return items(sectionOf(fx.run(), READY));
  };
  const owed = why => `- Review 51 (session_id ${CHILD(51)}) got its go-ahead below its xhigh effort: ${why}. Raise it now, then tell it to carry on`;
  assert.equal(run([{ error: true }]), owed('the raise failed'));
  assert.equal(run([]), owed('no raise was made'));
  assert.equal(run([{ effort: 'high' }]), owed('the raise failed'), 'a raise to another effort');
  assert.equal(run([{ error: true }, {}]), '', 'the second try worked');
});

// ---- (a) and (c): the gates to park ----

// A controller chat in a turn `by` opened, with one builder at work and whatever `then` adds.
function parkCase(t, { by = 'owner', then = () => [], doc = AT_WORK, lanes } = {}) {
  const fx = opens(fixture(t).controller(), 'owner', 5);
  gate(fx, 1, 'G1', 'g1-11-a1');
  fx.record(1, 'g1-11-a1', { issue: 11 });
  const docs = then(fx) || [];
  if (lanes) fx.lanes = lanes;
  fx.net([]);
  opens(fx, by, 0.5).writeTranscript().desktop({}, [builder(1, doc), ...docs]);
  isWorking(fx, 1);
  return fx;
}
const parkOf = fx => sectionOf(fx.run(), PARK);

test('red-first (a) and (c): in a turn the app allows starts in, a builder at work with no review parked is named with a free id', t => {
  const park = parkOf(parkCase(t));
  assert.equal(items(park), '- the review of PR #21 (#11) (assignment id g2-11-pr21-1): its builder is at work and no review is parked beside it');
  assert.ok(park.includes(`The app allows session starts in this turn and only messages in most later ones, so start each now: its brief holds the line \`${HOLD}\``), park);
  // Before the pull request exists the id names the task alone.
  assert.equal(items(parkOf(parkCase(t, { doc: { ...AT_WORK, prs: [] } }))), '- the review of #11 (assignment id g2-11-1): its builder is at work and no review is parked beside it');
  // An id once used here is never given again, the launched, the refused and the recorded ones included.
  const used = parkCase(t, { then: fx => { fx.record(null, 'g2-11-pr21-1', { issue: 11, closed: true }); return []; } });
  assert.match(items(parkOf(used)), /assignment id g2-11-pr21-2\)/);
});

test('(a): nothing is asked for a builder whose review is parked, waits to start or that is done', t => {
  for (const [why, options] of [
    ['a review parked for its pull request', { then: fx => { gate(fx, 51, 'G2', 'g2-11-pr21-1', { held: true }); return [builder(51, { prs: [] })]; } }],
    ['a review parked for its task', { then: fx => { gate(fx, 51, 'G2', 'g2-11-1', { held: true }); return [builder(51, { prs: [] })]; } }],
    ['a review whose start waits', { then: fx => { fx.call({ name: START, hoursAgo: 2, error: true, result: REFUSED, input: { title: 'Review 11', prompt: 'Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: g2-11-pr21-1' } }); return []; } }],
    ['its pull request merged', { doc: { ...AT_WORK, prs: [{ prNumber: 21, state: 'MERGED', repo: 'toolkit-test-fixture/owed', own: true }] } }],
  ]) assert.equal(items(parkOf(parkCase(t, options))), '', why);
});

test('red-first (c): a first review at work and a failed review at any round each want the next round parked', t => {
  const rounds = verdicts => items(parkOf(parkCase(t, { then: fx => verdicts.map((verdict, index) => {
    gate(fx, 51 + index, 'G2', `g2-11-pr21-${index + 1}`, { hoursAgo: 3 - index / 2 });
    fx.record(51 + index, `g2-11-pr21-${index + 1}`, { issue: 11 });
    return review(fx, 51 + index, verdict);
  }) })));
  assert.equal(rounds([null]), '- the recheck of PR #21 (#11) (assignment id g2-11-pr21-2): its first review is at work and nobody is parked in case it fails');
  assert.equal(rounds(['FAIL']), '- the recheck of PR #21 (#11) (assignment id g2-11-pr21-2): its review failed and nobody is parked for the next round');
  assert.equal(rounds(['FAIL', 'FAIL']), '- the recheck of PR #21 (#11) (assignment id g2-11-pr21-3): its review failed and nobody is parked for the next round');
  assert.equal(rounds(['PASS']), '');
  assert.equal(rounds(['FAIL', null]), '', 'a recheck at work');
});

test('red-first (a): the lowest queue number that can start is parked too, and no higher one', t => {
  const lanes = { in_use: 1, picks: [{ issue: 30, pr: null }, { issue: 40, pr: null }], chores: { items: [], count: 0 }, held: [], builds: null };
  const parked = fx => { gate(fx, 51, 'G2', 'g2-11-1', { held: true }); return [builder(51, { prs: [] })]; };
  assert.equal(items(parkOf(parkCase(t, { lanes, then: parked }))), '- the next gate by queue number, #30 (assignment id g1-30-1): nobody is parked for it (a G0 takes a g0 id)');
  const held = fx => [...parked(fx), (gate(fx, 60, 'G1', 'g1-30-1', { held: true }), builder(60, { prs: [] }))];
  assert.equal(items(parkOf(parkCase(t, { lanes, then: held }))), '', 'one parked for #30 already');
});

test('(a): a planner at work wants its build parked', t => {
  const fx = opens(fixture(t).controller(), 'owner', 5);
  gate(fx, 1, 'G0', 'g0-11-a1').record(1, 'g0-11-a1', { issue: 11 }).net([]);
  opens(fx, 'owner', 0.5).writeTranscript().desktop({}, [builder(1, { ...AT_WORK, prs: [] })]);
  isWorking(fx, 1);
  assert.equal(items(parkOf(fx)), '- the build of #11 (assignment id g1-11-1): its planner is at work and no build is parked beside it');
});

// ---- (e) and (f): the turns that cannot start one, and the owner's one line ----

test('red-first (f): in a turn the app allows no starts in, a gate nobody parked is the owner\'s one line and is named first at their next message', t => {
  const fx = parkCase(t, { by: 'peer' });
  // The waiter is asked for once; the line then shows at every quiet turn end.
  const first = fx.run();
  assert.equal(sectionOf(first, PARK), '', 'never a step in a turn that cannot do it');
  const { outcome, output } = fx.run();
  assert.equal(outcome, 'REMINDED', JSON.stringify(output));
  assert.equal(output.systemMessage, 'Starts on your next message: the review of PR #21 (#11)');
  // The owner's next message: Claude Code 2.1.347 and later writes its row only after the hook ran.
  const told = message(idle(fx), 'thanks');
  assert.ok(told.startsWith('Toolkit gates to start: the last turn end named the review of PR #21 (#11) (parked, assignment id g2-11-pr21-1). The app allows session starts in this turn, so start each one still needed first'), told);
  assert.match(told, /If another session or the app sent this message, start none of them now\.$/);
  // A message the app marks as someone else's is told nothing.
  for (const text of [OPENERS.peer.text, OPENERS.task.text, '[Cross-session idle notice] "Gate 1" is idle now.', '<system-reminder>\nThe user has not heard from you.\n</system-reminder>']) assert.equal(message(fx, text), '', text);
  // Once a start names that id it is not named again.
  gate(fx, 51, 'G2', 'g2-11-pr21-1', { held: true, hoursAgo: 0.1 });
  assert.equal(message(idle(fx), 'thanks', { id: 'p2' }), '');
});

test('(f): a refused start and a gate nobody tried share the one line, and a recorded wait leaves it', t => {
  const fx = parkCase(t, { by: 'task', then: fx2 => { fx2.call({ name: START, hoursAgo: 2, error: true, result: REFUSED, input: { title: 'G1 #30', prompt: 'Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: g1-30-1' } }); return []; } });
  fx.run();
  assert.equal(fx.run().output.systemMessage, '2 sessions start on your next message: G1 #30; the review of PR #21 (#11)');
  // The wait was recorded in the owner's turn that listed it (a LIGHT change has no review).
  const light = parkCase(t);
  const ref = /no review is parked beside it \(ref ([0-9a-f]{6})\)/.exec(light.raw().output.reason)[1];
  const { hashOf } = require('../scripts/toolkit-owed-turn-end.cjs');
  const { chatMemory } = require('../scripts/toolkit-owed-check-hook.cjs');
  const memory = chatMemory(SESSION, light.deps);
  const hash = hashOf(`park:review:${CHILD(1)}`);
  assert.ok(hash.startsWith(ref));
  memory.write({ ...memory.read(), waits: { [hash]: { at: NOW, reason: 'LIGHT' } } });
  opens(light, 'peer', 0.1).writeTranscript();
  assert.doesNotMatch(light.run().output?.systemMessage || '', /your next message/);
});

test('red-first (e): a side-session event right after the owner\'s turn starts what waits; over Remote Control or after another turn it does not', t => {
  const refuse = result => fx => { fx.call({ name: START, hoursAgo: 4, error: true, result, input: { title: 'G1 #30', prompt: 'Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: g1-30-1' } }); return []; };
  const MISS = 'Owner turn ended without the waiting session starts';
  // parkCase opens with the owner's turn, then this event.
  const allowed = parkCase(t, { by: 'event', then: refuse(REFUSED) });
  const stop = allowed.run();
  assert.match(sectionOf(stop, MISS), /"G1 #30", refused at /);
  assert.match(items(sectionOf(stop, PARK)), /the review of PR #21/);
  const told = message(idle(allowed), OPENERS.event.text);
  assert.match(told, /^Toolkit waiting session starts: .* or a side-session event right after one, as this is\. Start it first, before any other tool call, .*: G1 #30\./);
  assert.match(told, /Toolkit gates to start: the last turn end named the review of PR #21/);
  const remote = parkCase(t, { by: 'event', then: refuse(REMOTE) });
  assert.equal(sectionOf(remote.run(), MISS), '');
  assert.equal(message(idle(remote), OPENERS.event.text), '');
  // After an automated turn the app allows none, an event that follows it included.
  const later = parkCase(t, { by: 'peer', then: refuse(REFUSED) });
  opens(later, 'event', 0.2).writeTranscript();
  const quiet = later.run();
  assert.deepEqual([sectionOf(quiet, MISS), sectionOf(quiet, PARK)], ['', '']);
  assert.equal(message(idle(later), OPENERS.event.text), '');
});

// ---- none pile up ----

test('red-first: a parked gate whose work never comes is named for archiving', t => {
  const run = (then, docs) => {
    const fx = opens(fixture(t).controller(), 'peer', 60);
    then(fx);
    fx.writeTranscript().net([]).desktop({ createdAt: NOW - 90 * HOUR }, docs);
    return items(sectionOf(fx.run(), SIDE));
  };
  const parked = why => `- Gate 51: session_id ${CHILD(51)}, parked and never used: ${why}`;
  const spare = builder(51, { prs: [], completedTurns: 1 });
  assert.equal(run(fx => gate(fx, 51, 'G2', 'g2-11-1', { held: true, hoursAgo: 50 }), [spare]), parked('no go-ahead came in 50 hours'));
  assert.equal(run(fx => gate(fx, 51, 'G2', 'g2-11-1', { held: true, hoursAgo: 40 }), [spare]), '', 'still in time');
  const both = fx => { gate(fx, 1, 'G1', 'g1-11-a1'); gate(fx, 51, 'G2', 'g2-11-1', { held: true }); };
  assert.equal(run(both, [builder(1, { isArchived: true }), spare]), parked('the work it was parked for ended'));
  assert.equal(run(both, [builder(1, AT_WORK), spare]), '', 'its builder is at work');
  const named = fx => { gate(fx, 1, 'G1', 'g1-11-a1'); gate(fx, 51, 'G2', 'g2-11-pr21-1', { held: true }); };
  assert.equal(run(named, [builder(1, { prs: [{ prNumber: 21, state: 'MERGED', repo: 'toolkit-test-fixture/owed', own: true }] }), spare]), parked('its pull request is merged or closed'));
});

// ---- (d): no Needs-you item asks for a start ----

test('red-first (d): a Needs you item that asks the owner to say start for a gate is sent back with the step to do', t => {
  const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
  for (const ask of ['1. **Start the reviews:** say "start" and I launch the review of PR 2216.', '1. **Say go:** the recheck of PR 2215 waits for it.', '1. **G2 for #1808:**\n   reply `go` so its gate can begin.', '1. Give the go-ahead for the next build.', '1. Type "go ahead" to run the G1 for #1005.']) {
    assert.equal(ownerFormat.replyNote(`**Needs you:**\n\n${ask}`)?.outcome, 'START_ASK', ask);
  }
  for (const fine of ['1. **Merge PR 2216:** its review passed; reply "merge 2216" to go.', '1. **Take over:** type `controller takeover` in a new chat.', '1. **Test #1390:** start the app and check the review page loads.', '1. **Decide:** reply A or B for how the build names files.', '1. **Delete the old branch:** say go, the review is done.', '1. **Deploy the build:** say go.']) {
    assert.equal(ownerFormat.replyNote(`**Needs you:**\n\n${fine}`), null, fine);
  }
  assert.equal(ownerFormat.replyNote('You can say "start" for the review yourself.'), null, 'outside the list');
  // Through the turn-end check: the stop says what to do instead.
  const fx = opens(fixture(t).controller(), 'peer', 1).writeTranscript().net([]).desktop();
  const { outcome, output } = fx.run({ last_assistant_message: '**Needs you:**\n\n1. **Start:** say "start" for the review of PR 21.' });
  assert.equal(outcome, 'START_ASK');
  assert.match(output.reason, /A parked gate gets its go-ahead from you now, as a message, in any turn/);
});

// ---- (a) at the start itself ----

test('red-first (a): a gate that starts at once is followed by the step that parks its next gate in the same turn', () => {
  const launch = require('../scripts/toolkit-claude-gate-launch-hook.cjs');
  const { profiles } = require('../scripts/toolkit-gate-route.cjs').loadRegistry();
  const builderModel = profiles['owner-claude'].routes.BUILDER;
  const note = (hold = '') => {
    let written = '';
    const input = { hook_event_name: 'PostToolUse', tool_name: START, tool_input: { title: 'G1 #11', model: `claude-${builderModel.model.replace(/\./g, '-')}`, effort: 'high', prompt: `Gate: G1\nRoute: owner-claude BUILDER ${builderModel.model}/high\nAssignment: g1-11-a1\n${hold}` }, tool_response: `Started session "G1 #11" (session_id: ${CHILD(1)}, name: g).` };
    assert.equal(launch.main(['--event', 'PostToolUse'], () => JSON.stringify(input), text => { written += text; }), 0);
    return JSON.parse(written).hookSpecificOutput?.additionalContext || '';
  };
  assert.match(note(), /In this same turn, start its review \(a LIGHT change has none\) beside it, parked: its brief holds the line/);
  assert.doesNotMatch(note(HOLD), /In this same turn/, 'a parked gate parks nothing');
});
