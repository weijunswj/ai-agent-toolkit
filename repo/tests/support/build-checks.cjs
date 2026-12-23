'use strict';

// The hook pack's `fixture.build_checks` (repo/tests/hook-pack/README.md): what the turn-end read of an open build's checks
// (toolkit-owed-checks-done.cjs) finds on pull request #2.

function packErrors(fixture) {
  const given = fixture.build_checks;
  if (given === undefined) return [];
  const fits = Array.isArray(fixture.attention_net) && Array.isArray(fixture.desktop_sessions) && fixture.landing === undefined && fixture.waits === undefined
    && Number.isInteger(given?.finished_minutes_ago) && Object.keys(given).every(key => ['finished_minutes_ago', 'one_runs'].includes(key)) && [undefined, true].includes(given.one_runs);
  return fits ? [] : ['fixture.build_checks needs attention_net and desktop_sessions, no landing and no waits, and { finished_minutes_ago, one_runs? }: what the live read finds of the checks on pull request #2'];
}

// The GitHub answers, or none. `now(ago)` is the row's clock that many milliseconds back.
function answers(given, now) {
  if (!given) return {};
  const head = 'a'.repeat(40);
  const done = { __typename: 'CheckRun', completedAt: now(given.finished_minutes_ago * 60000).toISOString() };
  const running = given.one_runs === true;
  return { graphql: { data: { repository: { p2: { state: 'OPEN', headRefOid: head, commits: { nodes: [{ commit: { oid: head, committedDate: now(3 * 3600000).toISOString(),
    statusCheckRollup: { state: running ? 'PENDING' : 'SUCCESS', contexts: { nodes: [done, ...(running ? [{ __typename: 'CheckRun', completedAt: null }] : [])] } } } }] } } } } } };
}

module.exports = Object.freeze({ packErrors, answers });
