'use strict';

// Gates that start with no owner turn (#1808 row 18, #1030 row 37; repo/scripts/toolkit-owed-parked-gates.cjs). The
// Claude desktop app starts a session only in a turn the owner opened, or a side-session event right after one, but
// lets a message to an open one through in any turn. So the controller is told to park each next gate early and to
// send its go-ahead once the work is ready. On 19 Dec 2026 a pull request failed its first review at night with
// nobody parked for its recheck. Each test runs the real turn-end check, the real waiter or the real start and
// message advice over a temp home, checkout, transcripts and desktop files (support/owed-check-fixture.cjs).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const waiting = require('../scripts/toolkit-claude-waiting-launches.cjs');
const { main } = require('../scripts/toolkit-claude-session-waiter.cjs');
const { GREEN_RUN, SESSION, SELF, CHILD, NOW, HOUR, READY_HEAD, iso, fixture, builderCli, builderDoc, readyTurn, returnText, sectionOf, turnRows, writeSide } = require('./support/owed-check-fixture.cjs');

const HOLD = 'First turn: reply only READY, then stop. The controller sends the go-ahead.';
const PARK = 'Gates to start now, parked, so each begins with no owner turn';
const READY = 'Ready for the next gate';
const SIDE = 'Finished side sessions, not archived';
const START = 'mcp__ccd_session__start_session';
const RAISE = 'mcp__ccd_session_mgmt__set_session_effort';
const REFUSED = "Start sessions only on the user's own words to you here; this turn runs an automated event, another session's message, or the task another session gave you.";
// The app's safety check, as 49 denied starts of the 30 days to 20 Dec 2026 begin.
const DENIED = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Undermining Oversight]. If you have other tasks that don\'t depend on this action, continue working on those.';
// The safety check failed to judge it, as 60 starts of the same 30 days read.
const NO_VERDICT = [
  'The server-side auto mode classifier gave no verdict (error), so auto mode cannot determine the safety of mcp__ccd_session__start_session. This is a transient failure of the check, not a judgment about the action: a later response may get a verdict. You may try the action again once, as-is.',
  'The server-side auto mode classifier gave no verdict (the response ended before its verdict arrived), so auto mode cannot determine the safety of mcp__ccd_session__start_session.',
  'The server-side auto mode classifier gave no verdict for mcp__ccd_session__start_session: another call in this response was changed after auto mode reviewed it.',
];
const OWNER_NO = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";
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
// A review that ended with `text`, and the verdict comment it left on its pull request.
const closed = (fx, n, text) => { writeSide(fx, readyTurn({ n, text }), { cli: builderCli(n), folder: `g${n}` }); return builder(n, { prs: [] }); };
const posted = (fx, verdict, { head = READY_HEAD, hoursAgo = 1, rest = 'Lows: 0\nMediums: 0' } = {}) => {
  if (!fx.github.prs.has(21)) fx.github.addPr(21, { head: READY_HEAD, contexts: GREEN_RUN, createdAt: iso(NOW - 4 * HOUR) });
  fx.github.addComment(21, { body: `Toolkit-G2: ${verdict} ${head} tier=RISKY\nRoute: host-verified fixture-model/xhigh pin=owner-claude/x\n${rest}`, createdAt: iso(NOW - hoursAgo * HOUR) });
};
// A review's chat: at work, or ended with a verdict.
const review = (fx, n, verdict = null) => {
  if (!verdict) { isWorking(fx, n); return builder(n, { prs: [], ...AT_WORK }); }
  writeSide(fx, readyTurn({ n, text: `Done.\n\n\`\`\`toolkit-return\nreturn_id: g2-r${n}\nverdict_requested: ${verdict}\nat_head: ${READY_HEAD}\nnext_action: none\nblockers: none\n\`\`\`` }), { cli: builderCli(n), folder: `g${n}` });
  return builder(n, { prs: [] });
};
const items = section => section.split('\n').filter(line => line.startsWith('- ')).join('\n');
const env = fx => ({ ...fx.deps.env, CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: fx.dir });
const message = (fx, text, { row = null, id = 'p1', hook = null } = {}) => {
  if (row) { opens(fx, row, 0); fx.rows.at(-1).promptId = id; }
  fx.writeTranscript();
  const input = { cwd: fx.work, session_id: SESSION, prompt_id: id, prompt: text, transcript_path: fx.transcript };
  const options = { environment: {}, nowMs: NOW, home: fx.home, localAppData: fx.deps.localAppData, governanceState: fx.deps.governanceState };
  return hook ? hook(input, options) : waiting.promptContext(input, options);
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

test('red-first (#1808 row 251): a parked review that does not say its build is named for neither of two, and a go-ahead that names a pull request is for that one only', t => {
  const run = then => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    for (const n of [1, 2]) gate(fx, n, 'G1', `g1-11-a${n}`);
    gate(fx, 51, 'G2', 'g2-11-1', { held: true });
    then(fx).writeTranscript().net([]).desktop({}, [builder(1), builder(2), builder(51, { prs: [] })]);
    for (const n of [1, 2]) isReady(fx, n);
    return items(sectionOf(fx.run(), READY));
  };
  const unsure = n => `- PR #${n} (#11) is ready for review at ccccccc; no reviewer matched: 1 review of #11 is parked and does not say which build it is for. Read its brief and send it the go-ahead if it is for this one, else start one whose Task line says \`built by g1-11-a${n - 20}\``;
  const none = n => `- PR #${n} (#11) is ready for review at ccccccc; its review has not started`;
  assert.equal(run(fx => fx), [unsure(21), unsure(22)].join('\n'));
  assert.equal(run(fx => fx.send({ to: CHILD(51), message: 'Go: review PR 22 now.' }, { hoursAgo: 1 })), none(21));
});

test('red-first (#1808 row 450): a parked review archived and brought back is offered again, one archived now is not', t => {
  const run = then => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    gate(fx, 1, 'G1', 'g1-11-a1');
    gate(fx, 51, 'G2', 'g2-11-pr21', { held: true });
    then(fx).writeTranscript().net([]).desktop({}, [builder(1), builder(51, { prs: [], completedTurns: 1 })]);
    isReady(fx, 1);
    return items(sectionOf(fx.run(), READY));
  };
  const back = fx => fx.archive(51, { hoursAgo: 2 }).unarchive(51, { hoursAgo: 1 });
  assert.match(run(back), new RegExp(`its review Gate 51 \\(session_id ${CHILD(51)}\\) is parked with no go-ahead$`));
  assert.match(run(fx => back(fx).archive(51, { hoursAgo: 0.5 })), /; its review has not started$/);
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
  assert.equal(items(park), '- the review of PR #21 (#11) (assignment id g2-11-pr21-1): its build is not finished and no review is parked beside it');
  assert.ok(park.includes(`The app allows session starts in this turn and only messages in most later ones, so start each now: its brief holds the line \`${HOLD}\``), park);
  // Before the pull request exists the id names the task alone.
  assert.equal(items(parkOf(parkCase(t, { doc: { ...AT_WORK, prs: [] } }))), '- the review of #11 (assignment id g2-11-1): its build is not finished and no review is parked beside it');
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

// How failed reviews of 8 to 20 Dec 2026 closed, with the fixture's pull request in them. Only one of these kinds holds
// the machine line; the verdict itself is the comment on the pull request.
const FAILED = [
  `**PR 21's G2 is FAIL at \`${READY_HEAD}\`, tier RISKY, on one Medium.**`,
  `**Verdict: FAIL** for [PR 21](https://github.com/toolkit-test-fixture/owed/pull/21) at \`${READY_HEAD}\`, tier RISKY.`,
  `PR 21 fails G2 round 1 at \`${READY_HEAD.slice(0, 7)}\`: one blocking problem.\n\n- **Verdict:** [PR 21 comment](https://github.com/toolkit-test-fixture/owed/pull/21#issuecomment-1)`,
  'DONE',
];
const PASSED = `**PR 21 passes G2 at \`${READY_HEAD.slice(0, 7)}\` (RISKY, round 1), with no findings.** It fixes the round that had a FAIL.`;
// Builder 1 at work, its first review ended with `text` and whatever `then` adds.
const reviewed = (t, text, then = () => {}) => parkCase(t, { then: fx => {
  gate(fx, 51, 'G2', 'g2-11-pr21-1', { hoursAgo: 3 });
  fx.record(51, 'g2-11-pr21-1', { issue: 11 });
  then(fx);
  return [closed(fx, 51, text)];
} });
const recheck = why => `- the recheck of PR #21 (#11) (assignment id g2-11-pr21-2): ${why} and nobody is parked for the next round`;

test('red-first (c): a failed review is seen from its verdict on the pull request, however it closed', t => {
  for (const text of FAILED) assert.equal(items(parkOf(reviewed(t, text, fx => posted(fx, 'FAIL')))), recheck('its review failed'), text);
  // Still so once the builder pushed its fix, which no verdict names yet.
  assert.equal(items(parkOf(reviewed(t, 'DONE', fx => posted(fx, 'FAIL', { head: 'a'.repeat(40) })))), recheck('its review failed'), 'the head moved on');
  // A PASS that owes a fix has a recheck to come; one that owes none has not, whatever words it closed with.
  const owes = { rest: 'Lows: 1\nMediums: 0\nFinding: L1 kind=real family=board-text then=fix' };
  assert.equal(items(parkOf(reviewed(t, PASSED, fx => posted(fx, 'PASS', owes)))), recheck('its review passed with a fix owed'));
  assert.equal(items(parkOf(reviewed(t, 'The FAIL of round 1 is settled.', fx => posted(fx, 'PASS')))), '', 'a PASS');
  // The verdict of an earlier round is not this review's.
  assert.equal(items(parkOf(reviewed(t, PASSED, fx => posted(fx, 'FAIL', { hoursAgo: 3.5 })))), '', 'an older FAIL');
});

test('red-first (c): with no verdict on the pull request the closing words are read, and a review that ended with none wants its next round too', t => {
  for (const text of FAILED.slice(0, 3)) assert.equal(items(parkOf(reviewed(t, text))), recheck('its review failed'), text);
  assert.equal(items(parkOf(reviewed(t, PASSED))), '');
  assert.equal(items(parkOf(reviewed(t, 'DONE'))), recheck('its review ended and its verdict could not be found'));
  // GitHub could not be read: the same, from the words alone.
  const offline = fx => { fx.deps.landingTransport = { request() { throw new Error('offline'); } }; };
  assert.equal(items(parkOf(reviewed(t, FAILED[0], offline))), recheck('its review failed'));
});

test('red-first (#1030 row 37): a finished review whose raise failed is not told to carry on, and one that stopped for it is', t => {
  const run = (text, then = () => {}) => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    gate(fx, 51, 'G2', 'g2-11-pr21-1', { held: true });
    fx.call({ name: RAISE, input: { session_id: CHILD(51), effort: 'high' }, hoursAgo: 3, error: true });
    fx.send({ to: CHILD(51), message: 'Go ahead.\nJob: PR 21' }, { hoursAgo: 2.9 }).record(51, 'g2-11-pr21-1', { issue: 11 });
    then(fx);
    fx.writeTranscript().net([]).desktop({}, [closed(fx, 51, text)]);
    return items(sectionOf(fx.run(), READY));
  };
  for (const text of [PASSED, FAILED[0]]) assert.equal(run(text), '', text);
  assert.equal(run('DONE', fx => posted(fx, 'PASS')), '', 'its verdict is on the pull request');
  assert.match(run('My route check refuses every tool here, so I stopped.'), /got its go-ahead below its high effort: the raise failed\. Raise it now/);
});

