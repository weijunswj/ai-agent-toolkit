'use strict';

// Board facts (programme-state boardFacts) for tests that render or read the board straight from
// documents: the clock `now`, and for every task whose gate the status rule reads a journal for
// (journalNeeded) a checkpoint at `checkpoint` (default `now`: its session is at work), or none when
// `checkpoint` is null.
function boardFactsOf(state, parent, docs, { now = '2026-11-09T00:00:00.000Z', checkpoint } = {}) {
  const at = checkpoint === undefined ? now : checkpoint;
  const journals = new Map(parent.outcomes.filter(outcome => state.journalNeeded(outcome, docs.get(outcome.issue)))
    .map(outcome => [outcome.issue, { assignment: docs.get(outcome.issue).gate.assignment.id, at: at === null ? null : new Date(Date.parse(at)).toISOString() }]));
  return state.boardFacts(parent, docs, { now, journals });
}

module.exports = { boardFactsOf };
