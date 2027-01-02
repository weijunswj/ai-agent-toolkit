'use strict';

// What the last pass read of each open pull request of a task, kept in its document's private part (`open_prs`), so the
// lane count (programme-lane-cycles.cjs) and the board's next step (programme-own-prs.cjs) read one fact:
//   { pr, head, checks, since?, draft, conflict, pushed, opened?, behind?, owner?, missing?, alone?, carried?, stale?, train? }
// `checks` is GREEN, RED, RUNNING, NOT_STARTED (a required check and its own workflow have no run going at the head, `since` when the head was
// written), NONE (nothing is required) or UNREAD. `draft` and `conflict` (with its base) are true, false or null for not
// known, `pushed` is when its head was written and `opened` when GitHub says it was opened, left out where no open list was read yet. The others are kept only once a review passed the pull request, as every push to its base would change them for all:
// `behind`, whether its base must be merged in first, `owner`, whether its merge asks the owner's OK (null where
// that could not be told), `missing`, what the landing read says it lacks to land with others now (programme-own-prs.cjs MISSING), left out for nothing,
// `alone`, true where merge trains are off, `carried`, whether the review of an older head still stands at this one (null where that
// could not be told, left out where none is older), and `stale`, true where this pass could not read whether it can merge: what is left is the last answer.
// `train` is the open merge train that holds it, the newest where two do, { pr, checks, since?, owner?, pushed, why?, sure? }, else left out: `pushed`
// when the train last moved (a draft's is read by nobody, so when GitHub last saw it change), `why` what keeps it from landing whatever
// the owner answers (landing-route.cjs trainHold), `sure` false where that was not known.
// Every entry is true of its own head only, so a pull request that moved on since reads as not read.
// The failures it prevents: checks were kept for the tracked pull request alone, so a finished one beside it read as not
// known; and a draft, a clash with main and a wait for the owner's tap all read as a merge due.
// An older Toolkit copy takes the whole private part as it is, so nothing waits for a newer reader.

const { isDeepStrictEqual } = require('node:util');
const { HAND_OVER_MS, isOpen, knownPr, taskPrHeads } = require('./programme-jobs.cjs');

const listOf = value => (Array.isArray(value) ? value : []);
const entryOf = (child, number) => listOf(child?.private?.open_prs).find(entry => entry?.pr === number);
// A task's pull request as its document knows it, or null for one it does not list.
const prOf = (child, number) => (child?.pr?.number === number ? child.pr : taskPrHeads(child).prs.has(number) ? knownPr(child, number) : null);
// Checks that have no run yet are on their way for a few minutes after the push, then nothing says they will start.
const stands = ({ checks, since }, now) => (checks === 'NOT_STARTED' && require('./issue-closure.cjs').mainCheckMayStart(since, now) ? 'RUNNING' : checks);

// What is known at `now` of open pull request `number` of a task: an entry as above with `checks` as they stand now, and
// `known` false where no pass kept one at its head. Then its checks are those kept with the tracked pull request, else UNREAD.
function openPrFact(child, number, now) {
  const pr = prOf(child, number), kept = entryOf(child, number);
  if (kept && kept.head === pr?.head) return { ...kept, checks: stands(kept, now), train: kept.train ? { ...kept.train, checks: stands(kept.train, now) } : null, known: true };
  const said = pr?.checks?.at_head && pr.checks.at_head === pr.head ? { GREEN: 'GREEN', RED: 'RED', PENDING: 'RUNNING' }[pr.checks.state] : null;
  return { pr: number, head: pr?.head ?? null, checks: said ?? 'UNREAD', draft: pr?.state === 'DRAFT' ? true : null, conflict: null, train: null, known: false };
}

