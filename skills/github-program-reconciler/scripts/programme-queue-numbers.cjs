'use strict';

// The queue numbers: one fixed number on every open task, and the only order work is taken in. A number is
// a plain whole number on the task's catalogue entry (`order`), lowest first. Queue 0 is for urgent work
// (#1808 rows 184 and 192: CI speed work, dependency updates): several tasks may hold it, it goes ahead of every other
// number, and tasks sharing it are taken oldest filed (lowest issue number) first. It is stored as `order` 0 with
// `urgent: true`, since `order` 0 alone is a task with no number. Every other number is 1 or more, held by one open
// task. Only the controller
// gives or changes one, with the one command below, which records when and why beside it (the parent's
// private `queue_numbers`). No sweep, refresh, setup or takeover ever does: a task they add has none, so it
// shows none, is never picked and is named by the finding QUEUE_NUMBER_DUE until the controller places it.
// A task keeps its number until it closes, whatever its status.
//
//   programme.cjs number --set <task>=<number>[,...] --reason <why> [--shift]
//   programme.cjs number --check
//
// The failures this prevents (17 December 2026): a task's place was worked out from its status, priority
// and size on every read, so it moved each time any of them did, and the page showed 1, 4, 2 down one
// status because a row drawn alone kept its neighbours' old places.
//
// Pure functions over the catalogue, with nothing loaded. The command itself and the one live read that it, the
// once-a-day check and the controller takeover share are programme-number.cjs.

// The stored value of a task nobody has placed yet.
const NO_NUMBER = 0;
// Queue 0: the same stored `order` as no number, told apart by `urgent: true` (the validator allows it with order 0 only).
const QUEUE_ZERO = 0;

// The statuses an open task can read, and the order in which a lane that opens takes work from them (INT-TK1808-31): one row
// each, the first row first, the last row new work. A status in no row takes no lane. `why` is what a message says of a pick.
// Every reader takes a status, its place and the order's words from here, so one that goes or moves changes here alone.
const STATUS = Object.freeze({ IN_PROGRESS: 'WORKING · IN PROGRESS', BLOCKED: 'BLOCKED', ON_HOLD: 'ON HOLD', WAITING_MERGE: 'WAITING MERGE', UNBLOCKED: 'UNBLOCKED', NEXT_UP: 'NEXT UP' });
const PICK_ORDER = Object.freeze([
  { statuses: [STATUS.WAITING_MERGE], why: 'finished and reviewed, so it goes before new work' },
  { statuses: [STATUS.UNBLOCKED], why: 'unblocked, so it goes before new work' },
  { statuses: [STATUS.NEXT_UP], why: 'the lowest queue number that can start (a task that waits or is a controller chore is skipped)' },
]);
const NEW_WORK = PICK_ORDER.length - 1;
const pickGroup = status => { const at = PICK_ORDER.findIndex(({ statuses }) => statuses.includes(status)); return at < 0 ? NEW_WORK : at; };
const LANDING = pickGroup(STATUS.WAITING_MERGE);
const orderText = () => [...PICK_ORDER.slice(0, NEW_WORK).map(({ statuses }) => statuses.join(' and ')), 'new work'].map((words, at) => (at === 0 ? `${words} first` : `then ${words}`)).join(', ');

// Finished pull requests (their numbers) in the order they land: by the lowest queue number of the tasks each names (`tasksOf(pr)`, and
// `numberAt(issue)`, null for none), then by pull request number. The board and the merge train finder (toolkit-merge-train-finder.cjs)
// both take a train's members in it, so with more than fit they name the same ones.
function landingOrder(prs, tasksOf, numberAt) {
  const first = new Map(prs.map(pr => [pr, Math.min(Infinity, ...tasksOf(pr).map(numberAt).filter(number => number !== null))]));
  return [...prs].sort((a, b) => first.get(a) - first.get(b) || a - b);
}

// What is said of a finished pull request with nothing in the way of its merge.
const MERGE_DUE = 'merge due';

