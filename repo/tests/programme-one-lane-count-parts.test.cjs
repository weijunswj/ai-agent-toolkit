'use strict';

// One test for each part of the one count of free lanes that no other test holds (#1808 rows 473, 478, 479, 490 and 493): each turns red when
// its part is taken out. Beside them, whose a finished pull request stays in the queue, and that a waiting start counts once.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { TASKS: [A, B, , D, E], MINUTE, head, world, finished, train, midPass, step, later } = require('./support/lane-steps.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');
const { inUse } = require('./support/lane-work.cjs');
const { MINUTE: ROW_MINUTE, TASK, load, row } = require('./support/row-checks-fixture.cjs');
const { shared, shown } = require('./support/row-waits-fixture.cjs');

const LISTED = /\/pulls\?state=open/;
const at = (live, ...acts) => { const w = world(9); later(NOW - w.github.clock)(w); for (const act of acts) act(w); w.cached(); w.lanes(live); return w; };
const told = text => [Number(/- (\d+) lanes? free/.exec(text)?.[1] ?? 0), ...[...(/lanes are taken: (.*?) \(a task that waits/.exec(text)?.[1] ?? '').matchAll(/#(\d+)/g)].map(match => Number(match[1]))];
const turnEnd = (t, w, ...starts) => { const chat = new LaneChat(t, w); for (const start of starts) chat.waits(...start); return chat; };
const waits = (issue, gate = 'G0', id = `${gate.toLowerCase()}-${issue}-x`, title = `${gate} #${issue}`, ...lines) => [title, gate, id, ...lines];
const lands = w => w.ok('show --queue').queue.landing?.prs.map(({ pr }) => pr) ?? [];

test('row 479: what is recorded between a pass\'s read of the tasks and its list of pull requests stands over that pass', t => {
  const ends = at(2, w => w.gate(A, 'G0', 'g0-a'));
  midPass(w => w.ok(`interrupt --issue ${A} --reason ended`))(ends);
  assert.equal(told(turnEnd(t, ends).lanes())[0], 2, 'a plan that ended gives its lane back');
  const starts = at(2);
  midPass(w => w.gate(A, 'G0', 'g0-a'))(starts);
  // Its own record here is gone, as for a start another chat's computer made.
  fs.rmSync(path.join(starts.attentionDir, fs.readdirSync(starts.attentionDir).find(name => name.endsWith('.gates')) ?? 'none'), { recursive: true, force: true });
  assert.equal(told(turnEnd(t, starts).lanes())[0], 1, 'a plan that started keeps it');
});

test('row 490: a list of pull requests that was not read whole clears nothing that settles a row', () => {
  const { fx } = shared();
  const { RowCheckPass } = load('programme-row-checks.cjs'), parent = fx.parent();
  const judge = openComplete => RowCheckPass.judge({ parent, docs: new Map([[TASK, fx.child(TASK)]]), now: fx.now(), binding: { min_toolkit: '9.9.9', repository: 'acme/app' }, account: { known: true }, pageRows: load('programme-rows.cjs'),
    observed: { issues: new Map([[TASK, { state: 'open', body: fx.github.issues.get(TASK).body, created_at: '2026-11-01T00:00:00Z' }]]), prGraph: { openListed: [], openComplete, openReferences: new Map() } } }).next[TASK].map(group => group.pr);
  assert.deepEqual(judge(false), [70], 'it may be on the part that was not read');
  assert.deepEqual(judge(true).filter(Boolean), [], 'twin: read whole, it is no longer open');
});

test('row 478: a gate of no known role that returned on a pull request keeps it with its task', () => {
  const { fx } = shared();
  fx.ok(`assign --issue ${TASK} --role G2 --assignment g2-own --queue-skip INT-TEST-1`);
  fx.ok(`return --issue ${TASK} --record ret-own --assignment g2-own --at-head ${fx.github.prs.get(70).head}`);
  fx.ok(`interrupt --issue ${TASK} --reason ended`);
  fx.patch(doc => { doc.private.gate_sessions = []; doc.private.gate_history = []; doc.gate.assignment = null; }); // Nothing kept says what it was.
  fx.later(ROW_MINUTE); fx.look();
  assert.doesNotMatch(shown(fx), /of #31/);
});

test('row 479: a landing turned back to a draft since the last pass keeps no lane at the turn end', t => {
  const w = at(1, finished(A, 140));
  w.onGitHub(140, { draft: true });
  assert.deepEqual(told(turnEnd(t, w).lanes()), [1, B], 'its lane is free for other work');
});

test('row 479: a start on a pull request whose landing step is under way takes no second lane', t => {
  const w = at(3, finished(A, 140));
  assert.equal(step(w, 140), 'goes on');
  assert.equal(told(turnEnd(t, w, waits(A, 'G1', `g1-${A}-pr140-fix1`, 'fix', 'Job: PR 140')).lanes())[0], 2);
});

test('row 473: a member of a train goes on sharing its lane after its task is saved', t => {
  const w = at(3, finished(A, 140), finished(B, 150), train(900, [140, 150]), w => { for (const [issue, number] of [[A, 140], [B, 150]]) w.pass(issue, number, [], new Map([[number, { train: { pr: 900, checks: 'RUNNING', owner: false, pushed: w.now() } }]])); });
  assert.equal(inUse(w.kept().lanes), 1);
  for (const issue of [A, B]) { w.github.clock += MINUTE; w.ok(`gate-session --issue ${issue} --assignment g2-${issue === A ? 140 : 150} --host codex-app --host-session chat-${issue}`); assert.equal(inUse(w.kept().lanes), 1, `#${issue} saved`); }
});

test('row 479: a recorded wait ends once governance waits on a task', () => {
  const { lanesNow } = require('../scripts/toolkit-owed-landing-items.cjs');
  const w = at(3), stands = governed => lanesNow({ cache: w.kept(), landing: { open: [], ownerWait: [] }, cover: null, live: 3, governed }).stands;
  assert.notEqual(stands([E]), stands([]));
  assert.equal(stands([E]), stands([E]));
});

test('row 473: the queue offers no landing whose review could not be read, and one that closed since is none', () => {
  const unread = pattern => w => w.github.intercept(call => (pattern.test(call.path) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
  for (const [what, act, offered] of [['all read', () => {}, [140]], ['no list of open pull requests', unread(LISTED), []], ['no reviews', unread(/^graphql$/), []], ['it was closed since', w => { w.github.prs.get(140).state = 'CLOSED'; }, []]]) {
    const w = at(1, finished(A, 140));
    act(w);
    assert.deepEqual(lands(w), offered, what);
  }
});

test('row 478: a finished pull request stays its maker\'s in the queue, whoever else tracks it', () => {
  const names = w => { w.github.prs.get(140).body = `Refs #${A}\nRefs #${B}\nUAT: NOT_REQUIRED (tests cover it)`; w.pass(B, 140, []); };
  const second = w => { w.gate(A, 'G1', 'g1-150'); w.pr(150, [A]); w.back(A, 'g1-150', head(150)); w.pass(A, 150, [140]); };
  const passed = w => { w.reviewed(A, 150, 'PASS'); w.pass(A, 150, [140]); };
  for (const [what, acts, prs] of [['it builds another one now', [second], [140]], ['it finished both', [second, passed], [140, 150]]]) {
    assert.deepEqual(lands(at(3, finished(A, 140), ...acts, names)), prs, what);
    assert.deepEqual(lands(at(3, finished(A, 140), ...acts)), prs, `twin: ${what}, and nobody else tracks it`);
  }
});

test('row 479: waiting starts are counted by what they start, not by their titles', t => {
  const free = (...starts) => told(turnEnd(t, at(4), ...starts).lanes())[0];
  assert.equal(free(waits(E), waits(E, 'G0', `g0-${E}-x`, 'another title')), 3, 'one assignment under two titles is one start');
  assert.equal(free(waits(E), waits(E, 'G0', `g0-${E}-y`, 'another title')), 2, 'two assignments of one task are two');
  assert.equal(free(waits(E), waits(E, 'G0', `g0-${E}-x`, 'another title'), waits(D)), 2, 'and another start beside it');
});

test('row 479: what the controller took in leaves its to-do list at once, and what it owes next is on it', () => {
  const w = at(3, w => w.gate(A, 'G0', 'g0-a')), owed = () => w.kept().lanes.chores.items.map(({ issue, kind }) => `${issue} ${kind}`);
  const plan = w.back(A, 'g0-a', head(1));
  assert.deepEqual(owed(), [`${A} returned`]);
  w.ok(`return --issue ${A} --consume ${plan} --verdict ACCEPT`);
  assert.deepEqual(owed(), []);
  w.cached();
  assert.deepEqual(owed(), [], 'as the next pass has it');
});

test('row 479: a wait on a pull request of its own is no prerequisite, whoever else tracks that one', () => {
  for (const other of [[], [w => { w.github.prs.get(140).body = `Refs #${A}\nRefs #${B}\nUAT: NOT_REQUIRED (tests cover it)`; w.pass(B, 140); }]]) {
    const w = at(3, w => w.built(A, 140), w => w.ok(`interrupt --issue ${A} --reason ended`), w => w.gate(A, 'G1', 'g1-150'), w => { w.pr(150, [A]); w.back(A, 'g1-150', head(150)); w.pass(A, 150, [140]); w.ok(`interrupt --issue ${A} --reason ended`); }, ...other,
      w => w.change(D, doc => ({ ...doc, lifecycle: 'DONE' })), w => w.change(A, doc => ({ ...doc, blockers: [`task #${D}: its page`, 'pr #140: its review'] })));
    assert.match(w.row(A)[1], /Ready: task #280, pr #140 met$/);
  }
});

// Task A with a first gate left as `first`, its chat's entry kept or not (the page keeps the newest 20), a slice whose review sent its
// build back and whose chat is closed or still at work, and an owner's test that waits for another task.
function endedFirst({ first, kept = false, atWork = false }) {
  const closes = id => w => w.ok(`gate-session --issue ${A} --assignment ${id} --closed`), page = { slice: 'page' }, w = world(9);
  w.gate(A, 'G0', 'g0-a'); w.launched(A, 'g0-a');
  if (first === 'RETIRED') { w.ok(`return --issue ${A} --consume ${w.back(A, 'g0-a', head(1))} --verdict ACCEPT`); closes('g0-a')(w); }
  if (first === 'INTERRUPTED') w.ok(`interrupt --issue ${A} --reason ended`);
  w.gate(A, 'G1', 'g1-140', page); w.pr(140, [A]); w.back(A, 'g1-140', head(140)); w.pass(A, 140);
  w.gate(A, 'G2', 'g2-140', { ...page, over: true }); w.launched(A, 'g2-140');
  if (!atWork) { w.verdict(140, 'FAIL'); w.ok(`return --issue ${A} --consume ${w.back(A, 'g2-140', head(140))} --verdict REOPEN`); closes('g2-140')(w); }
  w.change(A, doc => ({ ...doc, blockers: [`task #${E} holds the owner test: its page is built there`], private: { ...doc.private, gate_sessions: doc.private.gate_sessions.filter(entry => kept || entry.assignment !== 'g0-a') } }));
  assert.equal(w.child(A).gate.state, first);
  return w;
}
const SLICE = `#${A} slice page PR #140`, PLAN = `#${A} slice main G0`;
for (const [name, how, more, lanes] of [
  ['its first gate was accepted and its chat is no longer listed', { first: 'RETIRED' }, false, [SLICE]],
  ['its first gate was stopped and its chat is no longer listed', { first: 'INTERRUPTED' }, false, [SLICE]],
  ['twin: that chat is still listed', { first: 'RETIRED', kept: true }, false, [SLICE]],
  ['twin: the slice is at work', { first: 'RETIRED', atWork: true }, true, [SLICE]],
  ['twin: its first gate is at work and quiet', { first: 'ASSIGNED', kept: true, quiet: true }, true, [PLAN]],
  ['twin: its first gate is at work and its chat is no longer listed', { first: 'ASSIGNED', quiet: true }, true, [PLAN]],
]) test(`row 493: a task whose owner's test waits is counted and starts go on: ${name}`, () => {
  const w = endedFirst(how);
  if (how.quiet) later(30 * 60 * MINUTE)(w);
  const docs = w.docs();
  assert.equal(state.laneClaims(w.parent(), docs, w.board(docs)).find(({ outcome }) => outcome.issue === A).more, more);
  assert.deepEqual(w.cycles().map(text => text.replace(/ \(quiet for.*?\)/, '')), lanes);
  assert.match(w.row(A)[1], /the owner test waits on task #290(; quiet since .*)?$/);
  assert.equal(w.start(B, 'G0', 'g0-b').error, null);
});
