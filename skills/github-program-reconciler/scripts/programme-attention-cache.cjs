'use strict';

// This computer's copy of what the Claude Code turn-end owed check (repo/scripts/toolkit-owed-check-hook.cjs)
// lists, so it needs no git, gh or network call. It lives in Toolkit's own user-state, never the
// repository, and holds no free text except an acknowledged finding's owner step:
// - a repository's open net findings: each one's ID, code, task, kind, state and times, and for one
//   acknowledged with `ack --owner`, the owner's step (`owner_next`, at most 200 characters). `programme.cjs
//   refresh` and `programme.cjs attention` write it after reading the parent document.
// - its owner steps (programme-owner-steps.cjs): issue, kind, PR, head and the Toolkit version a test
//   needs, with when the whole list was read (`owner_steps_as_of`). `attention` and refresh write the
//   whole list; an accepted controller write on a task replaces that task's entries. A list that could
//   not be read is `owner_steps: null` with a reason code, never an empty list. The key is optional, so
//   an older Toolkit reading or rewriting the cache ignores or drops it, and the check says so.
// - its owed agent UATs not started (`agent_uats`: issue, head and PR, as programme-state.cjs
//   agentUatUnstarted decides), written like the owner steps, so a landing whose agent UAT is not recorded
//   STARTED stops the controller's turn at once. The key is optional like `owner_steps`.
// - its open pull requests' builders (`builders`: issue, pull request and the builder's host session as a
//   hash only), so the turn-end check can tell a FAIL or a PASS with Lows or open Mediums whose builder
//   sits idle (FIX_DUE).
//   Written and read like `agent_uats`.
// - its open tasks that wait only on tasks closing or pull requests merging (`waits`: issue and each
//   prerequisite's kind and number, as programme-state.cjs prerequisiteWaits decides), so the turn-end check
//   reads those prerequisites live in one bounded request and names a task whose prerequisites cleared
//   before the next sweep does. Written and read like `builders`.
// - the tasks a pass freed lately (`freed`: issue, time and the texts that went, programme-freed-tasks.cjs freedTasks), which the turn-end
//   check tells once per chat: it reads no task document itself. Optional: an older cache holds none.
// - who holds the parent document as that read found it (`parent_holder`): 'setup' (setup's reserved
//   holder, so no controller has taken over yet), 'controller' or 'unheld', never a session name. The
//   session start says "No controller yet" only from a fresh cache that reads 'setup'.
// - the ready pull requests held on purpose (`held_landings`): each LAND_DUE or TRAIN_BOARD_DUE the
//   controller disposed with its reason, as the PR number and the head it was disposed at, so the
//   turn-end live landing read lists it no more at that head. Optional: an older cache holds none.
// - the lanes the programme's tasks use (`lanes`: { work, picks }), for the free-lane half of the
//   turn-end check (INT-TK421-1526): the facts that say how many lanes are in use (programme-lane-cycles.cjs LaneCount), never
//   the number, as each write and each landing step changes it for the others too, and the next tasks to
//   start, in the pick order (freeLanePick), each as its task
//   number, its open pull request's number or null and its place in that order (`group`), and the open tasks whose next step is a controller
//   chore (`chores`: the first few by issue, each with its chore kind, and how many in all), and the open tasks their lanes
//   hold (`held`: issue numbers, lowest first, programme-state.cjs heldTasks: started, with rows
//   left and no prerequisite, for the kept-through-compaction block), and the builds at work (`builds`: each task number
//   and the pull request number its document tracks or null, programme-state.cjs buildTasks; optional, an older cache
//   holds none) and the tasks another open task blocks with nobody at work on them (`blocked`, programme-state.cjs
//   blockedTasks; optional as `builds` is), for the turn-end free lane check, and the chats with live work (`working`: each task number, its queue number or null,
//   the host session as a hash only, and the slice whose interrupt frees a lane (`frees`, false for none, null when an older writer left it
//   out), gate-chat-close.cjs workingChats), so the turn-end check asks for no close or archive
//   of a chat that went on under a newer assignment; unknown reads as null, never none. With when they were read (`lanes_as_of`). Written with the owner steps; a list that could not be read
//   is `lanes: null` with a reason code. Optional like `owner_steps`.
// - the gate sessions `programme.cjs gate-session` recorded from this computer, one file per
//   assignment: the host sessions by hash and whether the close is recorded. Only an accepted result
//   is written, so a refused command leaves nothing.
// - the live takeover's open steps (programme-takeover-steps.cjs takeoverOf), in a file of its own beside the cache
//   (writeTakeover): the epoch, the time, the holder as a hash only, whether a list is kept and the open step ids. The claim
//   and each mark write it, and every whole write of the cache too. In the cache it would have to renew or invent
//   `as_of`, which holds back the refresh that reads the other lists.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CACHE_SCHEMA = 'toolkit.programme-attention-cache.v2';
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// A cache older than this is refreshed in the background by the turn-end check.
const STALE_MS = 60 * 60 * 1000;
// At most this many open net findings are kept.
const NET_LIMIT = 200;
// At most this many held landings are kept; a longer list is refused whole.
const HELD_LIMIT = 200;
// At most this many owner steps are kept (one per task); a longer list is refused whole.
const OWNER_STEP_LIMIT = 200;
// At most this many owed agent UATs are kept (one per task); a longer list is refused whole.
const AGENT_UAT_LIMIT = 200;
// At most this many builder entries are kept (one per task with an open pull request).
const BUILDER_LIMIT = 200;
// The open pull requests the tasks know, kept as bare numbers: more than that and the lanes are said as unread.
const PRS_LIMIT = 2000;
// At most this many next tasks are kept, and a longer list is refused whole: one per lane of the highest lane cap a
// computer can set, as no turn end has more free lanes to fill (programme-takeover-work.cjs lanePicks, which stops there).
// Its own number, as every host's hooks load this file and none loads toolkit-controller-settings.cjs for it (a test holds
// it equal to that file's MAX_LANES).
const LANE_PICKS = 9;
const { NEW_WORK, PICK_ORDER } = require('./programme-queue-numbers.cjs');
// The controller's chores the lanes part holds at most (programme-state.cjs laneChores, given this limit), and
// their kinds (programme-state.cjs CONTROLLER_CHORES; a test holds the two lists equal).
const CHORES_LIMIT = 8;
// The most held tasks the lanes part keeps; a longer list is malformed (more than any live lane setting).
const LANES_HELD_LIMIT = 50;
// A slice's name (programme-jobs.cjs), the task's own job's included.
const SLICE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CHORE_KINDS = Object.freeze(['merge', 'returned', 'quiet', 'note', 'rows', 'findings', 'close']);
// At most this many waiting tasks are kept, each with at most WAIT_ON_LIMIT prerequisites.
const WAIT_LIMIT = 200;
const WAIT_ON_LIMIT = 20;

