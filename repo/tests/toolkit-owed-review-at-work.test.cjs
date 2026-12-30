'use strict';

// Which chats the turn-end owed check says to wake, park or archive while a review or a parked build is there already
// (repo/scripts/toolkit-owed-ready-line.cjs, repo/scripts/toolkit-owed-parked-gates.cjs). On 23 Dec 2026 it named a
// recheck as next while the first review was at work, and it kept a parked build for every lane until they went stale.
// Each test runs the real turn-end check over a temp home, checkout, transcripts and desktop files
// (support/owed-check-fixture.cjs), whose clock is fixed.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { main } = require('../scripts/toolkit-claude-session-waiter.cjs');
const { CHILD, GREEN_RUN, HOUR, NOW, READY_HEAD, SELF, SESSION, builderCli, builderDoc, fixture, iso, readyTurn, returnText, sectionOf, turnRows, writeSide } = require('./support/owed-check-fixture.cjs');

const HOLD = 'First turn: reply only READY, then stop. The controller sends the go-ahead.';
const TITLES = { dead: 'Reviews that look dead', ready: 'Ready for the next gate', head: 'Reviews at work whose pull request has a new head', park: 'Gates to start now, parked, so each begins with no owner turn', spare: 'Builds and plans parked beyond the one kept', refused: 'Archive refused by the app', side: 'Finished side sessions, not archived' };
const OLD_HEAD = 'a'.repeat(40);
const lines = section => section.split('\n').filter(line => line.startsWith('- ')).join('\n');
const told = result => Object.fromEntries(Object.entries(TITLES).map(([key, title]) => [key, lines(sectionOf(result, title))]));
const opens = (fx, by, hoursAgo) => {
  const index = fx.rows.length;
  const row = by === 'owner' ? { origin: { kind: 'human' }, turnOrigin: 'human' } : { isMeta: true, origin: { kind: 'peer', from: CHILD(1) }, turnOrigin: 'peer' };
  fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), turnPosition: { promptIndex: index, turnIndex: index }, ...row, message: { role: 'user', content: by === 'owner' ? 'K' : 'done' } });
  return fx;
};
const gate = (fx, n, kind, id, { held = false, hoursAgo = 4, extra = '' } = {}) => fx.launch(n, { gate: kind, hoursAgo, brief: `${held ? `${HOLD}\n` : ''}Assignment: ${id}\n${extra}` });
const doc = (n, extra = {}) => builderDoc(n, { spawnedFrom: { sessionId: SELF, title: `Gate ${n}` }, ...extra });
const side = (fx, n, rows) => writeSide(fx, rows, { cli: builderCli(n), folder: `g${n}` });
const shows = (...numbers) => numbers.map(prNumber => ({ prNumber, state: 'OPEN', repo: 'toolkit-test-fixture/owed', own: true }));
const WORK = { name: 'Bash', input: { command: 'git log' } };

// ---- row 287: a review at work ----

const GO = 1.5, RETURNED = 1;
// Builder 1 of #11 handed its pull requests over at OLD_HEAD 3 hours ago; review 51 got its go-ahead 1.5 hours ago; the
// builder then merged main and handed READY_HEAD over an hour ago. Recheck 52 is parked. `review` is what became of the
// review: { doc, rows, brief, go, goAt, id }, `goAt` the hours since its go-ahead; `prs` the pull requests the app shows; `then` adds to the chat before its turn end.
function atReview(t, { review = {}, prs = [21], heads = {}, by = 'peer', recheck = true, then = () => {}, more = [], late = [] } = {}) {
  const fx = opens(fixture(t).controller(), 'owner', 5);
  gate(fx, 1, 'G1', 'g1-11-a1', { hoursAgo: 4.9 });
  fx.record(1, 'g1-11-a1', { issue: 11 });
  gate(fx, 51, 'G2', review.id || 'g2-11-pr21-1', { held: true, extra: review.brief || '' });
  if (recheck) gate(fx, 52, 'G2', 'g2-11-pr21-2', { held: true });
  const goAt = review.goAt ?? GO;
  fx.send({ to: CHILD(51), message: review.go || `Go ahead.\nJob: PR 21 at ${OLD_HEAD}` }, { hoursAgo: goAt }).record(51, review.id || 'g2-11-pr21-1', { issue: 11 });
  then(fx);
  fx.net([]);
  for (const [number, head] of Object.entries(heads)) fx.github.addPr(Number(number), { head, contexts: GREEN_RUN, createdAt: iso(NOW - 4 * HOUR) });
  opens(fx, by, 0.4).writeTranscript().desktop({}, [doc(1, { prs: shows(...prs), completedTurns: 3, lastTurnEdgeAt: NOW - RETURNED * HOUR, latestUserFrameAt: NOW - 1.2 * HOUR }),
    ...(review.doc === null ? [] : [doc(51, { prs: [], completedTurns: 1, lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - goAt * HOUR, ...review.doc })]),
    ...(recheck ? [doc(52, { prs: [], completedTurns: 1 })] : []), ...more]);
  side(fx, 1, [...readyTurn({ n: 1, text: returnText({ head: OLD_HEAD }), endedAt: NOW - 3 * HOUR }), ...readyTurn({ n: 1, text: returnText(), endedAt: NOW - RETURNED * HOUR }), ...late]);
  if (review.rows) side(fx, 51, review.rows);
  return fx;
}
const working = turnRows({ calls: [WORK], cli: builderCli(51), endedAt: NOW - 0.6 * HOUR });
const ended = text => { const rows = turnRows({ calls: [WORK], cli: builderCli(51), endedAt: NOW - 0.6 * HOUR }); rows.at(-1).message.content[0].text = text; return rows; };
const OVER = { completedTurns: 2, lastTurnEdgeAt: NOW - 0.6 * HOUR };
const STOPPED = { ...OVER, lastTurnEdgeAt: NOW - 0.5 * HOUR };
const marker = (text = '[Request interrupted by user]') => ({ type: 'user', sessionId: builderCli(51), timestamp: iso(NOW - 0.5 * HOUR), message: { role: 'user', content: [{ type: 'text', text }] } });
const RECHECK = `- PR #21 (#11) is ready for review at ccccccc; its review Gate 52 (session_id ${CHILD(52)}) is parked with no go-ahead`;
const NEWS = `- PR #21 (#11) was handed over at ccccccc while its review Gate 51 (session_id ${CHILD(51)}) is at work, and that review was not given this head`;

