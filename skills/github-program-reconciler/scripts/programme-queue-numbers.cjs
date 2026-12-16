'use strict';

// The queue numbers: one fixed number on every open task, and the only order work is taken in. A number is
// a plain whole number, 1 or more, on the task's catalogue entry (`order`), 1 first. Only the controller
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
// Pure functions over the catalogue, plus the one live read (QueueNumberReader) that the once-a-day check,
// the controller takeover and the command share, so a sweep that did not run hides nothing.

// The stored value of a task nobody has placed yet.
const NO_NUMBER = 0;
const numbered = outcome => Number.isSafeInteger(outcome?.order) && outcome.order > NO_NUMBER;

// Two catalogue entries in queue order: the lowest number first, then those with none; the issue number
// settles two that share one until the controller does.
function byNumber(a, b) {
  if (numbered(a) !== numbered(b)) return numbered(a) ? -1 : 1;
  return (numbered(a) ? a.order - b.order : 0) || a.issue - b.issue;
}

// What is wrong with the numbers of the open tasks (catalogue entries, or { issue, order: NO_NUMBER } for one
// the catalogue does not hold yet): { missing: [issue], shared: [{ number, issues }] }, or null when every one
// has its own. The sweep, the once-a-day check, the takeover and the command all decide with this.
function numberProblems(open) {
  const at = new Map();
  for (const outcome of open.filter(numbered)) at.set(outcome.order, [...(at.get(outcome.order) || []), outcome.issue]);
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
const setCommand = args => require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand(`${args} --controller --session <id>`);

// The finding in words: every task, and the command that settles it. The same text in the sweep's finding, the
// once-a-day check and the takeover, which names its own session in the command (`command`).
function dueText(problems, command = setCommand) {
  return `${problemText(problems)}. Controller: give each its own number now, 1 first, with ${command(setArgs(problems))} (--shift moves the tasks in the way); work is taken by it, and a task with none is never picked`;
}

// Whether stored problems read (validateAttention).
function problemsValid(value) {
  const issues = list => Array.isArray(list) && new Set(list).size === list.length && list.every(issue => Number.isSafeInteger(issue) && issue > 0);
  return Boolean(value) && typeof value === 'object' && Object.keys(value).sort().join(',') === 'missing,shared' && issues(value.missing) && Array.isArray(value.shared)
    && value.shared.every(entry => Boolean(entry) && typeof entry === 'object' && Object.keys(entry).sort().join(',') === 'issues,number' && Number.isSafeInteger(entry.number) && entry.number > NO_NUMBER && issues(entry.issues) && entry.issues.length > 1)
    && value.missing.length + value.shared.length > 0;
}

// The tasks to start now, at most `limit`, from `picks` ({ issue, ... }, lowest queue number first). A task
// that holds its own lane (`held`) goes on in it; any other needs one of the `lanesFree` (Infinity with no
// lane cap), and is passed over when there is none.
function startPicks(picks, { held = [], lanesFree = Infinity, limit = Infinity } = {}) {
  const own = new Set(held);
  const chosen = [];
  let free = lanesFree;
  for (const pick of picks) {
    if (chosen.length >= limit) break;
    if (!own.has(pick.issue) && free <= 0) continue;
    if (!own.has(pick.issue)) free -= 1;
    chosen.push(pick);
  }
  return chosen;
}

// The command's `--set` value as [[issue, number], ...], or the reason it does not read. Each task once,
// each number once.
function readPairs(text) {
  const pairs = String(text ?? '').split(',').map(part => /^\s*#?([1-9][0-9]{0,8})\s*=\s*([1-9][0-9]{0,5})\s*$/.exec(part)?.slice(1).map(Number) || null);
  if (pairs.includes(null)) return { error: 'each entry is <task>=<number>, both whole numbers of 1 or more, comma-separated (1467=1,1546=2)' };
  if (new Set(pairs.map(([issue]) => issue)).size !== pairs.length) return { error: 'a task is named twice' };
  if (new Set(pairs.map(([, number]) => number)).size !== pairs.length) return { error: 'a number is given to two tasks' };
  return { pairs };
}

// The catalogue with `pairs` given: { outcomes, changed: [{ issue, from, to }] } or { refused }. `open` is the
// set of open tasks, read live. No open task is left sharing a number with a named one: it is refused, or
// with `shift` each task in the way moves to the next number free, keeping the order among them. A closed
// task holding a number that is given again loses it.
function setNumbers(outcomes, pairs, { open, shift = false }) {
  const known = new Set(outcomes.map(outcome => outcome.issue));
  const unknown = pairs.map(([issue]) => issue).filter(issue => !known.has(issue));
  if (unknown.length) return { refused: `${refs(unknown)} ${unknown.length === 1 ? 'is' : 'are'} not in the outcome catalogue yet: run refresh first, which adds every open task of the programme` };
  const closed = pairs.map(([issue]) => issue).filter(issue => !open.has(issue));
  if (closed.length) return { refused: `${refs(closed)} ${closed.length === 1 ? 'is' : 'are'} not open, and only an open task has a queue number` };
  const next = new Map(pairs);
  const rest = outcomes.filter(outcome => open.has(outcome.issue) && !next.has(outcome.issue) && numbered(outcome)).sort(byNumber);
  const taken = new Set(next.values());
  if (shift) {
    for (const outcome of rest) {
      let number = outcome.order;
      while (taken.has(number)) number += 1;
      taken.add(number);
      if (number !== outcome.order) next.set(outcome.issue, number);
    }
  } else {
    const clash = rest.filter(outcome => taken.has(outcome.order));
    if (clash.length) return { refused: `${clash.map(outcome => `#${outcome.issue} already has ${outcome.order}`).join(', ')}: two open tasks never share a number. Give ${clash.length === 1 ? 'it' : 'them'} another in the same command, or add --shift to move each task in the way to the next number free` };
  }
  const given = new Set(next.values());
  const changed = [];
  const set = outcomes.map(outcome => {
    const to = next.has(outcome.issue) ? next.get(outcome.issue) : !open.has(outcome.issue) && given.has(outcome.order) ? NO_NUMBER : outcome.order;
    if (to === outcome.order) return outcome;
    changed.push({ issue: outcome.issue, from: outcome.order, to });
    return { ...outcome, order: to };
  });
  return { outcomes: set, changed };
}

// The parent document with `pairs` given and, for every task whose number is set by it, when and why.
function giveNumbers(doc, pairs, { open, shift, why, at }) {
  const result = setNumbers(doc.outcomes, pairs, { open, shift });
  if (result.refused) return result;
  const records = { ...(doc.private?.queue_numbers || {}) };
  for (const { issue, to } of result.changed) { if (to === NO_NUMBER) delete records[issue]; else records[issue] = { at, why }; }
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
const stale = doc => outcome => RETIRED_FIELDS.some(key => Object.hasOwn(outcome, key)) || (outcome.order !== NO_NUMBER && !givenByHand(doc, outcome));
const needsClearing = doc => (doc.outcomes || []).some(stale(doc));
function clearAutomatic(doc) {
  return { ...doc, outcomes: doc.outcomes.map(outcome => {
    const kept = Object.fromEntries(Object.entries(outcome).filter(([key]) => !RETIRED_FIELDS.includes(key)));
    return { ...kept, order: givenByHand(doc, outcome) ? outcome.order : NO_NUMBER };
  }) };
}

// The whole catalogue as a patch may set it: every entry keeps its number (a new one has none), and no
// retired field comes back. Returns { outcomes } or { refused }.
function keepNumbers(previous, outcomes) {
  const had = new Map((previous || []).map(outcome => [outcome.issue, outcome]));
  const numberOf = outcome => had.get(outcome?.issue)?.order ?? NO_NUMBER;
  const moved = outcomes.filter(outcome => outcome?.order !== undefined && outcome.order !== numberOf(outcome));
  if (moved.length) return { refused: `${refs(moved.map(outcome => outcome.issue))}: a queue number (order) is set only with the number command` };
  const old = outcomes.filter(outcome => RETIRED_FIELDS.some(key => outcome?.[key] !== undefined && had.get(outcome.issue)?.[key] === undefined));
  if (old.length) return { refused: `${refs(old.map(outcome => outcome.issue))}: ${RETIRED_FIELDS.join(', ')} are gone; the queue number is the only order (the number command)` };
  return { outcomes: outcomes.map(outcome => (outcome && typeof outcome === 'object' ? { ...outcome, order: numberOf(outcome) } : outcome)) };
}

// The numbers against the LIVE task list: the repository's open issues under the parent, read now in one
// request per hundred open issues, never the stored finding a sweep may have missed.
class QueueNumberReader {
  // `binding` names the programme's parent and every registered one; the open issues and their parent chains are
  // read as the inventory reads them (programme-state.cjs ProgrammeInventory).
  constructor({ transport, repository, binding }) {
    const { ProgrammeInventory, registeredParents } = require('./programme-state.cjs');
    this.inventory = new ProgrammeInventory({ transport, repository, parents: registeredParents(binding) });
    this.parent = binding.parent_issue;
  }

  // The issue numbers of the programme's open tasks: every open issue whose chain of parents reaches the
  // programme's parent, and a catalogued one that hangs under no parent.
  openTasks(outcomes) {
    const issues = this.inventory.openIssues();
    const known = new Map(issues);
    const catalogued = new Set(outcomes.map(outcome => outcome.issue));
    return new Set([...issues.values()].filter(issue => !this.inventory.parents.has(issue.number)
      && (issue.parent === null ? catalogued.has(issue.number) : this.inventory.registeredRoot(issue.number, known) === this.parent)).map(issue => issue.number));
  }

  // { open, problems }: the open tasks, and their problems against the stored parent document.
  read(doc) {
    const open = this.openTasks(doc.outcomes);
    return { open, problems: openProblems(doc, open) };
  }
}

module.exports = Object.freeze({ NO_NUMBER, RETIRED_FIELDS, WHY_LIMIT, QueueNumberReader, byNumber, clearAutomatic, dueText, setCommand, giveNumbers, keepNumbers, needsClearing, numberProblems, numbered, openProblems, problemText, problemsValid, readPairs, recordProblems, startPicks });
