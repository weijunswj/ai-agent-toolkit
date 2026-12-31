'use strict';

// No start takes the lanes over the limit, and a finished pull request gets its lane before new work (#1808 rows 443, 250
// and 414), through the real commands on a store of its own.
// The failure it prevents: on 30 December 2026 main moved while a finished pull request waited for the owner, two new gates
// started one minute apart on what the last pass had read, the second one took the last free lane, and bringing main into the
// finished one then ran past the limit.

const assert = require('node:assert/strict');
const test = require('node:test');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const { LaneWorld, REPOSITORY, head } = require('./support/lane-world.cjs');

const [A, B, C, D, E] = [250, 260, 270, 280, 290];
const TASKS = [A, B, C, D, E];
const world = (live, ...steps) => { const w = new LaneWorld({ tasks: TASKS }); w.lanes(live); for (const step of steps) step(w); return w; };
const gate = (issue, role, id, options) => w => w.gate(issue, role, id, options);
const passed = (issue, number) => w => { w.built(issue, number); w.passed(issue, number); };
const read = (issue, number, facts) => w => w.pass(issue, number, [], new Map([[number, facts]]));
// What GitHub says of a pull request now, with no pass since.
const now = (number, facts) => w => Object.assign(w.github.prs.get(number), facts);
const mainMoved = number => now(number, { mergeState: 'BEHIND' });
const waitsForOwner = (issue, number) => steps(passed(issue, number), read(issue, number, { owner: true, behind: false }));
const steps = (...all) => w => { for (const step of all) step(w); };
const unread = pattern => w => w.github.intercept(call => (pattern.test(JSON.stringify(call.body ?? '')) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
const GREEN_CHECK = w => w.github.prs.get([...w.github.prs.keys()][0]).contexts;
const running = number => w => { const pr = w.github.prs.get(number); pr.contexts = GREEN_CHECK(w).map(check => ({ ...check, status: 'IN_PROGRESS', conclusion: null, completedAt: null })); };
const full = answers => ['--queue-full', Object.entries(answers).map(([issue, choice]) => `${issue}=${choice}`).join('; ')];
const refused = ({ error }, code, words) => { assert.equal(error?.code ?? null, code, error?.message); if (words) assert.match(error.message, words); return error?.message; };
const inUse = w => w.cycles().length;

test('30 December: main moved under a finished pull request, and the second new gate is refused the last free lane', () => {
  const w = world(3, gate(D, 'G1', 'g1-d'), waitsForOwner(A, 140), mainMoved(140));
  refused(w.start(B, 'G0', 'g0-b', { queue: [] }), 'QUEUE_ORDER', /finished PR #140 to land/);
  assert.equal(w.start(B, 'G0', 'g0-b', { queue: full({ [A]: 'pr #140' }) }).error, null, 'a lane is left for the finished one');
  const said = refused(w.start(C, 'G0', 'g0-c', { queue: full({ [A]: 'pr #140', [B]: 'files g0-b' }) }), 'LANE_CAP', /PR #140 of #250 \(behind main\)/);
  assert.match(said, /2 of 3/);
  assert.match(said, /Nothing was written/);
  assert.equal(inUse(w), 2);
  // Its next step takes the lane kept for it, and nothing is over the limit.
  assert.equal(w.reopen(A, 'G1', 'g1-main', { fix: 140 }).error, null);
  assert.equal(inUse(w), 3);
});

test('31 December: a finished pull request whose train opened since the last pass has its lane and holds nobody back', () => {
  const w = world(3, passed(A, 140), passed(B, 150), read(A, 140, { behind: true }), read(B, 150, { owner: true }));
  w.pr(900, []);
  Object.assign(w.github.prs.get(900), { branch: 'toolkit-train/one', body: trainBody([[140, 1], [150, 1]]) });
  running(900)(w);
  // Both tasks are asked only for their other rows, in the same words: neither has a pull request to land.
  const both = { [A]: 'pr #140', [B]: 'pr #150' };
  assert.doesNotMatch(refused(w.start(C, 'G0', 'g0-c', { queue: [] }), 'QUEUE_ORDER', /#250 \(queue 1, at work\), #260 \(queue 2, at work\) come first/), /finished PR/);
  assert.equal(w.start(C, 'G0', 'g0-c', { queue: full(both) }).error, null);
  assert.equal(w.start(D, 'G0', 'g0-d', { queue: full({ ...both, [C]: 'files g0-c' }) }).error, null, 'the train holds one lane, not two, and keeps no other');
  refused(w.start(E, 'G0', 'g0-e', { queue: full({ ...both, [C]: 'files g0-c', [D]: 'files g0-d' }) }), 'LANE_CAP', /3 of 3/);
});
function trainBody(members) {
  return ['## Merge train', '', '| Member | Reviewed head | Tier |', '|---|---|---|', ...members.map(([number, turn]) => `| #${number} | \`${head(number, turn)}\` | NORMAL |`), '', 'UAT: NOT_REQUIRED (tests cover it)'].join('\n');
}

module.exports = { REPOSITORY, cli, unread };