function cacheDir(deps = {}) {
  return deps.attentionDir || path.join(deps.home || os.homedir(), '.ai-agent-toolkit', 'user-state', 'programme-attention');
}

function cacheFile(repository, deps = {}) {
  if (!REPO.test(String(repository || ''))) return null;
  const [owner, name] = String(repository).toLowerCase().split('/');
  return path.join(cacheDir(deps), `${owner}--${name}.json`);
}

// The open net findings, when every entry is well formed, else null.
const ISO = value => typeof value === 'string' && !Number.isNaN(Date.parse(value));
function netOf(value) {
  if (!Array.isArray(value) || value.length > NET_LIMIT) return null;
  const out = [];
  for (const entry of value) {
    if (!entry || !/^[0-9a-f]{12}$/.test(String(entry.id)) || !/^[A-Z][A-Z_]{0,39}$/.test(String(entry.code))) return null;
    if (!(entry.issue === null || (Number.isInteger(entry.issue) && entry.issue > 0))) return null;
    if (!(entry.kind === null || /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/.test(String(entry.kind)))) return null;
    if (!['new', 'acknowledged'].includes(entry.state) || !ISO(entry.changed_at) || !(entry.due === null || ISO(entry.due))) return null;
    // An ack whose next step is the owner's carries that step (optional; a reader before it drops it).
    const ownerNext = entry.state === 'acknowledged' && typeof entry.owner_next === 'string' && entry.owner_next.length > 0 && entry.owner_next.length <= 200 ? { owner_next: entry.owner_next } : {};
    out.push({ id: entry.id, code: entry.code, issue: entry.issue, kind: entry.kind, state: entry.state, changed_at: entry.changed_at, due: entry.due, ...ownerNext });
  }
  return out;
}

// The owner steps, when the list and every entry in it are well formed, else null: the whole list is
// refused, never a part of it (a short list would read as fewer steps). Only the known fields are kept.
const OWNER_KINDS = Object.freeze(['decision', 'uat', 'close_ok']);
const SEMVER_TEXT = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const REASON = /^[A-Z][A-Z0-9_]{0,39}$/;
const HOLDERS = Object.freeze(['setup', 'controller', 'unheld']);
const positive = value => Number.isSafeInteger(value) && value > 0;
function ownerStepsOf(value) {
  if (!Array.isArray(value) || value.length > OWNER_STEP_LIMIT) return null;
  const out = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !positive(entry.issue) || !OWNER_KINDS.includes(entry.kind)) return null;
    if (!(entry.pr === null || positive(entry.pr)) || !(entry.at_head === null || (typeof entry.at_head === 'string' && /^[0-9a-f]{40}$/.test(entry.at_head)))) return null;
    const version = typeof entry.needs === 'string' && (entry.needs === 'unknown' || SEMVER_TEXT.test(entry.needs));
    if (!(entry.needs === null || (entry.kind === 'uat' && version))) return null;
    // A held merge: `merge: true` on a decision only. An older reader drops it and shows a plain decision.
    if (entry.merge !== undefined && !(entry.merge === true && entry.kind === 'decision')) return null;
    out.push({ issue: entry.issue, kind: entry.kind, ...(entry.merge ? { merge: true } : {}), pr: entry.pr, at_head: entry.at_head, needs: entry.needs });
  }
  return out;
}

// The held landings, when the list and every entry are well formed ({ pr, head }), else null.
function heldLandingsOf(value) {
  if (!Array.isArray(value) || value.length > HELD_LIMIT) return null;
  const out = [];
  for (const entry of value) {
    if (!entry || !positive(entry.pr) || !/^[0-9a-f]{40}$/.test(String(entry.head))) return null;
    out.push({ pr: entry.pr, head: entry.head });
  }
  return out;
}

// The owner-steps part of a cache file as read: { owner_steps, owner_steps_unknown, owner_steps_as_of }.
// owner_steps is the list, or null with owner_steps_unknown saying why: NOT_RECORDED (an older Toolkit
// wrote the cache), MALFORMED, or the writer's own reason.
function ownerStepsPart(value) {
  if (!Object.hasOwn(value, 'owner_steps')) return { owner_steps: null, owner_steps_unknown: 'NOT_RECORDED', owner_steps_as_of: null };
  const asOf = ISO(value.owner_steps_as_of) ? value.owner_steps_as_of : null;
  if (value.owner_steps === null) return { owner_steps: null, owner_steps_unknown: REASON.test(String(value.owner_steps_unknown)) ? value.owner_steps_unknown : 'MALFORMED', owner_steps_as_of: asOf };
  const steps = ownerStepsOf(value.owner_steps);
  return steps && asOf ? { owner_steps: steps, owner_steps_unknown: null, owner_steps_as_of: asOf } : { owner_steps: null, owner_steps_unknown: 'MALFORMED', owner_steps_as_of: null };
}

// The agent UATs owed and not started (programme-state.cjs agentUatUnstarted), one per task:
// { issue, at_head, pr }, when the list and every entry are well formed, else null (refused whole).
const SHA40 = /^[0-9a-f]{40}$/;
function agentUatsOf(value) {
  if (!Array.isArray(value) || value.length > AGENT_UAT_LIMIT) return null;
  const out = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !positive(entry.issue) || !SHA40.test(String(entry.at_head)) || !(entry.pr === null || positive(entry.pr))) return null;
    if (out.some(other => other.issue === entry.issue)) return null;
    out.push({ issue: entry.issue, at_head: entry.at_head, pr: entry.pr });
  }
  return out;
}

// The builders programme-state.cjs prBuilders lists, as the cache keeps them: each session as its hash only.
const hashBuilders = list => list.map(({ session, ...entry }) => ({ ...entry, builder: gateSessionHash(session) }));

// The builders of the open pull requests, { issue, pr, builder, at } with `builder` a session hash
// (gateSessionHash), `at` when its assignment was issued and `made: true` where the task's records say its builder made
// the pull request, one per pull request, when the list and every
// entry are well formed, else null.
function buildersOf(value) {
  if (!Array.isArray(value) || value.length > BUILDER_LIMIT) return null;
  const out = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !positive(entry.issue) || !positive(entry.pr) || !/^[0-9a-f]{32}$/.test(String(entry.builder)) || !ISO(entry.at) || ![undefined, true].includes(entry.made)) return null;
    if (out.some(other => other.pr === entry.pr)) return null;
    out.push({ issue: entry.issue, pr: entry.pr, builder: entry.builder, at: entry.at, ...(entry.made ? { made: true } : {}) });
  }
  return out;
}

