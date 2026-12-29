'use strict';

// Lane order, for the one build or plan the turn-end owed check keeps parked (toolkit-owed-parked-gates.cjs): which of
// two tasks starts first, or that this is not known.
//
// The failure it prevents: a task at work that had left the next ones was ranked before them all, so the check named the
// next build in lane order to archive and kept a later one (PR 2338 G2 M2). It reads only the cached lanes it is given.
//
// A task's rank is where it may stand: FIRST for one governance waits on, QUEUE for one that starts by its queue number,
// LAST for one that cannot start now (another open task blocks it, or its own pull request waits to land or for the
// owner). A task the lanes do not list among the next ones may be left out because it was just given work, or because it
// is on hold or waits for something else, and nothing cached says which: so it may be either, and is placed only where
// both give the same answer. So is one the sweep names to start stacked, which has its own line.

const { NEW_WORK } = require('../../skills/github-program-reconciler/scripts/programme-queue-numbers.cjs');

const FIRST = 0, QUEUE = 1, LAST = 2;

class LaneOrder {
  #picks; #owed; #group; #stuck; #stacked; #first; #queues;

  // `lanes`: the cached lanes (programme-attention-cache.cjs lanesOf) or null. `first`: the tasks governance waits on.
  // `waiting` and `stacked`: toolkit-owed-landing-items.cjs aside.
  constructor({ lanes = null, first = [], waiting = [], stacked = [] } = {}) {
    this.#picks = (lanes?.picks || []).map(entry => entry.issue);
    this.#owed = new Set((lanes?.picks || []).filter(entry => entry.owed === true).map(entry => entry.issue));
    this.#group = new Map((lanes?.picks || []).map(entry => [entry.issue, entry.group ?? NEW_WORK]));
    this.#stuck = new Set([...(lanes?.blocked || []).map(entry => entry.issue), ...waiting]);
    this.#stacked = new Set(stacked);
    this.#first = first;
    this.#queues = new Map((lanes?.working || []).map(entry => [entry.issue, entry.queue]));
  }

  // Whether the lanes list the task as next or at work.
  lists(issue) { return this.#picks.includes(issue) || this.#queues.has(issue); }

  #ranks(issue) {
    if (this.#stuck.has(issue)) return [LAST];
    const starts = this.#first.includes(issue) ? FIRST : QUEUE;
    return this.#picks.includes(issue) && !this.#stacked.has(issue) ? [starts] : [starts, LAST];
  }

  // The order of two tasks of one rank: below 0 where `a` comes first, or null where it is not known. The next tasks are
  // listed in the order they are taken; a task at work holds its own number, and one a start skipped with no chat to open
  // (`owed`, programme-state.cjs pickOrder) comes before every number but 0. A landing and an unblocked task (`group`) come before both.
  #compare(a, b, rank) {
    if (rank === FIRST) return this.#first.indexOf(a) - this.#first.indexOf(b);
    if (this.#picks.includes(a) && this.#picks.includes(b)) return this.#picks.indexOf(a) - this.#picks.indexOf(b);
    const [first, second] = [a, b].map(issue => this.#group.get(issue) ?? NEW_WORK);
    if (first !== second) return first - second;
    const [one, two] = [a, b].map(issue => (this.#owed.has(issue) ? 0.5 : this.#queues.get(issue) ?? null));
    return one === null || two === null || one === two ? null : one - two;
  }

  // Whether task `a` starts before task `b`: true or false, or null where it is not known (one task twice included).
  before(a, b) {
    if (a === b || !Number.isInteger(a) || !Number.isInteger(b)) return null;
    const answer = (one, two) => {
      if (one !== two) return one < two;
      const order = this.#compare(a, b, one);
      return order === null ? null : order < 0;
    };
    const answers = this.#ranks(a).flatMap(one => this.#ranks(b).map(two => answer(one, two)));
    return answers.every(found => found === answers[0]) ? answers[0] : null;
  }
}

module.exports = Object.freeze({ LaneOrder });