test('red-first (#1808 row 287): while a review has its go-ahead and gave no verdict, no other review is named, and the new head is said once', t => {
  const fx = atReview(t);
  const first = fx.run();
  assert.deepEqual([told(first).ready, told(first).head], ['', NEWS]);
  assert.match(sectionOf(first, TITLES.head), /Send each review named the new head now, as a message .* Start and wake no other review of that pull request while this one is at work\./);
  const again = told(fx.run());
  assert.deepEqual([again.ready, again.head], ['', ''], 'once');
  // Its chat shows it at work, or its app shows it running.
  for (const review of [{ rows: working }, { rows: working, doc: { latestUserFrameAt: NOW - 0.3 * HOUR } }]) assert.equal(told(atReview(t, { review }).run()).ready, '');
  // It was given that head already: nothing to say.
  for (const [why, options] of [
    ['a message', { then: fx2 => fx2.send({ to: CHILD(51), message: `New head: ${READY_HEAD}` }, { hoursAgo: 0.8 }) }],
    ['its go-ahead', { review: { go: `Go ahead.\nJob: PR 21 at ${READY_HEAD}` } }],
    ['its brief', { review: { brief: `Job: PR 21 at ${READY_HEAD.slice(0, 7)}`, go: 'Go ahead.' } }],
  ]) { const { ready, head } = told(atReview(t, options).run()); assert.deepEqual([ready, head], ['', ''], why); }
});

test('red-first (#1808 row 287): a review that gave its verdict, was stopped or was archived leaves the recheck to be named', t => {
  const run = (review, options = {}) => { const { ready, head } = told(atReview(t, { review, ...options }).run()); return [ready, head]; };
  const verdict = head => fx => { fx.github.addPr(21, { head: READY_HEAD, contexts: GREEN_RUN, createdAt: iso(NOW - 4 * HOUR) }); fx.github.addComment(21, { body: `Toolkit-G2: FAIL ${head} tier=RISKY\nRoute: host-verified fixture-model/xhigh pin=owner-claude/x\nLows: 0\nMediums: 1`, createdAt: iso(NOW - 0.7 * HOUR) }); };
  assert.deepEqual(run({ rows: ended('PR 21 fails: **Verdict: FAIL**'), doc: OVER }), [RECHECK, ''], 'its closing words');
  assert.deepEqual(run({ rows: working }, { then: verdict(OLD_HEAD) }), [RECHECK, ''], 'its comment on the pull request, while its chat goes on');
  assert.deepEqual(run({ rows: ended('DONE'), doc: OVER }), [RECHECK, ''], 'it ended its work with no verdict');
  for (const text of ['[Request interrupted by user]', '[Request interrupted by user for tool use]']) assert.deepEqual(run({ rows: [...working, marker(text)], doc: STOPPED }), [RECHECK, ''], text);
  assert.deepEqual(run({ rows: working, doc: { isArchived: true } }), [RECHECK, ''], 'archived');
  assert.deepEqual(run({ rows: working }, { then: fx => fx.archive(51, { hoursAgo: 0.5 }) }), [RECHECK, ''], 'archived from this chat');
  // Woken again after the stop, it is at work.
  assert.deepEqual(run({ rows: [...working, marker(), ...turnRows({ calls: [WORK], cli: builderCli(51), endedAt: NOW - 0.1 * HOUR })], doc: { ...STOPPED, latestUserFrameAt: NOW - 0.3 * HOUR } }), ['', NEWS], 'woken again');
});

test('red-first (#1808 row 287): a second pull request of the same builder is still named while the first is at review', t => {
  const second = '- PR #22 (#11) is ready for review at ccccccc; its review has not started';
  const run = options => { const { ready, head } = told(atReview(t, { prs: [21, 22], ...options }).run()); return [ready, head]; };
  assert.deepEqual(run({ heads: { 21: OLD_HEAD, 22: READY_HEAD } }), [second, ''], 'the head is the second one\'s');
  assert.deepEqual(run({ heads: { 21: READY_HEAD, 22: OLD_HEAD } }), [second, NEWS], 'the head is the first one\'s; the second was handed over before');
  assert.deepEqual(run({ heads: { 21: READY_HEAD, 22: 'b'.repeat(40) } }), ['', NEWS], 'the second one\'s head was never handed over');
  // A review that names no pull request may be for either, so neither is named.
  assert.deepEqual(run({ heads: { 21: OLD_HEAD, 22: READY_HEAD }, recheck: false, review: { id: 'g2-11-1', brief: 'Task: #11, built by g1-11-a1.', go: 'Go ahead.' } }), ['', NEWS.replace('#21', '#22')]);
});

test('red-first (#1808 row 287): a turn ends at its own last row, so a message the app queued later does not make a finished review read as never told', t => {
  // The review was told to go after the return, and ended with its verdict. Then a message was queued for the builder,
  // whose next turn only answered it; the app wrote the queue row between the two turns.
  const answer = turnRows({ cli: builderCli(1), endedAt: NOW - 0.1 * HOUR });
  const queued = { type: 'queue-operation', operation: 'enqueue', sessionId: builderCli(1), timestamp: iso(NOW - 0.3 * HOUR), content: 'later' };
  const run = late => {
    const fx = opens(fixture(t).controller(), 'owner', 5);
    gate(fx, 1, 'G1', 'g1-11-a1');
    gate(fx, 51, 'G2', 'g2-11-pr21-1', { held: true });
    fx.send({ to: CHILD(51), message: `Go ahead.\nJob: PR 21 at ${READY_HEAD}` }, { hoursAgo: 0.9 }).record(1, 'g1-11-a1', { issue: 11 }).record(51, 'g2-11-pr21-1', { issue: 11 }).net([]);
    opens(fx, 'peer', 0.05).writeTranscript().desktop({}, [doc(1, { completedTurns: 3, lastTurnEdgeAt: NOW - 0.1 * HOUR, latestUserFrameAt: NOW - 0.26 * HOUR }), doc(51, { prs: [], ...OVER, latestUserFrameAt: NOW - 0.9 * HOUR })]);
    side(fx, 1, [...readyTurn({ n: 1, text: returnText(), endedAt: NOW - HOUR }), ...late, ...answer]);
    side(fx, 51, ended('PR 21: **Verdict: FAIL**'));
    return told(fx.run()).ready;
  };
  assert.equal(run([]), '');
  assert.equal(run([queued]), '');
  assert.equal(run([{ type: 'system', subtype: 'compact_boundary', sessionId: builderCli(1), timestamp: iso(NOW - 0.3 * HOUR) }]), '');
});