// One landing takes every finished pull request that can land together, at most `cap`, as one merge train on one lane (owner, 30
// December 2026). Marks the rows of the pick order (`join`: a row's own that can): the first gets `landing`, { prs, apart }, each
// [{ issue, pr }] (landingOrder, by the tasks whose pages list it, a row's `names`), `apart` those kept out with `why`; every other is `aboard` and takes no lane of its own. One that can only
// land alone, as it clashes with main or its checks failed, gets a landing of its own after them, its `prs` with `why` for what is in the way; a train that
// stopped gets one, for its first member. `further` are a row's landings beyond its first, for a task with several that cannot land together. The failure it prevents: each
// finished pull request took a lane and a test run of its own.
function joinLandings(rows, cap) {
  const all = key => rows.filter(row => numbered(row.outcome)).flatMap(row => row[key].map(entry => ({ issue: row.outcome.issue, ...entry })));
  const queue = new Map(rows.map(({ outcome }) => [outcome.issue, numbered(outcome) ? outcome.order : null])), joining = all('join');
  const able = landingOrder([...new Set(joining.map(({ pr }) => pr))], pr => rows.filter(({ names }) => names.includes(pr)).map(({ outcome }) => outcome.issue), issue => queue.get(issue)).map(pr => joining.find(entry => entry.pr === pr)), prs = able.slice(0, cap), out = all('apart'), taken = new Set();
  const apart = [...able.slice(cap).map(entry => ({ ...entry, why: 'waits for the next train' })), ...out.filter((entry, at) => out.findIndex(({ pr }) => pr === entry.pr) === at)];
  const own = (row, pr) => {
    const why = row.apart.find(entry => entry.pr === pr)?.why;
    taken.add(pr);
    return { prs: [{ issue: row.outcome.issue, pr, ...(why && why !== MERGE_DUE ? { why } : {}) }], apart: [] };
  };
  const mine = rows.filter(({ outcome }) => numbered(outcome));
  for (const row of mine) {
    const alone = row.land.find(pr => !taken.has(pr));
    if (row.outcome.issue === prs[0]?.issue) row.landing = { prs, apart };
    else if (row.join.length || (row.land.length && alone === undefined)) row.aboard = true;
    else if (row.land.length) row.landing = own(row, alone);
  }
  for (const row of mine) row.further = row.land.filter(pr => !taken.has(pr) && !able.some(entry => entry.pr === pr)).map(pr => own(row, pr));
  return rows;
}
// The picks of a cached list with no pull request in `out` left to land: a landing keeps the others.
const picksWithout = (picks, out) => picks.flatMap(pick => {
  if (pick.group !== LANDING) return out.includes(pick.pr) ? [] : [pick];
  const { prs, apart } = pick.landing ?? { prs: [{ issue: pick.issue, pr: pick.pr }], apart: [] }, left = prs.filter(({ pr }) => !out.includes(pr));
  return left.length ? [{ ...pick, ...left[0], landing: { prs: left, apart } }] : [];
});
// The cached picks once task `issue` wants just `lands` landed, [{ issue, pr, why, alone }]: one it wants no more leaves its landing, and a new one
// joins the first landing that takes others, as joinLandings has it, else gets its own after them, in place of the task's other pick.
function picksLanding(picks, issue, lands, cap) {
  const prsOf = pick => pick.landing?.prs ?? [{ issue: pick.issue, pr: pick.pr }], landed = picks.filter(({ group }) => group === LANDING), had = landed.flatMap(prsOf);
  const kept = picksWithout(landed, had.filter(entry => entry.issue === issue && !lands.some(({ pr }) => pr === entry.pr)).map(({ pr }) => pr));
  for (const { alone, ...entry } of lands.filter(({ pr }) => !had.some(other => other.pr === pr))) {
    const on = alone ? undefined : kept.find(pick => prsOf(pick).length < cap && !prsOf(pick).some(({ why }) => why));
    if (on) kept[kept.indexOf(on)] = { ...on, landing: { prs: [...prsOf(on), entry], apart: on.landing?.apart ?? [] } };
    else kept.push({ issue, pr: entry.pr, group: LANDING, landing: { prs: [entry], apart: [] } });
  }
  return [...kept, ...picks.filter(pick => pick.group !== LANDING && !(pick.issue === issue && kept.some(other => other.issue === issue)))];
}
const landingText = ({ prs, apart }) => `${prs.map(({ issue, pr, why }) => `PR #${pr}${issue === null ? '' : ` of #${issue}`}${why ? ` (${why})` : ''}`).join(', ')}${prs.length > 1 ? ' together in one merge train' : ''}${apart.length ? ` (not with ${prs.length > 1 ? 'them' : 'it'}: ${apart.map(({ issue, pr, why }) => `PR #${pr} of #${issue}, ${why}`).join('; ')})` : ''}`;
const urgent = outcome => outcome?.urgent === true;
const numbered = outcome => urgent(outcome) || (Number.isSafeInteger(outcome?.order) && outcome.order > NO_NUMBER);
// A task's queue number in the parent document, or null where it has none (the attention cache's working chats, #1546 row 161).
const numberOf = (doc, issue) => { const outcome = (doc.outcomes || []).find(entry => entry.issue === issue); return numbered(outcome) ? outcome.order : null; };