// The tasks that wait only on tasks closing or pull requests merging, { issue, on: [{ kind, number }] }
// with `kind` 'task' or 'pr', one per task, when the list and every entry are well formed, else null.
const WAIT_KINDS = Object.freeze(['task', 'pr']);
function waitsOf(value) {
  if (!Array.isArray(value) || value.length > WAIT_LIMIT) return null;
  const out = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !positive(entry.issue) || out.some(other => other.issue === entry.issue)) return null;
    if (!Array.isArray(entry.on) || !entry.on.length || entry.on.length > WAIT_ON_LIMIT) return null;
    const on = [];
    for (const wait of entry.on) {
      if (!wait || !WAIT_KINDS.includes(wait.kind) || !positive(wait.number) || on.some(other => other.kind === wait.kind && other.number === wait.number)) return null;
      on.push({ kind: wait.kind, number: wait.number });
    }
    out.push({ issue: entry.issue, on });
  }
  return out;
}

// The tasks whose agent UAT a controller write on this computer decided after the whole list was read:
// [{ issue, at }], one per task, else null.
function decidedOf(value) {
  if (!Array.isArray(value) || value.length > AGENT_UAT_LIMIT) return null;
  const out = [];
  for (const entry of value) {
    if (!entry || !positive(entry.issue) || !ISO(entry.at) || out.some(other => other.issue === entry.issue)) return null;
    out.push({ issue: entry.issue, at: entry.at });
  }
  return out;
}

// A pick's landing as { landing }, or null for none and for one that does not read: the pick then names its own pull request alone.
function landingOf({ landing }) {
  const listed = (list, whole) => Array.isArray(list) && list.every(entry => positive(entry?.issue) && positive(entry.pr) && whole(entry));
  if (!listed(landing?.prs, ({ why }) => why === undefined || typeof why === 'string') || !landing.prs.length || !listed(landing.apart, ({ why }) => typeof why === 'string')) return null;
  return { landing: { prs: landing.prs.map(({ issue, pr, why }) => ({ issue, pr, ...(why ? { why } : {}) })), apart: landing.apart.map(({ issue, pr, why }) => ({ issue, pr, why })) } };
}

// What THE COUNT asks of each unfinished task (programme-lane-cycles.cjs LaneCount): a well-formed entry of it, each a task once.
const MOVES = [null, 'checks', 'unread'], prsOf = list => Array.isArray(list) && list.length <= PRS_LIMIT && list.every(positive), saidOf = list => Array.isArray(list) && list.length <= PRS_LIMIT && list.every(said => positive(said) || SHA40.test(said));
const isWork = entry => positive(entry?.issue) && saidOf(entry.named) && [undefined, 'waits', 'prs'].includes(entry.held) && [entry.jobs, entry.pulls].every(list => Array.isArray(list) && list.length <= PRS_LIMIT)
  && entry.jobs.every(job => (job?.assignment === null || typeof job?.assignment === 'string') && saidOf(job.on) && prsOf(job.may))
  && entry.pulls.every(pull => positive(pull?.pr) && saidOf(pull.heads) && MOVES.includes(pull.moves) && [pull.work, pull.known, pull.landing].every(said => typeof said === 'boolean') && (pull.train === null || (positive(pull.train?.pr) && MOVES.includes(pull.train.moves))));
// `work` with task `issue`'s entry as an accepted write left it (`own`: none once it is finished), or null where the facts do not say how many lanes that leaves: its own are not
// known or hang on what its blockers are at; it began or ended while another task waits; or a pull request that it and another task have hangs on whose it is (`held`).
function withWork(work, issue, own) {
  if (!work || !own) return null;
  const was = work.find(entry => entry.issue === issue), [now] = own, rest = work.filter(entry => entry.issue !== issue), waits = entry => entry?.held === 'waits';
  const has = (entry, number) => Boolean(entry) && entry.pulls.some(({ pr, work: its }) => pr === number && its), hangsOn = (entry, others) => Boolean(entry?.held) && entry.pulls.some(({ pr }) => others.some(other => has(other, pr)));
  if (waits(now) || hangsOn(now, rest) || rest.some(entry => (waits(entry) && !was !== !now) || hangsOn(entry, [was, now]))) return null;
  return [...rest, ...own].sort((a, b) => a.issue - b.issue);
}

// What the lanes in use are counted from, the next tasks for a free lane, the controller's chores, the held tasks and the builds: { work,
// picks: [{ issue, pr, group, landing, more, owed }] (`more`, a lane for another slice, and `owed` only where true, `group` only for one that goes before new work, `landing` { prs, apart } for a landing, programme-queue-numbers.cjs; a task once, or once for each landing of its own), chores: { items: [{ issue, kind }], count }, held: [issue] or null, builds: [{ issue, pr, since, fix, others }] or null (`others`, the pull requests other builders made, left out for none),
// blocked: [{ issue, pr, on: [issue] }] or null, working: [{ issue, session, queue, frees }] or null, work: [{ issue, named, jobs, pulls, held }] or null (programme-lane-limit.cjs kept), prs: the open pull requests a task
// knows, or null, patched: [{ issue, at }] (the tasks whose lanes an accepted write set since the documents were read) }, when well formed, else null. A cache an older Toolkit wrote has no `held`, `builds`, `blocked`, `work`, `prs` or
// `working`, or no `queue` or `frees` on a working chat; that and null read as null (unknown, never none).
function lanesOf(value) {
  const listed = key => (Object.hasOwn(value, key) && value[key] !== null ? value[key] : null);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const [work, prs, patched] = [listed('work'), listed('prs'), listed('patched') ?? []], list = (entries, good, limit = BUILDER_LIMIT) => Array.isArray(entries) && entries.length <= limit && entries.every(good);
  if ((work && !(list(work, isWork, PRS_LIMIT) && new Set(work.map(({ issue }) => issue)).size === work.length)) || (prs && !list(prs, positive, PRS_LIMIT)) || !list(patched, entry => positive(entry?.issue) && ISO(entry.at))) return null;
  if (!Array.isArray(value.picks) || value.picks.length > LANE_PICKS) return null;
  const picks = [];
  for (const entry of value.picks) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !positive(entry.issue) || !(entry.pr === null || positive(entry.pr)) || picks.some(other => other.issue === entry.issue && !(other.landing && entry.landing && other.pr !== entry.pr))) return null;
    picks.push({ issue: entry.issue, pr: entry.pr, ...(PICK_ORDER.slice(0, NEW_WORK)[entry.group] ? { group: entry.group } : {}), ...(landingOf(entry) ?? {}), ...(entry.more === true ? { more: true } : {}), ...(entry.owed === true ? { owed: true } : {}) });
  }
  const chores = value.chores;
  if (!chores || typeof chores !== 'object' || Array.isArray(chores) || !Array.isArray(chores.items) || chores.items.length > CHORES_LIMIT
    || !Number.isSafeInteger(chores.count) || chores.count < chores.items.length) return null;
  const items = [];
  for (const entry of chores.items) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !positive(entry.issue) || !CHORE_KINDS.includes(entry.kind) || items.some(other => other.issue === entry.issue)) return null;
    items.push({ issue: entry.issue, kind: entry.kind });
  }
  // A list of task numbers, lowest first: undefined when malformed, null when not known.
  const tasks = key => {
    const list = Object.hasOwn(value, key) ? value[key] : null;
    if (list === null) return null;
    return Array.isArray(list) && list.length <= LANES_HELD_LIMIT && list.every((issue, index) => positive(issue) && (index === 0 || issue > list[index - 1])) ? [...list] : undefined;
  };
  const held = tasks('held');
  if (held === undefined) return null;
  let builds = null;
  if (Object.hasOwn(value, 'builds') && value.builds !== null) {
    if (!Array.isArray(value.builds) || value.builds.length > BUILDER_LIMIT) return null;
    builds = [];
    for (const entry of value.builds) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !positive(entry.issue) || !(entry.pr === null || positive(entry.pr))) return null;
      builds.push({ issue: entry.issue, pr: entry.pr });
    }
  }
  let blocked = null;
  if (Object.hasOwn(value, 'blocked') && value.blocked !== null) {
    if (!Array.isArray(value.blocked) || value.blocked.length > BUILDER_LIMIT) return null;
    blocked = [];
    for (const entry of value.blocked) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !positive(entry.issue) || !(entry.pr === null || positive(entry.pr)) || blocked.some(other => other.issue === entry.issue)
        || !Array.isArray(entry.on) || !entry.on.length || entry.on.length > LANES_HELD_LIMIT || !entry.on.every(positive)) return null;
      blocked.push({ issue: entry.issue, pr: entry.pr, on: [...entry.on] });
    }
  }
  let working = null;
  if (Object.hasOwn(value, 'working') && value.working !== null) {
    if (!Array.isArray(value.working) || value.working.length > BUILDER_LIMIT) return null;
    working = [];
    for (const entry of value.working) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !positive(entry.issue) || !/^[0-9a-f]{32}$/.test(String(entry.session)) || !(entry.queue === undefined || entry.queue === null || entry.queue === 0 || positive(entry.queue))
        || !([undefined, null, false].includes(entry.frees) || (typeof entry.frees === 'string' && SLICE.test(entry.frees)))
        || working.some(other => other.issue === entry.issue && other.session === entry.session)) return null;
      working.push({ issue: entry.issue, session: entry.session, queue: entry.queue ?? null, frees: entry.frees ?? null });
    }
  }
  return { work, picks, chores: { items, count: chores.count }, held, builds, blocked, working, prs: prs && [...prs], patched: patched.map(({ issue, at }) => ({ issue, at })) };
}