test('red-first (#1808 row 287): the waiter\'s report of a new head sends it to the review at work and starts no other', { timeout: 60000 }, async t => {
  const fx = atReview(t);
  const before = readyTurn({ n: 1, text: returnText({ head: OLD_HEAD }), endedAt: NOW - 3 * HOUR });
  const docs = extra => [doc(1, { completedTurns: 2, lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - 1.2 * HOUR, ...extra }), doc(51, { prs: [], completedTurns: 1, lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - GO * HOUR }), doc(52, { prs: [], completedTurns: 1 })];
  // The turn end while the builder still works, then its return while the controller is quiet.
  side(fx, 1, before).desktop({}, docs({}));
  fx.run();
  side(fx, 1, [...before, ...readyTurn({ n: 1, text: returnText(), endedAt: NOW - HOUR })]).desktop({}, docs({ completedTurns: 3, lastTurnEdgeAt: NOW - HOUR }));
  let text = '';
  assert.equal(await main({ env: { ...fx.deps.env, CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: fx.dir }, cwd: fx.work, deps: fx.deps, stdout: { write: part => { text += part; } }, settleMs: 50, limitMs: 20000 }), 0);
  assert.ok(text.includes(`${NEWS}\n`), text);
  assert.match(text, /Read its builder's final report and record it\. Send each review named the new head now/);
  assert.doesNotMatch(text, /is parked with no go-ahead|start its next gate/);
});

// ---- row 297: the builds and plans parked beyond the one ----

// Every lane is in use, so no free lane starts these tasks and a build is parked for the next one.
const LANES = { in_use: 9, picks: [30, 40, 50].map(issue => ({ issue, pr: null })), chores: { items: [], count: 0 }, held: [], builds: [] };
const readyChat = (fx, n, { calls = [], text = 'READY' } = {}) => { const rows = turnRows({ from: 'brief', calls, cli: builderCli(n), endedAt: NOW - 3 * HOUR, tag: `r${n}` }); rows.at(-1).message.content[0].text = text; return side(fx, n, rows); };
const PARKED = { prs: [], completedTurns: 1, lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - 3.2 * HOUR };
// Chats parked for #30, #40 and #50, by number: { n: assignment }. `docs` and `chats` change one chat's app file or
// transcript (null: none), `then` adds to this chat.
function parkedBuilds(t, { ids = { 60: 'g1-50-1', 61: 'g1-30-1', 62: 'g0-40-1' }, lanes = LANES, docs = {}, chats = {}, then = () => [], by = 'owner' } = {}) {
  const fx = opens(fixture(t).controller(), 'owner', 5);
  for (const [n, id] of Object.entries(ids)) gate(fx, Number(n), id.slice(0, 2).toUpperCase(), id, { held: true });
  const more = then(fx) || [];
  fx.lanes = lanes;
  fx.net([]);
  opens(fx, by, 0.5).writeTranscript().desktop({}, [...Object.keys(ids).filter(n => docs[n] !== null).map(n => doc(Number(n), { ...PARKED, ...docs[n] })), ...more]);
  for (const n of Object.keys(ids)) if (chats[n] !== null) readyChat(fx, Number(n), chats[n]);
  return fx;
}
const spare = (n, issue) => `- Gate ${n}: session_id ${CHILD(n)}, parked for #${issue}, and only one build or plan is kept parked`;

test('red-first (#1808 row 297): builds and plans parked beyond the next one in lane order are named once to archive', t => {
  const fx = parkedBuilds(t);
  const first = fx.run();
  assert.equal(told(first).spare, [spare(60, 50), spare(62, 40)].join('\n'), '#30 comes first, so its build is kept');
  assert.match(sectionOf(first, TITLES.spare), /One build or plan is kept parked for the project, the next in lane order\. Archive each one named here/);
  assert.equal(told(first).park, '', 'and none is asked for');
  assert.equal(told(fx.run()).spare, '', 'once');
  // In a turn that allows no starts too.
  assert.equal(told(parkedBuilds(t, { by: 'peer' }).run()).spare, [spare(60, 50), spare(62, 40)].join('\n'));
  // An archive the app refused twice is the owner's.
  const refused = told(parkedBuilds(t, { then: fx2 => { for (const hoursAgo of [1, 0.9]) fx2.archive(60, { hoursAgo, error: true, result: 'refused' }); } }).run());
  assert.equal(refused.spare, spare(62, 40));
  assert.match(refused.refused, /^- Gate 60: session_id [\w-]+$/);
  assert.equal(told(parkedBuilds(t, { ids: { 60: 'g1-30-1' } }).run()).spare, '', 'the one parked');
});

test('red-first (#1808 row 297): a project whose lanes are all full keeps the ask for the next parked build', t => {
  const builds = [1, 2, 3].map(n => ({ issue: 70 + n, pr: null }));
  const ask = live => {
    const fx = parkedBuilds(t, { ids: {}, lanes: { ...LANES, in_use: 3, builds } });
    fx.deps.liveLanes = () => live;
    return told(fx.run()).park;
  };
  for (const live of [1, 3]) assert.equal(ask(live), '- the next gate by queue number, #30 (assignment id g1-30-1): nobody is parked for it (a G0 takes a g0 id)', `${live} lanes`);
});

test('red-first (#1808 row 297): a planner at work and the queue together ask for one parked build', t => {
  const ask = lanes => told(parkedBuilds(t, { ids: {}, lanes, then: fx => {
    gate(fx, 1, 'G0', 'g0-11-a1');
    fx.record(1, 'g0-11-a1', { issue: 11 });
    side(fx, 1, turnRows({ from: 'brief', cli: builderCli(1), endedAt: NOW - 3 * HOUR }));
    return [doc(1, { prs: [], lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - HOUR })];
  } }).run()).park;
  const beside = '- the build of #11 (assignment id g1-11-1): its planner is at work and no build is parked beside it';
  assert.equal(ask({ ...LANES, working: [{ issue: 11 }] }), beside);
  assert.match(ask(LANES), /^- the next gate by queue number, #30 [^\n]*$/, 'its task is not next');
  assert.equal(ask({ ...LANES, picks: [] }), beside);
});

// ---- the break list: each place that hides, drops or closes something, with chats that meet its condition and must not be ----

const { gateSessionHash } = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { recordOwed } = require('../scripts/toolkit-governance-parts.cjs');
const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
const review = options => t => { const { ready, head } = told(atReview(t, options).run()); return [ready, head]; };
const SECOND = '- PR #22 (#11) is ready for review at ccccccc; its review has not started';
const more = (n, id, extra = {}) => fx => { gate(fx, n, 'G2', id, { held: true }); fx.send({ to: CHILD(n), message: 'Go ahead.' }, { hoursAgo: GO }).record(n, id, { issue: 11 }); return extra; };
const offline = fx => { fx.deps.landingTransport = { request() { throw new Error('offline'); } }; };
// A review's verdict on a pull request whose head has moved on, given at the head before.
const verdictOn = (number, { verdict = 'FAIL', hoursAgo = 0.7, head = READY_HEAD } = {}) => fx => { fx.github.addPr(number, { head, contexts: GREEN_RUN, createdAt: iso(NOW - 4 * HOUR) }); fx.github.addComment(number, { body: `Toolkit-G2: ${verdict} ${OLD_HEAD} tier=RISKY\nRoute: host-verified fixture-model/xhigh pin=owner-claude/x\nLows: 0\nMediums: ${verdict === 'FAIL' ? 1 : 0}`, createdAt: iso(NOW - hoursAgo * HOUR) }); };
const THIRD_HEAD = 'd'.repeat(40);
// The parked builds named to archive, and the next one asked for.
const spares = options => t => told(parkedBuilds(t, options).run()).spare;
const TWO = { 60: 'g1-50-1', 61: 'g1-30-1' };
const asks = options => t => { const { park } = told(parkedBuilds(t, options).run()); return /by queue number, #(\d+)/.exec(park)?.[1] ?? park; };
// Every lane in use, and the tasks this computer's governance rows wait on.
const FULL = { ...LANES, in_use: 3, working: [], builds: [71, 72, 73].map(issue => ({ issue, pr: null })) };
const governs = tasks => fx => { fx.deps.liveLanes = () => 3; recordOwed({ userHome: fx.home, testOnly: true }, 'repo-id-owed', [{ label: 'Branch protection', who: `your controller, tasks ${tasks}` }], { repository: fx.repository, now: new Date(NOW - 2 * HOUR) }); };
const START = 'mcp__ccd_session__start_session';
const REFUSED = "Start sessions only on the user's own words to you here; this turn runs an automated event, another session's message, or the task another session gave you.";
const waits = (id, first = '') => fx => { fx.call({ name: START, hoursAgo: 2, error: true, result: REFUSED, input: { title: 'Waits', prompt: `Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: ${id}\n${first}` } }); };
const note = ask => () => ownerFormat.replyNote(`**Needs you:**\n\n1. ${ask}`)?.outcome ?? null;
const told2 = (first, then) => t => { const fx = first(t); fx.run(); then(fx); return told(fx.run()); };

// A review that got its go-ahead `goAt` hours ago (2.8: after the builder's first return, before its second), whose last own
// row is `last` hours old (null: no transcript). `shown`: [ready, new head, whether it is said to look dead].
const quietly = (last, { goAt = 2.8, calls = [WORK], doc: file = {}, extra = [], review: given = {}, ...options } = {}) => t => atReview(t, { ...options,
  review: { goAt, doc: file, ...(last === null ? {} : { rows: [...turnRows({ from: 'brief', cli: builderCli(51), endedAt: NOW - 3 * HOUR, tag: 'a' }), ...turnRows({ calls, cli: builderCli(51), endedAt: NOW - last * HOUR, tag: 'b' }), ...extra] }), ...given } });
const shown = result => { const { ready, head, dead } = told(result); return [ready, head, dead]; };
const quiet = (...given) => t => shown(quietly(...given)(t).run());
const DEAD = (hours, prs = '#21') => `- Gate 51 (session_id ${CHILD(51)}), the review of PR ${prs}: no verdict was found, and nothing in its chat moved for ${hours} hours`;
const WAIT = { name: 'Bash', input: { command: 'gh pr checks 21 --watch', run_in_background: true } };
const noFile = goAt => t => { const fx = quietly(null, { goAt })(t); fs.writeFileSync(path.join(fx.sessions, `${CHILD(51)}.json`), '{"cut'); return fx; };
// The lanes with the tasks `next` and, at work, `working` as [task, queue number] each.
const lanesOf = (next, working = [], extra = {}) => ({ ...FULL, picks: next.map(issue => ({ issue, pr: null })), working: working.map(([issue, queue]) => ({ issue, session: gateSessionHash(String(issue)), queue })), blocked: [], ...extra });
const PAIR = { 60: 'g1-40-1', 61: 'g1-30-1' };
const OTHER = { 60: 'g1-99-1', 61: 'g1-30-1' };
// #30's own pull request 60 passed its review and waits for the owner's merge card.
const waitsToLand = fx => {
  const [REVIEWER] = require('../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].reviewers;
  fx.github.mainContexts = GREEN_RUN;
  fx.github.addPr(60, { head: READY_HEAD, contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), body: 'Owner: merge OK owed\nRefs #30' });
  fx.github.addComment(60, { body: `Toolkit-G2: PASS ${READY_HEAD} tier=NORMAL\nRoute: host-verified ${REVIEWER.model}/${REVIEWER.reasoning} pin=owner-claude/${REVIEWER.reviewer_id}\nLows: 0\nMediums: 0`, association: 'OWNER' });
};
const full = then => fx => { fx.deps.liveLanes = () => 3; return then?.(fx); };
const placed = options => spares({ ...options, then: full(options.then) });
const stacks = t => { const fx = parkedBuilds(t, { ids: PAIR, lanes: lanesOf([30, 40]), then: full() }); fx.net([{ code: 'MERGE_WAIT_IDLE', issue: 30, state: 'new', changed_at: iso(NOW - HOUR) }]); return told(fx.run()).spare; };
// A planner of #11 at work beside the next tasks, and which build is asked for.
const planner = lanes => t => {
  const fx = parkedBuilds(t, { ids: {}, lanes, then: fx2 => { full()(fx2); gate(fx2, 1, 'G0', 'g0-11-a1'); fx2.record(1, 'g0-11-a1', { issue: 11 }); side(fx2, 1, turnRows({ from: 'brief', cli: builderCli(1), endedAt: NOW - 3 * HOUR })); return [doc(1, { prs: [], lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - HOUR })]; } });
  return /#(\d+)/.exec(told(fx.run()).park)?.[1];
};

// place: { input: [what the turn end says, the right answer] }
const BREAK = {
  'a review at work names no other review (ParkedGates.atWork)': {
    'its verdict line is in its chat though the app shows it running': [review({ review: { rows: ended(returnText({ id: 'g2-r', verdict: 'FAIL' })), doc: { ...OVER, latestUserFrameAt: NOW - 0.3 * HOUR } } }), [RECHECK, '']],
    'it was stopped, and the app wrote a queue row after the mark': [review({ review: { rows: [...working, marker(), { type: 'queue-operation', operation: 'enqueue', sessionId: builderCli(51), timestamp: iso(NOW - 0.4 * HOUR) }], doc: STOPPED } }), [RECHECK, '']],
    'a second review beside it is at work, on another pull request, and its own gave a verdict': [review({ review: { rows: ended('PR 21: **Verdict: FAIL**'), doc: OVER }, then: more(53, 'g2-11-pr22-1'), more: [doc(53, { prs: [], completedTurns: 1, lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - GO * HOUR })] }), [RECHECK, '']],
    'its app file is gone': [review({ review: { doc: null } }), [RECHECK, '']],
    'its transcript is not there and it ended over two hours ago': [t => { const fx = atReview(t, { review: { go: 'Go ahead.', doc: { completedTurns: 2, lastTurnEdgeAt: NOW - 2.2 * HOUR, latestUserFrameAt: NOW - 2.5 * HOUR } }, then: fx2 => { fx2.rows = fx2.rows.map(row => (JSON.stringify(row).includes('Go ahead.') || JSON.stringify(row).includes('Sent') ? { ...row, timestamp: iso(NOW - 2.5 * HOUR) } : row)); } }); return told(fx.run()).ready; }, RECHECK],
  },
  // Rule: a review is at work only while its own transcript, or a bounded time, says so; its verdict ends it first, and one
  // that looks dead is said once and hides no next review (PR 2338 G2 L1 and L4).
  'a review that stopped moving is at work no more, and is said once (ParkedGates.#stateOf, dead)': {
    'the app shows it running and its last row is hours old': [quiet(2.5), [RECHECK, '', DEAD(2)]],
    'the app shows its turn ended, with a job never back': [quiet(2.5, { calls: [WORK, WAIT], doc: { lastTurnEdgeAt: NOW - 2.5 * HOUR } }), [RECHECK, '', DEAD(2)]],
    'it never wrote a row after its go-ahead': [quiet(null), [RECHECK, '', DEAD(2)]],
    'its app file cannot be read, hours after its go-ahead': [t => shown(noFile(2.8)(t).run()), [RECHECK, '', `- Gate 51 (session_id ${CHILD(51)}), the review of PR #21: no verdict was found, its app file cannot be read, and its go-ahead was sent 2 hours ago`]],
    'its app file cannot be read, soon after its go-ahead': [t => shown(noFile(1.5)(t).run()), ['', NEWS, '']],
    'its app file cannot be read, and its verdict is posted': [t => { const fx = noFile(1.5)(t); verdictOn(21)(fx); return shown(fx.run()); }, [RECHECK, '', '']],
    'the app shows it running, and its verdict is posted': [quiet(0.5, { then: verdictOn(21) }), [RECHECK, '', '']],
    'its verdict is posted, and it stopped moving': [quiet(2.5, { then: verdictOn(21, { hoursAgo: 2.6 }) }), [RECHECK, '', '']],
    'it still writes, long past the turn edge the app shows': [quiet(0.2, { doc: { lastTurnEdgeAt: NOW - 2.79 * HOUR }, review: { rows: [...turnRows({ from: 'brief', cli: builderCli(51), endedAt: NOW - 3 * HOUR, tag: 'a' }), ...turnRows({ calls: [WORK], cli: builderCli(51), endedAt: NOW - 2.79 * HOUR, tag: 'b' }), ...turnRows({ calls: [WORK], cli: builderCli(51), endedAt: NOW - 0.2 * HOUR, tag: 'c' }).slice(1)] } }), ['', NEWS, '']],
    'it is of two pull requests, and gave its verdict on one': [t => told(quietly(2.5, { prs: [21, 22], heads: { 22: READY_HEAD }, then: verdictOn(21), review: { go: `Go ahead.\nJob: PR 21 at ${OLD_HEAD} and PR 22 at ${OLD_HEAD}`, id: 'g2-11-pr21-pr22-1' } })(t).run()).dead, DEAD(2, '#22')],
    'it was sent a message an hour ago': [quiet(2.5, { doc: { latestUserFrameAt: NOW - HOUR } }), ['', NEWS, '']],
    'GitHub could not be read': [quiet(2.5, { then: offline }), [RECHECK, '', DEAD(2)]],
    'nobody is parked for its next round, and its builder handed over once': [t => { const fx = quietly(2.5, { recheck: false, by: 'owner' })(t); side(fx, 1, readyTurn({ n: 1, text: returnText({ head: OLD_HEAD }), endedAt: NOW - 3 * HOUR })); const { park, dead } = told(fx.run()); return [park, dead]; }, ['- the recheck of PR #21 (#11) (assignment id g2-11-pr21-2): its review looks dead and nobody is parked for the next round', DEAD(2)]],
    'the second turn end': [told2(quietly(2.5), () => {}), result => result.dead === '' && result.ready === ''],
    'it moved again and stopped again': [told2(quietly(2.7), fx => side(fx, 51, turnRows({ calls: [WORK], cli: builderCli(51), endedAt: NOW - 2.1 * HOUR }))), result => result.dead === DEAD(2)],
    'it was archived': [quiet(2.5, { doc: { isArchived: true } }), [RECHECK, '', '']],
    'it was stopped': [quiet(2.5, { extra: [{ ...marker(), timestamp: iso(NOW - 2.4 * HOUR) }] }), [RECHECK, '', '']],
    'its assignment is closed': [quiet(2.5, { then: fx => fx.record(51, 'g2-11-pr21-1', { issue: 11, closed: true }) }), [RECHECK, '', '']],
  },
  'a new head the review was given is not said again (readyLine told)': {
    'it was given the head before': [review({ then: fx => fx.send({ to: CHILD(51), message: `Still ${OLD_HEAD}` }, { hoursAgo: 0.8 }) }), ['', NEWS]],
    'the head went to the builder\'s chat, not to it': [review({ then: fx => fx.call({ name: 'SendMessage', input: { to: CHILD(1), message: READY_HEAD }, hoursAgo: 0.8 }) }), ['', NEWS]],
    'the message names a head that only starts alike': [review({ then: fx => fx.send({ to: CHILD(51), message: `Look at ${'c'.repeat(12)}${'1'.repeat(28)}` }, { hoursAgo: 0.8 }) }), ['', NEWS]],
    'GitHub could not be read': [review({ then: offline }), ['', NEWS]],
  },
  'a second pull request beside one at review waits for its own hand-over (readyLine rest)': {
    'handed over at the head it has': [review({ prs: [21, 22], heads: { 21: OLD_HEAD, 22: READY_HEAD } }), [SECOND, '']],
    'handed over in the return before': [review({ prs: [21, 22], heads: { 21: READY_HEAD, 22: OLD_HEAD } }), [SECOND, NEWS]],
    'three open, the third handed over': [review({ prs: [21, 22, 23], heads: { 21: OLD_HEAD, 22: THIRD_HEAD, 23: READY_HEAD } }), [SECOND.replace('#22', '#23'), '']],
    'GitHub could not be read': [review({ prs: [21, 22], then: offline }), [SECOND, '']],
  },
  'a turn ends at its own last row (sideTurns)': {
    'nothing follows the return, and its review gave a verdict': [review({ review: { rows: ended('PR 21: **Verdict: FAIL**'), doc: OVER } }), [RECHECK, '']],
    'the review was told to go before the return, and a system row follows it': [review({ review: { rows: ended('DONE'), doc: OVER }, late: [{ type: 'system', subtype: 'compact_boundary', sessionId: builderCli(1), timestamp: iso(NOW - 0.9 * HOUR) }] }), [RECHECK, '']],
    'a hook note follows the return': [review({ review: { rows: ended('DONE'), doc: OVER }, late: [{ type: 'attachment', attachment: { type: 'hook_success' }, sessionId: builderCli(1), timestamp: iso(NOW - 0.99 * HOUR) }] }), [RECHECK, '']],
    'a message is queued after the return and the review is archived': [review({ review: { doc: { isArchived: true } }, late: [{ type: 'queue-operation', operation: 'enqueue', sessionId: builderCli(1), timestamp: iso(NOW - 0.99 * HOUR) }] }), [RECHECK, '']],
  },
  'a build parked already means no next one is asked for (ParkedGates.items)': {
    'only a reviewer is parked': [asks({ ids: { 60: 'g2-30-1' } }), '30'],
    'the parked one was woken by the owner and works': [t => { const fx = parkedBuilds(t, { ids: { 60: 'g1-30-1' }, docs: { 60: { completedTurns: 2, lastTurnEdgeAt: NOW - HOUR } } }); side(fx, 60, [...turnRows({ from: 'brief', cli: builderCli(60), endedAt: NOW - 3 * HOUR }), ...turnRows({ calls: [WORK], cli: builderCli(60), endedAt: NOW - HOUR })]); return /#(\d+)/.exec(told(fx.run()).park)?.[1]; }, '30'],
    'the parked one opened a pull request': [asks({ ids: { 60: 'g1-40-1' }, docs: { 60: { prs: shows(24) } } }), '30'],
    'the parked one is archived': [asks({ ids: { 60: 'g1-30-1' }, docs: { 60: { isArchived: true } } }), '30'],
    'the parked one\'s app file is gone': [asks({ ids: { 60: 'g1-30-1' }, docs: { 60: null } }), '30'],
    'a start that waits is to begin at once, so it parks nothing': [asks({ ids: {}, then: waits('g1-40-1') }), '30'],
  },
  'the next one asked for is none that governance waits on, whose line stands above (owedList picks)': {
    'the first is, and every lane is full': [asks({ ids: {}, lanes: FULL, then: governs('#30') }), '40'],
    'it waits on a task that is not next': [asks({ ids: {}, lanes: FULL, then: governs('#99') }), '30'],
    'it waits on the first two': [asks({ ids: {}, lanes: FULL, then: governs('#30 and #40') }), '50'],
    'its task has a chat at work, so no line above names it': [asks({ ids: {}, lanes: { ...FULL, working: [{ issue: 30, session: gateSessionHash('chat'), queue: null }] }, then: governs('#30') }), '30'],
    'the working builds were not read, so no line above names it': [asks({ ids: {}, lanes: { ...FULL, builds: null }, then: governs('#30') }), '30'],
  },
  'a build parked beyond the one is named to archive (ParkedGates.surplus)': {
    'its go-ahead was sent': [spares({ ids: TWO, then: fx => { fx.send({ to: CHILD(60) }, { hoursAgo: 0.1 }); } }), ''],
    'its effort was raised, the go-ahead is next': [spares({ ids: TWO, then: fx => { fx.call({ name: 'mcp__ccd_session_mgmt__set_session_effort', input: { session_id: CHILD(60), effort: 'high' }, hoursAgo: 0.1 }); } }), ''],
    'its assignment is recorded': [spares({ ids: TWO, then: fx => { fx.record(60, 'g1-50-1', { issue: 50 }); } }), ''],
    'it did work in its first turn': [spares({ ids: TWO, chats: { 60: { calls: [WORK] } } }), ''],
    'the owner wrote to it': [t => { const fx = parkedBuilds(t, { ids: TWO, docs: { 60: { completedTurns: 2, lastTurnEdgeAt: NOW - HOUR } } }); side(fx, 60, [...turnRows({ from: 'brief', cli: builderCli(60), endedAt: NOW - 3 * HOUR }), ...turnRows({ cli: builderCli(60), endedAt: NOW - HOUR })]); return told(fx.run()).spare; }, ''],
    'it runs now': [spares({ ids: TWO, docs: { 60: { latestUserFrameAt: NOW - 0.1 * HOUR } } }), ''],
    'the owner asked the app to keep it': [spares({ ids: TWO, docs: { 60: { autoArchiveExempt: true } } }), ''],
    'its transcript could not be read': [spares({ ids: TWO, chats: { 60: null } }), ''],
    'the lane order was not read': [spares({ ids: TWO, lanes: null }), ''],
    'GitHub was not read': [spares({ ids: TWO, then: offline }), ''],
    'a reviewer parked beside the one kept': [spares({ ids: { 60: 'g2-50-1', 61: 'g1-30-1' } }), ''],
    'the other parked one was sent on, so this is the one kept': [spares({ ids: TWO, then: fx => { fx.send({ to: CHILD(61) }, { hoursAgo: 0.1 }); } }), ''],
  },
  // Rule: a parked build is named to archive only where one parked build is known to start before every other, so the next
  // in lane order never is; one that cannot start comes last, and where a place is not known none is named (PR 2338 G2 M2).
  'the next build in lane order is never named to archive (LaneOrder)': {
    'the later one was just given work, so it left the next ones': [placed({ ids: PAIR, lanes: lanesOf([30], [[30, 1], [40, 2]]) }), spare(60, 40)],
    'the other is at work but blocked': [placed({ ids: OTHER, lanes: lanesOf([30], [[99, 1]], { blocked: [{ issue: 99, pr: null, on: [5] }] }) }), spare(60, 99)],
    'the other is at work and on hold, which nothing cached says': [placed({ ids: OTHER, lanes: lanesOf([30], [[99, 1]]) }), ''],
    'the other is started, with rows left': [placed({ ids: OTHER, lanes: lanesOf([30], [[99, 1]], { held: [99] }) }), ''],
    'the one just given work has the lower queue number': [placed({ ids: PAIR, lanes: lanesOf([40], [[30, 1], [40, 2]]) }), ''],
    'the one just given work has a higher number, and the next one is not at work': [placed({ ids: PAIR, lanes: lanesOf([30], [[40, 2]]) }), ''],
    'no queue number is kept for them': [placed({ ids: PAIR, lanes: lanesOf([30], [[30, null], [40, null]]) }), ''],
    'they share a queue number': [placed({ ids: PAIR, lanes: lanesOf([30], [[30, 2], [40, 2]]) }), ''],
    'the lanes list the other nowhere': [placed({ ids: OTHER, lanes: lanesOf([30]) }), ''],
    'the other names no task': [placed({ ids: { 60: 'g1-x', 61: 'g1-30-1' }, lanes: lanesOf([30]) }), ''],
    'a third one\'s place is not known': [placed({ ids: { ...PAIR, 62: 'g1-99-1' }, lanes: lanesOf([30, 40], [[99, 3]]) }), ''],
    'the first one\'s own pull request waits for the owner': [placed({ ids: PAIR, lanes: { ...lanesOf([40]), picks: [{ issue: 30, pr: 60 }, { issue: 40, pr: null }] }, then: waitsToLand }), spare(61, 30)],
    'the first one is to start stacked': [stacks, ''],
    'the first one is blocked, though still listed as next': [placed({ ids: PAIR, lanes: lanesOf([30, 40], [], { blocked: [{ issue: 30, pr: null, on: [5] }] }) }), spare(61, 30)],
    'both are blocked': [placed({ ids: PAIR, lanes: lanesOf([50], [], { blocked: [30, 40].map(issue => ({ issue, pr: null, on: [5] })) }) }), ''],
    'governance waits on the later one': [placed({ ids: PAIR, lanes: lanesOf([30, 40]), then: governs('#40') }), spare(61, 30)],
    'governance waits on the later one, which was just given work': [placed({ ids: PAIR, lanes: lanesOf([30], [[40, 2]]), then: governs('#40') }), ''],
    'two for the first task': [placed({ ids: { 60: 'g1-30-1', 61: 'g1-30-2', 62: 'g1-40-1' }, lanes: lanesOf([30, 40]) }), [spare(61, 30), spare(62, 40)].join('\n')],
    'plain: both are next': [placed({ ids: PAIR, lanes: lanesOf([30, 40]) }), spare(60, 40)],
  },
  'a planner\'s build is asked for before the next task only where none is known to come before it (ParkedGates.items)': {
    'its task is blocked': [planner(lanesOf([30], [[11, 1]], { blocked: [{ issue: 11, pr: null, on: [5] }] })), '30'],
    'its task has the higher queue number': [planner(lanesOf([30], [[11, 3], [30, 2]])), '30'],
    'its task has the lower queue number': [planner(lanesOf([30], [[11, 1], [30, 2]])), '11'],
    'its place is not known': [planner(lanesOf([30], [[11, null]])), '11'],
    'it is blocked and nothing is next': [planner(lanesOf([], [[11, 1]], { blocked: [{ issue: 11, pr: null, on: [5] }] })), '11'],
  },
  'a ready line is judged again with what GitHub shows (owedList)': {
    'the verdict is on another pull request': [review({ prs: [21, 22], heads: { 21: READY_HEAD }, then: verdictOn(22, { head: THIRD_HEAD }) }), ['', NEWS]],
    'the verdict is older than the go-ahead': [review({ then: verdictOn(21, { hoursAgo: 2 }) }), ['', NEWS]],
    'the review passed the head before this one': [review({ then: verdictOn(21, { verdict: 'PASS' }) }), [RECHECK, '']],
    'another task is ready beside it': [t => { const fx = atReview(t, { heads: { 21: READY_HEAD, 31: OLD_HEAD }, then: fx2 => { gate(fx2, 2, 'G1', 'g1-12-a1', { hoursAgo: 4.8 }); fx2.record(2, 'g1-12-a1', { issue: 12 }); }, more: [doc(2, { prs: shows(31), completedTurns: 2, lastTurnEdgeAt: NOW - 2 * HOUR, latestUserFrameAt: NOW - 2.5 * HOUR })] }); side(fx, 2, readyTurn({ n: 2, text: returnText({ id: 'g1-r2', head: OLD_HEAD }), endedAt: NOW - 2 * HOUR })); const { ready, head } = told(fx.run()); return [ready, head]; }, ['- PR #31 (#12) is ready for review at aaaaaaa; its review has not started', NEWS]],
  },
  'said once (LISTED_ONCE)': {
    'the builder hands a third head over': [told2(t => atReview(t), fx => side(fx, 1, [...readyTurn({ n: 1, text: returnText({ head: OLD_HEAD }), endedAt: NOW - 3 * HOUR }), ...readyTurn({ n: 1, text: returnText({ head: THIRD_HEAD }), endedAt: NOW - RETURNED * HOUR })])), result => result.head === NEWS.replace('ccccccc', 'ddddddd')],
    'the review gives its verdict after the head was said': [told2(t => atReview(t), fx => { side(fx, 51, ended('PR 21: **Verdict: FAIL**')); fx.desktop({}, [doc(1, { completedTurns: 3, lastTurnEdgeAt: NOW - RETURNED * HOUR }), doc(51, { prs: [], ...OVER, latestUserFrameAt: NOW - GO * HOUR }), doc(52, { prs: [], completedTurns: 1 })]); }), result => result.ready === RECHECK],
    'one more build is parked later': [told2(t => parkedBuilds(t, { ids: TWO }), fx => { gate(fx, 62, 'G1', 'g1-40-1', { held: true, hoursAgo: 0.3 }); fx.writeTranscript().desktop({}, [60, 61, 62].map(n => doc(n, PARKED))); readyChat(fx, 62); }), result => result.spare === spare(62, 40)],
    'the head was said for another review, now archived, and a new one is at work': [told2(t => atReview(t), fx => { gate(fx, 53, 'G2', 'g2-11-pr21-3', { hoursAgo: 0.3 }); fx.record(53, 'g2-11-pr21-3', { issue: 11 }).archive(51, { hoursAgo: 0.35 }).writeTranscript(); fx.desktop({}, [doc(1, { completedTurns: 3, lastTurnEdgeAt: NOW - RETURNED * HOUR }), doc(52, { prs: [], completedTurns: 1 }), doc(53, { prs: [], completedTurns: 0, lastTurnEdgeAt: NOW - 0.3 * HOUR, latestUserFrameAt: NOW - 0.2 * HOUR })]); }), result => result.ready === '' && result.head === ''],
  },
  'a start past a full cap is the owner\'s (pastLimit)': {
    'plain, with the builds mentioned': [note('The lane cap is full. Reply "go" to start the review of PR 5 while the builds run.'), 'START_ASK'],
    'a second ask behind one that goes past it': [note('The lane cap is full. Reply "go" to start the build of #7 past it. Say "go" to start the review of PR 5.'), 'START_ASK'],
    'a build and a review together': [note('The lane cap is full. Reply "go" to start the build of #7 and the review of PR 5 anyway.'), 'START_ASK'],
    'the round cap of another pull request': [note('PR 9 is at its round cap. Say "go" to start a third review round of PR 5 while PR 9 waits.'), 'START_ASK'],
    // Rule: a start joined to another is a start of its own, and each must be one that the full cap holds (PR 2338 G2 L3).
    'joined by then': [note('The lane cap is full. Reply "go" to start the build of #7 anyway, then the review of PR 5.'), 'START_ASK'],
    'joined by and, with another word for start': [note('The lane cap is full. Reply "go" to start the build of #7 past it and wake the reviewer of PR 5.'), 'START_ASK'],
    'joined by a comma': [note('The lane cap is full. Reply "go" to start the build of #7 past it, the review of PR 5 too.'), 'START_ASK'],
    'joined by plus, after a remark': [note('The lane cap is full. Reply "go" to start the build of #7 past it while the others run, plus the recheck of PR 5.'), 'START_ASK'],
    'joined by as well as': [note('The lane cap is full. Reply "go" to start the build of #7 past it, as well as the review of PR 5.'), 'START_ASK'],
    'joined by followed by': [note('The lane cap is full. Reply "go" to start the build of #7 past it, followed by the review of PR 5.'), 'START_ASK'],
    'joined across a semicolon': [note('The lane cap is full. Reply "go" to start the build of #7 past it; then the review of PR 5.'), 'START_ASK'],
    'joined in a sentence of its own': [note('The lane cap is full. Reply "go" to start the build of #7 past it. Then the review of PR 5.'), 'START_ASK'],
    'the joined one is a verb': [note('The lane cap is full. Reply "go" to start the build of #7 past it, then have PR 5 reviewed.'), 'START_ASK'],
    'a build joined to a review round': [note('PR 5 is at its round cap. Say "go" to start a third review round past it, then the build of #7.'), 'START_ASK'],
    'a round of a pull request under its cap, joined': [note('PR 5 is at its round cap. Say "go" to start a third review round of PR 5 anyway, then the review of PR 9.'), 'START_ASK'],
    'the joined one comes first': [note('The lane cap is full. Reply "go" to wake the reviewer of PR 5 and start the build of #7 past it.'), 'START_ASK'],
    'one more start in the sentence behind it': [note('The lane cap is full. Reply "go" to start the build of #7 past it. The review of PR 5 starts too.'), 'START_ASK'],
    'behind a mention': [note('The lane cap is full. Reply "go" to start the build of #7 past it because it waits, and the review of PR 5.'), 'START_ASK'],
    'right: the sentence behind it only tells': [note('The lane cap is full. Reply "go" to start the build of #7 past it. The review of PR 5 is at work.'), null],
    'right: its checks named in a remark': [note('The lane cap is full. Reply "go" to start the build of #7 past it, then I will tell you when its checks are green.'), null],
    'right: two builds joined, both past the lanes': [note('The lane cap is full. Reply "go" to start the build of #7 past it, then the build of #8.'), null],
    'right: a review only mentioned': [note('The lane cap is full. Reply "go" to start the build of #7 past it while the review of PR 5 runs.'), null],
    'right: a joined remark with no gate in it': [note('The lane cap is full. Reply "go" to start the build of #7 past it, and I will report back.'), null],
    'right: a round past its cap with a remark': [note('PR 5 is at its round cap. Say "go" to start a third review round of PR 5 anyway, then I will report back.'), null],
    'over in another sense': [note('The lane cap is full. Reply "go" to start the build of #7 over the weekend.'), 'START_ASK'],
  },
};

test('the break list of #1808 rows 287, 289 and 297: what each place must still show, ask or keep', async t => {
  for (const [place, inputs] of Object.entries(BREAK)) for (const [input, [says, right]] of Object.entries(inputs)) await t.test(`${place}: ${input}`, sub => {
    const answer = says(sub);
    if (typeof right === 'function') assert.ok(right(answer), JSON.stringify(answer));
    else assert.deepEqual(answer, right);
  });
});