// Two catalogue entries in queue order: the lowest number first (queue 0 before 1), then those with none; the
// issue number settles two that share one: queue 0 always, any other until the controller does.
function byNumber(a, b) {
  if (numbered(a) !== numbered(b)) return numbered(a) ? -1 : 1;
  return (numbered(a) ? a.order - b.order : 0) || a.issue - b.issue;
}

// Two rows of the pick order ({ outcome, owed, group, alone }, programme-state.cjs pickOrder): by `group` (PICK_ORDER), a landing that others can join before one that lands `alone`, and inside each queue 0 first, then the tasks a start skipped
// with no chat to open (programme-queue-answers.cjs owedFirst), then the rest, each by number.
function byPick(a, b) {
  const rank = ({ outcome, owed }) => (urgent(outcome) ? 0 : owed ? 1 : 2);
  return a.group - b.group || Boolean(a.alone) - Boolean(b.alone) || rank(a) - rank(b) || byNumber(a.outcome, b.outcome);
}

// What is wrong with the numbers of the open tasks (catalogue entries, or { issue, order: NO_NUMBER } for one
// the catalogue does not hold yet): { missing: [issue], shared: [{ number, issues }] }, or null when every one
// has its own. Queue 0 is shared by design and never a problem. The sweep, the once-a-day check, the takeover and
// the command all decide with this.
function numberProblems(open) {
  const at = new Map();
  for (const outcome of open.filter(outcome => numbered(outcome) && !urgent(outcome))) at.set(outcome.order, [...(at.get(outcome.order) || []), outcome.issue]);
  const missing = open.filter(outcome => !numbered(outcome)).map(outcome => outcome.issue).sort((a, b) => a - b);
  const shared = [...at].filter(([, issues]) => issues.length > 1).sort(([a], [b]) => a - b).map(([number, issues]) => ({ number, issues: issues.sort((a, b) => a - b) }));
  return missing.length || shared.length ? { missing, shared } : null;
}

// numberProblems for the `open` tasks (issue numbers, read live) of a stored parent document; one the catalogue
// does not hold yet has no number.
function openProblems(doc, open) {
  const stored = new Map(doc.outcomes.map(outcome => [outcome.issue, outcome]));
  return numberProblems([...open].map(issue => stored.get(issue) || { issue, order: NO_NUMBER }));
}

const refs = issues => issues.map(issue => `#${issue}`).join(', ');
// The problems in words, every task named.
function problemText({ missing, shared }) {
  return [...(missing.length ? [`no queue number: ${refs(missing)}`] : []), ...shared.map(({ number, issues }) => `queue number ${number} is shared by ${refs(issues)}`)].join('; ');
}

// The command that gives each task named its number, ready to fill in.
function setArgs({ missing, shared }) {
  const tasks = [...missing, ...shared.flatMap(({ issues }) => issues.slice(1))];
  return `number --set ${tasks.map(issue => `${issue}=<number>`).join(',')} --reason <why>`;
}

