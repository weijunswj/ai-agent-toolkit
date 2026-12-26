'use strict';

// Board facts (programme-state boardFacts) for tests that render or read the board straight from
// documents: the clock `now`, and for every task whose gate the status rule reads a journal for
// (journalsNeeded) a checkpoint at `checkpoint` (default `now`: its session is at work), or none when
// `checkpoint` is null.
function boardFactsOf(state, parent, docs, { now = '2026-11-09T00:00:00.000Z', checkpoint } = {}) {
  const at = checkpoint === undefined ? now : checkpoint;
  const time = at === null ? null : new Date(Date.parse(at)).toISOString();
  const journals = new Map(parent.outcomes.map(outcome => [outcome.issue, new Map(state.journalsNeeded(outcome, docs.get(outcome.issue)).map(assignment => [assignment, time]))]));
  return state.boardFacts(parent, docs, { now, journals, owedMerged: new Map() });
}

module.exports = { boardFactsOf };