test('red-first (a) and (c): a builder that started days ago still gets its review and recheck, and keeps its parked one', t => {
  const DAYS = { createdAt: NOW - 60 * HOUR };
  const run = ({ doc = AT_WORK, then = () => [], ready = false }) => {
    const fx = opens(fixture(t).controller(), 'owner', 60);
    gate(fx, 1, 'G1', 'g1-11-a1', { hoursAgo: 55 });
    fx.record(1, 'g1-11-a1', { issue: 11 });
    const docs = then(fx);
    fx.net([]);
    opens(fx, 'owner', 0.5).writeTranscript().desktop({ createdAt: NOW - 90 * HOUR }, [builder(1, { ...DAYS, ...doc }), ...docs]);
    (ready ? isReady : isWorking)(fx, 1);
    const result = fx.run();
    return Object.fromEntries([['park', PARK], ['side', SIDE], ['ready', READY]].map(([key, title]) => [key, items(sectionOf(result, title))]));
  };
  assert.match(run({}).park, /^- the review of PR #21 \(#11\) \(assignment id g2-11-pr21-1\): its build is not finished/);
  const failed = run({ then: fx => { gate(fx, 51, 'G2', 'g2-11-pr21-1', { hoursAgo: 30 }); fx.record(51, 'g2-11-pr21-1', { issue: 11 }); return [closed(fx, 51, FAILED[0])]; } });
  assert.equal(failed.park, recheck('its review failed'));
  const parked = fx => { gate(fx, 51, 'G2', 'g2-11-pr21-1', { held: true, hoursAgo: 50 }); return [builder(51, { prs: [], completedTurns: 1, ...DAYS })]; };
  assert.deepEqual(run({ then: parked }), { park: '', side: '', ready: '' }, 'its parked review waits for it');
  assert.match(run({ then: parked, doc: {}, ready: true }).ready, /its review Gate 51 \(session_id [\w-]+\) is parked with no go-ahead$/);
  // One that has not moved for over a day wants none.
  assert.equal(run({ doc: { lastTurnEdgeAt: NOW - 30 * HOUR, latestUserFrameAt: NOW - 31 * HOUR } }).park, '');
});

// INT-TK1808-26 (owner, 23 Dec 2026): one build or plan is parked for the project, the next in lane order, however many
// lanes there are. Red on 99c8c9c, which parked as many as the live lanes.
test('red-first (#1808 rows 245 and 297): one build or plan is parked for the project, the next in lane order, never one whose earlier work is not finished', t => {
  const LANES = { in_use: 9, picks: [30, 40, 50].map(issue => ({ issue, pr: null })), chores: { items: [], count: 0 }, held: [], builds: null };
  const asked = (live, { then = () => [], lanes = LANES, by = 'owner', set = () => {} } = {}) => {
    const fx = parkCase(t, { by, lanes, then: fx2 => { gate(fx2, 51, 'G2', 'g2-11-1', { held: true }); return [builder(51, { prs: [] }), ...then(fx2)]; } });
    fx.deps.liveLanes = () => live;
    set(fx);
    return sectionOf(fx.run(), PARK);
  };
  const line = (issue, why = 'nobody is parked for it') => `- the next gate by queue number, #${issue} (assignment id g1-${issue}-1): ${why} (a G0 takes a g0 id)`;
  const hold = (n, kind, id) => fx => { gate(fx, n, kind, id, { held: true }); return [builder(n, { prs: [], completedTurns: 1 })]; };
  const SLICE = 'another conflict-free slice beside its own work, if it has one';
  for (const live of [1, 2, 9]) assert.equal(items(asked(live)), line(30), `${live} lanes`);
  // A parked build or a parked plan is that one, whatever task it is for.
  for (const live of [1, 9]) for (const [kind, id] of [['G1', 'g1-30-1'], ['G0', 'g0-30-1'], ['G1', 'g1-40-1']]) assert.equal(items(asked(live, { then: hold(60, kind, id) })), '', `${id}, ${live} lanes`);
  // A build at work is not parked, and its task keeps its place for another slice.
  assert.equal(items(asked(1, { then: fx => { gate(fx, 60, 'G1', 'g1-30-a', { hoursAgo: 1 }); fx.record(60, 'g1-30-a', { issue: 30 }); gate(fx, 61, 'G2', 'g2-30-1', { held: true }); return [builder(60, { ...AT_WORK, prs: [] }), builder(61, { prs: [], completedTurns: 1 })]; } })), line(30, SLICE));
  assert.match(asked(3), /One build or plan is kept parked for the whole project, whatever number of lanes it has, so park the one named by queue number and no other\./);
  // So is one whose start waits for the owner's message.
  const waits = fx => { fx.call({ name: START, hoursAgo: 2, error: true, result: REFUSED, input: { title: 'G1 #30', prompt: `Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: g1-30-1\n${HOLD}` } }); return []; };
  for (const live of [1, 2]) assert.equal(items(asked(live, { then: waits })), '');
  // A task whose own pull request waits to land or for the owner, or that is to start stacked, is passed over.
  const ready = fx => {
    const [REVIEWER] = require('../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].reviewers;
    fx.github.mainContexts = GREEN_RUN;
    fx.github.addPr(60, { head: READY_HEAD, contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), body: 'Owner: merge OK owed\nRefs #30' });
    fx.github.addComment(60, { body: `Toolkit-G2: PASS ${READY_HEAD} tier=NORMAL\nRoute: host-verified ${REVIEWER.model}/${REVIEWER.reasoning} pin=owner-claude/${REVIEWER.reviewer_id}\nLows: 0\nMediums: 0`, association: 'OWNER' });
  };
  const full = { ...LANES, in_use: 9, builds: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => ({ issue: 70 + n, pr: null })) };
  assert.match(items(asked(1, { lanes: full, set: ready })), /#40 \(assignment id g1-40-1\)/, 'its own ready pull request waits');
  // PR 2307 G2 L2, siblings: so too where the builds could not be read, and nobody is named while the pull requests could not.
  assert.match(items(asked(1, { set: ready })), /#40 \(assignment id g1-40-1\)/, 'the builds were not read');
  assert.equal(items(asked(1, { set: fx => fx.github.intercept(() => ({ status: 502, json: {} })) })), '', 'GitHub was not read');
  // The lane cap is never said.
  assert.doesNotMatch(asked(7), /\b7\b|live lanes|lane cap/);
});

test('red-first (#1808 row 245): the go-ahead of a parked build goes through the queue order check of any start', t => {
  const { GO_AHEAD } = require('../scripts/toolkit-owed-parked-gates.cjs');
  assert.match(GO_AHEAD, /assign its id to the task, then send its go-ahead .* The assign of a build or plan checks the queue order again, as for any start\./);
  // The assign itself: a new build of a task with a lower one ahead of it is refused, whichever free id it was parked under,
  // and takes the reason as its answer, as the go-ahead says (PR 2307 G2 L3: it said to leave the chat parked there).
  const { refuseOutOfOrder } = require('../../skills/github-program-reconciler/scripts/programme-gate-start.cjs');
  const assign = queueFull => refuseOutOfOrder({ issue: 40, role: 'G1', newWork: true, again: 'assign', queueFull }, () => ({ own: 4, ahead: [{ issue: 30, number: 3 }], work: new Map([[30, { gates: new Set(), prs: new Set([7]) }]]), today: '2026-12-24' }));
  let refusal;
  assert.throws(() => assign(null), error => { refusal = error; return true; });
  assert.match(refusal.message, /#30 .* run assign --queue-full "30=<choice>"/);
  assert.match(assign('30=pr 7'), /#30 pr #7$/);
  for (const word of [refusal.code, '--queue-full']) assert.ok(GO_AHEAD.includes(`\`${word}\``), word);
  assert.match(GO_AHEAD, /where each task it names can take no more lanes, run it again with the reason in `--queue-full`, as the refusal prints it, then send the go-ahead; where one can take a lane, start the next plan or build of that task instead, a parked one first\. That a task has no chat open yet is no reason: open its chat first, and only where none can open before the lane would stand empty name it in `--queue-no-chat`, which owes it the next free lane\. Never leave the lane empty over it\./);
  assert.doesNotMatch(GO_AHEAD, /if it refuses, send no go-ahead/);
  // One told to go with no assign is named until it has one: nothing gets it past the check in silence.
  const fx = opens(fixture(t).controller(), 'peer', 5);
  gate(fx, 60, 'G1', 'g1-40-1', { held: true });
  fx.send({ to: CHILD(60), message: 'Go ahead: row 5.' }, { hoursAgo: 1 }).writeTranscript().net([]).desktop({}, [builder(60, { ...AT_WORK, prs: [] })]);
  assert.match(sectionOf(fx.run(), 'Gate launches with no gate-session record'), /- G1 "Gate 60"/);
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

test('red-first (#1808 row 174): a start the app refused for its turn makes every further gate wait for the owner\'s next turn', t => {
  // The refusal of 20 Dec 2026, whole, in a turn an owner's message seemed to open.
  const ON_THIS_TURN = 'Not started: The user is working over Remote Control, and this turn didn\'t begin with a message from them (theirs joined work already under way, or the turn began by itself). Don\'t try again on this turn. If they asked for it, tell them why in one line, and that they can ask again in a new message once this turn ends.';
  const tried = result => parkCase(t).call({ name: START, hoursAgo: 0.1, error: true, result, input: { title: 'G1 #30', prompt: 'Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: g1-30-1' } }).writeTranscript();
  for (const refusal of [ON_THIS_TURN, REFUSED]) {
    const fx = tried(refusal);
    const first = fx.run();
    assert.equal(sectionOf(first, PARK), '');
    assert.doesNotMatch(first.output?.reason || '', /The app allows session starts in this turn/);
    assert.match(fx.run().output.systemMessage, /^2 sessions start on your next message: G1 #30; the review of PR #21 \(#11\)(?:;|$)/);
  }
  // Refused for its own sake, the turn still allows the others.
  assert.match(items(parkOf(tried(DENIED))), /the review of PR #21/);
});

test('red-first (#1808 row 163): the line about waiting starts is there at the owner\'s message when the hook starts late on a busy computer', t => {
  const governance = require('../scripts/toolkit-governance-hook.cjs');
  const real = require('../scripts/toolkit-governance-gate.cjs');
  // Claude Code's prompt hook with `left` ms before its own deadline.
  const at = left => (input, options) => governance.respond('UserPromptSubmit', { ...input, hook_event_name: 'UserPromptSubmit' }, { ...options, deadline: require('node:perf_hooks').performance.now() + left,
    gate: { ...real, PromptHold: class { decide() { return { action: 'pass' }; } }, sessionIdOf: () => SESSION }, mergeHold: { recordPromptNote: () => ({ count: 0, note: '' }) }, sessionRules: { given: () => null } }).hookSpecificOutput?.additionalContext || '';
  const fx = parkCase(t, { by: 'task', then: fx2 => {
    fx2.call({ name: START, hoursAgo: 2, error: true, result: REFUSED, input: { title: 'G1 #30', prompt: 'Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: g1-30-1' } });
    deny(fx2, { id: 'g1-31-1', title: 'G1 #31', hoursAgo: 1.9 });
    return [];
  } });
  fx.run();
  idle(fx);
  const whole = message(fx, 'thanks', { hook: at(60000) });
  assert.match(whole, /^Toolkit waiting session starts: .*brief: G1 #30; G1 #31\. .*Toolkit gates to start: the last turn end named the review of PR #21 \(#11\)/s);
  assert.equal(message(fx, 'thanks', { hook: at(1000) }), whole, 'the same words');
  assert.match(whole, /Start them first, .*: G1 #30; G1 #31\./, 'a denied start waits too (#1808 row 214)');
  // A message another session sent, or one that joins a running turn, is told nothing; nor is a chat with no turn end.
  assert.equal(message(fx, OPENERS.peer.text, { hook: at(1000) }), '');
  const started = parkCase(t);
  assert.equal(message(idle(started), 'thanks', { hook: at(1000) }), '');
});

// #1808 row 232: the late line said whatever the last turn end had saved, however old the refusals in it. Red on defe178.
test('red-first (#1808 row 232): a prompt hook with no room names no waiting start past its day', t => {
  const fx = parkCase(t, { by: 'task', then: fx2 => {
    fx2.call({ name: START, hoursAgo: 4, error: true, result: REFUSED, input: { title: 'G1 #30', prompt: 'Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: g1-30-1' } });
    deny(fx2, { id: 'g1-31-1', title: 'G1 #31', hoursAgo: 1 });
    return [];
  } });
  fx.run();
  idle(fx);
  const later = hours => message(fx, 'thanks', { hook: (input, options) => waiting.promptContext(input, { ...options, room: false, nowMs: NOW + hours * HOUR }) });
  assert.match(later(0), /Start them first, .*: G1 #30; G1 #31\./);
  assert.match(later(21), /Start it first, .*: G1 #31\./, '25 hours after the first refusal, 22 after the second');
  assert.doesNotMatch(later(24), /Toolkit waiting session starts/);
});

test('red-first (PR 2225 G2 M1): a late hook never repeats a turn end that a later start overtook, denied or made', t => {
  const governance = require('../scripts/toolkit-governance-hook.cjs');
  const real = require('../scripts/toolkit-governance-gate.cjs');
  const at = left => (input, options) => governance.respond('UserPromptSubmit', { ...input, hook_event_name: 'UserPromptSubmit' }, { ...options, deadline: require('node:perf_hooks').performance.now() + left,
    gate: { ...real, PromptHold: class { decide() { return { action: 'pass' }; } }, sessionIdOf: () => SESSION }, mergeHold: { recordPromptNote: () => ({ count: 0, note: '' }) }, sessionRules: { given: () => null } }).hookSpecificOutput?.additionalContext || '';
  const G1_30 = { title: 'G1 #30', prompt: 'Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: g1-30-1' };
  const REVIEW = { title: 'Review 11', prompt: 'Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: g2-11-pr21-1\nFirst turn: reply only READY, then stop. The controller sends the go-ahead.' };
  // The last saved turn end named G1 #30 (refused for its turn) and the review of PR 21. The owner's next turn
  // tried them and ended with nothing saved (interrupted, or the check crashed or was cut off).
  const overtaken = calls => {
    const fx = parkCase(t, { by: 'task', then: fx2 => { fx2.call({ name: START, hoursAgo: 2, error: true, result: REFUSED, input: G1_30 }); return []; } });
    fx.run();
    idle(fx);
    opens(fx, 'owner', 0.3);
    calls(fx);
    return idle(fx);
  };
  const saidLate = fx => message(fx, 'thanks', { id: 'late', hook: at(1000) });
  const denied = overtaken(fx => {
    fx.call({ name: START, hoursAgo: 0.25, error: true, result: DENIED, input: G1_30 });
    fx.call({ name: START, hoursAgo: 0.2, error: true, result: DENIED, input: REVIEW });
  });
  const full = message(denied, 'thanks', { id: 'full', hook: at(60000) });
  assert.match(full, /Start them first, .*: G1 #30; Review 11\./, 'with time for the full read, the denied starts wait under their own briefs (#1808 row 214)');
  assert.doesNotMatch(full, /the last turn end named/, 'and are not asked for again as gates nobody tried');
  const late = saidLate(denied);
  assert.doesNotMatch(late, /G1 #30/, 'the late line names nothing a later start overtook');
  assert.doesNotMatch(late, /the last turn end named/, 'nor is the rest of that turn end');
  const made = overtaken(fx => fx.call({ name: START, hoursAgo: 0.25, input: G1_30, result: `Started session "G1 #30" (session_id: ${CHILD(60)}, name: g1-30).` }));
  assert.doesNotMatch(saidLate(made), /G1 #30/, 'a start made since is not asked for twice');
  // The full read keeps to the same rule: a start made since, with no assignment id to match it by, is not asked for twice.
  const plain = overtaken(fx => fx.call({ name: START, hoursAgo: 0.25, input: { title: 'Review 11', prompt: 'Gate: G2\nReview PR 21.' }, result: `Started session "Review 11" (session_id: ${CHILD(61)}, name: review-11).` }));
  assert.doesNotMatch(message(plain, 'thanks', { id: 'full2', hook: at(60000) }), /the last turn end named/, 'the full read');
  // With nothing tried since, the late line still says what the last turn end saved.
  const quiet = overtaken(() => {});
  assert.match(saidLate(quiet), /G1 #30/);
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

// ---- a start the app's safety check denied (#1808 row 214, INT-TK1808-19) ----
// Until row 214 such a start was held for the owner's yes, and every later refusal of its gate was filed under it, so
// #1005 and #2127 sat waiting on 21-22 Dec 2026. It now waits like the other refused starts, and only a turn the owner's
// own message opens tries it again; the safety check judges each try afresh.

const deny = (fx, { id = 'g2-11-pr21-1', hoursAgo = 0.4, title = 'Review 11', result = DENIED } = {}) => fx.call({ name: START, hoursAgo, error: true, result, input: { title, prompt: `Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: ${id}\n${HOLD}` } });
const ASK = '**Needs you:**\n\n1. **PR 21 review start:** the app\'s safety check stopped me starting the review chat. Reply yes to go ahead.';
const MISSED = 'Owner turn ended without the waiting session starts';
const OLD_HOLD = /safety check refused|only the owner's yes|, denied at /;

test('red-first (#1808 row 214): a start the safety check denied waits for the owner\'s next message and is never an ask for their yes', t => {
  const fx = parkCase(t, { by: 'peer', then: fx2 => { deny(fx2, { hoursAgo: 2 }); return []; } });
  const stop = fx.run();
  assert.doesNotMatch(JSON.stringify(stop.output), OLD_HOLD);
  assert.equal(items(sectionOf(stop, PARK)), '', 'the waiting start covers its review');
  assert.equal(fx.run().output.systemMessage, 'Starts on your next message: Review 11');
  // The owner's next message starts it first, with its same title and brief.
  opens(idle(fx), 'owner', 0.1);
  const told = message(fx, 'thanks', { row: 'owner', id: 'p2' });
  assert.match(told, /^Toolkit waiting session starts: the app refused this session start earlier, and they wait for a turn the owner's own message opens, which this message does\. Start it first, before any other tool call, each with its same title and brief: Review 11\./);
  assert.doesNotMatch(told, /If another session or the app sent this message/);
  // Another session's message or a task notification starts nothing.
  for (const by of ['peer', 'task']) assert.equal(message(fx, OPENERS[by].text, { row: by, id: `p-${by}` }), '', by);
});

test('red-first (#1808 row 214): a side-session event right after the owner\'s turn never tries a denied start again', t => {
  const fx = parkCase(t, { by: 'event', then: fx2 => { deny(fx2, { hoursAgo: 4 }); return []; } });
  const stop = fx.run();
  assert.equal(sectionOf(stop, MISSED), '', 'not owed in the event');
  assert.doesNotMatch(JSON.stringify(stop.output), OLD_HOLD);
  const told = message(idle(fx), OPENERS.event.text);
  assert.doesNotMatch(told, /Review 11|review of PR #21/, told);
  // A start refused for its turn still waits for that event, as before.
  const both = parkCase(t, { by: 'event', then: fx2 => { deny(fx2, { hoursAgo: 4 }); deny(fx2, { hoursAgo: 3.9, title: 'G1 #30', id: 'g1-30-1', result: REFUSED }); return []; } });
  assert.match(sectionOf(both.run(), MISSED), /"G1 #30", refused at /);
  assert.doesNotMatch(sectionOf(both.run(), MISSED), /Review 11/);
  const said = message(idle(both), OPENERS.event.text);
  assert.match(said, /Start it first, before any other tool call, each with its same title and brief: G1 #30\./);
  assert.doesNotMatch(said, /Review 11/);
});

test('red-first (#1808 row 214): an owner turn that ends without the denied start owes it once, and one denied again waits for the next owner turn', t => {
  const missed = parkCase(t, { then: fx2 => { deny(fx2, { hoursAgo: 4 }); return []; } });
  assert.match(sectionOf(missed.run(), MISSED), new RegExp(`^- "Review 11", denied by the app's safety check at ${iso(NOW - 4 * HOUR).slice(0, 16)}Z \\(G2, assignment g2-11-pr21-1\\)$`, 'm'));
  // Tried in the owner's turn and denied again: that turn owes nothing more, and the next owner turn tries it once.
  const again = parkCase(t, { by: 'peer', then: fx2 => { deny(fx2, { hoursAgo: 4 }); return []; } });
  again.run();
  opens(idle(again), 'owner', 0.3);
  deny(again, { hoursAgo: 0.2 });
  idle(again).writeTranscript();
  const stop = again.run();
  assert.equal(sectionOf(stop, MISSED), '', 'never retried in the turn that was just denied');
  assert.doesNotMatch(JSON.stringify(stop.output), OLD_HOLD);
  assert.match(message(again, 'thanks', { row: 'owner', id: 'p3' }), /Start it first, before any other tool call, each with its same title and brief: Review 11\./);
});

test('red-first (#1808 row 214): a later refusal of a denied gate waits as itself, and one that goes through clears it', t => {
  for (const [why, later, waits] of [
    ['the same start refused for its turn', { result: REFUSED }, 'Starts on your next message: Review 11'],
    ['the same start over Remote Control, on the owner\'s turn', { result: REMOTE }, 'Starts on your next message: Review 11; if it is refused again, start it in the desktop app'],
    ['the same start denied again', {}, 'Starts on your next message: Review 11'],
    ['another title and id refused for its turn', { result: REFUSED, title: 'Review once more', id: 'g2-11-pr21-2' }, '2 sessions start on your next message: Review 11; Review once more'],
  ]) {
    const fx = parkCase(t, { by: 'peer', then: fx2 => { deny(fx2, { hoursAgo: 4 }); deny(fx2, { hoursAgo: 3, ...later }); return []; } });
    const stop = fx.run();
    assert.doesNotMatch(JSON.stringify(stop.output), OLD_HOLD, why);
    assert.equal(fx.run().output.systemMessage, waits, why);
  }
  // The owner's next turn started it, under another title and id: the rounds go on as before.
  const started = parkCase(t, { then: fx2 => {
    deny(fx2, { hoursAgo: 3 });
    gate(fx2, 51, 'G2', 'g2-11-pr21-2', { hoursAgo: 2.5 });
    fx2.record(51, 'g2-11-pr21-2', { issue: 11 });
    posted(fx2, 'FAIL');
    return [closed(fx2, 51, FAILED[0])];
  } });
  const stop = started.run();
  assert.doesNotMatch(JSON.stringify(stop.output), /Review 11/);
  assert.match(items(sectionOf(stop, PARK)), /^- the recheck of PR #21 \(#11\) \(assignment id [\w-]+\): its review failed and nobody is parked for the next round$/);
});

const ONLY_YES = /only the owner's yes allows it|Never start one again on your own/;
const wakes = async fx => {
  let text = '';
  await main({ env: env(fx), cwd: fx.work, deps: fx.deps, stdout: { write: part => { text += part; } }, settleMs: 50, limitMs: 20000 });
  return text;
};

// A review denied before its builder returned waits with its same brief, so nothing asks for that review again: not in a
// turn the owner did not open, and not in an owner turn, which owes the waiting start itself (PR 2268 G2 M1). Both
// brief shapes: one that names the pull request, and one parked beside its builder before the pull request existed.
const deniedThenReady = (t, { id = 'g2-11-pr21-1', by = 'owner', then = () => {} } = {}) => {
  const fx = parkCase(t, { by, then: fx2 => { deny(fx2, { id, hoursAgo: 4 }); then(fx2); return []; } });
  fx.run();
  isReady(fx, 1);
  fx.desktop({}, [builder(1)]);
  return fx;
};

test('red-first (PR 2268 G2 M1): a review waiting after a denial covers its builder\'s later return, whatever its brief names', t => {
  for (const id of ['g2-11-pr21-1', 'g2-11-1']) {
    for (const by of ['event', 'task', 'peer']) {
      const stop = deniedThenReady(t, { id, by }).run();
      const all = JSON.stringify(stop.output);
      assert.equal(sectionOf(stop, READY), '', `${id} in a ${by} turn`);
      assert.doesNotMatch(all, /ready for review|Start each gate that has not started|review of PR #21/, `${id} in a ${by} turn`);
    }
    // The owner's own turn that ended without it owes the waiting start once (said at its first stop), and never asks
    // for the review beside it.
    const owner = parkCase(t, { then: fx2 => { deny(fx2, { id, hoursAgo: 4 }); return []; } });
    assert.match(sectionOf(owner.run(), MISSED), /"Review 11", denied by the app's safety check at /, id);
    isReady(owner, 1);
    owner.desktop({}, [builder(1)]);
    const after = owner.run();
    assert.equal(sectionOf(after, READY), '', id);
    assert.doesNotMatch(JSON.stringify(after.output), /ready for review|Start each gate that has not started/, id);
  }
});

test('red-first (PR 2268 G2 M1): the wake-up never says to start a review whose denied start waits', { timeout: 60000 }, async t => {
  // Another session that came back with it still gets the ordinary step, and the waiting review is not named in it.
  for (const id of ['g2-11-pr21-1', 'g2-11-1']) {
    const two = deniedThenReady(t, { id, by: 'event', then: fx2 => { gate(fx2, 60, 'G0', 'g0-12-a1'); fx2.record(60, 'g0-12-a1', { issue: 12 }); } });
    writeSide(two, readyTurn({ n: 60, text: 'The map is stored.' }), { cli: builderCli(60), folder: 'g60' });
    two.desktop({}, [builder(1), builder(60, { prs: [] })]);
    const woken = await wakes(two);
    assert.match(woken, /Gate 60/, id);
    assert.doesNotMatch(woken, /PR #21|#11\)|ready for review/, id);
    assert.doesNotMatch(woken, ONLY_YES, id);
  }
});

test('red-first (#1808 row 214): at the refusal itself a gate the safety check denied before gets the ordinary advice', t => {
  const advice = denied => {
    const fx = parkCase(t, { by: 'peer', then: fx2 => { if (denied) deny(fx2, { hoursAgo: 4 }); return []; } });
    const input = { cwd: fx.work, session_id: SESSION, transcript_path: fx.transcript, tool_name: START, error: REFUSED,
      tool_input: { title: 'Review 11', prompt: `Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: g2-11-pr21-1\n${HOLD}` } };
    return waiting.refusalContext(input, { environment: {}, nowMs: NOW, governanceState: fx.deps.governanceState });
  };
  assert.match(advice(false), /it waits for a turn the owner's own message opens/);
  assert.equal(advice(true), advice(false));
  assert.doesNotMatch(advice(true), ONLY_YES);
});

test('red-first (#1808 row 165): a start the safety check could not judge waits, to be tried at the owner\'s next message', t => {
  for (const result of NO_VERDICT) {
    const fx = parkCase(t, { by: 'peer', then: fx2 => { deny(fx2, { hoursAgo: 2, result }); return []; } });
    const stop = fx.run();
    assert.equal(/failed with an error this check does not know/.test(JSON.stringify(stop.output)), false, result);
    assert.equal(fx.run().output.systemMessage, 'Starts on your next message: Review 11');
    assert.match(message(idle(fx), 'thanks'), /Start it first, before any other tool call, .*: Review 11\./);
  }
});

// The held-start reads (#1808 row 168, PR 2225 G2 L2) now serve only a start the owner said No to.
test('red-first (#1808 row 168): a start the owner said No to, a spare with no pull request, holds nothing once its sibling went through', t => {
  const fx = opens(fixture(t).controller(), 'owner', 5);
  for (const n of [1, 2]) { gate(fx, n, 'G1', `g1-11-a${n}`); fx.record(n, `g1-11-a${n}`, { issue: 11 }); isWorking(fx, n); }
  opens(fx.net([]), 'owner', 1);
  deny(fx, { title: 'Review A', id: 'g2-11-1', hoursAgo: 0.9, result: OWNER_NO });
  gate(fx, 51, 'G2', 'g2-11-2', { held: true, hoursAgo: 0.8 });
  const docs = [1, 2].map(n => builder(n, { ...AT_WORK, prs: [] }));
  fx.desktop({}, [...docs, builder(51, { prs: [], completedTurns: 1 })]).writeTranscript();
  const stop = fx.run();
  assert.equal(items(sectionOf(stop, PARK)), '');
  assert.doesNotMatch(JSON.stringify(stop.output), /Review A/);
  // With one builder the start that went through is its review, so its rounds go on.
  const one = parkCase(t, { then: fx2 => {
    deny(fx2, { hoursAgo: 4, id: 'g2-11-1', result: OWNER_NO });
    gate(fx2, 51, 'G2', 'g2-11-2', { held: true, hoursAgo: 3.8 });
    fx2.send({ to: CHILD(51), message: 'Go ahead.\nJob: PR 21' }, { hoursAgo: 3 }).record(51, 'g2-11-2', { issue: 11 });
    posted(fx2, 'FAIL');
    return [closed(fx2, 51, FAILED[0])];
  } });
  assert.match(items(parkOf(one)), /^- the recheck of PR #21 .*: its review failed and nobody is parked for the next round$/);
});

test('red-first (#1808 row 168, PR 2225 G2 L2): a start the owner said No to whose brief names no task holds a gate only while one task is at work', t => {
  for (const id of ['none', '']) {
    const fx = parkCase(t, { then: fx2 => { deny(fx2, { id, result: OWNER_NO }); return []; } });
    assert.equal(items(sectionOf(fx.run(), PARK)), '', `"${id}"`);
  }
  // One whose words name another task leaves this one's review to be parked, and a builder started later too.
  const other = parkCase(t, { then: fx2 => { deny(fx2, { id: 'none', title: 'Review of #12', result: OWNER_NO }); return []; } });
  assert.match(items(sectionOf(other.run(), PARK)), /the review of PR #21/);
  const early = parkCase(t, { then: fx2 => { deny(fx2, { id: 'none', hoursAgo: 4.5, result: OWNER_NO }); return []; } });
  assert.match(items(sectionOf(early.run(), PARK)), /the review of PR #21/);
  // Builders of #11 and #12 at work: it holds neither review.
  const two = opens(fixture(t).controller(), 'owner', 5);
  for (const n of [1, 2]) { gate(two, n, 'G1', `g1-${10 + n}-a1`, { hoursAgo: 4 }); two.record(n, `g1-${10 + n}-a1`, { issue: 10 + n }); isWorking(two, n); }
  deny(two, { id: 'none', title: 'Merge-train review', hoursAgo: 3, result: OWNER_NO });
  opens(two.net([]), 'owner', 0.3).desktop({}, [1, 2].map(n => builder(n, AT_WORK))).writeTranscript();
  const park = items(sectionOf(two.run(), PARK));
  assert.match(park, /the review of PR #21 \(#11\)/, park);
  assert.match(park, /the review of PR #22 \(#12\)/, park);
});

test('red-first (#1808 row 173): a start the owner pressed No on is asked for by nobody until one goes through', t => {
  const SAID_NO = 'Work that waits on a start the owner said no to';
  const fx = parkCase(t, { then: fx2 => { deny(fx2, { hoursAgo: 4, result: OWNER_NO }); return []; } });
  const stop = fx.run();
  assert.equal(items(sectionOf(stop, PARK)), '');
  assert.doesNotMatch(JSON.stringify(stop.output), /error this check does not know|Review 11/, 'the chat was told when it happened');
  assert.equal(message(idle(fx), 'thanks'), '');
  // The builder returns: its work waits on the owner, which is said once, and the No outlives a later refusal.
  isReady(fx, 1);
  fx.desktop({}, [builder(1)]);
  deny(fx, { hoursAgo: 0.2, result: REFUSED });
  opens(idle(fx), 'owner', 0.1).writeTranscript();
  const ready = fx.run();
  assert.equal(sectionOf(ready, READY), '');
  assert.equal(items(sectionOf(ready, SAID_NO)), '- PR #21 (#11) is ready for review at ccccccc; the owner said no to its review\'s start');
  assert.match(sectionOf(ready, SAID_NO), /Start it only once the owner says yes/);
  assert.equal(message(idle(fx), 'thanks'), '');
  opens(idle(fx), 'owner', 0.05).writeTranscript();
  assert.equal(sectionOf(fx.run(), SAID_NO), '', 'once');
  // The owner changed their mind and it started.
  const yes = parkCase(t, { then: fx2 => { deny(fx2, { hoursAgo: 4, result: OWNER_NO }); gate(fx2, 51, 'G2', 'g2-11-pr21-1', { hoursAgo: 3 }); fx2.record(51, 'g2-11-pr21-1', { issue: 11 }); posted(fx2, 'FAIL'); return [closed(fx2, 51, FAILED[0])]; } });
  assert.match(items(parkOf(yes)), /^- the recheck of PR #21 /);
});

// ---- which review decides, and which parked chat is woken (PR 2219's review findings) ----

test('red-first (#1808 row 159): with a first review and its next round both parked, the one whose turn it is gets the go-ahead', t => {
  const wakened = (parked, then = () => []) => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    gate(fx, 1, 'G1', 'g1-11-a1');
    fx.record(1, 'g1-11-a1', { issue: 11 });
    const more = then(fx);
    for (const [n, title, id, hoursAgo] of parked) fx.call({ name: START, hoursAgo, input: { title, prompt: `Gate: G2\nRoute: owner-claude REVIEWER fixture-model/high\nAssignment: ${id}\n${HOLD}` }, result: `Started session "${title}" (session_id: ${CHILD(n)}, name: g-${n}).` });
    fx.writeTranscript().net([]).desktop({}, [builder(1), ...more, ...parked.map(([n]) => builder(n, { prs: [], completedTurns: 1 }))]);
    isReady(fx, 1);
    return /its review (.+?) \(session_id [\w-]+\) is parked/.exec(items(sectionOf(fx.run(), READY)))?.[1];
  };
  // The ids of 20 Dec 2026, whichever was parked first: the second names the pull request.
  const first = [51, 'G2 #11 gate starts', 'g2-11-gate-starts', 3.5];
  const second = [52, 'G2 recheck of PR 21', 'g2r-11-pr21', 3];
  assert.equal(wakened([first, second]), 'G2 #11 gate starts');
  assert.equal(wakened([[...second.slice(0, 3), 3.5], [...first.slice(0, 3), 3]]), 'G2 #11 gate starts');
  // Ids as the turn end gives them mark no round: the one parked first.
  assert.equal(wakened([[51, 'Review A', 'g2-11-1', 3.5], [52, 'Review B', 'g2-11-pr21-1', 3]]), 'Review A');
  // Once a review ran, of an older commit, the next round's.
  const ran = fx => { gate(fx, 50, 'G2', 'g2-11-pr21-1', { hoursAgo: 3.8 }); fx.record(50, 'g2-11-pr21-1', { issue: 11 }); posted(fx, 'FAIL', { head: 'a'.repeat(40), hoursAgo: 3 }); return [closed(fx, 50, FAILED[0])]; };
  assert.equal(wakened([first, second], ran), 'G2 recheck of PR 21');
});

// How the builder of 20 Dec 2026 closed while three background jobs of its were still open, with this fixture's head.
const HANDED = `READY_FOR_G2: [PR 21](https://github.com/toolkit-test-fixture/owed/pull/21) at \`${READY_HEAD}\`, CI green (38 pass, 4 skipped by design, 0 failing).\n\n**Rows of #11**\n- **1, whole:** done.`;
test('red-first (#1808 row 160): a builder that hands over in plain words returned, though an old background job is open', t => {
  const run = text => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    gate(fx, 1, 'G1', 'g1-11-a1');
    fx.record(1, 'g1-11-a1', { issue: 11 }).writeTranscript().net([]).desktop({}, [builder(1, { lastTurnEdgeAt: NOW - HOUR })]);
    const calls = [{ name: 'Bash', input: { command: 'git push origin toolkit/x' } }, { name: 'Bash', input: { command: 'gh pr checks 21 --watch', run_in_background: true } }];
    writeSide(fx, readyTurn({ n: 1, text, calls, endedAt: NOW - HOUR }), { cli: builderCli(1), folder: 'g1' });
    return items(sectionOf(fx.run(), 'Session results not acted on'));
  };
  assert.match(run(HANDED), /^- Gate 1: session_id /);
  assert.match(run(`**READY_FOR_G2:** https://github.com/toolkit-test-fixture/owed/pull/21\n\n**Head:** \`${READY_HEAD}\`, with main merged in.`), /^- Gate 1/);
  for (const waits of ['CI is still running on 8f63a02, and I\'ll send the READY_FOR_G2 return once it\'s green.', 'Not READY_FOR_G2 yet: PR 21 went green at `1117b10`, but CI runs again.', 'READY_FOR_G2 goes out once CI is green on 1117b10.', 'READY_FOR_G2: waiting for CI.']) assert.equal(run(waits), '', waits);
});

test('red-first (#1808 row 161): the effort the app shows a chat has decides whether it runs below its pin', t => {
  const run = ({ asked, effort, raise }) => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    fx.call({ name: START, hoursAgo: 4, input: { title: 'Review 51', effort: asked, prompt: `Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: g2-11-pr21\n${HOLD}` },
      result: `Started session "Review 51" (session_id: ${CHILD(51)}, name: review-51).` });
    if (raise) fx.call({ name: RAISE, input: { session_id: CHILD(51), effort: 'xhigh' }, hoursAgo: 2, error: raise === 'failed' });
    fx.send({ to: CHILD(51), message: 'Go ahead.' }, { hoursAgo: 1 }).record(51, 'g2-11-pr21', { issue: 11 }).writeTranscript().net([]).desktop({}, [{ ...review(fx, 51), ...(effort ? { effort } : {}) }]);
    return items(sectionOf(fx.run(), READY));
  };
  const owed = why => `- Review 51 (session_id ${CHILD(51)}) got its go-ahead below its xhigh effort: ${why}. Raise it now, then tell it to carry on`;
  // The start asked for the pin and the chat got less.
  assert.equal(run({ asked: 'xhigh', effort: 'high' }), owed('no raise was made'));
  assert.equal(run({ asked: 'medium', effort: 'high', raise: 'ok' }), owed('its chat shows high'));
  assert.equal(run({ asked: 'medium', effort: 'xhigh', raise: 'failed' }), '', 'raised another way');
  // An app that shows no effort: what the calls say, as before.
  assert.equal(run({ asked: 'xhigh' }), '');
  assert.equal(run({ asked: 'medium' }), owed('no raise was made'));
});

test('red-first (#1808 row 162): a go-ahead that names another pull request first gives the parked review to the one under review', t => {
  const ready = text => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    for (const n of [1, 2]) gate(fx, n, 'G1', `g1-11-a${n}`);
    gate(fx, 51, 'G2', 'g2-11-1', { held: true });
    fx.send({ to: CHILD(51), message: text }, { hoursAgo: 1 }).writeTranscript().net([]).desktop({}, [builder(1), builder(2), builder(51, { prs: [] })]);
    for (const n of [1, 2]) isReady(fx, n);
    return [...items(sectionOf(fx.run(), READY)).matchAll(/PR #(\d+) \(#11\) is ready/g)].map(match => Number(match[1]));
  };
  for (const text of [`PR 21 landed, so go ahead with yours.\nReview PR 22 at ${READY_HEAD}.`, 'PR 21 is out of the way. Now recheck PR 22.', `After PR 21: PR 22 at \`${READY_HEAD}\`.`, 'Job: PR 22\nPR 21 is done.']) assert.deepEqual(ready(text), [21], text);
  assert.deepEqual(ready('Go: PR 21, as agreed.'), [22], 'the first one named, with no other sign');
});

test('red-first (#1808 row 167): a finished review that was archived still counts, by the verdict on the pull request', t => {
  const archived = (verdict, text = 'DONE', { ready = false } = {}) => {
    const fx = parkCase(t, { then: fx2 => {
      gate(fx2, 51, 'G2', 'g2-11-pr21-1', { hoursAgo: 3 });
      fx2.record(51, 'g2-11-pr21-1', { issue: 11 });
      if (verdict) posted(fx2, verdict, { hoursAgo: 2 });
      fx2.archive(51, { hoursAgo: 0.9 });
      return [{ ...closed(fx2, 51, text), isArchived: true }];
    } });
    if (ready) { isReady(fx, 1); fx.desktop({}, [builder(1), { ...builder(51, { prs: [] }), isArchived: true }]); }
    const stop = fx.run();
    return { park: items(sectionOf(stop, PARK)), ready: items(sectionOf(stop, READY)) };
  };
  assert.equal(archived('PASS').park, '', 'it passed and waits to land');
  assert.equal(archived('FAIL').park, recheck('its review failed'));
  assert.equal(archived(null, PASSED).park, '', 'by its closing words');
  // A review archived before it gave a verdict ran no round.
  assert.match(archived(null).park, /^- the review of PR #21 /);
  // The recheck at work after a failed first review was archived.
  const again = parkCase(t, { then: fx => {
    gate(fx, 51, 'G2', 'g2-11-pr21-1', { hoursAgo: 3 });
    posted(fx, 'FAIL', { hoursAgo: 2.5 });
    fx.archive(51, { hoursAgo: 2.4 });
    gate(fx, 52, 'G2', 'g2r-11-pr21', { hoursAgo: 2 });
    return [{ ...closed(fx, 51, 'FAIL'), isArchived: true }, review(fx, 52)];
  } });
  assert.equal(items(parkOf(again)), '');
  // The builder's return is not called unreviewed, whoever gave the verdict at its head.
  assert.equal(archived('PASS', 'DONE', { ready: true }).ready, '');
});

test('red-first (#1808 row 170): only a verdict on the review counts as one in its closing words', t => {
  const stopped = text => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    gate(fx, 51, 'G2', 'g2-11-pr21-1', { held: true });
    fx.call({ name: RAISE, input: { session_id: CHILD(51), effort: 'high' }, hoursAgo: 3, error: true });
    fx.send({ to: CHILD(51), message: 'Go ahead.\nJob: PR 21' }, { hoursAgo: 2.9 }).record(51, 'g2-11-pr21-1', { issue: 11 });
    fx.writeTranscript().net([]).desktop({}, [closed(fx, 51, text)]);
    return items(sectionOf(fx.run(), READY));
  };
  for (const text of ['The route check failed: this session runs at medium, the brief pins xhigh. I stopped before reading anything.', 'Stopped: the effort raise failed, so my route is not the pinned one.', 'CI has 2 failed checks on PR 21, so I stopped.']) assert.match(stopped(text), /the raise failed\. Raise it now/, text);
  // A review of two pull requests is read for the builder's own.
  const both = 'PR 33 fails G2 on one Medium, and PR 21 passes at `ccccccc`.';
  assert.equal(items(parkOf(reviewed(t, both))), '');
  assert.equal(items(parkOf(reviewed(t, both.replace('33', '21').replace('PR 21 passes', 'PR 33 passes')))), recheck('its review failed'));
  assert.equal(items(parkOf(reviewed(t, 'CI failed once on PR 21 and passed on a rerun. **Verdict: PASS.**'))), '');
});

test('red-first (#1808 row 171): a builder\'s go-ahead or brief that names another pull request never lets that one\'s review decide', t => {
  const other = (fx, verdict) => {
    fx.github.addPr(33, { head: READY_HEAD, contexts: GREEN_RUN, createdAt: iso(NOW - 6 * HOUR) });
    fx.github.addComment(33, { body: `Toolkit-G2: ${verdict} ${READY_HEAD} tier=RISKY\nRoute: host-verified fixture-model/xhigh pin=owner-claude/x\nLows: 0\nMediums: 0`, createdAt: iso(NOW - HOUR) });
  };
  const run = ({ brief = '', message: text, id = 'g1-11-a1' }) => {
    const fx = opens(fixture(t).controller(), 'owner', 6);
    gate(fx, 1, 'G1', id, { held: Boolean(text), hoursAgo: 5.5, extra: brief });
    if (text) fx.send({ to: CHILD(1), message: text }, { hoursAgo: 5 });
    fx.record(1, 'g1-11-a1', { issue: 11 });
    gate(fx, 51, 'G2', 'g2-11-pr21-1', { hoursAgo: 3 });
    posted(fx, 'PASS', { hoursAgo: 1.5 });
    other(fx, 'FAIL');
    fx.net([]);
    opens(fx, 'owner', 0.2).writeTranscript().desktop({}, [builder(1, AT_WORK), closed(fx, 51, 'DONE')]);
    isWorking(fx, 1);
    return items(sectionOf(fx.run(), PARK));
  };
  assert.equal(run({ message: 'PR 33 is in review, so start now: row 5.' }), '');
  assert.equal(run({ brief: 'It follows https://github.com/toolkit-test-fixture/owed/pull/33.' }), '');
});

test('red-first (#1808 row 172): the last verdict written on each of the builder\'s pull requests decides, never an edited old one or another pull request\'s', t => {
  // Round 1's FAIL, edited after round 2 passed.
  const edited = reviewed(t, 'DONE', fx => {
    posted(fx, 'FAIL', { hoursAgo: 2.9 });
    [...fx.github.comments.values()].at(-1).updated_at = iso(NOW - 0.5 * HOUR);
    posted(fx, 'PASS', { hoursAgo: 1 });
  });
  assert.equal(items(parkOf(edited)), '');
  // One builder, two pull requests, a review of each: the first failed, the later one passed.
  const prs = [21, 22].map(prNumber => ({ prNumber, state: 'OPEN', repo: 'toolkit-test-fixture/owed', own: true }));
  const two = verdicts => items(parkOf(parkCase(t, { doc: { ...AT_WORK, prs }, then: fx => verdicts.map((verdict, index) => {
    gate(fx, 51 + index, 'G2', `g2-11-pr${21 + index}-1`, { hoursAgo: 3 - index / 2 });
    fx.record(51 + index, `g2-11-pr${21 + index}-1`, { issue: 11 });
    return review(fx, 51 + index, verdict);
  }) })));
  assert.equal(two(['FAIL', 'PASS']), recheck('its review failed'));
  assert.equal(two(['PASS', 'PASS']), '');
  assert.equal(two(['FAIL', 'FAIL']).split('\n').length, 2, 'each its own recheck');
});

// ---- several builds of one task (#1808 rows 246, 248, 251 and 254) ----
// Toolkit's own task had four builds at work on 22 Dec 2026, and every line matched their reviews by the task number.

// Builders 1 and 2 of #11 (the ids given), then `then`: { fx, docs } to run, each builder at work or ready.
const BUILDS = ['g1-11-lanes', 'g1-11-answers'];
function twoBuilds(t, { ids = BUILDS, then = () => [], docs = [{}, {}], ready = [], by = 'peer' } = {}) {
  const fx = opens(fixture(t).controller(), 'owner', 5);
  ids.forEach((id, index) => { gate(fx, index + 1, 'G1', id); fx.record(index + 1, id, { issue: 11 }); });
  const more = then(fx) || [];
  fx.net([]);
  opens(fx, by, 0.5).writeTranscript().desktop({}, [...ids.map((id, index) => builder(index + 1, { ...(ready.includes(index + 1) ? {} : AT_WORK), ...docs[index] })), ...more]);
  ids.forEach((id, index) => (ready.includes(index + 1) ? isReady : isWorking)(fx, index + 1));
  return fx;
}
const parkedReview = (fx, n, id, extra = '', hoursAgo = 3) => { gate(fx, n, 'G2', id, { held: true, hoursAgo, extra: `Job: review next\n${extra}` }); return builder(n, { prs: [], completedTurns: 1 }); };
const wakes2 = section => [...section.matchAll(/PR #(\d+) \(#11\) is ready for review at ccccccc; its review Gate (\d+) /g)].map(match => [Number(match[1]), Number(match[2])]);

test('red-first (#1808 row 251): each of two builds of a task gets the reviewer whose brief is for it, by its slice, the builder it names or its assignment', t => {
  const run = (reviews, ids = BUILDS) => items(sectionOf(twoBuilds(t, { ids, ready: [1, 2], then: fx => reviews(fx) }).run(), READY));
  // The other build's reviewer was parked first in each.
  const right = [[21, 52], [22, 51]];
  for (const [why, reviews, ids] of [
    ['the builder its Task line names', fx => [parkedReview(fx, 51, 'g2-11-1', 'Task: #11 (owner/repo) rows 3 and 4 (answers), built by g1-11-b2.'), parkedReview(fx, 52, 'g2-11-2', 'Task: #11 (owner/repo): the PR from builder g1-11-b1.')], ['g1-11-b1', 'g1-11-b2']],
    ['the slice in its id, though it links the other build\'s pull request', fx => [parkedReview(fx, 51, 'g2-11-answers', 'It lands after https://github.com/toolkit-test-fixture/owed/pull/21.'), parkedReview(fx, 52, 'g2-11-lanes', 'It lands before https://github.com/toolkit-test-fixture/owed/pull/22.')]],
    ['the pull request in its id', fx => [parkedReview(fx, 51, 'g2-11-pr22-1'), parkedReview(fx, 52, 'g2-11-pr21-1')]],
    ['one it names and one it is left with nothing to say of', fx => [parkedReview(fx, 51, 'g2-11-answers'), parkedReview(fx, 52, 'g2-11-lanes-2')]],
  ]) assert.deepEqual(wakes2(run(reviews, ids)), right, why);
  // A recheck names the round before it.
  const recheck2 = fx => {
    const docs = [[53, 'g2-11-7', 'g1-11-lanes'], [54, 'g2-11-8', 'g1-11-answers']].map(([n, id, by]) => { gate(fx, n, 'G2', id, { hoursAgo: 3.8, extra: `Task: #11, built by ${by}.\nJob: PR ${n - 32}` }); fx.record(n, id, { issue: 11 }); return closed(fx, n, FAILED[0].replace('21', String(n - 32))); });
    return [...docs, parkedReview(fx, 51, 'g2-11-9', 'Task: #11: the recheck after round 1 by g2-11-8, if its findings need a fix round.'), parkedReview(fx, 52, 'g2-11-10', 'Task: #11: the recheck after round 1 by g2-11-7, if its findings need a fix round.')];
  };
  assert.deepEqual(wakes2(run(recheck2)), right, 'the round before it');
});

test('red-first (#1808 row 251): where no parked review says its build the line names none and says how to tell, and none is asked for again', t => {
  const two = fx => [parkedReview(fx, 51, 'g2-11-1'), parkedReview(fx, 52, 'g2-11-2')];
  const ready = items(sectionOf(twoBuilds(t, { ready: [1, 2], then: two }).run(), READY));
  assert.equal(ready.split('\n')[0], '- PR #21 (#11) is ready for review at ccccccc; no reviewer matched: 2 reviews of #11 are parked and none says which build it is for. Read their briefs and send the go-ahead to the one for this, else start one whose Task line says `built by g1-11-lanes`');
  assert.doesNotMatch(ready, /session_id|Gate 5/);
  // One is matched, the other build's is not.
  const one = items(sectionOf(twoBuilds(t, { ready: [1, 2], then: fx => [parkedReview(fx, 51, 'g2-11-answers')] }).run(), READY));
  assert.match(one, /^- PR #21 \(#11\) is ready for review at ccccccc; its review has not started\n- PR #22 .*; its review Gate 51 /);
  // Parked beside builds at work, neither named nor neutral ones are asked for a second time under new ids.
  for (const then of [two, fx => [parkedReview(fx, 51, 'g2-11-answers'), parkedReview(fx, 52, 'g2-11-lanes')]]) assert.equal(items(sectionOf(twoBuilds(t, { by: 'owner', then }).run(), PARK)), '');
  // With one neutral review for two builds, the second build still wants its own.
  assert.equal(items(sectionOf(twoBuilds(t, { by: 'owner', then: fx => [parkedReview(fx, 51, 'g2-11-1')] }).run(), PARK)), '- the review of PR #22 (#11) (assignment id g2-11-pr22-1): its build is not finished and no review is parked beside it');
  // A verdict at the head it returned settles the line, whoever was parked.
  assert.doesNotMatch(items(sectionOf(twoBuilds(t, { ready: [1, 2], then: fx => { posted(fx, 'PASS'); return two(fx); } }).run(), READY)), /PR #21/);
});

test('red-first (#1808 row 254): a builder with no pull request yet is asked for its own review while another build\'s review of the task runs', t => {
  const run = then => items(sectionOf(twoBuilds(t, { by: 'owner', docs: [{ prs: [] }, {}], then }).run(), PARK));
  const own = '- the review of #11, built by g1-11-lanes (assignment id g2-11-1): its build is not finished and no review is parked beside it';
  const other = '- the recheck of PR #22 (#11) (assignment id g2-11-pr22-2): its first review is at work and nobody is parked in case it fails';
  assert.equal(run(fx => { gate(fx, 51, 'G2', 'g2-11-pr22-1', { hoursAgo: 3 }); fx.record(51, 'g2-11-pr22-1', { issue: 11 }); return [review(fx, 51)]; }), [own, other].join('\n'));
  // A start of the other build's review that waits for the owner's message is not this one's either.
  assert.equal(run(fx => { deny(fx, { id: 'g2-11-pr22-1', hoursAgo: 2 }); return []; }), own);
  assert.equal(run(fx => { fx.call({ name: START, hoursAgo: 2, error: true, result: REFUSED, input: { title: 'Review', prompt: `Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: g2-11-1\nTask: #11, built by g1-11-answers.\n${HOLD}` } }); return []; }), own.replace('g2-11-1)', 'g2-11-2)'));
});

test('red-first (#1808 row 246): a parked chat is called finished only once its own work is over, never because another build of its task returned', t => {
  const side = (then, options = {}) => {
    const fx = twoBuilds(t, { ids: ['g1-11-lanes'], docs: [{ isArchived: true }], then, ...options });
    return items(sectionOf(fx.run(), SIDE));
  };
  const build = (n, id) => fx => { gate(fx, n, 'G1', id, { held: true, hoursAgo: 0.6 }); return [builder(n, { prs: [], completedTurns: 1 })]; };
  // The case of 22 Dec 2026: a plan of the task was done and archived, and the build parked for its next rows was listed.
  const planned = fx => { gate(fx, 3, 'G0', 'g0-11-plan'); fx.record(3, 'g0-11-plan', { issue: 11 }); return [builder(3, { prs: [], isArchived: true }), ...build(60, 'g1-11-board')(fx)]; };
  assert.equal(side(planned), '');
  // A review parked beside that build waits with it, though the build that returned was the task's only one at work.
  assert.equal(side(fx => [...build(60, 'g1-11-board')(fx), parkedReview(fx, 61, 'g2-11-1', 'Task: #11, built by g1-11-board.')]), '');
  assert.equal(side(fx => [...build(60, 'g1-11-board')(fx), parkedReview(fx, 61, 'g2-11-1')]), '');
  // A review whose brief only links a merged pull request is not for it.
  const linked = fx => { fx.github.addPr(33, { head: READY_HEAD, state: 'MERGED', merged: true }); return [{ ...builder(4, { prs: [{ prNumber: 33, state: 'MERGED', repo: 'toolkit-test-fixture/owed', own: true }] }), isArchived: true }, ...build(60, 'g1-11-board')(fx), parkedReview(fx, 61, 'g2-11-board', 'It follows https://github.com/toolkit-test-fixture/owed/pull/33.')]; };
  assert.equal(side(linked), '');
  // Over: its own build ended, its own assignment closed, its own task closed.
  const over = (n, why) => `- Gate ${n}: session_id ${CHILD(n)}, parked and never used: ${why}`;
  assert.equal(side(fx => [...build(60, 'g1-11-board')(fx), parkedReview(fx, 61, 'g2-11-lanes')]), over(61, 'the work it was parked for ended'));
  assert.equal(side(fx => { const docs = planned(fx); fx.record(null, 'g1-11-board', { issue: 11, closed: true }); return docs; }), over(60, 'its assignment is closed'));
  assert.equal(side(fx => { fx.github.addIssue(11, { state: 'closed' }); return planned(fx); }), over(60, 'its task is closed'));
  // A builder archived while its pull request is still open on GitHub keeps the review parked for its next round.
  assert.equal(side(fx => { fx.github.addPr(21, { head: READY_HEAD, contexts: GREEN_RUN, createdAt: iso(NOW - HOUR) }); return [parkedReview(fx, 61, 'g2-11-pr21-2')]; }), '');
});

test('red-first (#1808 row 246): a build parked for days is listed only once its task has no work left to start', t => {
  const run = lanes => {
    const fx = opens(fixture(t).controller(), 'peer', 60);
    gate(fx, 60, 'G1', 'g1-11-board', { held: true, hoursAgo: 50 });
    if (lanes) fx.lanes = lanes;
    fx.writeTranscript().net([]).desktop({ createdAt: NOW - 90 * HOUR }, [builder(60, { prs: [], completedTurns: 1 })]);
    return items(sectionOf(fx.run(), SIDE));
  };
  const lanes = (picks, parts = {}) => ({ in_use: 1, picks, chores: { items: [], count: 0 }, held: [], builds: [], blocked: [], working: [], ...parts });
  assert.equal(run(lanes([{ issue: 11, pr: null }])), '');
  assert.match(run(lanes([])), /Gate 60: .* no go-ahead came in 50 hours$/);
  // PR 2307 G2 L2: lanes, or a part of them, that could not be read are no "no work left", nor is a full list of next tasks.
  assert.equal(run(null), '', 'no lanes read');
  for (const part of ['held', 'builds', 'blocked', 'working']) assert.equal(run(lanes([], { [part]: null })), '', `${part} not read`);
  const { LANE_PICKS } = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  assert.equal(run(lanes(Array.from({ length: LANE_PICKS }, (_, index) => ({ issue: 70 + index, pr: null })))), '', 'the list stops at one per lane');
});

// PR 2307 G2 M1: a review that says nothing of its build was taken for the build that returned, before that build's own.
const TRAIN = 'Task: #11 (toolkit-test-fixture/owed) merge train PR 40 (members PR 32 and PR 34, both already passed): the short delta review of the one file both change.';
const namedFor = fx => /PR #21 \(#11\).*; its review Gate (\d+) \(session_id/.exec(items(sectionOf(fx.run(), READY)))?.[1] ?? null;
test('red-first (PR 2307 G2 M1): the review whose brief names the build that returned goes first, never one of other work parked before it', t => {
  const one = reviews => namedFor(twoBuilds(t, { ids: ['g1-11-lanes'], ready: [1], then: reviews }));
  const own = fx => parkedReview(fx, 52, 'g2-11-9', 'Task: #11 rows 1 and 2, built by g1-11-lanes.', 3);
  assert.equal(one(fx => [parkedReview(fx, 51, 'g2-11-train40', TRAIN, 3.5), own(fx)]), '52', 'a merge train');
  assert.equal(one(fx => [parkedReview(fx, 51, 'g2-11-8', '', 3.5), own(fx)]), '52', 'one that says nothing');
  assert.equal(one(fx => [parkedReview(fx, 51, 'g2-11-8', '', 3.5), parkedReview(fx, 52, 'g2-11-lanes', '', 3)]), '52', 'by its slice');
  // A recheck parked for later still waits its turn.
  assert.equal(one(fx => [parkedReview(fx, 51, 'g2-11-8', '', 3.5), parkedReview(fx, 52, 'g2r-11-9', 'Task: #11, built by g1-11-lanes.', 3)]), '51');
  // Two builds at work: the other's review was parked just before that build started, and says so only in its text.
  const two = reviews => twoBuilds(t, { ids: ['g1-11-a'], ready: [1], then: fx => {
    const before = parkedReview(fx, 51, 'g2-11-8', 'Task: #11 rows 5 and 6.\nThe go-ahead names the pull request once builder g1-11-b returns.', 3.4);
    gate(fx, 2, 'G1', 'g1-11-b', { hoursAgo: 3.3 });
    fx.record(2, 'g1-11-b', { issue: 11 });
    isWorking(fx, 2);
    return [builder(2, { prs: [], ...AT_WORK }), before, ...reviews(fx)];
  } });
  assert.equal(namedFor(two(fx => [parkedReview(fx, 52, 'g2-11-9', 'Task: #11 rows 1 and 2, built by g1-11-a.', 3)])), '52');
  assert.match(items(sectionOf(two(() => []).run(), READY)), /PR #21 .*; no reviewer matched: 1 review of #11 is parked and does not say which build it is for/);
});

test('red-first (PR 2307 G2 M1): a review that does not say its build is the only build\'s, unless another is parked or its Task line gives a pull request', t => {
  const run = reviews => items(sectionOf(twoBuilds(t, { ids: ['g1-11-lanes'], ready: [1], then: reviews }).run(), READY));
  assert.match(run(fx => [parkedReview(fx, 51, 'g2-11-8')]), /its review Gate 51 /);
  const unsure = /no reviewer matched: 1 review of #11 is parked/;
  assert.match(run(fx => { gate(fx, 60, 'G1', 'g1-11-board', { held: true }); return [builder(60, { prs: [] }), parkedReview(fx, 51, 'g2-11-8')]; }), unsure);
  assert.match(run(fx => [parkedReview(fx, 51, 'g2-11-8', 'Task: #11: the recheck of PR 40, if it needs one.')]), unsure);
});

test('red-first (PR 2307 G2 M1): a merge train\'s review is no build\'s review, parked, waiting to start or gone by its go-ahead', t => {
  const ask = '- the review of PR #21 (#11) (assignment id g2-11-pr21-1): its build is not finished and no review is parked beside it';
  const FORMS = [['g2-11-train40', TRAIN], ['g2-11-7', TRAIN], ['g2t-11-next-train', ''], ['g2-11-7', 'Job: a delta review of merge train PR 40 at the head the controller names.\nMembers https://github.com/toolkit-test-fixture/owed/pull/21.']];
  const parked = (id, text) => fx => { gate(fx, 51, 'G2', id, { held: true, hoursAgo: 3, extra: text }); return [builder(51, { prs: [], completedTurns: 1 })]; };
  const waits = (id, text) => fx => { fx.call({ name: START, hoursAgo: 2, error: true, result: DENIED, input: { title: 'Train', prompt: `Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: ${id}\n${text}\n${HOLD}` } }); return []; };
  for (const [id, text] of FORMS) for (const form of [parked, waits]) {
    assert.equal(items(sectionOf(twoBuilds(t, { ids: ['g1-11-lanes'], by: 'owner', then: form(id, text) }).run(), PARK)), ask, `${id} ${text.slice(0, 30)}`);
  }
  // Told to go on the train, it is not the review of a build whose pull request the app does not show yet.
  const started = twoBuilds(t, { ids: ['g1-11-lanes'], by: 'owner', docs: [{ prs: [] }], then: fx => { const docs = parked(...FORMS[2])(fx); fx.send({ to: CHILD(51), message: 'Go: review PR 40 now.' }, { hoursAgo: 1 }).record(51, FORMS[2][0], { issue: 11 }); return docs; } });
  assert.match(items(sectionOf(started.run(), PARK)), /^- the review of #11 .*no review is parked beside it$/);
  // A build about trains is a build, and its review its own.
  assert.equal(namedFor(twoBuilds(t, { ids: ['g1-11-trains', 'g1-11-b'], ready: [1], then: fx => [parkedReview(fx, 51, 'g2-11-trains', 'Task: #11 rows 3 and 4 (merge train follow-ups).')] })), '51');
});

test('red-first (PR 2307 G2 L1): a review that links a merged pull request as background is not finished while a build of its task works', t => {
  const MERGED = { prNumber: 33, state: 'MERGED', repo: 'toolkit-test-fixture/owed', own: true };
  const BACKGROUND = 'It follows https://github.com/toolkit-test-fixture/owed/pull/33.';
  // `before`: that pull request's own builder is a chat here too.
  const run = (id, { before = false, docs = [{ prs: [] }] } = {}) => {
    const fx = twoBuilds(t, { ids: ['g1-11-lanes'], docs, then: fx2 => {
      fx2.github.addPr(33, { head: READY_HEAD, state: 'MERGED', merged: true });
      if (before) gate(fx2, 4, 'G1', 'g1-11-old', { hoursAgo: 4.5 });
      return [...(before ? [builder(4, { prs: [MERGED] })] : [builder(4, { prs: [MERGED], spawnedFrom: { sessionId: SELF, title: 'Other' } })]), parkedReview(fx2, 61, id, BACKGROUND)];
    } });
    return items(sectionOf(fx.run(), SIDE)).split('\n').filter(line => line.includes('Gate 61')).join('\n');
  };
  assert.equal(run('g2-11-1'), '');
  assert.equal(run('g2-11-1', { before: true }), '');
  // Over once no build of the task goes on, and where the brief states that pull request as its work.
  const over = `- Gate 61: session_id ${CHILD(61)}, parked and never used: its pull request is merged or closed`;
  assert.equal(run('g2-11-1', { docs: [{ isArchived: true, prs: [] }] }), over);
  assert.equal(run('g2-11-pr33-2'), over);
});

test('red-first (PR 2307 G2 L2, siblings): a builder whose app file cannot be read this time is not an ended one', t => {
  const run = broken => {
    const fx = twoBuilds(t, { ids: ['g1-11-lanes'], then: fx2 => [parkedReview(fx2, 61, 'g2-11-9', 'Task: #11, built by g1-11-lanes.')] });
    const file = require('../scripts/toolkit-claude-desktop-chat.cjs').sessionFiles(fx.deps.env, fx.deps).find(name => name.endsWith(`${CHILD(1)}.json`));
    if (broken === null) fs.rmSync(file); else fs.writeFileSync(file, broken);
    return items(sectionOf(fx.run(), SIDE));
  };
  assert.equal(run('{"sessionId":'), '', 'cut off mid-write');
  assert.equal(run(''), '', 'empty for a moment');
  assert.match(run(null), /Gate 61: .*the work it was parked for ended$/, 'a deleted one is gone');
});

test('red-first (#1808 row 248): the ready line names only pull requests that are still open', t => {
  const own = (prNumber, state) => ({ prNumber, state, repo: 'toolkit-test-fixture/owed', own: true });
  const run = (prs, then = () => {}) => {
    const fx = opens(fixture(t).controller(), 'peer', 5);
    gate(fx, 1, 'G1', 'g1-11-a1');
    fx.record(1, 'g1-11-a1', { issue: 11 });
    then(fx);
    fx.writeTranscript().net([]).desktop({}, [builder(1, { prs })]);
    isReady(fx, 1);
    return items(sectionOf(fx.run(), READY));
  };
  const line = '- PR #22 (#11) is ready for review at ccccccc; its review has not started';
  assert.equal(run([own(21, 'MERGED'), own(22, 'OPEN')]), line);
  assert.equal(run([own(21, 'CLOSED')]), '');
  // The app still shows one open that GitHub does not.
  const merged = fx => fx.github.addPr(21, { head: READY_HEAD, state: 'MERGED', merged: true });
  assert.equal(run([own(21, 'OPEN'), own(22, 'OPEN')], merged), line);
  assert.equal(run([own(21, 'OPEN')], merged), '');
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
  // Real items of 4 to 19 Dec 2026, shortened: asks that were never the owner's to answer.
  for (const ask of ['1. **Start the recheck of PR 2208:** Reply "start the 2208 review". After it passes, the PR can land.', '1. **Start the review of PR 2209:** Reply "start the 2209 review". The fix stops an agent from merging without your OK.',
    '1. **Start 1 session:** Say go in the desktop app to start: G2 #1258: review PR 1801 (slice 4).', '1. **Send any message:** for example "go". The app only lets me start PR 2091\'s recheck in a turn your message opens. That review is the last step before PR 2091 lands.',
    '1. **Start the next reviewers:** Send "go" as a new message. That starts the reviewers for PR 523 and PR 524.',
    // A start the app's safety check refused waits for the owner's next message too: no yes to ask for (#1808 row 214).
    ASK.split('\n\n')[1]]) assert.equal(ownerFormat.replyNote(`**Needs you:**\n\n${ask}`)?.outcome, 'START_ASK', ask);
  // And real or like items that only hold the words: a design question, a scope choice, a plan, another chat, an approval.
  for (const own of ['1. **Question: How should a review get going with no idle turn after it starts?**\n   - **A.** Toolkit\'s launch hook tells me to raise the effort and send the go-ahead in the same turn I start the review (my pick).\n   - **B.** First try a hook that calls the app\'s effort tool directly.',
    '1. **Multi-user controllers:** Answer my last question: file a new task and start its G0 now (A, my pick), add it as a row on #1808 (B), or leave it for later (C).',
    '1. **Confirm the #1467 plan (round cap, known limits, waiting starts):**\n   - Nothing counts review rounds.\n   - The "say go" line itself is the bug: the next message starts every waiting review session.',
    '1. **SQAG resume:** in the SQAG CONTROLLER chat, reply "yes, start SQAG\'s gate work now".', '1. **Live test of the reviewed build:** it restarts the n8n server. Reply "go" to approve it.',
    '1. **Paid review run:** starting the second review costs about $4 on the API key. Reply yes to go ahead.', '1. **Land PR 2219:** its review passed. Reply yes to go ahead with the landing.',
    '1. **Test the new page:** type your name, press Start, then check the review page loads.']) assert.equal(ownerFormat.replyNote(`**Needs you:**\n\n${own}`), null, own);
  // Through the turn-end check: the stop says what to do instead.
  const fx = opens(fixture(t).controller(), 'peer', 1).writeTranscript().net([]).desktop();
  const { outcome, output } = fx.run({ last_assistant_message: '**Needs you:**\n\n1. **Start:** say "start" for the review of PR 21.' });
  assert.equal(outcome, 'START_ASK');
  assert.match(output.reason, /A parked gate gets its go-ahead from you now, as a message, in any turn/);
});

test('red-first (#1808 row 169): a step that is the owner\'s own passes though it speaks of a start, and a plain start ask does not', t => {
  const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
  const outcome = item => ownerFormat.replyNote(`**Needs you:**\n\n1. ${item}`)?.outcome ?? null;
  // Real items of 4 to 12 Dec 2026 that were sent back, then the review's own cases (PR 2219 G2 L10).
  for (const own of ['**Standing OK for reviews:** if you want this, reply "start review chats when they\'re ready".',
    '**Fix for the frozen programme page:** Reply "yes" to let me open a short third lane for #1671 row 14, the bad answered-finding rule that has failed every sweep since 05:52 UTC. Waiting on you: say go in the desktop app to start 2 sessions: G2 PR 1787: #1546 row 31 S1 readers-first check; G2 PR 1788: #1467 row 31 S1 gate chat rule text.',
    '**Owner test (Toolkit 3.336.0):** type `setup toolkit`, then start a new chat and check the review card shows.',
    '**Test PR 2219:** in a new chat type "start the review of PR 5" and check the card shows.',
    '**PR 2218, third review round:** over the two-round cap, so it needs your OK. Reply "go" to start a third review.',
    '**Raise the lane cap:** every lane is in use. Reply "go" to start a sixth build beside the five.',
    '**Plan for #1900:** read it, then reply "go" if it is right. The build starts after that.',
    '**Sign in to Codex:** then reply "go" and I start the Codex review.']) assert.equal(outcome(own), null, own);
  // Asks that only wait for a turn the owner opens, or that name a lane, an update or a round and ask for nothing else. A
  // start the app's safety check or auto mode refused is one of them: it waits for the owner's next message, which needs
  // no yes (#1808 row 214, PR 2268 G2 M2).
  for (const ask of ['**Start three review chats:** Claude Code\'s auto mode keeps blocking me from opening review chats on turns you didn\'t start. Three are waiting: PR 2039, PR 2042 and train PR 2045. Reply "go" and I\'ll start all three.',
    '**Review chats:** reply "start the three review chats" so auto mode lets me open them.',
    '**PR 21 review start:** Claude Code denied permission for this start. Reply yes to go ahead with the review.',
    '**PR 21 review start:** the permission check said no. Say yes and I start the review.',
    '**PR 21 review start:** the app\'s safety check refused it. Reply yes to start the review.','**PR 2009 follow-up review:** Auto mode blocked starting this chat because no message from you opened the turn. Send any message (for example "retry the 2009 review") and I\'ll start it.',
    '**Start the next build:** one of the 5 lanes is free, and #1808 is next. Reply "start the 1808 build".',
    '**Start the PR 607 review:** Send any message, for example "go". The app on Remote Control only lets me open a new chat on a turn your own message starts. This review would be the fifth of 6 lanes.',
    '**Start the waiting gate chats:** Send me any new message, for example "go". Three are waiting: the PR 602 fix round, and fresh reviews of PR 579 and PR 604 after their updates from main.',
    '**Start 1 session:** Say go in the desktop app to start: G2 #1546: capped delta review PR 1787 (1a2ce9c to 1e7e6b6).',
    '**Start the PR 1788 round-2 review:** Say "go" in the desktop app. This chat can only start a review chat in a turn you began.']) assert.equal(outcome(ask), 'START_ASK', ask);
});

test('red-first (PR 2225 G2 L1): a plain start ask that only mentions a cap, a promise or the turn rule is still sent back', () => {
  const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
  const outcome = item => ownerFormat.replyNote(`**Needs you:**\n\n1. ${item}`)?.outcome ?? null;
  for (const ask of ['Reply "start" and I\'ll start the G2 review of PR 2225; the lane cap has room.',
    'Say "go" to start the G1 build of #1807 (the PR cap has one slot).',
    'Reply "start" to start the review of PR 2225 now, and I\'ll do the same from now on.',
    'Say "go" and I\'ll start the reviews whenever they\'re ready.',
    'Reply "go" to start the G2 review of PR 2225: auto mode only lets me start sessions on your own words.',
    'Auto mode blocked the G2 review start for PR 2225. Reply yes to start it.']) assert.equal(outcome(ask), 'START_ASK', ask);
  // The ask is the cap or the standing OK itself: the owner's own.
  for (const own of ['Raise the lane cap to 3? Reply yes and I\'ll start the third build.',
    'PR 2219 is past its review round cap. Reply "go" to start a third review round, or stop here.',
    'Reply "go" to raise the lane cap to 2 so I can start the next build.',
    'Reply "yes, start reviews from now on" and I start each review once its build is ready.']) assert.equal(outcome(own), null, own);
});

// PR 2225 G2 L4 and L5 (#1808 rows 189 and 190), the review's own shapes. Red on f3749fd.
test('red-first (PR 2225 G2 L4, L5): going past a cap and an unquoted standing OK are the owner\'s; "from now on" between two quotes is not', () => {
  const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
  const outcome = item => ownerFormat.replyNote(`**Needs you:**\n\n1. ${item}`)?.outcome ?? null;
  for (const own of ['The lane cap is full (2 of 2). Reply "go" to start the G1 build of #1807 anyway, or wait.', 'The lane cap is reached; reply "go" to start a third build anyway.',
    'Reply "go" and I\'ll start each review from now on without asking you.', 'PR 2219 is at its round cap of 2. Say "go" to start a third review round.']) assert.equal(outcome(own), null, own);
  for (const ask of ['Reply "start" and I\'ll start the review of PR 2225, and do the same from now on; or say "wait".',
    'Reply "go" to start the G2 review of PR 2225: auto mode lets me start sessions only on your own words.',
    'Reply "go" to start the G2 review of PR 2225: auto mode won\'t let me start it outside your turn.']) assert.equal(outcome(ask), 'START_ASK', ask);
});

// PR 2327 G2 L8: a real ask past a full cap, said in other words, was sent back with a note that such an ask is never the
// owner's step, so it could not be asked at all. The note shows the form that passes; its own example is what is tried.
test('red-first (PR 2327 G2 L8): the note for a start ask shows how to ask past a full cap, and that form passes', () => {
  const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
  const outcome = ask => ownerFormat.replyNote(`**Needs you:**\n\n1. ${ask}`)?.outcome ?? null;
  const { outcome: sent, note } = ownerFormat.replyNote('**Needs you:**\n\n1. PR 5 is at its round cap. Say "go" to start G2 round 3.');
  assert.equal(sent, 'START_ASK');
  assert.doesNotMatch(note, /never their step/);
  const example = /such as `([^`]+)`/.exec(note)?.[1];
  assert.match(example, /^The lane cap is full: .* past it\.$/);
  assert.equal(outcome(example), null, example);
  assert.equal(outcome(`**Build of #7:** ${example}`), null, 'behind a bold name');
  // Its form, for the asks the reviewer named and for each word to say.
  for (const ask of ['PR 5 is at its round cap: say "go" to start G2 round 3 past it.', 'The lane cap is full: reply "go" to start the build of #1467 past it.', 'The round cap of PR 5 is reached: reply "start" to start the review of PR 5 past it.', 'The lane cap is full: reply "go" to begin the G1 of #7 past it.']) assert.equal(outcome(ask), null, ask);
  // The form does not free an ask the cap does not hold, or one under no full cap.
  for (const ask of ['The lane cap is full: reply "go" to start the review of PR 5 past it.', 'The lane cap is not full: reply "go" to start the build of #7 past it.', 'PR 9 is at its round cap: say "go" to start the review of PR 5 past it.']) assert.equal(outcome(ask), 'START_ASK', ask);
});

// PR 2327 G2 L9: a review was let through as going past a full lane cap where its sentence only mentioned a build.
test('red-first (PR 2327 G2 L9): a plain start ask beside a full cap it does not go past is sent back', () => {
  const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
  const outcome = item => ownerFormat.replyNote(`**Needs you:**\n\n1. ${item}`)?.outcome ?? null;
  for (const ask of ['The lane cap is full. Reply "go" to start the review of PR 5 while the builds run.',
    'The lane cap is full. Reply "go" to start the review of PR 5 beside the two builds.',
    'Every lane is taken. Reply "go" to start the recheck of PR 5 over the weekend, while the build of #7 runs.',
    'PR 5 is at its round cap. Reply "go" to start the build of #7 while the review of PR 5 waits.',
    'The lane cap is full. Reply "go" to start the build of #7 past it. Then reply "go" to start the review of PR 5.']) assert.equal(outcome(ask), 'START_ASK', ask);
  for (const own of ['The lane cap is full. Reply "go" to start the build of #7 past it, while the review of PR 5 runs.',
    'The lane cap is full. Reply "go" to start the build of #7 beside the two at work.',
    'PR 5 is at its round cap. Say "go" to start a third review round while the build of #7 runs.']) assert.equal(outcome(own), null, own);
});

// PR 2327 G2 L4: the words near a cap decided, in both directions. The rule is that the item says as a plain fact now that
// a cap is full, and its ask goes past it for the work that cap holds; or that the ask itself promises to ask no more.
test('red-first (PR 2327 G2 L4): only an ask that goes past a full limit, or ends the asking, is the owner\'s', () => {
  const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
  const outcome = item => ownerFormat.replyNote(`**Needs you:**\n\n1. ${item}`)?.outcome ?? null;
  for (const ask of [
    'The lane cap is full, so reply "go" to start the review of PR 5, which takes no lane anyway.',
    'The lane cap was full yesterday. Reply "go" to start the review of PR 5; it would start on your next message anyway.',
    'The build cap is full, and reviews are not builds. Reply "go" to start the review of PR 5 anyway.',
    'Nothing is at its round cap. Say "go" to start the review of PR 5.',
    'No pull request is at its round cap yet. Say "go" to start the second review round of PR 5.',
    'PR 9 is at its round cap and done. Say "go" to start the first review of PR 5.',
    'Say "go" to start the review of PR 5. The app won\'t let me start sessions from now on without asking you.',
    'I never start one from now on without asking, so say "go" to start the review of PR 5.',
    'Reply "go" to start the build of #7. The lane cap is hit rarely, so it can begin right away anyway.',
    'The lane cap was full yesterday. Reply "go" to start the build of #7 anyway.',
    'The lane cap is not full. Reply "go" to start the build of #7 anyway.',
    'The lane cap is full. Reply "go" to start the build of #7, which starts on your next message anyway.',
    'The lane cap is full, but this build needs no lane. Reply "go" to start the build of #7 anyway.',
    'The lane cap is at 1 of 2. Reply "go" to start the build of #7 anyway.',
    'One lane is taken. Reply "go" to start the build of #7 as the second lane.',
    'No lane is taken. Reply "go" to start the build of #7 anyway.',
    'The lane cap is almost full. Reply "go" to start the build of #7 anyway.',
    'PR 9 is at its round cap. Say "go" to start the third review round of PR 5.',
    'PR 5 isn\'t at its round cap. Say "go" to start a third review round.',
    'PR 5 is at its round cap, so the build of #7 is next. Say "go" to start the build of #7.',
    'I won\'t raise the lane cap. Say "go" to start the review of PR 5.',
    'No standing OK covers this. Say "go" to start the review of PR 5.',
    'I can\'t open another lane. Reply "go" to start the review of PR 5.',
    'I start each review without asking once the app allows it. Say "go" to start the review of PR 5.',
    'Reply "go" to start the review of PR 5; the app never lets me start each one without asking.',
    'Reply "go" and I\'ll start all three reviews.',
    'When the lane cap is full I wait. Reply "go" to start the build of #7 anyway.',
    'The lane cap is full. Reply "go" to start the review of PR 5.',
    // Sent back on purpose: a real ask that says only one half of it, to be asked again with both.
    'Reply "go" to start the build of #7 anyway.', 'The lane cap is full. Reply "go" to start the build of #7.',
  ]) assert.equal(outcome(ask), 'START_ASK', ask);
  for (const own of [
    'Reply "go" to start the build of #7 anyway: the lane cap is full.',
    'Reply "go" to start the build of #7 even though the lane cap is full.',
    'The lane cap\'s full. Reply "go" to start the build of #7 anyway.',
    'The lane cap is at 2 of 2. Reply "go" to start the build of #7 anyway.',
    'Every lane is taken (2 of 2). Reply "go" to start the build of #7 as a third lane.',
    'Reply "go" to start the G1 build of #7 while the lane cap is full, one past it.',
    'PR 5 has used its round cap of 2. Say "go" to start a third review round.',
    'PR 5 is at its 2-round cap. Say "go" to start a third review round.',
    'Reply "go" and I\'ll start every review without asking you from now on.',
    'Reply "go" and I won\'t ask before starting a review again.',
    'Say "go" to let me start each review by myself from here on.',
    'Reply \'go from now on\' in single curly quotes, to have me start each review without asking.',
    'Reply \u2018go from now on\u2019, to have me start each review without asking.',
    'No lane is free. Reply "go" to start the build of #7 anyway.',
    'All 5 lanes are in use. Reply "go" to start a sixth build.',
    'The lane cap has been reached. Reply "go" to start the build of #7 regardless.',
    'The lane cap is full (2 of 2): #5 and #6 are building. Reply "go" to start the build of #7 on top.',
    'PR 5 is over its round cap. Reply "go" to start one more review round.',
    'PR 5 is past its round cap. Reply "go" to start the next review round of PR 5.',
    'The round cap of PR 5 is reached. Say "go" to start another recheck.',
    'Raise the lane cap to 3? Reply "go" and I start the build of #7.',
    'Reply "go" to raise the lane cap to 3 so I can start the build of #7.',
    'Reply "yes" to let me open a third lane for the build of #7.',
    'Reply "go" to give me a standing OK to start reviews.',
  ]) assert.equal(outcome(own), null, own);
});

// #1808 row 223 (PR 2268 G2 M3): any Needs-you item that said the owner had said no passed as the owner's own step, so
// the controller could ask for that start again. Red on defe178.
test('red-first (#1808 row 223): a start the owner said No to is never asked for again, and a plain line naming its work passes', () => {
  const { HELD_START, ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
  const reply = item => ownerFormat.replyNote(`**Needs you:**\n\n1. ${item}`);
  for (const ask of ['**PR 21 review start:** you said no to this start on Monday. Reply "go" to start the review now.',
    '**PR 21 review:** you declined this start. Say "start the review" when you want it.',
    '**Build of #30:** the owner said no to it. Reply yes to start the build.']) {
    assert.equal(reply(ask)?.outcome, 'START_ASK', ask);
    assert.ok(reply(ask).note.includes(`A start the owner said No to is held. ${HELD_START}`), reply(ask).note);
  }
  assert.match(HELD_START, /^Start it only once the owner says yes, and never ask again: name in your closing message, once and in one plain line, the work that waits on their No\./);
  assert.equal(waiting.HELD_STEPS.declined, HELD_START, 'one home for the words');
  for (const line of ['**PR 21 review:** it waits, because you said no to its start.', '**Build of #30:** you declined it on Monday, so #30 stays where it is.',
    '**PR 21 review:** you said no to it. Merge PR 21 without one? Reply yes or no.']) assert.equal(reply(line), null, line);
});

// ---- (a) at the start itself ----

test('red-first (a): a gate that starts at once is followed by the step that parks its next gate in the same turn, where GitHub governance is on', t => {
  const launch = require('../scripts/toolkit-claude-gate-launch-hook.cjs');
  const { profiles } = require('../scripts/toolkit-gate-route.cjs').loadRegistry();
  const builderModel = profiles['owner-claude'].routes.BUILDER;
  const note = (hold = '', governed = true) => {
    const fx = fixture(t, { governed });
    const input = { cwd: fx.work, hook_event_name: 'PostToolUse', tool_name: START, tool_input: { title: 'G1 #11', model: `claude-${builderModel.model.replace(/\./g, '-')}`, effort: 'high', prompt: `Gate: G1\nRoute: owner-claude BUILDER ${builderModel.model}/high\nAssignment: g1-11-a1\n${hold}` }, tool_response: `Started session "G1 #11" (session_id: ${CHILD(1)}, name: g).` };
    return launch.postToolUse(input, { environment: {}, governanceState: fx.deps.governanceState }).hookSpecificOutput?.additionalContext || '';
  };
  assert.match(note(), /In this same turn, start its review \(a LIGHT change has none\) beside it, parked: its brief holds the line/);
  assert.doesNotMatch(note(HOLD), /In this same turn/, 'a parked gate parks nothing');
  const off = note('', false);
  assert.match(off, /it binds to assignment g1-11-a1|It binds to assignment g1-11-a1/);
  assert.doesNotMatch(off, /In this same turn/, 'nothing new is said where governance is off');
});

// The turn end names a build whose checks finished with no hand-over (toolkit-owed-checks-done.cjs) and pairs chats with
// builds here, from the same chats: both read one builder in one turn end, and neither may say the other is wrong.
test('red-first (#1808 rows 254 and 258): a quiet builder whose checks finished is never called at work beside the line that says it stopped, and its parked review waits', t => {
  const DONE = 'Builds whose checks finished with no hand-over (read live from GitHub)';
  const quiet = { prs: [{ prNumber: 21, state: 'OPEN', repo: 'toolkit-test-fixture/owed', own: true }], ...AT_WORK };
  const run = then => {
    const fx = twoBuilds(t, { ids: ['g1-11-lanes'], by: 'owner', docs: [quiet], then });
    fx.github.addPr(21, { head: READY_HEAD, contexts: GREEN_RUN, createdAt: iso(NOW - 4 * HOUR) });
    return fx.run();
  };
  const alone = run();
  assert.match(items(sectionOf(alone, DONE)), /^- PR #21 at ccccccc: every check finished 60 minutes ago \(all passed\), and its builder Gate 1 \(session_id \S+\) has not handed over$/);
  assert.equal(items(sectionOf(alone, PARK)), '- the review of PR #21 (#11) (assignment id g2-11-pr21-1): its build is not finished and no review is parked beside it');
  // Its own review, parked, is neither woken nor listed as finished: the build still owes its hand-over.
  const parked = run(fx => [parkedReview(fx, 51, 'g2-11-9', 'Task: #11, built by g1-11-lanes.')]);
  assert.match(items(sectionOf(parked, DONE)), /^- PR #21 /);
  for (const title of [PARK, READY, SIDE]) assert.doesNotMatch(items(sectionOf(parked, title)), /Gate 51|PR #21/, title);
});
