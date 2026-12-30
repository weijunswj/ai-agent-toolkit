'use strict';

// Where a started task stands while no gate is at work on it: whether it is between two chats of one cycle, and else which of
// the statuses that hold no lane it reads. The statuses themselves are the board's (programme-state.cjs taskBand).

const { isOpen, taskPrHeads } = require('./programme-jobs.cjs');
const { laneParked } = require('./programme-lane-cycles.cjs');
const { STATUS: { WAITING_MERGE, UNBLOCKED, NEXT_UP, ON_HOLD } } = require('./programme-queue-numbers.cjs');

// A step between two chats of one cycle takes at most this long; past it the work stopped and waits.
const HAND_OVER_MS = 6 * 60 * 60 * 1000;

const time = value => Date.parse(value ?? '');
// Whether `head` is the newest one known of its pull request, or null where no pass noted it.
const newestHead = ({ headPr }, head) => (headPr.has(head) ? [...headPr].filter(([, pr]) => pr === headPr.get(head)).at(-1)[0] === head : null);
const newest = (...times) => { const known = times.filter(Number.isFinite); return known.length ? Math.max(...known) : null; };

class IdleStatus {
  #rules;
  // The programme's readers of a task (programme-state.cjs): `holdsOn(child, facts)`, the blockers that hold it, `jobsOf(child)`,
  // `ownerDecides(child)`, whether it waits for the owner's decision, `signAt(view, facts)`, the newest sign of its gate's chat,
  // and `landing(child, facts)`, its finished and reviewed pull requests (programme-own-prs.cjs).
  constructor(rules) { this.#rules = rules; Object.freeze(this); }

  // Whether a gate that ended its chat's work leaves its cycle's next step to come, by one job's document (`view`) of `task`: its
  // return is not taken in yet (`returned`), or its review asks for a fix round nobody started (`fix`). It ends when the next gate
  // starts, the task is blocked or put on hold, its pull request closes, or HAND_OVER_MS pass. A plan's return leaves none: its
  // cycle is over. Null for neither. The failure it prevents: a cycle lost its lane between two chats, another start took it, and
  // the cycle's own next step was refused.
  handOver(view, task, facts) {
    const ended = this.#nextStep(view, facts);
    if (!ended || ended.at === null || facts.now - ended.at >= HAND_OVER_MS || laneParked(view) || this.#rules.ownerDecides(view) || this.#rules.holdsOn(task, facts).length) return null;
    return ended.step;
  }

  // That step and when it came, however long ago, or null for none.
  #nextStep(view, facts) {
    const { role, state, returns = [] } = view?.gate || {};
    const { prs, headPr } = taskPrHeads(view), number = headPr.get(returns.at(-1)?.at_head);
    if ([view?.pr, prs.get(number)].some(pr => pr?.state && pr.number === number && !isOpen(pr))) return null;
    if (state === 'SUBMITTED' && ['G1', 'G2'].includes(role)) return { step: 'returned', at: this.#returnedAt(view, returns.findLast(entry => !entry.consumed), facts) };
    return role === 'G2' ? this.#fixAsked(view, returns, facts) : null;
  }

  // Whether a review is over though its chat was not closed: its own return was taken in with a verdict on the head it read, and
  // its pull request is still there. Past that head the same chat may read the next one, so it is at work until closed.
  static reviewEnded(view) {
    const { role, assignment, returns = [] } = view?.gate || {}, last = returns.findLast(entry => entry.assignment === assignment?.id);
    return role === 'G2' && Boolean(last?.consumed) && last.verdict !== 'WAITING_OWNER' && (view.review?.verdicts || []).some(entry => entry.head === last.at_head)
      && (newestHead(taskPrHeads(view), last.at_head) ?? !view.pr?.head);
  }

  #returnedAt(view, entry, facts) {
    const at = time(entry?.at);
    return Number.isFinite(at) ? at : this.#rules.signAt(view, facts) ?? newest(time(view.private?.next_action_at));
  }

  // A review taken in that failed, or passed with a fix owed, at the head its pull request is still on.
  #fixAsked(view, returns, facts) {
    const last = returns.at(-1), heads = taskPrHeads(view);
    if (!last?.consumed || last.verdict === 'WAITING_OWNER') return null;
    if (!newestHead(heads, last.at_head)) return null;
    const verdict = (view.review?.verdicts || []).findLast(entry => entry.head === last.at_head)?.verdict;
    if (verdict !== 'NOT_PASSED' && !(verdict === 'PASSED' && facts.fixOwed?.has(`${heads.headPr.get(last.at_head)}:${last.at_head}`))) return null;
    return { step: 'fix', at: newest(time((view.private?.gate_history || []).findLast(entry => entry.return_id === last.return_id && entry.at)?.at)) };
  }