// What the checks of an entry as above, or of its `train`, say of its lane at `now`: they run, or were not read, so they may; null
// for neither. In doubt that ends HAND_OVER_MS after the last push. The failure it prevents: a train nobody could read kept a lane
// for ever.
const MOVING = Object.freeze({ RUNNING: 'checks', UNREAD: 'unread' });
function checksMove({ checks, pushed, stale = false }, now) {
  const sure = checks === 'RUNNING' && !stale;
  return sure || !(now - Date.parse(pushed ?? '') >= HAND_OVER_MS) ? MOVING[checks] ?? null : null;
}
// Whether an entry says that nothing but the owner's OK holds the merge itself. A read that fails leaves it so; one GitHub answered
// without knowing whether it can merge does not say it.
const onlyOwner = entry => Boolean(entry) && entry.owner === true && !entry.behind && (entry.conflict === false || entry.stale === true) && [undefined, 'version'].includes(entry.missing);

// Whether GitHub says a pull request clashes with its base (null for not known), and whether its base must be merged in first.
const clashOf = raw => (raw.merge_state === 'UNKNOWN' ? null : { CONFLICTING: true, MERGEABLE: false, true: false, false: true }[raw.mergeable] ?? null);
const isBehind = raw => String(raw.merge_state).toUpperCase() === 'BEHIND';

// One pass's reads of the open pull requests, and the entries they give each task.
class OpenPrReads {
  #evaluate; #passed; #failed; #asks; #open; #pulls = new Map(); #trains = new Map(); #owner; #holds; #missing; #carried; #listed; #alone;

  // `evaluate(raw)` judges a pull request's required checks at its head (required-checks.cjs evaluate) and `passed(child, number)`
  // says whether a review ever passed it. `boarding` is the pass's boarding read (programme-state.cjs readBoarding): the open list,
  // each pull request there that is no draft, and those whose merge waits only for the owner (null where that was not read). A pass
  // that made none keeps what the last one said of the train and the owner at the same head. `failed`: that read failed. `asks`: task
  // auto-merge is off here, so every landing waits for the owner, also for a sweep that acts for no account and reads no landings.
  // `open` is the open list where it was read with no boarding, as when every one is a draft: it says which are.
  constructor({ evaluate, passed, boarding = null, open = null, failed = false, trainsOff = false, asks = false }) {
    this.#evaluate = evaluate;
    this.#passed = passed;
    this.#failed = failed;
    this.#asks = asks;
    this.#alone = trainsOff;
    this.#listed = boarding && new Map((boarding.open || []).map(pr => [pr.number, pr]));
    this.#open = this.#listed ?? new Map((open || []).map(pr => [pr.number, pr]));
    this.#missing = boarding && new Map((boarding.missing || []).map(entry => [entry.number, entry.what]));
    this.#carried = boarding?.moved ? new Map([...boarding.moved.map(entry => [entry.number, entry.carried === false ? false : null]), ...boarding.carried.map(entry => [entry.number, true])]) : null;
    this.#owner = boarding?.owner_wait ? new Set(boarding.owner_wait.map(entry => entry.number)) : null;
    this.#holds = new Map((boarding?.holds || []).map(({ number, ...hold }) => [number, hold]));
    if (!trainsOff) for (const train of [...(boarding?.open || [])].sort((a, b) => a.number - b.number)) for (const member of train.train || []) this.#trains.set(member.pr, train.number);
    this.addAll(boarding?.pulls);
  }

