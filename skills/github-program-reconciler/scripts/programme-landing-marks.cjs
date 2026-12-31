'use strict';

// The mark each landing step leaves on this computer, one file a landing (toolkit-landing-reads.cjs KeptFiles). The failures it prevents:
// a landing step let through, whose push comes minutes later, and a start or a second landing step both took the last free lane; and a
// finished pull request without a task waited while new work took each lane that opened. `state` is
// - asks (being judged, at most `judgedMs`) or goes (let through, at most STEP_MS): one lane until it was pushed to since, as its checks
//   then hold it, or left the open list. A stopped command, or a version or train nobody pushed, leaves it for that time.
// - waits (refused): its place in the line until it left the open list, is a draft or set aside, or nobody asked again for a day. It is
//   kept (`waited`) while the step asks again.
// It guards nothing: a mark that cannot be written or read only goes uncounted, and that is said. Two computers do not see each other's.

const { KeptFiles, QUESTIONS_MINUTES } = require('../../../repo/scripts/toolkit-landing-reads.cjs');

const STEP_MS = QUESTIONS_MINUTES * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const listOf = value => (Array.isArray(value) ? value : []);
const shares = (one, other) => one.some(number => other.includes(number));
const readable = mark => Boolean(mark) && ['asks', 'goes', 'waits'].includes(mark.state) && Number.isFinite(mark.at) && typeof mark.repository === 'string' && listOf(mark.prs).length > 0 && mark.prs.every(Number.isSafeInteger);

class LandingMarks {
  #files; #repository; #now; #judgedMs;
  constructor(registryOptions, repository, now, judgedMs) {
    this.#files = new KeptFiles(registryOptions, 'landing-steps', { maxAgeMs: DAY_MS, now });
    [this.#repository, this.#now, this.#judgedMs] = [repository.toLowerCase(), now, judgedMs];
  }

  #key(prs) { return { repository: this.#repository, prs: [...new Set(prs)].sort((a, b) => a - b) }; }
  // Whether the mark of the landing of `prs` was kept.
  put(prs, state, at, waited = false) { const key = this.#key(prs); return this.#files.put(key, { ...key, at, state, waited }); }
  // Takes back the mark kept `at` that moment, and no later step's: whether it was there.
  drop(prs, at) { return this.#files.get(this.#key(prs))?.at === at && this.#files.drop(this.#key(prs)); }

  // { steps, waits, unread }: the marks of this repository that stand, and how many files could not be read. `open` is LaneBoard's open
  // list, or null where it was not read, which ends none.
  read(open = null) {
    const { values, unread } = this.#files.list();
    const good = values.filter(readable);
    const standing = good.filter(mark => mark.repository === this.#repository && this.stands(mark, open));
    const steps = standing.filter(mark => mark.state !== 'waits' && this.#inTime(mark)).map(mark => ({ ...mark, until: mark.at + this.#ageOf(mark) }));
    return { steps, waits: standing.filter(mark => mark.state === 'waits' || (mark.waited && !this.#inTime(mark))), unread: unread + values.length - good.length };
  }

  #ageOf({ state }) { return state === 'asks' ? this.#judgedMs : STEP_MS; }
  #inTime(mark) { return Math.abs(this.#now() - mark.at) <= this.#ageOf(mark); }
  // Whether `mark` still says so, by the open list as in `read`.
  stands(mark, open) { return (mark.state === 'waits' || mark.waited || this.#inTime(mark)) && !(open && LandingMarks.#over(mark, open)); }

  // `at` in whole seconds, as GitHub dates a push. Of a landing of several only the train they are in is pushed to.
  static #over({ prs, at, state }, open) {
    const own = open.filter(pr => prs.includes(pr.number));
    const trains = open.filter(pr => shares(prs, listOf(pr.train).map(member => member.pr)));
    if (!own.length || (state === 'waits' && own.every(pr => pr.draft || pr.held))) return true;
    return state !== 'waits' && [...(prs.length === 1 ? own : []), ...trains].some(pr => Date.parse(pr.pushed ?? '') >= Math.floor(at / 1000) * 1000);
  }

  // One mark a landing: a train's stands for those of its members.
  static landings(marks) {
    return [...marks].sort((a, b) => b.prs.length - a.prs.length || b.until - a.until).filter((mark, at, all) => !all.slice(0, at).some(other => shares(other.prs, mark.prs)));
  }
}

module.exports = Object.freeze({ LandingMarks, shares });
