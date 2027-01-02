'use strict';

// The lanes in use as the attention cache keeps them: the facts they are counted from (programme-lane-cycles.cjs LaneCount), never the
// number. A test that only needs some lanes taken writes `in_use: n`, which `laneFacts` turns into n jobs at work on tasks of their own;
// `inUse` counts a cache's lanes as the turn end does. The hook pack's fixtures go through it too (toolkit-hook-pack.cjs).

// Far above every issue number a test uses, so no such job is taken for one of its tasks'.
const FIRST = 900001;
const jobAt = (assignment, more) => ({ assignment, moves: true, plan: false, built: [], seen: [], own: [], reads: [], build: null, ...more });
const workOf = (issue, more) => ({ issue, tracks: null, heads: [], landed: [], closed: [], jobs: [], pulls: [], ...more });
const atWork = count => Array.from({ length: count }, (_, at) => workOf(FIRST + at, { jobs: [jobAt(null)] }));
function laneFacts(lanes) {
  if (!lanes || !('in_use' in lanes)) return lanes;
  const { in_use: count, ...rest } = lanes;
  return { ...rest, work: atWork(count) };
}
const inUse = lanes => require('../../scripts/toolkit-owed-landing-items.cjs').lanesNow({ cache: { lanes }, landing: {}, live: 9 })?.inUse ?? null;

module.exports = Object.freeze({ atWork, inUse, jobAt, laneFacts, workOf });
