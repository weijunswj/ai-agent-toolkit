'use strict';

// What each of our open pull requests still needs before it can land, from one landing read (programme-state.cjs boardingOf):
// whether its review stands at its head, what the merge train finder would refuse it for, and what holds its merge itself.
// The board, the pick, the lane count, the findings and the turn end all take their answer from here
// (programme-open-prs.cjs OpenPrReads keeps it, programme-own-prs.cjs prStep words it).

const { movedPast, verdictFor } = require('./g2-verdict.cjs');
const { mergeHold, trainHold } = require('./landing-route.cjs');

// GitHub's merge state of a pull request as the landing read holds it, a clash or an answer not known before the rest.
const mergeState = ({ mergeable, merge_state }) => ({ CONFLICTING: 'dirty', UNKNOWN: 'unknown' })[mergeable] ?? merge_state;

// A pull request that changes this file carries its own release bump and lands alone.
const VERSION_FILE = 'repo/contracts/toolkit-local-bridge/version.json';

class FinishedPrs {
  #read; #pulls; #rules; #pushed; #why = new Map(); #stands = new Map();

  // `pulls` are our own open pull requests of the read, by number. `rules`: `branch` the default branch, `aside(number)` whether
  // it is a train or in one, `readyAt(number, pr, head)` whether the round cap calls the PASS at `head` ready, `thrownOut(number,
  // head)` whether a train threw it out there, `rounds(pr)` its review rounds, `tiers` (programme-owner-waits.cjs fileTiers),
  // `scripts` (ownerScripts, and the reader's judges), each null where it is not beside this skill, and `carries` a carry reader or null.
  constructor(read, pulls, rules) {
    this.#read = read;
    this.#pulls = pulls;
    this.#rules = rules;
    const { carries, aside, rounds, branch } = rules;
    this.#pushed = typeof carries !== 'function' ? null : [...pulls].filter(([number, pr]) => !pr.draft && !aside(number))
      .map(([number, pr]) => ({ number, head: pr.head, ...(pr.save === undefined ? {} : { save: pr.save }), ...movedPast(pr.comments, pr.head, (from, to) => carries(from, to, { rounds: rounds(pr), branch })) }))
      .filter(entry => entry.from).sort((a, b) => a.number - b.number);
  }

  // Each open pull request, not a draft or a train, whose head moved past its last passing review: { number, head, from, at,
  // carried, save? }, `carried` whether that PASS holds at the head (g2-verdict.cjs movedPast, the finder's judge: true, false or
  // 'unknown') and `save` when a head that is only a builder's save was written. `moved` need a delta review, `carried` do not.
  // Null with no carry reader.
  get moved() { return this.#pushed?.filter(entry => entry.carried !== true) ?? null; }
  get carried() { return this.#pushed?.filter(entry => entry.carried === true) ?? null; }

  // The PASS that stands for pull request `number` at its head, its own or one an older head's carries to it, that the round cap
  // calls ready, or null.
  standing(number) {
    if (!this.#stands.has(number)) {
      const pr = this.#pulls.get(number), head = this.carried?.find(entry => entry.number === number)?.from ?? pr.head, verdict = verdictFor(pr.comments, head);
      this.#stands.set(number, verdict?.verdict === 'PASS' && this.#rules.readyAt(number, pr, head) ? verdict : null);
    }
    return this.#stands.get(number);
  }

  // What the finder would refuse it for, as a word of programme-own-prs.cjs MISSING, or null; its own version number comes last,
  // as it only makes it land alone.
  missing(number) {
    if (!this.#why.has(number)) {
      const pr = this.#pulls.get(number), body = pr.body || '', { eligible } = this.#rules.scripts, uat = eligible?.uatVerdict(body);
      this.#why.set(number, verdictFor(pr.comments, pr.head)?.verdict === 'FAIL' ? 'failed' : uat && !uat.mergeable ? 'uat' : uat?.state === 'OWNER_TEST_NEEDED' && !eligible.agentUatVerdict(body).passed ? 'agent' : this.#offRoute(number, pr, body) ? 'route'
        : this.#rules.thrownOut(number, pr.head) ? 'ejected' : (pr.files || []).includes(VERSION_FILE) ? 'version' : null);
    }
    return this.#why.get(number);
  }

  // Whether something but the owner's OK holds the merge itself: a clash with the default branch, a base that must be merged in
  // first, or what the finder refuses.
  stuck(number) {
    return ['conflict', 'behind'].includes(mergeHold(mergeState(this.#pulls.get(number)))) || ![null, 'version'].includes(this.missing(number));
  }

  // The same of an open train (`open`: the open list, drafts too): { number, why, sure } (landing-route.cjs trainHold), or null. One based
  // on another train waits for that one, so its own merge state says nothing yet.
  trainHold({ number, train }, open) {
    const pr = this.#pulls.get(number), listed = new Map(open.map(entry => [entry.number, entry]));
    const live = row => { const known = this.#pulls.get(row.pr), missing = known ? this.missing(row.pr) : null; return { state: listed.has(row.pr) ? 'OPEN' : 'CLOSED', head: listed.get(row.pr)?.head ?? row.head, lacks: ['failed', 'uat', 'agent'].includes(missing) ? missing : null }; };
    const hold = pr && trainHold(train, live, pr.base === this.#rules.branch ? mergeState(pr) : 'clean');
    return hold ? { number, ...hold } : null;
  }

  #offRoute(number, pr, body) {
    const verdict = this.standing(number), { tiers, scripts: { gateRoute, carry } } = this.#rules;
    if (!verdict || !tiers || !gateRoute || !carry) return false;
    const files = pr.files || [], scripted = String(pr.branch).startsWith(carry.SHARD_BRANCH) || (files.length > 0 && files.every(file => carry.OUTPUTS.has(file)));
    return gateRoute.routeProblem(verdict, body, tiers.higher(verdict.tier, tiers.of(files)), gateRoute.loadRegistry(), { scripted, wording: tiers.list !== null && carry.wordingOnly(files, tiers.list) }) !== null;
  }
}

module.exports = Object.freeze({ VERSION_FILE, FinishedPrs });