// What every message that offers --shift says of it (delivery contract, When the owner agrees first).
const SHIFT_AGREED = '--shift moves the tasks in the way, only after the owner agreed, named in --reason';

// The finding in words: every task, and the command that settles it. The same text in the sweep's finding, the
// once-a-day check (programme-state.cjs queueDueText) and the takeover, which names its own session in it. `command`
// builds the line to run from the number command's arguments.
function dueText(problems, command) {
  return `${problemText(problems)}. Controller: give each its own number now, 1 first, with ${command(setArgs(problems))} (${SHIFT_AGREED}); work is taken by it, and a task with none is never picked`;
}

// Whether stored problems read (validateAttention).
function problemsValid(value) {
  const issues = list => Array.isArray(list) && new Set(list).size === list.length && list.every(issue => Number.isSafeInteger(issue) && issue > 0);
  return Boolean(value) && typeof value === 'object' && Object.keys(value).sort().join(',') === 'missing,shared' && issues(value.missing) && Array.isArray(value.shared)
    && value.shared.every(entry => Boolean(entry) && typeof entry === 'object' && Object.keys(entry).sort().join(',') === 'issues,number' && Number.isSafeInteger(entry.number) && entry.number > NO_NUMBER && issues(entry.issues) && entry.issues.length > 1)
    && value.missing.length + value.shared.length > 0;
}

// The tasks to start now, at most `limit`, from `picks` ({ issue, more, ... }, lowest queue number first). Each takes
// one of the `lanesFree` (Infinity where the lanes are not known): a lane is one pull request cycle that moves. One named for
// another slice (`more`) may have none, so the tasks behind it are named too.
function startPicks(picks, { lanesFree = Infinity, limit = Infinity } = {}) {
  let left = lanesFree;
  return picks.slice(0, Math.max(0, limit)).filter(pick => { const starts = left > 0; if (!pick.more) left -= 1; return starts; });
}

