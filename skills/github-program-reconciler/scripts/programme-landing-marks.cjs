'use strict';

// The mark each landing step leaves on this computer, one file a landing (toolkit-landing-reads.cjs KeptFiles). The failures it prevents:
// a landing step let through, whose push comes minutes later, and a start or a second landing step both took the last free lane; and a
// finished pull request without a task waited while new work took each lane that opened. `state` is
// - asks (being judged, at most JUDGED_MS) or goes (let through, at most STEP_MS): a pull request that moves, counted together with everything
//   else that does (programme-lane-cycles.cjs LaneCount), until it was pushed to since or left the open list. From then on the checks of a task's pull request hold it, and those of one without a task hold none. A stopped command, or a
//   version or train nobody pushed, leaves it for that time.
// - waits: refused. `refused`, when that was, is its place in the line, which each later step of the same landing hands on, with when the
//   first of those was let through (`went`). It lasts for each of its pull requests until that needs no lane (#done), or a day after its
//   step last ran.
// It guards nothing: a mark that cannot be written or read only goes uncounted, and that is said. Two computers do not see each other's.

const { KeptFiles, QUESTIONS_MINUTES } = require('../../../repo/scripts/toolkit-landing-reads.cjs');
const { clockText } = require('./programme-lane-cycles.cjs');
const { LANDING, picksWithout } = require('./programme-queue-numbers.cjs');

const STEP_MS = QUESTIONS_MINUTES * 60 * 1000;
// How long one read of the open pull requests may take as a whole, some twenty requests: four times what it took on a full computer.
const READ_MS = 4 * 60 * 1000;
// How long a landing step can take to be judged on a full computer: that read, and the parent and the tasks before it.
const JUDGED_MS = READ_MS + 2 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const listOf = value => (Array.isArray(value) ? value : []);
const shares = (one, other) => one.some(number => other.includes(number));
// The open trains with any of `prs` aboard, and whether an open pull request was pushed to since `at`, in whole seconds as GitHub dates it.
const trainsOf = (prs, open) => open.filter(({ train }) => shares(prs, listOf(train).map(member => member.pr)));
const pushedSince = ({ pushed }, at) => Date.parse(pushed ?? '') >= Math.floor(at / 1000) * 1000;
const waitsText = at => `no task, so after the numbered landings; it waits since ${clockText(at)}, until a step of it is pushed, it closes, waits only for the owner, is a draft or is set aside, or a day after its step last ran`;
const readable = mark => Boolean(mark) && ['asks', 'goes', 'waits'].includes(mark.state) && Number.isFinite(mark.at) && [mark.refused, mark.went].every(time => time === null || Number.isFinite(time)) && (mark.state !== 'waits' || mark.refused !== null) && typeof mark.repository === 'string' && listOf(mark.prs).length > 0 && mark.prs.every(Number.isSafeInteger);