// The lanes part of a cache file as read: { lanes, lanes_unknown, lanes_as_of }, as ownerStepsPart.
function lanesPart(value) {
  if (!Object.hasOwn(value, 'lanes')) return { lanes: null, lanes_unknown: 'NOT_RECORDED', lanes_as_of: null };
  const asOf = ISO(value.lanes_as_of) ? value.lanes_as_of : null;
  if (value.lanes === null) return { lanes: null, lanes_unknown: REASON.test(String(value.lanes_unknown)) ? value.lanes_unknown : 'MALFORMED', lanes_as_of: asOf };
  const lanes = lanesOf(value.lanes);
  return lanes && asOf ? { lanes, lanes_unknown: null, lanes_as_of: asOf } : { lanes: null, lanes_unknown: 'MALFORMED', lanes_as_of: null };
}

// The picks with the landings of task `issue` as it wants them (`lands`), at most LANE_PICKS.
const relanded = (picks, issue, lands) => require('./programme-queue-numbers.cjs').picksLanding(picks, issue, lands, require('./landing-route.cjs').TRAIN_CAP).slice(0, LANE_PICKS);

// A whole read's `lanes`, its documents read at `asOf`, with what the cache (`before`) holds of each task an accepted write changed since: its
// lanes, builds, chats and landings, and its own pick where a gate was started. The failure it prevents: a pass that began before a start was saved
// after it, and the turn end called that start's lane free and named its task again.
function withPatched(lanes, before, asOf) {
  const patched = (before?.patched ?? []).filter(({ at }) => Date.parse(at) >= Date.parse(asOf)), late = new Set(patched.map(({ issue }) => issue));
  const own = key => (lanes[key] && before?.[key] ? [...lanes[key].filter(({ issue }) => !late.has(issue)), ...before[key].filter(({ issue }) => late.has(issue))].sort((a, b) => a.issue - b.issue) : lanes[key]);
  const work = [...late].reduce((all, issue) => withWork(all, issue, before.work && before.work.filter(entry => entry.issue === issue)), lanes.work);
  const started = new Set((before?.work ?? []).filter(({ issue, jobs }) => late.has(issue) && jobs.some(({ assignment }) => assignment)).map(({ issue }) => issue));
  const landed = (before?.picks ?? []).flatMap(({ landing }) => landing?.prs.map(entry => ({ ...entry, alone: landing.prs.length === 1 })) ?? []);
  const picks = [...late].reduce((all, issue) => relanded(all, issue, landed.filter(entry => entry.issue === issue)), lanes.picks).flatMap(pick => (pick.landing || !started.has(pick.issue) ? [pick] : before.picks.filter(({ issue, landing }) => !landing && issue === pick.issue)));
  return late.size ? { ...lanes, picks, work, builds: own('builds'), working: own('working'), patched } : lanes;
}

// The lanes keys to write, as ownerStepsKeys does for owner steps.
function lanesKeys(lanes, lanesUnknown, before, asOf) {
  if (lanes === undefined) {
    if (!before || before.lanes_unknown === 'NOT_RECORDED') return {};
    return { lanes: before.lanes, lanes_unknown: before.lanes_unknown, lanes_as_of: before.lanes_as_of };
  }
  const read = lanes === null ? null : lanesOf(lanes), kept = read && lanesOf(withPatched(read, before?.lanes, asOf));
  if (kept) return { lanes: kept, lanes_unknown: null, lanes_as_of: asOf };
  return { lanes: null, lanes_unknown: lanes === null && REASON.test(String(lanesUnknown)) ? lanesUnknown : 'MALFORMED', lanes_as_of: asOf };
}

// The builders part of a cache file as read: { builders, builders_unknown }, as agentUatsPart.
function buildersPart(value) {
  if (!Object.hasOwn(value, 'builders')) return { builders: null, builders_unknown: 'NOT_RECORDED' };
  if (value.builders === null) return { builders: null, builders_unknown: REASON.test(String(value.builders_unknown)) ? value.builders_unknown : 'MALFORMED' };
  const list = buildersOf(value.builders);
  if (list) return { builders: list, builders_unknown: null };
  // Entries with no time are an older Toolkit's, which the next refresh replaces; nothing is damaged.
  const older = Array.isArray(value.builders) && value.builders.some(entry => entry && typeof entry === 'object' && entry.at === undefined);
  return { builders: null, builders_unknown: older ? 'NOT_RECORDED' : 'MALFORMED' };
}