// Where the next free lane goes, of `picks` in pick order: { next, more, landing, also, then }. A task at work may have no other slice,
// so after one `also` are the others at work and `then` the first that is not. The queue and a refused start say it from here, in nextText's words; the turn end has words of its own (toolkit-owed-landing-items.cjs).
function nextLane(picks, { lanesFree = Infinity } = {}) {
  const [first = null] = startPicks(picks, { lanesFree, limit: 1 });
  const after = first?.more ? picks.slice(picks.indexOf(first) + 1) : [], fresh = after.findIndex(pick => !pick.more);
  return { next: first?.issue ?? null, more: Boolean(first?.more), landing: first?.landing ?? null, also: after.slice(0, fresh < 0 ? after.length : fresh).map(pick => pick.issue), then: after[fresh]?.issue ?? null };
}
const nextText = ({ next, more, also = [], then }) => (more ? `another conflict-free slice of ${[next, ...also].map(issue => `#${issue}`).join(' or ')} beside its open work, if it has one${then ? `, then #${then}` : ''}` : `#${next}`);

// The command's `--set` value as [[issue, number], ...], or the reason it does not read. Each task once,
// each number once but 0, which several tasks may hold.
function readPairs(text) {
  const pairs = String(text ?? '').split(',').map(part => /^\s*#?([1-9][0-9]{0,8})\s*=\s*(0|[1-9][0-9]{0,5})\s*$/.exec(part)?.slice(1).map(Number) || null);
  if (pairs.includes(null)) return { error: 'each entry is <task>=<number>, the task 1 or more and the number a whole number, 0 for urgent work, comma-separated (1467=1,1546=2,1451=0)' };
  if (new Set(pairs.map(([issue]) => issue)).size !== pairs.length) return { error: 'a task is named twice' };
  const numbers = pairs.map(([, number]) => number).filter(number => number !== QUEUE_ZERO);
  if (new Set(numbers).size !== numbers.length) return { error: 'a number other than 0 is given to two tasks' };
  return { pairs };
}

// The catalogue with `pairs` given: { outcomes, changed: [{ issue, from, to, urgent? }] } or { refused }. `open` is
// the set of open tasks, read live. No open task is left sharing a number of 1 or more with a named one: it is
// refused, or with `shift` each task in the way moves to the next number free, keeping the order among them. A
// closed task holding such a number that is given again loses it. Queue 0 is shared, so it never clashes and
// moves nobody: a task given 0 gains `urgent`, and one given any other number loses it (`urgent` in a changed
// entry says which, `from` and `to` being the stored orders).
function setNumbers(outcomes, pairs, { open, shift = false }) {
  const known = new Set(outcomes.map(outcome => outcome.issue));
  const unknown = pairs.map(([issue]) => issue).filter(issue => !known.has(issue));
  if (unknown.length) return { refused: `${refs(unknown)} ${unknown.length === 1 ? 'is' : 'are'} not in the outcome catalogue yet: run refresh first, which adds every open task of the programme` };
  const closed = pairs.map(([issue]) => issue).filter(issue => !open.has(issue));
  if (closed.length) return { refused: `${refs(closed)} ${closed.length === 1 ? 'is' : 'are'} not open, and only an open task has a queue number` };
  const next = new Map(pairs);
  const rest = outcomes.filter(outcome => open.has(outcome.issue) && !next.has(outcome.issue) && numbered(outcome) && !urgent(outcome)).sort(byNumber);
  const taken = new Set([...next.values()].filter(number => number !== QUEUE_ZERO));
  if (shift) {
    for (const outcome of rest) {
      let number = outcome.order;
      while (taken.has(number)) number += 1;
      taken.add(number);
      if (number !== outcome.order) next.set(outcome.issue, number);
    }
  } else {
    const clash = rest.filter(outcome => taken.has(outcome.order));
    if (clash.length) return { refused: `${clash.map(outcome => `#${outcome.issue} already has ${outcome.order}`).join(', ')}: two open tasks never share a number. Give ${clash.length === 1 ? 'it' : 'them'} another in the same command, or add --shift to move each task in the way to the next number free; an open task's number changes only after the owner agreed, named in --reason` };
  }
  const given = new Set(next.values());
  const changed = [];
  const set = outcomes.map(outcome => {
    const named = next.has(outcome.issue);
    const to = named ? next.get(outcome.issue) : !open.has(outcome.issue) && outcome.order !== NO_NUMBER && given.has(outcome.order) ? NO_NUMBER : outcome.order;
    const zero = named ? to === QUEUE_ZERO : urgent(outcome);
    if (to === outcome.order && zero === urgent(outcome)) return outcome;
    changed.push({ issue: outcome.issue, from: outcome.order, to, ...(zero === urgent(outcome) ? {} : { urgent: zero }) });
    const { urgent: _was, ...kept } = outcome;
    return { ...kept, order: to, ...(zero ? { urgent: true } : {}) };
  });
  return { outcomes: set, changed };
}

// The parent document with `pairs` given and, for every task whose number is set by it, when and why.
function giveNumbers(doc, pairs, { open, shift, why, at }) {
  const result = setNumbers(doc.outcomes, pairs, { open, shift });
  if (result.refused) return result;
  const records = { ...(doc.private?.queue_numbers || {}) };
  const now = new Map(result.outcomes.map(outcome => [outcome.issue, outcome]));
  for (const { issue } of result.changed) { if (numbered(now.get(issue))) records[issue] = { at, why }; else delete records[issue]; }
  // A task given the number it already had is placed by this command too, so it is recorded as such.
  for (const [issue] of pairs) if (!records[issue]) records[issue] = { at, why };
  return { changed: result.changed, doc: { ...doc, outcomes: result.outcomes, private: { ...doc.private, queue_numbers: records } } };
}

// The problems with the stored record of who was placed when and why (validateParent).
const WHY_LIMIT = 300;
function recordProblems(records) {
  if (records === undefined) return [];
  const good = records && typeof records === 'object' && !Array.isArray(records) && Object.entries(records).every(([issue, entry]) => /^[1-9][0-9]{0,8}$/.test(issue)
    && entry && typeof entry === 'object' && Object.keys(entry).sort().join(',') === 'at,why' && Number.isFinite(Date.parse(entry.at)) && typeof entry.why === 'string' && entry.why.trim() && entry.why.length <= WHY_LIMIT);
  return good ? [] : [`private.queue_numbers must map a task's issue number to exactly at (a time) and why (text of at most ${WHY_LIMIT} characters)`];
}

// What an older Toolkit stored beside the order, and its own automatic orders: the release update
// `queue-numbers` (programme-state.cjs RELEASE_UPDATES) takes both away, so a number is only ever one the
// controller gave (it has a record). Until then the fields are read and ignored. Remove RETIRED_FIELDS once no
// governed store holds one.
const RETIRED_FIELDS = Object.freeze(['last', 'priority', 'size']);
const givenByHand = (doc, outcome) => Object.hasOwn(doc.private?.queue_numbers || {}, outcome.issue);
const stale = doc => outcome => RETIRED_FIELDS.some(key => Object.hasOwn(outcome, key)) || ((outcome.order !== NO_NUMBER || urgent(outcome)) && !givenByHand(doc, outcome));
const needsClearing = doc => (doc.outcomes || []).some(stale(doc));
function clearAutomatic(doc) {
  return { ...doc, outcomes: doc.outcomes.map(outcome => {
    const byHand = givenByHand(doc, outcome);
    const kept = Object.fromEntries(Object.entries(outcome).filter(([key]) => !RETIRED_FIELDS.includes(key) && (byHand || key !== 'urgent')));
    return { ...kept, order: byHand ? outcome.order : NO_NUMBER };
  }) };
}

// The whole catalogue as a patch may set it: every entry keeps its number and its queue 0 mark (a new one has
// neither), and no retired field comes back. Returns { outcomes } or { refused }.
function keepNumbers(previous, outcomes) {
  const had = new Map((previous || []).map(outcome => [outcome.issue, outcome]));
  const numberOf = outcome => had.get(outcome?.issue)?.order ?? NO_NUMBER;
  const moved = outcomes.filter(outcome => outcome?.order !== undefined && outcome.order !== numberOf(outcome));
  if (moved.length) return { refused: `${refs(moved.map(outcome => outcome.issue))}: a queue number (order) is set only with the number command` };
  const zeroOf = outcome => urgent(had.get(outcome?.issue));
  const marked = outcomes.filter(outcome => outcome?.urgent !== undefined && outcome.urgent !== zeroOf(outcome));
  if (marked.length) return { refused: `${refs(marked.map(outcome => outcome.issue))}: queue 0 (urgent) is set only with the number command (number --set <task>=0)` };
  const old = outcomes.filter(outcome => RETIRED_FIELDS.some(key => outcome?.[key] !== undefined && had.get(outcome.issue)?.[key] === undefined));
  if (old.length) return { refused: `${refs(old.map(outcome => outcome.issue))}: ${RETIRED_FIELDS.join(', ')} are gone; the queue number is the only order (the number command)` };
  const keep = outcome => { const { urgent: _mark, ...rest } = outcome; return { ...rest, order: numberOf(outcome), ...(zeroOf(outcome) ? { urgent: true } : {}) }; };
  return { outcomes: outcomes.map(outcome => (outcome && typeof outcome === 'object' ? keep(outcome) : outcome)) };
}

module.exports = Object.freeze({ STATUS, PICK_ORDER, NEW_WORK, LANDING, pickGroup, orderText, MERGE_DUE, landingOrder, joinLandings, picksWithout, picksLanding, landingText, SHIFT_AGREED, NO_NUMBER, QUEUE_ZERO, RETIRED_FIELDS, WHY_LIMIT, byNumber, byPick, numberOf, clearAutomatic, dueText, giveNumbers, keepNumbers, needsClearing, numberProblems, numbered, openProblems, problemText, problemsValid, readPairs, recordProblems, setArgs, startPicks, nextLane, nextText });