class LandingMarks {
  #files; #repository; #now;
  constructor(registryOptions, repository, now) {
    this.#files = new KeptFiles(registryOptions, 'landing-steps', { maxAgeMs: DAY_MS, now });
    [this.#repository, this.#now] = [repository.toLowerCase(), now];
  }

  #key(prs) { return { repository: this.#repository, prs: [...new Set(prs)].sort((a, b) => a - b) }; }
  // Whether the mark of the landing of `prs` was kept.
  put(prs, state, at, refused = null, went = null) { const key = this.#key(prs); return this.#files.put(key, { ...key, at, state, refused, went }); }
  // The mark that stands under the landing of `prs`, or null.
  kept(prs) { const mark = this.#files.get(this.#key(prs)); return readable(mark) ? mark : null; }
  // Takes back the mark kept `at` that moment, and no later step's: whether it was there.
  drop(prs, at) { return this.#files.get(this.#key(prs))?.at === at && this.#files.drop(this.#key(prs)); }

  // { steps, waits, unread }: the steps of this repository that stand, the landings in the line, each { prs, at } with those of its pull
  // requests that no such step carries and that still need a lane, and how many files could not be read. `open` is LaneBoard's open list,
  // or null where it was not read, which ends none.
  read(open = null) {
    const { values, unread } = this.#files.list();
    const good = values.filter(readable), here = good.filter(mark => mark.repository === this.#repository);
    const steps = here.filter(mark => this.stands(mark, open)).map(mark => ({ ...mark, until: mark.at + this.#ageOf(mark) }));
    const needs = (pr, since) => !steps.some(({ prs }) => prs.includes(pr)) && !(open && LandingMarks.#done(pr, since, here, open));
    const waits = here.filter(mark => mark.refused !== null).map(({ prs, refused }) => ({ prs: prs.filter(pr => needs(pr, refused)), at: refused }));
    return { steps, waits: LandingMarks.landings(waits.filter(({ prs }) => prs.length)), unread: unread + values.length - good.length };
  }

  #ageOf({ state }) { return state === 'asks' ? JUDGED_MS : STEP_MS; }
  // Whether the step `mark` holds a lane still, by the open list as in `read`. Of a landing of several only the train they are in is pushed to.
  stands({ prs, at, state }, open) {
    if (state === 'waits' || Math.abs(this.#now() - at) > this.#ageOf({ state })) return false;
    const own = open?.filter(pr => prs.includes(pr.number));
    return !open || (own.length > 0 && ![...(prs.length === 1 ? own : []), ...trainsOf(prs, open)].some(pr => pushedSince(pr, at)));
  }

  // Whether pull request `pr` needs no lane any more since its landing was refused: it left the open list, it waits only for the owner's
  // OK, it or a train it is in is a draft or set aside, or a step that carries it was pushed since: that train's, or its own, which
  // `marks` say was let through.
  static #done(pr, since, marks, open) {
    const own = open.find(({ number }) => number === pr), trains = trainsOf([pr], open);
    return !own || own.asks || [own, ...trains].some(({ draft, held }) => draft || held) || trains.some(train => pushedSince(train, since))
      || marks.some(({ prs, went }) => went !== null && prs.length === 1 && prs[0] === pr && went >= since && pushedSince(own, went));
  }

  // One mark a landing: a train's stands for those of its members.
  static landings(marks) {
    return [...marks].sort((a, b) => b.prs.length - a.prs.length || (b.until ?? b.at) - (a.until ?? a.at)).filter((mark, at, all) => !all.slice(0, at).some(other => shares(other.prs, mark.prs)));
  }

  // The lanes that the steps which stand take beside the cycles that hold one, one a landing: none where `holds(prs)` says a cycle of it has one.
  static lanes(steps, holds) {
    return LandingMarks.landings(steps).filter(({ prs }) => !holds(prs)).map(({ prs, at, until }) => ({ issue: null, slice: null, role: null, assignment: null, pr: prs[0], prs, head: null, quiet: false, moves: 'step', at, until }));
  }
  // The refused landings of the pull requests no task has (`known`: those one has).
  static line(waits, known) {
    return waits.map(({ prs, at }) => ({ issue: null, slice: null, pr: null, prs: prs.filter(pr => !known.has(pr)), all: prs, head: null, moves: 'line', at })).filter(({ prs }) => prs.length);
  }
  // What wants a lane (`claims`, in the order lanes are given) with those landings: after the numbered ones and before all new work, since
  // finished work goes first, by the lowest number, and they have none. One refused together with a numbered one goes with that. A landing that a
  // step which stands carries (`carried`, its pull requests) wants no second lane.
  static inLine(all, line, carried) {
    const claims = all.flatMap(claim => (claim.landing ? picksWithout([claim], carried) : [claim]));
    const own = line.filter(({ all: refused }) => !claims.some(({ landing }) => landing?.prs.some(({ pr }) => refused.includes(pr)))).sort((a, b) => a.at - b.at)
      .map(({ prs, at }) => ({ number: null, issue: null, pr: prs[0], group: LANDING, landing: { prs: prs.map(pr => ({ issue: null, pr, why: waitsText(at) })), apart: [] } }));
    return claims.toSpliced(claims.findLastIndex(({ landing }) => landing) + 1, 0, ...own);
  }
}

module.exports = Object.freeze({ LandingMarks, READ_MS, shares });