  // Pull requests as a reader gave them, by number: { head, rollupOid, contexts, complete, workflows, committed_at, mergeable,
  // merge_state } and the draft state, as `draft` or `state`. The first read of a number stands, and one no longer open is none.
  addAll(read) {
    for (const [number, raw] of read || []) if (raw && !this.#pulls.has(number) && !['MERGED', 'CLOSED'].includes(raw.state)) this.#pulls.set(number, raw);
    return this;
  }

  // The document with an entry for each of its open pull requests, or the same document when none of them changed.
  note(child) {
    const { prs } = taskPrHeads(child);
    const open = [...prs.values()].filter(isOpen).map(pr => pr.number).sort((a, b) => a - b);
    const kept = listOf(child?.private?.open_prs);
    const list = open.map(number => { const before = kept.find(entry => entry?.pr === number), opened = this.#open.get(number)?.created_at ?? before?.opened, entry = this.#entry(child, number, before); return entry && { ...entry, ...(opened ? { opened } : {}) }; }).filter(Boolean);
    if (isDeepStrictEqual(list, [...kept])) return child;
    const { open_prs: _before, ...rest } = child.private || {};
    return { ...child, private: { ...rest, ...(list.length ? { open_prs: list } : {}) } };
  }

  // The same of open pull request `number` as this pass read it, for one no task has.
  onlyOwner(number) { const raw = this.#pulls.get(number); return Boolean(raw) && onlyOwner({ owner: this.#owner?.has(number), behind: isBehind(raw), conflict: clashOf(raw), missing: this.#missing?.get(number) }); }

  #entry(child, number, before) {
    const raw = this.#pulls.get(number), passed = this.#passed(child, number), known = prOf(child, number);
    // A read that failed leaves what is known of the checks at that head, and nothing of whether it can merge now. The open list
    // still says whether it is a draft.
    const draft = this.#open.get(number)?.draft;
    const { missing: _old, ...rest } = before ?? {};
    if (!raw) return before && before.head === known.head ? { ...(this.#failed && passed ? { ...rest, conflict: null, owner: onlyOwner(before) || null, stale: true } : before), ...(typeof draft === 'boolean' ? { draft } : {}) } : this.#failed ? { pr: number, head: known.head, checks: 'UNREAD', draft: null, conflict: null } : draft && known.checks?.at_head !== known.head ? { pr: number, head: known.head, checks: 'UNREAD', draft, conflict: null, pushed: this.#seenAt(number) } : null;
    const same = before?.head === raw.head ? before : null;
    const train = this.#trains.get(number), last = this.#listed || this.#failed ? null : same, still = this.#listed ? null : same?.train;
    const missing = this.#missing ? this.#missing.get(number) : last?.missing;
    const owner = this.#failed ? onlyOwner(same) || null : this.#asks || (this.#owner?.has(number) ?? last?.owner);
    const carried = this.#carried && !this.#carried.has(number) ? undefined : this.#carried?.get(number) ?? same?.carried ?? (this.#carried ? null : undefined);
    const pushed = raw.committed_at ?? same?.pushed ?? null;
    return { pr: number, head: raw.head, ...this.#checks(raw), draft: raw.draft ?? raw.state === 'DRAFT', pushed,
      // GitHub works a clash out again after each push to the base; until it has, one not passed yet keeps its last answer.
      conflict: clashOf(raw) ?? (passed ? null : same?.conflict ?? null),
      ...(passed ? { behind: isBehind(raw), ...(owner === undefined ? {} : { owner }), ...(missing ? { missing } : {}), ...(this.#alone ? { alone: true } : {}), ...(carried === undefined ? {} : { carried }), ...(this.#failed ? { stale: true } : {}) } : {}),
      ...(train === undefined ? still && { train: still } : { train: this.#train(train) }) };
  }

  // The open train `number`. A draft is in no landing read, so its checks read as not known.
  #train(number) {
    const raw = this.#pulls.get(number);
    return { pr: number, ...(raw ? this.#checks(raw) : { checks: 'UNREAD' }), owner: this.#owner?.has(number) ?? null, pushed: raw?.committed_at ?? this.#seenAt(number), ...this.#holds.get(number) };
  }

  // When GitHub last saw pull request `number` of the open list change, for one whose push nobody read.
  #seenAt(number) { const listed = this.#open.get(number); return listed?.updated_at ?? listed?.created_at ?? null; }

  #checks(raw) {
    const { state, pending, reason } = this.#evaluate(raw);
    if (['GREEN', 'RED'].includes(state)) return { checks: state };
    if (state === 'PENDING') return pending.length ? { checks: 'RUNNING' } : { checks: 'NOT_STARTED', since: raw.committed_at ?? null };
    return { checks: reason === 'NO_REQUIRED_CHECKS' ? 'NONE' : 'UNREAD' };
  }
}

module.exports = Object.freeze({ OpenPrReads, checksMove, onlyOwner, openPrFact });