  // Whether something else holds the whole of a task: a blocker (`holdsOn`) or the owner's decision. `facts` null: by its document alone.
  held(child, facts) { return this.#rules.ownerDecides(child) || this.#rules.holdsOn(child, facts).length > 0; }

  // Whether all that holds a task is a question one of its gates asked the owner, on none of its finished pull requests, so those
  // still land. The failure it prevents: a merge that was due waited for the answer to another slice's plan.
  landsBeside(child, facts) {
    const asks = [child, ...(child.private?.jobs || [])].some(({ gate }) => gate?.state === 'WAITING_OWNER');
    return asks && child.lifecycle !== 'WAITING_OWNER' && !laneParked(child) && !this.#rules.holdsOn(child, facts).length && this.#rules.landing(child, facts).length > 0;
  }

  // The task's finished pull requests whose landing is under way (owner, INT-TK1808-33), by number: an open train holds it, or its
  // own landing pushed to it less than HAND_OVER_MS ago. It ends when it merges, only the owner's OK is left, or, outside a train,
  // something holds the task. The failure it prevents: a landing whose checks were done read WAITING MERGE and lost its lane before
  // its merge.
  underWay(child, facts) {
    const held = laneParked(child) || this.held(child, facts);
    return new Set(this.#rules.landing(child, facts).filter(({ since, aboard, tap }) => !tap && (aboard || (!held && facts.now - time(since) < HAND_OVER_MS))).map(({ pr }) => pr));
  }

  // The status of a started task that nothing holds and nobody works on: ON HOLD while parked on purpose, WAITING MERGE with a
  // pull request that is finished and reviewed so only its landing is left, UNBLOCKED when what held it is gone and no gate
  // started since, or the next step of a cycle that went on for HAND_OVER_MS without it is still to start, else NEXT UP. None of them holds a lane.
  of(outcome, child, facts) {
    if (laneParked(child)) return ON_HOLD;
    if (this.#rules.landing(child, facts).length) return WAITING_MERGE;
    return facts.unblocked.has(outcome.issue) || IdleStatus.freed(child) || this.#rules.jobsOf(child).views().some(({ doc }) => this.#nextStep(doc, facts)) ? UNBLOCKED : NEXT_UP;
  }

  // Whether what held the task is gone (private.unblocked_at) and no plan, build or review of it started since.
  static freed(child) {
    const at = time(child?.private?.unblocked_at);
    return Number.isFinite(at) && !(child.private.gate_sessions || []).some(entry => time(entry.at) >= at);
  }

  // Keeps when a write took away the last thing that held the task, and drops it once something holds it again or a gate
  // returned since. The failure it prevents: a task that could go on again read like one nobody had started on, behind every
  // lower queue number.
  stamp(previous, next, now) {
    if (!previous || !next) return next;
    const { unblocked_at: at, ...rest } = next.private || {};
    const returned = child => [child, ...(child.private?.jobs || [])].reduce((sum, { gate }) => sum + (gate?.returns || []).length, 0);
    if (!this.held(next, null)) { if (this.held(previous, null)) next.private = { ...rest, unblocked_at: now }; else if (at !== undefined && returned(next) > returned(previous)) next.private = rest; }
    else if (at !== undefined) next.private = rest;
    return next;
  }
}

module.exports = Object.freeze({ HAND_OVER_MS, IdleStatus });
