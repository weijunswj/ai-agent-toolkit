'use strict';

// Where a started task stands while no gate is at work on it: whether it is between two chats of one cycle, and else which of
// the statuses that hold no lane it reads. The statuses themselves are the board's (programme-state.cjs taskBand).

const { taskPrHeads } = require('./programme-jobs.cjs');
const { laneParked } = require('./programme-lane-cycles.cjs');

const WAITING_MERGE = 'WAITING MERGE';
const UNBLOCKED = 'UNBLOCKED';
const NEXT_UP = 'NEXT UP';
const ON_HOLD = 'ON HOLD';

// A step between two chats of one cycle takes at most this long; past it the work stopped and waits.
const HAND_OVER_MS = 6 * 60 * 60 * 1000;

const time = value => Date.parse(value ?? '');
const isOpen = pr => ['OPEN', 'DRAFT'].includes(pr?.state);
// Whether `head` is the newest one known of its pull request, or null where no pass noted it.
const newestHead = ({ headPr }, head) => (headPr.has(head) ? [...headPr].filter(([, pr]) => pr === headPr.get(head)).at(-1)[0] === head : null);
const newest = (...times) => { const known = times.filter(Number.isFinite); return known.length ? Math.max(...known) : null; };

class IdleStatus {
  #rules;
  // The programme's readers of a task (programme-state.cjs): `holdingWaits(child, parent)`, `ownerDecides(child)`, whether it
  // waits for the owner's decision, `signAt(view, facts)`, the newest sign of its gate's chat, and `landing(child, facts)`, its
  // finished and reviewed pull requests (programme-own-prs.cjs).
  constructor(rules) { this.#rules = rules; Object.freeze(this); }

  // Whether a gate that ended its chat's work leaves its cycle's next step to come, by one job's document: its return is not
  // taken in yet (`returned`), or its review asks for a fix round nobody started (`fix`). It ends when the next gate starts,
  // the task is blocked or put on hold, its pull request closes, or HAND_OVER_MS pass. A plan's return leaves none: its cycle
  // is over. Null for neither. The failure it prevents: a cycle lost its lane between two chats, another start took it, and
  // the cycle's own next step was refused.
  handOver(outcome, view, facts) {
    const { role, state, returns = [] } = view?.gate || {};
    const ended = state === 'SUBMITTED' && ['G1', 'G2'].includes(role) ? { step: 'returned', at: this.#returnedAt(view, returns.findLast(entry => !entry.consumed), facts) }
      : role === 'G2' ? this.#fixAsked(view, returns, facts) : null;
    const { prs, headPr } = taskPrHeads(view), number = headPr.get(returns.at(-1)?.at_head);
    const over = [view?.pr, prs.get(number)].some(pr => pr?.state && pr.number === number && !isOpen(pr));
    if (!ended || ended.at === null || over || facts.now - ended.at >= HAND_OVER_MS || laneParked(view) || this.held(view, facts, { met: facts.unblocked?.has(outcome.issue) })) return null;
    return ended.step;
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

  // Whether something else holds the whole of a task, by its document alone: a readable blocker, but for one on its own pull
  // request or on a task that is finished, or the owner's decision. `met`: an UNBLOCKED says its blockers are met.
  held(child, facts, { met = false } = {}) {
    return this.#rules.ownerDecides(child) || (!met && this.#waits(child, facts));
  }

  #waits(child, facts) {
    const own = taskPrHeads(child).prs;
    return this.#rules.holdingWaits(child, facts?.parent ?? null).some(({ wait }) => wait && !(wait.kind === 'pr' && own.has(Number(wait.target))) && !(wait.kind === 'task' && facts?.finished?.has(wait.target)));
  }

  // Whether all that holds a task is a question one of its gates asked the owner, on none of its finished pull requests, so those
  // still land. The failure it prevents: a merge that was due waited for the answer to another slice's plan.
  landsBeside(outcome, child, facts) {
    const asks = [child, ...(child.private?.jobs || [])].some(({ gate }) => gate?.state === 'WAITING_OWNER');
    return asks && child.lifecycle !== 'WAITING_OWNER' && !laneParked(child) && (facts.unblocked.has(outcome.issue) || !this.#waits(child, facts)) && this.#rules.landing(child, facts).length > 0;
  }

  // The status of a started task that nothing holds and nobody works on: ON HOLD while parked on purpose, WAITING MERGE with a
  // pull request that is finished and reviewed so only its landing is left, UNBLOCKED when what held it is gone and no gate
  // started since, else NEXT UP. None of them holds a lane.
  of(outcome, child, facts) {
    if (laneParked(child)) return ON_HOLD;
    if (this.#rules.landing(child, facts).length) return WAITING_MERGE;
    return facts.unblocked.has(outcome.issue) || IdleStatus.freed(child) ? UNBLOCKED : NEXT_UP;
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

module.exports = Object.freeze({ HAND_OVER_MS, IdleStatus, WAITING_MERGE, UNBLOCKED, NEXT_UP, ON_HOLD });