// The checks of the rows that wait on somebody's word (programme-row-checks.cjs rowWaits), by task, null when an older
// Toolkit wrote the cache or they do not read.
const rowWaitsPart = value => ({ row_waits: require('./programme-row-checks.cjs').rowWaitsValid(value.row_waits) ? value.row_waits : null });

// The tasks a pass freed lately (programme-freed-tasks.cjs freedTasks): [{ issue, at, took }], without an entry that does not
// read; none when an older Toolkit wrote the cache.
const freedOf = value => (Array.isArray(value) ? value : []).filter(entry => positive(entry?.issue) && ISO(entry.at) && Array.isArray(entry.took) && entry.took.every(text => typeof text === 'string'))
  .map(({ issue, at, took }) => ({ issue, at, took }));

// The waits part of a cache file as read: { waits, waits_unknown }, as buildersPart.
function waitsPart(value) {
  if (!Object.hasOwn(value, 'waits')) return { waits: null, waits_unknown: 'NOT_RECORDED' };
  if (value.waits === null) return { waits: null, waits_unknown: REASON.test(String(value.waits_unknown)) ? value.waits_unknown : 'MALFORMED' };
  const list = waitsOf(value.waits);
  return list ? { waits: list, waits_unknown: null } : { waits: null, waits_unknown: 'MALFORMED' };
}

// The agent-UAT part of a cache file as read: { agent_uats, agent_uats_unknown, agent_uats_as_of,
// agent_uats_decided }, the list or null with why: NOT_RECORDED (an older Toolkit wrote the cache),
// MALFORMED, or the writer's own reason. `agent_uats_as_of` is when the whole list was read and
// `agent_uats_decided` when a controller write here last decided one task's entry (null and [] when not
// recorded), so the turn end knows which sweep findings the list is newer than (agentUatDecidedAt).
function agentUatsPart(value) {
  const times = { agent_uats_as_of: ISO(value.agent_uats_as_of) ? value.agent_uats_as_of : null, agent_uats_decided: decidedOf(value.agent_uats_decided) || [] };
  if (!Object.hasOwn(value, 'agent_uats')) return { agent_uats: null, agent_uats_unknown: 'NOT_RECORDED', ...times };
  if (value.agent_uats === null) return { agent_uats: null, agent_uats_unknown: REASON.test(String(value.agent_uats_unknown)) ? value.agent_uats_unknown : 'MALFORMED', ...times };
  const list = agentUatsOf(value.agent_uats);
  return list ? { agent_uats: list, agent_uats_unknown: null, ...times } : { agent_uats: null, agent_uats_unknown: 'MALFORMED', ...times };
}

// When the cache last decided a task's owed agent UAT, in ms: that task's controller write here, else
// the whole list's read; null when neither is recorded (a cache an older Toolkit wrote).
function agentUatDecidedAt(cache, issue) {
  const own = (cache?.agent_uats_decided || []).find(entry => entry.issue === issue);
  const at = own ? own.at : cache?.agent_uats_as_of;
  return ISO(at) ? Date.parse(at) : null;
}

// The cache, or null when there is none, it cannot be read or an earlier Toolkit wrote it.
function readCache(repository, deps = {}) {
  const file = cacheFile(repository, deps);
  if (!file) return null;
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!value || value.schema !== CACHE_SCHEMA || String(value.repository).toLowerCase() !== String(repository).toLowerCase() || !ISO(value.as_of)) return null;
    const net = netOf(value.net);
    // A missing or malformed held list holds nothing: the live read then lists every ready pull request.
    const held = Object.hasOwn(value, 'held_landings') ? heldLandingsOf(value.held_landings) || [] : [];
    return net ? { ...value, net, held_landings: held, ...ownerStepsPart(value), ...agentUatsPart(value), ...buildersPart(value), ...waitsPart(value), ...rowWaitsPart(value), freed: freedOf(value.freed), ...lanesPart(value), parent_holder: HOLDERS.includes(value.parent_holder) ? value.parent_holder : null } : null;
  } catch { return null; }
}

function writeAtomically(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}

// The owner-steps keys to write: a list (refused whole when malformed), null with a reason, or, when
// `ownerSteps` is undefined, what the cache already holds (ack and dispose change no owner step).
function ownerStepsKeys(ownerSteps, ownerStepsUnknown, before, asOf) {
  if (ownerSteps === undefined) {
    if (!before || before.owner_steps_unknown === 'NOT_RECORDED') return {};
    return { owner_steps: before.owner_steps, owner_steps_unknown: before.owner_steps_unknown, owner_steps_as_of: before.owner_steps_as_of };
  }
  const steps = ownerSteps === null ? null : ownerStepsOf(ownerSteps);
  if (steps) return { owner_steps: steps, owner_steps_unknown: null, owner_steps_as_of: asOf };
  return { owner_steps: null, owner_steps_unknown: ownerSteps === null && REASON.test(String(ownerStepsUnknown)) ? ownerStepsUnknown : 'MALFORMED', owner_steps_as_of: asOf };
}

// The agent-UAT keys to write, as ownerStepsKeys does for owner steps. Kept as it was (ack, dispose),
// the list keeps its own read times, so it never reads as newer than a finding the sweep raised since.
function agentUatsKeys(agentUats, agentUatsUnknown, before, asOf) {
  if (agentUats === undefined) {
    if (!before || before.agent_uats_unknown === 'NOT_RECORDED') return {};
    return { agent_uats: before.agent_uats, agent_uats_unknown: before.agent_uats_unknown, agent_uats_as_of: before.agent_uats_as_of, agent_uats_decided: before.agent_uats_decided };
  }
  const list = agentUats === null ? null : agentUatsOf(agentUats);
  if (list) return { agent_uats: list, agent_uats_unknown: null, agent_uats_as_of: asOf, agent_uats_decided: [] };
  return { agent_uats: null, agent_uats_unknown: agentUats === null && REASON.test(String(agentUatsUnknown)) ? agentUatsUnknown : 'MALFORMED', agent_uats_as_of: asOf, agent_uats_decided: [] };
}

// The builders keys to write, as agentUatsKeys does for the agent UATs.
function buildersKeys(builders, buildersUnknown, before) {
  if (builders === undefined) {
    if (!before || before.builders_unknown === 'NOT_RECORDED') return {};
    return { builders: before.builders, builders_unknown: before.builders_unknown };
  }
  const list = builders === null ? null : buildersOf(builders);
  if (list) return { builders: list, builders_unknown: null };
  return { builders: null, builders_unknown: builders === null && REASON.test(String(buildersUnknown)) ? buildersUnknown : 'MALFORMED' };
}

// The waits keys to write, as buildersKeys does for the builders.
function waitsKeys(waits, waitsUnknown, before) {
  if (waits === undefined) {
    if (!before || before.waits_unknown === 'NOT_RECORDED') return {};
    return { waits: before.waits, waits_unknown: before.waits_unknown };
  }
  const list = waits === null ? null : waitsOf(waits);
  if (list) return { waits: list, waits_unknown: null };
  return { waits: null, waits_unknown: waits === null && REASON.test(String(waitsUnknown)) ? waitsUnknown : 'MALFORMED' };
}

