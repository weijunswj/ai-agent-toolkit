'use strict';

// The mark each landing step leaves on this computer (#1808 rows 458 and 459; toolkit-landing-reads.cjs KeptFiles, one file a landing):
//   { repository, prs, at, state, waited }, `state` asks (written before the lanes are judged), goes (let through) or waits (refused);
// `waited`: it asks again from its place in the line, which a step cut off while it asks keeps.
// A landing step writes nothing to GitHub until its push, minutes later, so nothing else shows that it took a lane, or that a pull
// request no task owns waits for one. The failures it prevents: two landing steps, or a landing step and a start, both took the last
// free lane; and a finished dependency update waited while new work took each lane that opened.
// asks and goes count as one lane for the whole landing until it was pushed to since (its checks then hold the lane themselves), it
// left the open list, or their time is over: asks as long as a step can take to be judged, goes STEP_MS. A step that ends with nothing
// to push takes its mark back (`drop`); what is left is a stopped command and a version or train nobody pushed. waits is a place in the line until the landing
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
  #files; #repository; #now; #judgedMs;
  // `now` is the time in milliseconds, and `judgedMs` the longest a step can take to be judged.
  constructor(registryOptions, repository, now, judgedMs) {
    this.#files = new KeptFiles(registryOptions, 'landing-steps', { maxAgeMs: DAY_MS, now });
    [this.#repository, this.#now, this.#judgedMs] = [repository.toLowerCase(), now, judgedMs];
  }

  #key(prs) { return { repository: this.#repository, prs: [...new Set(prs)].sort((a, b) => a - b) }; }
  // Whether the mark of the landing of `prs` was kept.
  put(prs, state, at, waited = false) { const key = this.#key(prs); return this.#files.put(key, { ...key, at, state, waited }); }
  drop(prs) { this.#files.drop(this.#key(prs)); }

  // { steps, waits, unread }: the marks of this repository that stand, and how many files could not be read. `open` is the open list
  // (readBoardVerdicts: each { number, draft, train, pushed }), or null where it was not read, which ends none.
  read(open = null) {
    const { values, unread } = this.#files.list(), good = values.filter(readable), standing = good.filter(mark => mark.repository === this.#repository && this.stands(mark, open));
    const steps = standing.filter(mark => mark.state !== 'waits' && this.#inTime(mark)).map(mark => ({ ...mark, until: mark.at + this.#ageOf(mark) }));
    return { steps, waits: standing.filter(mark => mark.state === 'waits' || (mark.waited && !this.#inTime(mark))), unread: unread + values.length - good.length };
  }

  // How long a step's mark counts, and whether it still does.
  #ageOf({ state }) { return state === 'asks' ? this.#judgedMs : STEP_MS; }
  #inTime(mark) { return Math.abs(this.#now() - mark.at) <= this.#ageOf(mark); }
  // Whether `mark` still says so, by the open list as in `read`.
  stands(mark, open) { return (mark.state === 'waits' || mark.waited || this.#inTime(mark)) && !(open && LandingMarks.#over(mark, open)); }

  // `at` in whole seconds, as GitHub dates a push. Of a landing of several only the train they are in is pushed to.
  static #over({ prs, at, state }, open) {
    const own = open.filter(pr => prs.includes(pr.number)), trains = open.filter(pr => shares(prs, listOf(pr.train).map(member => member.pr)));
    if (!own.length || (state === 'waits' && own.every(pr => pr.draft))) return true;
    return state !== 'waits' && [...(prs.length === 1 ? own : []), ...trains].some(pr => Date.parse(pr.pushed ?? '') >= Math.floor(at / 1000) * 1000);
  }

  // One entry a landing: marks that share a pull request are one, as a train and a member of it, or two steps of the same one.
  static landings(marks) {
    return marks.reduce((found, { prs, at, until }) => {
      const same = found.filter(entry => shares(entry.prs, prs));
      return [...found.filter(entry => !same.includes(entry)), { prs: [...new Set([...same.flatMap(entry => entry.prs), ...prs])].sort((a, b) => a - b), at: Math.max(at, ...same.map(entry => entry.at)), until: Math.max(until, ...same.map(entry => entry.until)) }];
    }, []).sort((a, b) => a.prs[0] - b.prs[0]);
  }
}

module.exports = Object.freeze({ LandingMarks, shares });
