'use strict';

// A landing is due the moment what it waited for is recorded, not at the next pass (#1808 row 473): right after a review is taken in, the
// turn end names that landing or keeps its lane, as a start does. Each row is one such moment at a lane limit of one and of two: how many
// new plans a start lets through then, and that the turn end offers as many and no more.

const assert = require('node:assert/strict');
const test = require('node:test');
const { TASKS: [A, B, C, D, E], MINUTE, world, finished, midPass, patched, step, later } = require('./support/lane-steps.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');

const look = w => w.cached();
const passed = (issue, number) => w => w.passed(issue, number);
const built = (issue, number, options) => w => w.built(issue, number, options);

// [what, how many plans start at a limit of one, and of two, the steps].
const MOMENTS = [
  ['a PASS was taken in', 0, 1, built(A, 140), look, passed(A, 140)],
  ['while a pass read the tasks', 0, 1, built(A, 140), look, midPass(passed(A, 140))],
  ['beside a landing that it can join', 0, 1, finished(B, 150), built(A, 140), look, passed(A, 140)],
  ['and that one while a pass read the tasks', 0, 1, finished(B, 150), built(A, 140), look, midPass(passed(A, 140))],
  ['beside another finished one of its own task', 0, 1, finished(A, 140), look, w => w.reopened(A, 'G1', 'g1-141'), built(A, 141, { fresh: false, tracks: 140, others: [141] }), look, w => w.gate(A, 'G2', 'g2-141', { over: true }), w => { w.verdict(141, 'PASS'); w.ok(`return --issue ${A} --consume ${w.back(A, 'g2-141', w.github.prs.get(141).head)} --verdict ACCEPT`); }],
  ['a PASS with a Low for its builder', 0, 1, built(A, 140), look, w => w.gate(A, 'G2', 'g2-140', { over: true }), w => { w.verdict(140, 'PASS'); w.ok(`return --issue ${A} --consume ${w.back(A, 'g2-140', w.github.prs.get(140).head)} --verdict REOPEN`); }],
  ['a FAIL was taken in', 0, 1, built(A, 140), look, w => w.reviewed(A, 140, 'FAIL')],
  ['its last check turned green', 0, 1, w => { w.checking.add(140); }, built(A, 140), passed(A, 140), look, w => { w.onGitHub(140, {}); }],
  ['its landing step ended', 0, 1, finished(A, 140), look, w => assert.match(step(w, 140), /^goes on/), later(31 * MINUTE)],
  ['one in the way beside it, which takes no other', 0, 0, finished(B, 150, { conflict: true }), built(A, 140), look, passed(A, 140)],
  ['it is in the way itself, so it joins none', 0, 0, finished(B, 150), built(A, 140), w => w.pass(A, 140, [], new Map([[140, { conflict: true }]])), look, passed(A, 140)],
  ['twin: its task was set on hold since the last pass', 1, 2, finished(A, 140), look, patched(A, { lifecycle: 'HOLD' })],
  ['twin: the task of a finished one is on hold', 1, 2, finished(A, 140), look, w => w.change(A, doc => ({ ...doc, lifecycle: 'HOLD' })), look],
  ['twin: a PASS on one that waits for the owner\'s OK', 1, 2, built(A, 140), w => w.pass(A, 140, [], new Map([[140, { owner: true }]])), look, passed(A, 140)],
];

const made = (limit, acts) => { const w = world(9, later(NOW - Date.parse(world(9).now()))); w.cached(); for (const act of acts) act(w); w.lanes(limit); return w; };
// How many new plans start, one after another, on the tasks with no pull request, each told what goes on with those before it.
function starts(w) {
  const ahead = {}, mine = issue => [...w.github.prs].find(([, pr]) => pr.body?.includes(`Refs #${issue}`))?.[0];
  for (const issue of [A, B]) if (mine(issue)) ahead[issue] = `pr #${mine(issue)}`;
  let count = 0;
  for (const issue of [A, B, C, D, E].filter(task => !ahead[task])) {
    const { error } = w.start(issue, 'G0', `g0-${issue}`, { queue: ['--queue-full', Object.entries(ahead).map(entry => entry.join('=')).join('; ')] });
    if (error) { assert.equal(error.code, 'LANE_CAP', error.message); break; }
    count += 1; ahead[issue] = `files g0-${issue}`;
  }
  return count;
}
const offered = text => Number(/- (\d+) lanes? free/.exec(text)?.[1] ?? 0) * Number(!/free \([^)]*\): land /.test(text));

for (const [what, one, two, ...acts] of MOMENTS) test(`row 473: a landing is due at once: ${what}`, t => {
  for (const [limit, plans] of [[1, one], [2, two]]) {
    assert.equal(starts(made(limit, acts)), plans, `limit ${limit}, the starts`);
    const told = new LaneChat(t, made(limit, acts)).lanes();
    assert.equal(offered(told), plans, `limit ${limit}, the turn end: ${told || 'nothing'}`);
  }
});

test('row 473: a landing is due at once: another task\'s own review passed it', () => {
  const w = made(9, [w => { w.gate(A, 'G1', 'g1-140'); w.launched(A, 'g1-140'); }, built(A, 140, { names: [A, B], fresh: false }), w => w.pass(B, 140), look]);
  const due = () => w.kept().lanes.picks.flatMap(({ landing }) => landing?.prs.map(({ pr }) => pr) ?? []);
  assert.deepEqual(due(), []);
  w.gate(B, 'G2', 'g2-b');
  w.verdict(140, 'PASS');
  w.ok(`return --issue ${B} --consume ${w.back(B, 'g2-b', w.github.prs.get(140).head)} --verdict ACCEPT`);
  assert.deepEqual(due(), [140]);
});
