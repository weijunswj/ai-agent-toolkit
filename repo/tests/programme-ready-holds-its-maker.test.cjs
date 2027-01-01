'use strict';

// Whose next build a finished pull request holds (#1808 row 478): its maker's, else that of the task that tracks it where no record says
// who made it; and the start and the turn end say the same. #250 built pull request 140, whose text names #260 too. Each row is who tracks
// it and how it stands, with whether a build of each of the two tasks may start; the plan and every other task are never held by it.

const assert = require('node:assert/strict');
const test = require('node:test');
const { TASKS: [A, B, C, D, E], world, patched, later } = require('./support/lane-steps.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');

const names = (number, ...issues) => w => { w.github.prs.get(number).body = [...issues.map(issue => `Refs #${issue}`), 'UAT: NOT_REQUIRED (tests cover it)'].join('\n'); };
// Each of `issues` tracks it, as a pass reads it, and waits for the owner's OK alone where `owner`.
const tracks = (number, owner, ...issues) => w => { for (const issue of issues) w.pass(issue, number, [], new Map([[number, { owner }]])); };
const untracked = (number, issue) => w => w.change(issue, doc => ({ ...doc, pr: { ...doc.pr, number: null, state: null, head: null, checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null } } }));
// #250's builder made it, its chat recorded, and its review passed.
const builtBy = (issue, number) => w => { w.gate(issue, 'G1', `g1-${number}`); w.launched(issue, `g1-${number}`); w.built(issue, number, { fresh: false }); w.passed(issue, number); };
// Nobody's gate made it: its review stands on GitHub alone.
const nobodys = number => w => { w.pr(number, [B]); w.verdict(number, 'PASS'); };
const finishedTask = issue => w => w.change(issue, doc => ({ ...doc, lifecycle: 'DONE' }));

// [what, whether #250's next build is held, whether #260's is, the steps]
const READY = [
  ['its maker tracks it', true, false, builtBy(A, 140), names(140, A, B)],
  ['both track it', true, false, builtBy(A, 140), names(140, A, B), tracks(140, false, A, B)],
  ['only the other task tracks it', true, false, builtBy(A, 140), names(140, A, B), tracks(140, false, A, B), untracked(140, A)],
  ['it waits for the owner alone', true, false, builtBy(A, 140), names(140, A, B), tracks(140, true, A, B)],
  ['twin: no record says who made it, and the other task tracks it', false, true, nobodys(140), names(140, B), tracks(140, false, B)],
  ['twin: no record says who made it and nobody tracks it: the task its text names', false, true, nobodys(140), names(140, B)],
  ['twin: no record says who made it, its text names both, and one tracks it', false, true, nobodys(140), names(140, A, B), tracks(140, false, B)],
  ['twin: its maker\'s task is finished, so the task that tracks it goes on with it', false, true, builtBy(A, 140), names(140, A, B), tracks(140, false, A, B), finishedTask(A)],
];
const made = acts => { const w = world(9); later(NOW - w.github.clock)(w); for (const act of acts) act(w); w.cached(); w.lanes(4); return w; };

// What the turn end holds back with the landing it names.
const heldBy = (t, w) => [.../\(tasks? ([^)]*)\) waits? to land first/.exec(new LaneChat(t, w).lanes())?.[1].matchAll(/#(\d+)/g) ?? []].map(([, number]) => Number(number));

for (const [what, maker, other, ...acts] of READY) test(`row 478: a finished pull request holds one task's next build: ${what}`, t => {
  // The turn end names what it may start with what it holds back.
  const named = heldBy(t, made(acts));
  assert.deepEqual([named.includes(A), named.includes(B)], [maker, other], 'the turn end');
  for (const [issue, waits] of [[A, maker], [B, other]]) {
    const w = made(acts), { error } = w.run(`assign --issue ${issue} --role G1 --assignment g1-${issue}-next --queue-skip INT-TEST-1`);
    assert.equal(error?.code === 'LAND_FIRST', waits, `a build on #${issue}: ${error?.code ?? 'starts'} ${error?.message.slice(0, 160) ?? ''}`);
  }
});

test('row 478: a task saved after the pass is not taken for the maker of a finished pull request that it tracks, while its own builder has none yet', t => {
  const w = made([w => { w.gate(A, 'G1', 'g1-140'); w.launched(A, 'g1-140'); w.gate(B, 'G1', 'g1-own'); w.launched(B, 'g1-own'); w.built(A, 140, { fresh: false }); w.passed(A, 140); }, names(140, A, B), tracks(140, false, A, B)]);
  patched(B, { blockers: [] })(w);
  assert.deepEqual(heldBy(t, w), [A]);
});
