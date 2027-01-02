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

// Plain facts with the count of each task's pull request cycles, as boardFacts gives it: the shared count over `docs`.
function withCycles(state, facts, parent, docs) {
  facts.cyclesOn = issue => [...state.liveCycles(parent, docs, facts), ...state.waitingCycles(parent, docs, facts)].filter(cycle => cycle.issue === issue && !cycle.within);
  facts.lanesOn = issue => facts.cyclesOn(issue).filter(cycle => cycle.moves);
  facts.workOn = issue => facts.cyclesOn(issue).filter(cycle => cycle.moves || cycle.landing);
  facts.loops = new Map();
  return facts;
}

// What a pass keeps of an open pull request (programme-open-prs.cjs): green, no clash, up to date and nobody's OK awaited
// unless `facts` says otherwise.
const openPr = (pr, head, facts = {}) => ({ pr, head, checks: 'GREEN', draft: false, conflict: false, behind: false, owner: false, ...facts });

module.exports = { boardFactsOf, openPr, withCycles };