// Records what a run on this computer read: { complete, net, ownerSteps, ownerStepsUnknown, agentUats,
// agentUatsUnknown, builders, buildersUnknown, waits, waitsUnknown, lanes, lanesUnknown, lanesAsOf (when its documents were read, now unless given), holder, heldLandings, rowWaits, freed }. Never throws: a
// cache that cannot be written (or a malformed net list) only means the turn-end check says it could not check the findings.
function writeCache(repository, { complete, net, ownerSteps, ownerStepsUnknown = null, agentUats, agentUatsUnknown = null, builders, buildersUnknown = null, waits, waitsUnknown = null, lanes, lanesUnknown = null, lanesAsOf = null, holder = null, heldLandings = [], rowWaits, freed }, deps = {}) {
  const file = cacheFile(repository, deps);
  const kept = netOf(net);
  const held = heldLandingsOf(heldLandings);
  if (!file || !kept || !held) return false;
  try {
    const asOf = (deps.now || (() => new Date().toISOString()))();
    const before = readCache(repository, deps);
    const owner = ownerStepsKeys(ownerSteps, ownerStepsUnknown, ownerSteps === undefined ? before : null, asOf);
    const agent = agentUatsKeys(agentUats, agentUatsUnknown, agentUats === undefined ? before : null, asOf);
    const built = buildersKeys(builders, buildersUnknown, builders === undefined ? before : null);
    const waiting = waitsKeys(waits, waitsUnknown, waits === undefined ? before : null);
    const laneKeys = lanesKeys(lanes, lanesUnknown, before, lanesAsOf ?? asOf), told = freed ?? before?.freed;
    writeAtomically(file, { schema: CACHE_SCHEMA, repository: String(repository).toLowerCase(), as_of: asOf, complete: complete !== false, net: kept, held_landings: held, ...(rowWaits ? { row_waits: rowWaits } : {}), ...(told ? { freed: freedOf(told) } : {}), ...owner, ...agent, ...built, ...waiting, ...laneKeys, ...(HOLDERS.includes(holder) ? { parent_holder: holder } : {}) });
    return true;
  } catch { return false; }
}

// Replaces one task's builder entries after an accepted controller write on it, as patchAgentUats does. A
// pull request another task holds too keeps that task's entry while its builder made it, or is the newer where neither
// or both did (prBuilders' rule).
function patchBuilders(repository, issue, entries, deps = {}) {
  const file = cacheFile(repository, deps);
  const before = readCache(repository, deps);
  const own = buildersOf(entries);
  if (!file || !before || !before.builders || !positive(issue) || !own || own.some(entry => entry.issue !== issue)) return false;
  const newer = (a, b) => (Boolean(a.made) - Boolean(b.made) || Date.parse(a.at) - Date.parse(b.at) || b.issue - a.issue) > 0;
  const others = before.builders.filter(entry => entry.issue !== issue && !own.some(mine => mine.pr === entry.pr && newer(mine, entry)));
  const list = buildersOf([...others, ...own.filter(mine => !others.some(entry => entry.pr === mine.pr))]);
  if (!list) return false;
  if (JSON.stringify(list) === JSON.stringify(before.builders)) return true;
  try {
    const { builders: _list, builders_unknown: _unknown, ...value } = before;
    writeAtomically(file, { ...value, builders: list, builders_unknown: null });
    return true;
  } catch { return false; }
}

// After an accepted controller write on one task, that task's part of the lanes: its builds (`builds`: its
// buildTasks entries, one per slice at build, none when nothing builds), its chats with live work (`working`: each session hash with the slice whose interrupt frees a lane), the tasks
// that block it (`blocked`: its blockedTasks entry, null when none does, left out to keep what is held; once the task itself is `finished` it blocks no other), and,
// once it has a live gate (`started`), its pick is for another slice only and its finished pull requests keep theirs, each while the task still
// `wants` it ({ more, lands, work, chores }; not known: it does), so the turn-end free lane check never names what was started this turn and still
// offers the rest. A finished pull request it wants landed now (`lands`) is a landing at once. Its facts by that document (`wants.work`) take the place of its earlier ones at once (withWork). A builds, blocked or working list the cache does not hold stays
// unknown, and nothing is written when it holds no readable lanes part: the next `attention` or refresh writes
// a whole one. Never throws.
function patchLanes(repository, issue, { builds: own = [], blocked = undefined, finished = false, started = false, wants = null, working = [] } = {}, deps = {}) {
  const file = cacheFile(repository, deps);
  const before = readCache(repository, deps);
  if (!file || !before?.lanes || !positive(issue) || own.some(build => build?.issue !== issue) || (blocked && blocked.issue !== issue)) return false;
  const patched = (list, mine) => (list ? [...list.filter(entry => entry.issue !== issue), ...mine].sort((a, b) => a.issue - b.issue) : null);
  const builds = patched(before.lanes.builds, own);
  const waits = blocked === undefined ? before.lanes.blocked : patched(before.lanes.blocked, blocked ? [blocked] : [])
    ?.map(entry => (finished ? { ...entry, on: entry.on.filter(number => number !== issue) } : entry)).filter(entry => entry.on.length) ?? null;
  // The task keeps the queue number the last whole write gave it; the next whole write reads it afresh.
  const queue = before.lanes.working?.find(entry => entry.issue === issue)?.queue ?? null;
  const atWork = patched(before.lanes.working, working.map(({ session, frees }) => ({ issue, session, queue, frees })));
  const wanted = wants ? relanded(before.lanes.picks, issue, wants.lands) : before.lanes.picks;
  const left = pick => (pick.issue !== issue || pick.landing ? [pick] : !wants || wants.more ? [{ issue, pr: pick.pr, more: true }] : []);
  // Nobody is at work on it any more, so its pick takes a lane again.
  const idle = pick => (pick.issue === issue && pick.more && wants && !wants.more ? [{ issue, pr: pick.pr }] : [pick]);
  const work = withWork(before.lanes.work, issue, wants?.work ?? null);
  const at = (deps.now || (() => new Date().toISOString()))(), told = patched(before.lanes.patched, [{ issue, at }]);
  const { items, count } = before.lanes.chores, chores = wants?.chores && count === items.length ? patched(items, wants.chores).slice(0, CHORES_LIMIT) : null; // A list cut short waits for the next pass.
  const lanes = lanesOf({ ...before.lanes, ...(chores ? { chores: { items: chores, count: chores.length } } : {}), work, patched: told, picks: wanted.flatMap(started ? left : idle), builds, blocked: waits, working: atWork });
  if (!lanes) return false;
  if (JSON.stringify(lanes) === JSON.stringify(before.lanes)) return true;
  try {
    const { lanes: _lanes, ...value } = before;
    writeAtomically(file, { ...value, lanes });
    return true;
  } catch { return false; }
}

