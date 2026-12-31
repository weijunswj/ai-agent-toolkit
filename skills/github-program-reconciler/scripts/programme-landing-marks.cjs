'use strict';

// The mark each landing step leaves on this computer (#1808 rows 458 and 459; toolkit-landing-reads.cjs KeptFiles, one file a landing):
//   { repository, prs, at, state }, `state` asks (written before the lanes are judged), goes (let through) or waits (refused).
// A landing step writes nothing to GitHub until its push, minutes later, so nothing else shows that it took a lane, or that a pull
// request no task owns waits for one. The failures it prevents: two landing steps, or a landing step and a start, both took the last
// free lane; and a finished dependency update waited while new work took each lane that opened.
// asks and goes count as one lane for the whole landing until it was pushed to since (its checks then hold the lane themselves), it
// left the open list, or STEP_MS is over, so a stopped command leaves nothing behind. waits is a place in the line until the landing
// left the open list or is a draft, or nobody asked again for a day. It guards nothing: a mark that cannot be written or read only
// goes uncounted, and that is said. Two computers do not see each other's.

const { KeptFiles, QUESTIONS_MINUTES } = require('../../../repo/scripts/toolkit-landing-reads.cjs');

const STEP_MS = QUESTIONS_MINUTES * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const STATES = ['asks', 'goes', 'waits'];
const listOf = value => (Array.isArray(value) ? value : []);
const shares = (one, other) => one.some(number => other.includes(number));
const readable = mark => Boolean(mark) && STATES.includes(mark.state) && Number.isFinite(mark.at) && typeof mark.repository === 'string' && listOf(mark.prs).length > 0 && mark.prs.every(Number.isSafeInteger);

class LandingMarks {
  #files; #repository; #now;
  // `now` is the time in milliseconds.
  constructor(registryOptions, repository, now) {
    this.#files = new KeptFiles(registryOptions, 'landing-steps', { maxAgeMs: DAY_MS, now });
    [this.#repository, this.#now] = [repository.toLowerCase(), now];
  }

  // Whether the mark of the landing of `prs` was kept.
  put(prs, state, at = this.#now()) {
    const mark = { repository: this.#repository, prs: [...new Set(prs)].sort((a, b) => a - b), at, state };
    return this.#files.put({ repository: mark.repository, prs: mark.prs }, mark);
  }

  // { steps, waits, unread }: the marks of this repository that stand, and how many files could not be read. `open` is the open list
  // (readBoardVerdicts: each { number, draft, train, pushed }), or null where it was not read, which ends none.
  read(open = null) {
    const { values, unread } = this.#files.list(), good = values.filter(readable), standing = good.filter(mark => mark.repository === this.#repository && this.stands(mark, open));
    return { steps: standing.filter(({ state }) => state !== 'waits'), waits: standing.filter(({ state }) => state === 'waits'), unread: unread + values.length - good.length };
  }

  // Whether `mark` still says so, by the open list as in `read`.
  stands(mark, open) { return (mark.state === 'waits' || Math.abs(this.#now() - mark.at) <= STEP_MS) && !(open && LandingMarks.#over(mark, open)); }

  // `at` in whole seconds, as GitHub dates a push. Of a landing of several only the train they are in is pushed to.
  static #over({ prs, at, state }, open) {
    const own = open.filter(pr => prs.includes(pr.number)), trains = open.filter(pr => shares(prs, listOf(pr.train).map(member => member.pr)));
    if (!own.length || (state === 'waits' && own.every(pr => pr.draft))) return true;
    return state !== 'waits' && [...(prs.length === 1 ? own : []), ...trains].some(pr => Date.parse(pr.pushed ?? '') >= Math.floor(at / 1000) * 1000);
  }

  // One entry a landing: marks that share a pull request are one, as a train and a member of it, or two steps of the same one.
  static landings(marks) {
    return marks.reduce((found, { prs, at }) => {
      const same = found.filter(entry => shares(entry.prs, prs));
      return [...found.filter(entry => !same.includes(entry)), { prs: [...new Set([...same.flatMap(entry => entry.prs), ...prs])].sort((a, b) => a - b), at: Math.max(at, ...same.map(entry => entry.at)) }];
    }, []).sort((a, b) => a.prs[0] - b.prs[0]);
  }
}

module.exports = Object.freeze({ LandingMarks, shares });