// Replaces one task's prerequisite waits after an accepted controller write on it (`entries`: none, or
// that task's one entry), as patchBuilders does. Never throws.
function patchWaits(repository, issue, entries, deps = {}) {
  const file = cacheFile(repository, deps);
  const before = readCache(repository, deps);
  const own = waitsOf(entries);
  if (!file || !before || !before.waits || !positive(issue) || !own || own.some(entry => entry.issue !== issue)) return false;
  const list = waitsOf([...before.waits.filter(entry => entry.issue !== issue), ...own]);
  if (!list) return false;
  if (JSON.stringify(list) === JSON.stringify(before.waits)) return true;
  try {
    const { waits: _list, waits_unknown: _unknown, ...value } = before;
    writeAtomically(file, { ...value, waits: list, waits_unknown: null });
    return true;
  } catch { return false; }
}

// Replaces one task's owed agent UAT after an accepted controller write on it (`entries`: none, or the
// one entry for that task), keeping every other entry, and records when that task was decided. Nothing is
// written when the cache holds no readable list: the next `attention` or refresh writes a whole one.
// Never throws.
function patchAgentUats(repository, issue, entries, deps = {}) {
  const file = cacheFile(repository, deps);
  const before = readCache(repository, deps);
  const own = agentUatsOf(entries);
  if (!file || !before || !before.agent_uats || !positive(issue) || !own || own.some(entry => entry.issue !== issue)) return false;
  const list = agentUatsOf([...before.agent_uats.filter(entry => entry.issue !== issue), ...own]);
  if (!list) return false;
  try {
    const at = (deps.now || (() => new Date().toISOString()))();
    const decided = [...(before.agent_uats_decided || []).filter(entry => entry.issue !== issue), { issue, at }].slice(-AGENT_UAT_LIMIT);
    const { agent_uats: _list, agent_uats_unknown: _unknown, agent_uats_decided: _decided, ...value } = before;
    writeAtomically(file, { ...value, agent_uats: list, agent_uats_unknown: null, agent_uats_decided: decided });
    return true;
  } catch { return false; }
}

// Replaces one task's owner steps after an accepted controller write on it, keeping every other entry
// where it stands (a new task's entries go last). Nothing is written when the cache holds no readable
// list: the next `attention` or refresh writes a whole one. Never throws.
function patchOwnerSteps(repository, issue, entries, deps = {}) {
  const file = cacheFile(repository, deps);
  const before = readCache(repository, deps);
  const own = ownerStepsOf(entries);
  if (!file || !before || !before.owner_steps || !positive(issue) || !own || own.some(entry => entry.issue !== issue)) return false;
  const at = before.owner_steps.findIndex(entry => entry.issue === issue);
  const rest = before.owner_steps.filter(entry => entry.issue !== issue);
  const steps = at < 0 ? [...rest, ...own] : [...rest.slice(0, at), ...own, ...rest.slice(at)];
  if (JSON.stringify(steps) === JSON.stringify(before.owner_steps)) return true;
  const kept = ownerStepsOf(steps);
  if (!kept) return false;
  try {
    const { owner_steps: _steps, owner_steps_unknown: _unknown, ...value } = before;
    writeAtomically(file, { ...value, owner_steps: kept, owner_steps_unknown: null });
    return true;
  } catch { return false; }
}

function ageText(ms) {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

// Background refreshes are at most one per START_GAP_MS per repository on this computer, so a refresh
// that keeps failing (no holder, gh signed out) is not started at every turn end.
const START_GAP_MS = 15 * 60 * 1000;
const startFile = (repository, deps) => { const file = cacheFile(repository, deps); return file ? `${file}.started` : null; };

// Records a start and returns true when the last one is older than START_GAP_MS (or there is none).
function claimBackgroundStart(repository, deps = {}) {
  const file = startFile(repository, deps);
  if (!file) return false;
  const nowMs = Date.parse((deps.now || (() => new Date().toISOString()))());
  try {
    const last = Date.parse(fs.readFileSync(file, 'utf8').trim());
    if (Number.isFinite(last) && nowMs - last >= 0 && nowMs - last < START_GAP_MS) return false;
  } catch { /* no start yet */ }
  // A start that cannot be recorded (a folder or a locked file at that path) is still allowed: only the
  // throttle is lost, never the refresh.
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${new Date(nowMs).toISOString()}\n`, { mode: 0o600 });
  } catch { /* unthrottled */ }
  return true;
}

// ---- gate sessions ----

const GATE_SCHEMA = 'toolkit.programme-gate-session.v1';
const ASSIGNMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;
// The check looks back a day for launches and a week for closes; older records go with the next write.
const GATE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
// Earlier sessions of one assignment (a replaced one) kept beside the current one.
const GATE_SESSIONS_KEPT = 10;

const sha = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
const gateSessionHash = session => sha(String(session));
const gateFiles = folder => fs.readdirSync(folder).filter(name => /^[0-9a-f]{32}\.json$/.test(name));
const gateFolder = (repository, deps) => { const file = cacheFile(repository, deps); return file ? file.replace(/\.json$/, '.gates') : null; };

// A record's host (#1467): the host the task's gate session entry names, or null while no launch is
// recorded (assign and reopen keep the assignment so). A record an older Toolkit wrote has none.
const GATE_HOST = /^[a-z][a-z0-9-]{0,39}$/;

// A whole, well-formed record, or null.
function gateRecordOf(text) {
  let value;
  try { value = JSON.parse(text); } catch { return null; }
  if (!value || value.schema !== GATE_SCHEMA || !Number.isInteger(value.issue) || value.issue < 1 || !ASSIGNMENT.test(String(value.assignment)) || typeof value.closed !== 'boolean' || !ISO(value.at)
    || !Array.isArray(value.sessions) || value.sessions.length > GATE_SESSIONS_KEPT || value.sessions.some(hash => !/^[0-9a-f]{32}$/.test(String(hash)))
    || (Object.hasOwn(value, 'host') && value.host !== null && !GATE_HOST.test(String(value.host)))) return null;
  return { issue: value.issue, assignment: value.assignment, ...(Object.hasOwn(value, 'host') ? { host: value.host } : {}), sessions: value.sessions, closed: value.closed, at: value.at };
}

// Keeps one accepted gate-session result: the assignment's host (null while no launch is recorded; left
// out by a caller that does not know it), its host session (null when the host gave none) and whether its
// close is recorded. A record with no host written again unchanged (a repeated assignment) keeps its first
// time, so the owed check counts an assignment with no launch from when it was given. Two commands at once
// write different files unless they name one assignment. Never throws: a record that cannot be kept only
// means the check may list it.
function writeGateSession(repository, { issue, assignment, host, session = null, closed = false }, deps = {}) {
  const folder = gateFolder(repository, deps);
  if (!folder || !Number.isInteger(issue) || issue < 1 || !ASSIGNMENT.test(String(assignment)) || (host !== undefined && host !== null && !GATE_HOST.test(String(host)))) return false;
  const file = path.join(folder, `${sha(`${issue}:${assignment}`)}.json`);
  const now = (deps.now || (() => new Date().toISOString()))();
  try {
    let before = null;
    try { before = gateRecordOf(fs.readFileSync(file, 'utf8')); } catch { /* the first record */ }
    const own = session ? gateSessionHash(session) : null;
    const sessions = [...(before ? before.sessions : []).filter(hash => hash !== own), ...(own ? [own] : [])].slice(-GATE_SESSIONS_KEPT);
    const unchanged = host === null && before?.host === null && !before.sessions.length && !sessions.length && before.closed === (closed === true);
    const at = unchanged ? before.at : now;
    writeAtomically(file, { schema: GATE_SCHEMA, issue, assignment, ...(host !== undefined ? { host } : {}), sessions, closed: closed === true, at });
    for (const name of gateFiles(folder)) {
      const other = path.join(folder, name);
      try { if (Date.parse(gateRecordOf(fs.readFileSync(other, 'utf8')).at) < Date.parse(now) - GATE_KEEP_MS) fs.rmSync(other); } catch { /* not a whole record, or the next write tries again */ }
    }
    return true;
  } catch { return false; }
}

// The gate sessions recorded from this computer ({ issue, assignment, host?, sessions, closed, at }; the last
// hash in `sessions` is the current session; `host` is null for an assignment with no launch recorded and
// absent from a record an older Toolkit wrote), [] when none was, or null when the folder cannot be read. A
// file that is not a whole record is left out.
function readGateSessions(repository, deps = {}) {
  const folder = gateFolder(repository, deps);
  if (!folder) return null;
  let names;
  try { names = gateFiles(folder); } catch (error) { return error.code === 'ENOENT' ? [] : null; }
  const records = [];
  for (const name of names) {
    try { const record = gateRecordOf(fs.readFileSync(path.join(folder, name), 'utf8')); if (record) records.push(record); } catch { /* left out */ }
  }
  return records;
}

// ---- the takeover's steps ----

const TAKEOVER_SCHEMA = 'toolkit.programme-takeover-steps.v1';
const STEP = /^[a-z]{1,20}$/;
const takeoverFile = (repository, deps) => { const file = cacheFile(repository, deps); return file ? file.replace(/\.json$/, '.takeover') : null; };

// { epoch, revision, holder (sessionHash), kept, open, at } as kept, { damaged: true } for a file that cannot be read or is not whole, or null
// for none.
function readTakeover(repository, deps = {}) {
  const file = takeoverFile(repository, deps);
  if (!file) return null;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) { return error.code === 'ENOENT' ? null : { damaged: true }; }
  let value;
  try { value = JSON.parse(text); } catch { return { damaged: true }; }
  const whole = value && value.schema === TAKEOVER_SCHEMA && Number.isSafeInteger(value.epoch) && Number.isSafeInteger(value.revision) && (value.holder === null || /^[0-9a-f]{16}$/.test(String(value.holder))) && Number.isFinite(Date.parse(value.at))
    && ['kept', 'older', 'none'].includes(value.kept) && Array.isArray(value.open) && value.open.length <= 40 && value.open.every(id => STEP.test(String(id))) && (value.kept === 'kept' || !value.open.length);
  return whole ? { epoch: value.epoch, revision: value.revision, holder: value.holder, kept: value.kept, open: value.open, at: value.at } : { damaged: true };
}

// What parent document `doc` says of its takeover (`takeover`, takeoverOf's answer) at `at`, as readTakeover gives it.
const takeoverRecord = (doc, { kept, epoch, holder, open }, at) => ({ epoch, revision: doc.revision, holder, kept, open, at });

// Keeps what parent document `doc` says of its takeover (`takeover`, takeoverOf's answer) at `at`. A slow refresh never
// puts back an older epoch, or an older revision of the same one. Never throws: false means this computer's turn-end check was not told.
function writeTakeover(repository, doc, takeover, at, deps = {}) {
  const file = takeoverFile(repository, deps);
  if (!file) return false;
  const before = readTakeover(repository, deps);
  const now = takeoverRecord(doc, takeover, at);
  if (before && !before.damaged && (before.epoch > now.epoch || (before.epoch === now.epoch && before.revision > now.revision))) return true;
  try {
    writeAtomically(file, { schema: TAKEOVER_SCHEMA, ...now });
    return true;
  } catch { return false; }
}

// ---- the memory tidy's last list ----

const MEMORY_TIDY_SCHEMA = 'toolkit.memory-tidy-listed.v1';
const memoryTidyFile = (repository, deps) => { const file = cacheFile(repository, deps); return file ? file.replace(/\.json$/, '.memory-tidy') : null; };
const isCount = value => Number.isSafeInteger(value) && value >= 0;

// When `toolkit memory tidy` last printed its list of every judged note here: { at, notes, left }, `left` the unresolved
// folders it left out; null for none, or for a file that is not whole.
function readMemoryTidy(repository, deps = {}) {
  let value;
  try { value = JSON.parse(fs.readFileSync(memoryTidyFile(repository, deps), 'utf8')); } catch { return null; }
  return value?.schema === MEMORY_TIDY_SCHEMA && ISO(value.at) && isCount(value.notes) && isCount(value.left) ? { at: value.at, notes: value.notes, left: value.left } : null;
}

// Keeps it. Never throws: false where it could not be kept.
function writeMemoryTidy(repository, { at, notes, left }, deps = {}) {
  try { writeAtomically(memoryTidyFile(repository, deps), { schema: MEMORY_TIDY_SCHEMA, at, notes, left }); return true; } catch { return false; }
}

module.exports = Object.freeze({ readMemoryTidy, writeMemoryTidy, readTakeover, takeoverRecord, writeTakeover, CACHE_SCHEMA, hashBuilders, HOLDERS, HELD_LIMIT, LANE_PICKS, CHORES_LIMIT, LANES_HELD_LIMIT, CHORE_KINDS, lanesOf, NET_LIMIT, OWNER_STEP_LIMIT, AGENT_UAT_LIMIT, BUILDER_LIMIT, OWNER_KINDS, agentUatsOf, agentUatDecidedAt, patchAgentUats, STALE_MS, START_GAP_MS, GATE_KEEP_MS, netOf, heldLandingsOf, ownerStepsOf, cacheDir, cacheFile, readCache, writeCache, patchOwnerSteps, claimBackgroundStart, ageText, gateSessionHash, readGateSessions, writeGateSession, buildersOf, patchBuilders, patchLanes, WAIT_LIMIT, WAIT_ON_LIMIT, waitsOf, patchWaits });
