#!/usr/bin/env node
'use strict';

// Waiting launches (#1430 S4, Claude Code): a session start the Claude desktop app refused, read from the
// chat's own transcript, is a launch waiting for the owner's next message. The failure it prevents: the
// controller believes a gate or agent UAT session started when the app refused it, and nobody notices until
// the owner next writes (25 Nov 2026: two gate starts refused after a side-session event).
//
// The app writes each start_session call and its result into the transcript; a refused start is a result
// with `is_error: true`. Which refusals wait for the owner is decided by default-deny openings (refusalKind):
// the "only on the user's own words" and the auto-mode "gave no verdict" refusals (`go`; the safety check failed and
// judged nothing: 60 starts in 30 days to 20 Dec 2026) and the Remote
// Control refusals (`desktop`) all wait for a turn the owner's own message opens. So does a start the app's safety
// check denied (`denied`), but only a turn the owner's own message opens tries it again, never a side-session event,
// and the safety check judges that try afresh (INT-TK1808-19: holding denied starts for the owner's yes left #1005 and
// #2127 waiting on 21-22 Dec 2026). Toolkit's own launch-check refusals and a stale proposal are known and wait for
// nothing. A start the owner said No to (`declined`) is held: it waits for nothing, covers its gate, and no text asks
// for it again. It stays held whatever the app answers to a later try of its gate, under any name, until one goes
// through (PR 2219 G2 M2). Any other error
// text is unknown and counted, so a new app wording shows up as a note instead of passing silently.
//
// A waiting start is never an owner ask (#1467 S1, INT-TK421-1581): the owner's next message starts it, so
// nobody asks them for a "go". The failure that prevents: on 5-6 Dec 2026 a refused start made the controller
// end 6 turns with "say go in the desktop app" while it waited for the owner's next opening message anyway.
// The app's Remote Control refusal names the desktop app only as the fallback when a new message is refused
// too, so the owner's line names it only for a start the app refused on a turn the owner opened, before that
// turn's first Stop-hook block (`fallback`): a start after such a block may be refused because of the block
// (the G0 plan's RK1: 2 of 3 such starts were refused on 4-6 Dec, against none of 54 before any block).
//
// It only reads: the turn-end owed check (toolkit-owed-check-hook.cjs) shows the owner's line and stops an
// owner-opened turn that ended without the starts, the prompt hook (toolkit-governance-hook.cjs) tells the
// agent at the top of an owner-opened turn to start them first (promptContext), the start_session hook tells
// the controller at the refusal itself to keep chained background work short (refusalContext, from
// toolkit-claude-gate-launch-hook.cjs on PostToolUseFailure), `programme.cjs update` refuses
// to record a refused agent UAT start as STARTED, and `node repo/scripts/toolkit-claude-waiting-launches.cjs
// list` prints this chat's waiting launches with their briefs, so a context compaction loses none, and `drop`
// takes one off that is no longer wanted. While the owner has the chat wind down none is named or started, and none is
// lost: a `wind-down no` names them again (#1808 row 280). The owed
// check also asks for no start a waiting launch already covers (coverOf, #2069 S2). A later start clears a
// refusal of the same title or the same assignment id (the first word of the Assignment line; `none` is no id),
// as does a gate session recorded on this computer for that id after the refusal (#2069), and a later assignment of
// its task and gate that started (supersedes). One whose work is over ends at the next turn end that reads GitHub
// (workOf), and the chat's memory keeps it ended for every reader (`ended`, #1808 row 232: the turn end asked again
// for starts of a merged pull request and a closed task). Accepted gaps: a start
// with no assignment that went through outside this chat and its desktop session list stays listed for up to a
// day; a new app wording is an unknown error (one note) until its opening is added here; a transcript with no turn numbers or
// turn origins (an older Claude Code) shows no owner turns, so no fallback, no prompt context and no
// missed-turn stop; a Projects mention from a sender who is not the project's principal, whose row the app
// marked human, counts as the owner's by its row (INT-TK2069-2: the owner's decision, 14 Dec 2026, to keep it;
// 664 mentions on the owner's computer from 5 Dec 2026 were all from the principal).

const fs = require('node:fs');
const path = require('node:path');
const { afterReminders, senderOf, turnOpening } = require('./toolkit-message-sender.cjs');
const { interrupted } = require('./toolkit-side-turns.cjs');

const START = /(?:^|__)start_session$/;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const GO = 'Start sessions only on the user\'s own words';
// With the reason in brackets ("(error)", "(the response ended before its verdict arrived)") or none.
const NO_VERDICT = /^The server-side auto mode classifier gave no verdict(?: for | \([^()\n]{1,120}\), so auto mode cannot determine the safety of )mcp__ccd_session__start_session\b/;
const REMOTE = 'The user is working over Remote Control';
const DENIED = 'Permission for this action was denied by the Claude Code auto mode classifier';
const DECLINED = 'The user doesn\'t want to proceed with this tool use. The tool use was rejected';
const HELD = new Set(['declined']);

// What to do about a start that is held: one home for the turn end, the waiter and the refusal itself.
const HELD_STEPS = Object.freeze({
  declined: require('./toolkit-owner-format.cjs').HELD_START,
});

const route = () => require('./toolkit-gate-route.cjs');
// Compared by id alone (PR 2106 G2 M1): a note after the id must not stop a start or a record clearing it.
const assignmentId = line => require('./toolkit-owed-ready-line.cjs').assignmentId(line);

// The text of a tool result: a string, or the text parts of an array.
function textOf(content) {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map(part => (part && typeof part.text === 'string' ? part.text : '')).join('\n') : '';
}

// go, desktop, denied, declined, known or unknown, by the result's opening (leading whitespace trimmed, nothing else).
const asRemote = text => text.startsWith(REMOTE) || text.startsWith(`Not started: ${REMOTE}`);
// Whether the app refused a start for the turn it was made in, so every other start in that turn is refused too.
const turnRefused = content => { const text = textOf(content).trimStart(); return text.startsWith(GO) || asRemote(text); };
function refusalKind(content) {
  const text = textOf(content).replace(/^\s+/, '');
  if (!text) return 'unknown';
  if (text.startsWith(GO) || NO_VERDICT.test(text)) return 'go';
  if (asRemote(text)) return 'desktop';
  if (text.startsWith('PreToolUse:') && text.includes('hook error:')) return 'known';
  if (text.startsWith('Proposal task_') && text.includes('is no longer pending')) return 'known';
  if (text.startsWith(DENIED)) return 'denied';
  if (text.startsWith(DECLINED)) return 'declined';
  return 'unknown';
}

// The proposal the app says is no longer pending (started from its card, or withdrawn), or null: only the app's
// own words at the very start, and the whole id.
const settledProposal = content => /^\s*Proposal (task_[A-Za-z0-9_-]+) is no longer pending\b/.exec(textOf(content))?.[1] ?? null;

const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();
const minute = ms => `${new Date(ms).toISOString().slice(0, 16)}Z`;

// ---- turn openings (#2069 S1) ----
// Who opened a turn is read from the turn's own opening row in the transcript, never from the prompt text:
// the app prefixes many owner messages with its own reminder blocks, and its idle notices are plain text. One
// reader serves the prompt hook (promptContext), the turn-end owed check (toolkit-owed-check-hook.cjs
// scanTranscript, its `waitmiss` stop) and the Remote Control fallback (ownerTurnRefusal, from those turns).
// Default deny: anything but the exact shape below is not the owner's. Shapes from the 12-13 Dec 2026
// controller chat (137 openings): the 31 owner rows were the only ones with origin human, turnOrigin human
// and no isMeta; task notifications, side-session events (host_synthetic), idle notices (isMeta, system),
// other sessions' messages (peer) and auto-continuations all differ. A compaction summary row repeats its
// turn's promptId and turnOrigin with an older turn number and time, and opens nothing.

// An opening the owner's own message made: the app marks it typed by a person on both fields.
function ownerOpening(row) {
  return turnOpening(row) && row.origin?.kind === 'human' && row.turnOrigin === 'human' && row.isMeta !== true;
}

// An opening the app's side-session event made: it allows session starts there when the turn before it was the
// owner's, or another such event after one (3,172 starts in owner turns and 25 in these events, against 8 in all
// other turns, on one computer in 14 days to 19 Dec 2026).
const SIDE_EVENT = /^\s*<side-sessions-event>/;
const sideEventText = text => SIDE_EVENT.test(afterReminders(text) ?? text);
function sideEventOpening(row) {
  return turnOpening(row) && row.turnOrigin === 'host_synthetic' && row.origin === undefined && row.isMeta !== true && sideEventText(textOf(row.message?.content));
}

// The opening row the app wrote for the prompt the hook was given: Claude Code's prompt hook input carries the
// prompt's `prompt_id`, and every row of that prompt carries it as `promptId` (seen on 2.1.345). The newest
// match in `rows` (oldest first), or null when the id is missing or no opening row has it (not written yet, or
// a message queued into a running turn). Claude Code up to 2.1.345 wrote the row before the hook ran; from
// 2.1.347 it writes it after, so there is none to read then (promptContext, `unsure`).
function promptOpening(rows, promptId) {
  if (typeof promptId !== 'string' || !promptId || !Array.isArray(rows)) return null;
  for (let index = rows.length - 1; index >= 0; index -= 1) if (rows[index]?.promptId === promptId && turnOpening(rows[index])) return rows[index];
  return null;
}

// The brief as the started session reads it: the background, then the prompt (no background for a fork).
function briefOf(input) {
  return [input.context === 'fork' ? null : input.background, input.prompt].filter(text => typeof text === 'string').join('\n\n');
}

// What a start is called where its title would be. A start by proposal id alone carries no title (14 of 3,815
// starts in one computer's 30 days to 16 Dec 2026), and an empty name left the owner's line unbuildable.
const nameOf = entry => entry.title || entry.name || 'a session with no title';
// The same for the agent, with the proposal it starts again by.
const toldAs = entry => `${nameOf(entry)}${!entry.title && entry.proposal ? ` (proposal_id ${entry.proposal})` : ''}`;

// The waiting launches among `calls` (transcript order, { id, name, input, at } with `at` in epoch ms):
// each refused start (an id in `errors`, kind go, desktop or denied, under a day old) that no later real start
// cleared, newest per title, or per proposal for one with no title. A later real start clears a refusal of the
// same title, the same proposal, or the same assignment id when its brief names one, whatever note follows it
// (assignmentId; #2069: a fix round restarts
// under a new title, "X at sha2" after "X at sha1", and the refusal must not wait on), as does one of the same gate,
// task and pull request, or a later assignment of its gate and task (supersedes). A later try the app answers
// with "Proposal <id> is no longer pending" clears that proposal's refusal too: the owner started it from its card
// (PR 2139 G2 L5), or it was withdrawn.
// `startedTitles` ({ title, at }) are the sessions the desktop app shows started from this chat (titles only);
// `bound` ({ assignment, at }) the assignments a gate session was recorded for on this computer, at `at`: one recorded after a refusal of that assignment clears
// it. A call's `turn` (how many turns had opened) and `ownerTurn` (it came in a turn the owner opened, before that
// turn's first stop), both by its place in the transcript (scanTranscript), set each entry's `turn` and `fallback`.
// A start the owner said No to joins `denied` (the held starts) at any age, and takes the waiting ones for
// its gate out with it (`others`, their titles), until one of the same title, proposal or assignment, or of the same
// gate, task and pull request, goes through. One for the same gate and task where a brief names no pull request may be
// another builder's, so it only marks the held one `passed`. A later refusal of its gate of any other kind waits for
// nothing: it is kept as `again`, the last try's { id, at }.
// Returns { entries (oldest first), denied (the same shape), unknown (errored starts of unknown kind) }.
function waitingLaunches({ calls = [], results = new Map(), errors = new Set(), startedTitles = [], bound = [], nowMs = Date.now() } = {}) {
  const starts = calls.filter(call => call && START.test(String(call.name || '')));
  const byTitle = new Map();
  const denied = new Map();
  // Every try that has not gone through yet, however it was refused and whatever its age: { own, made, first }, `first`
  // the turn the start was first tried in, which its retries keep (PR 2292 G2 M1).
  let tries = [];
  // The starts that went through, as `tries` holds them: one started again under its id is no newer work than it was when
  // first tried (#1808 row 253).
  const begun = [];
  let unknown = 0;
  for (const call of starts) {
    const input = call.input && typeof call.input === 'object' ? call.input : {};
    const title = oneLine(input.title);
    const proposal = oneLine(input.proposal_id);
    const own = title || `proposal:${proposal || call.id}`;
    const made = startOf(call);
    const again = tries.filter(item => matches(item.own, item.made, own, made));
    const first = Math.min(made.turn, ...[...again, ...begun.filter(item => sameStart(item, own, made))].map(item => item.first));
    const began = !errors.has(call.id) && /session_id: local_/.test(textOf(results.get(call.id)));
    if (began) {
      tries = tries.filter(item => !again.includes(item));
      begun.push({ own, made, first });
    } else tries.push({ own, made, first });
    if (!errors.has(call.id)) {
      if (!began) continue;
      // A real start clears any earlier refusal of the same title, proposal or assignment.
      drop(byTitle, own, made);
      // So does a start of the same gate for the same task, under any title or id (#1808 rows 214 and 232).
      for (const [key, entry] of byTitle) {
        const last = Math.max(entry.turn, ...tries.filter(item => matches(item.own, item.made, key, entry)).map(item => item.made.turn));
        if (supersedes(made, entry, last < first)) byTitle.delete(key);
      }
      drop(denied, own, made);
      for (const [key, entry] of denied) {
        const match = sameGate(entry, made);
        if (match === 'same') denied.delete(key);
        else if (match) entry.passed = true;
      }
      continue;
    }
    const settled = settledProposal(results.get(call.id));
    if (settled) for (const [key, entry] of byTitle) if (entry.proposal === settled) byTitle.delete(key);
    const kind = refusalKind(results.get(call.id));
    if (kind === 'unknown') { unknown += 1; continue; }
    if (kind === 'known' || !Number.isFinite(call.at) || (!HELD.has(kind) && nowMs - call.at > WINDOW_MS)) continue;
    const entry = { ...made, kind, fallback: kind === 'desktop' && call.ownerTurn === true };
    const before = heldStart(denied, own, entry);
    const related = [...byTitle].filter(([key, item]) => matches(key, item, own, entry) || sameGate(item, entry));
    if (!HELD.has(kind) && !before) {
      byTitle.delete(own);
      byTitle.set(own, entry);
      continue;
    }
    for (const [key] of related) byTitle.delete(key);
    const names = [...(before ? [...before.others, nameOf(before), nameOf(entry)] : []), ...related.map(([, item]) => nameOf(item))];
    if (!HELD.has(kind)) {
      Object.assign(before, { again: { id: entry.id, at: entry.at }, others: othersOf(names, before) });
      continue;
    }
    drop(denied, own, entry);
    if (before) denied.delete(before.own);
    denied.set(own, { ...entry, own, others: othersOf(names, entry) });
  }
  const open = entries => [...entries.values()].filter(entry => !startedTitles.some(started => entry.title && oneLine(started.title) === entry.title && Number(started.at) > entry.at)
    && !(assignmentId(entry.assignment) && bound.some(record => record.assignment === assignmentId(entry.assignment) && Number(record.at) > entry.at)));
  return { entries: open(byTitle), denied: open(denied), unknown };
}

// One start call as an entry, less why it was refused.
function startOf(call) {
  const input = call.input && typeof call.input === 'object' ? call.input : {};
  const brief = briefOf(input);
  const parsed = route().parseBrief(brief, { opening: false });
  return { id: call.id, title: oneLine(input.title), proposal: oneLine(input.proposal_id), at: call.at, turn: call.turn,
    gate: route().declaredGate(parsed) || null, assignment: parsed.assignment, agentUat: parsed.agentUat, brief };
}
// Whether the entry kept under `key` has the title (or call), proposal or assignment id of `made`.
function matches(key, entry, own, made) {
  const id = assignmentId(made.assignment);
  return key === own || Boolean(made.proposal && entry.proposal === made.proposal) || Boolean(id && assignmentId(entry.assignment) === id);
}
// Whether a start that went through (`item`) is the one made again: the same assignment id, else, where one has none,
// the same title or proposal.
function sameStart(item, own, made) {
  const ids = [item.made, made].map(entry => assignmentId(entry.assignment));
  return ids.every(Boolean) ? ids[0] === ids[1] : matches(item.own, item.made, own, made);
}
function drop(entries, own, made) {
  for (const [key, entry] of entries) if (matches(key, entry, own, made)) entries.delete(key);
}
// The held start that `made` tries again, or undefined: by name first, else one for the same gate.
function heldStart(denied, own, made) {
  const held = [...denied];
  return (held.find(([key, entry]) => matches(key, entry, own, made)) || held.find(([, entry]) => !entry.passed && sameGate(entry, made)))?.[1];
}
// The other names `entry`'s gate was tried under, once each.
const othersOf = (names, entry) => [...new Set(names)].filter(name => name !== nameOf(entry));
// Whether two starts are for the same gate of the same task: 'same' on a pull request both name, 'maybe' where a
// brief names none, else null. Two that name different builds are never the same, nor are a merge train's review and a build's.
function sameGate(entry, made) {
  const { taskOf, launchPrs } = require('./toolkit-owed-ready-line.cjs');
  if (!entry.gate || entry.gate !== made.gate || taskOf(entry.assignment) === null || taskOf(entry.assignment) !== taskOf(made.assignment)) return null;
  const [mine, theirs] = [launchPrs(entry.brief), launchPrs(made.brief)];
  if (!mine.length || !theirs.length) {
    const { workNamed } = require('./toolkit-owed-builds.cjs');
    const [ours, others] = [workNamed(entry.brief), workNamed(made.brief)];
    return ours.train !== others.train || (ours.makers.length && others.makers.length && !ours.makers.some(id => others.makers.includes(id))) ? null : 'maybe';
  }
  return mine.some(number => theirs.includes(number)) ? 'same' : null;
}

// Whether the real start `made` ends the waiting `entry`: one of the same gate, task and pull request, or a later
// assignment of its gate and task. Later (`later`) is by turns: the turn `made` was first tried in comes after the
// last turn `entry` was tried in. So of two tried beside each other the first to start never ends the other, nor does
// one end a start tried again since; without turn numbers nothing is later. An entry that names its pull request is left
// to that pull request, since a task may have several at review, and a plan or build that names one, such as a fix
// round, is no newer version of the next one, which names none (PR 2292 G2 L1).
function supersedes(made, entry, later) {
  const match = sameGate(entry, made);
  if (match !== 'maybe') return match === 'same';
  const { NEXT_GATE, launchPrs } = require('./toolkit-owed-ready-line.cjs');
  return later && !launchPrs(entry.brief).length && !(Object.hasOwn(NEXT_GATE, made.gate) && launchPrs(made.brief).length);
}

// Only a turn the owner's own message opens tries again a start of this kind: a side-session event never does
// (INT-TK1808-19), nor does it over Remote Control, where the app refuses starts there.
const ownerTurnOnly = entry => entry.kind === 'desktop' || entry.kind === 'denied';
// How the app refused a waiting start, in the words the controller reads.
const refusedHow = entry => (entry.kind === 'desktop' ? 'refused over Remote Control' : entry.kind === 'denied' ? 'denied by the app\'s safety check' : 'refused');

// The turn-end owed check's read of this chat's waiting launches (#1430 S4, #1467 S1): { entries, denied, items, notes }.
// A start the owner said No to (`denied`, the held starts) is no item, since the chat was told when they did.
// `transcript` is the owed check's scanTranscript (none: nothing), `side` its finished-side-sessions read (the
// sessions the app shows this chat started) and `recorded` this computer's gate-session records. Waiting
// starts are never owed work and never the owner's step: the owner's next message starts them (the prompt hook
// says so at the top of that turn), and each turn end shows the owner one line. Only a turn the owner opened
// (or a side-session event the app allows starts in, for a start refused for its turn: `go`) that ends with one
// still waiting from before it is owed (`waitmiss`): it stops that turn once, for the next owner turn, never to
// retry in this one (a start after a stop may be refused because of the stop, RK1; a start denied again in that
// turn waits for the next one). `ended` are the starts an earlier turn end found over (workOf), less those past their day.
// `dropped` are the ones the controller took off (droppedOf): they wait for nothing and cover nothing.
function turnEnd({ transcript, side, recorded, nowMs, ended = [], dropped = [] }) {
  if (!transcript) return { entries: [], denied: [], items: [], notes: [], ended: [], all: { entries: [], items: [] } };
  const startedTitles = side && !side.note ? side.started.map(entry => ({ title: entry.title, at: entry.at })) : [];
  const found = waitingLaunches({ ...transcript.starts, startedTitles, bound: boundOf(recorded), nowMs });
  found.entries = found.entries.filter(entry => !dropped.includes(entry.id));
  const current = (transcript.turns || []).at(-1);
  const items = !current?.starts ? [] : found.entries.filter(entry => entry.turn < transcript.turns.length && (current.owner || !ownerTurnOnly(entry))).map(entry => ({ key: `waitmiss:${current.at}:${entry.id}`, section: 'waitmiss', daily: false,
    goesOn: !['G0', 'G1'].includes(entry.gate) || require('./toolkit-owed-ready-line.cjs').launchPrs(entry.brief).length > 0,
    text: `${entry.title ? `"${entry.title}"` : toldAs(entry)}, ${refusedHow(entry)} at ${minute(entry.at)}${entry.gate ? ` (${entry.gate}${entry.assignment ? `, assignment ${entry.assignment}` : ''})` : ''}` }));
  const notes = found.unknown ? [{ kind: 'starts', text: `${found.unknown} session start${found.unknown === 1 ? '' : 's'} in this chat failed with an error this check does not know, so ${found.unknown === 1 ? 'it is' : 'they are'} not listed as waiting for the owner` }] : [];
  return without({ denied: found.denied, notes, all: { entries: found.entries, items } }, ended);
}

// A turn end's read less the starts `ids` names, whose work is over; `ended` holds them and `all` keeps every start, so
// one whose task or pull request opens again comes back (#1808 row 247).
function without(read, ids) {
  const { entries, items } = read.all;
  const over = entries.map(entry => entry.id).filter(id => ids.includes(id));
  return { ...read, entries: entries.filter(entry => !over.includes(entry.id)), items: items.filter(item => !over.some(id => item.key.endsWith(`:${id}`))), ended: over };
}

// What each waiting start is for, for the turn end's live read (toolkit-owed-live-reads.cjs closedRead): { id, task,
// prs }, its task and, for a review, the pull requests its brief states (statedPrs). One its brief only links decides
// nothing, nor does one in a build's id, which may be the merged one it follows; an agent UAT runs after its task's
// merge and close, so neither ends it.
function workOf(entries) {
  const { statedPrs, taskOf } = require('./toolkit-owed-ready-line.cjs');
  return entries.filter(entry => !entry.agentUat).map(entry => ({ id: entry.id, task: taskOf(entry.assignment), prs: entry.gate === 'G2' ? statedPrs(entry.brief) : [] }))
    .filter(work => work.task !== null || work.prs.length);
}

// When a held start was last tried.
const lastTry = entry => entry.again?.at ?? entry.at;

// What the waiting launches `entries` already start (#2069 S2, gap D of its G0 plan): the turn-end owed check
// asks for no start a waiting launch covers, since the owner's next message starts it, so a turn the owner did
// not open never calls start_session for it again (on 12-13 Dec 2026, 5 of 24 waiting refusals repeated a
// title that already waited). Each entry is read by its brief's Assignment line (its task: taskOf; its pull
// requests: launchPrs) and its Agent UAT line, the same readers the owed check reads its launches with:
// `task(n)` any start for task n; `build(n)` a G0 or G1 for task n (a build slot's start); `agentUat(n, head)` an
// agent UAT of task n at that head (or at no head); `review(pr, since)` a G2 for that pull request; `next(gate,
// task, prs, since, ours)` that gate for the task, on one of the pull requests when any are given, and of this build
// alone where its brief says which it is for (`ours`, toolkit-owed-parked-gates.cjs); `parked` how many G0 and G1 starts
// wait whose brief parks them (a start that is to begin at once parks nothing). `since` (epoch ms)
// counts only a start made after it (after the PASS or the return it answers), so an older refused start of an
// earlier round covers nothing. A start the app's safety check denied is the exception: it waits for the owner's next
// message with its same brief whenever it was made, so it covers its gate at any age, and `next` also when its brief
// names no pull request yet (a review parked beside its builder): a turn the owner did not open never asks for it
// (#1808 row 214, PR 2268 G2 M1).
// The held starts (`denied`: the owner said No to them) cover the same things, whenever they
// were made, since a later start that went through has cleared them; `next` leaves them to `refused(gate, task, prs,
// { since, served })`, which gives the held start or null. One whose Assignment line names no task is read by the
// numbers its title and brief name; with none, it covers the gate of work that began before it (`since`), and only
// while that work is the one task at work then (`sole(at)`, the caller's read): with two, it may be either's, so it
// holds neither (PR 2225 G2 L2) and is named on its own. One that another start of its task passed covers only work
// with no start of its own (`served` false).
function coverOf(entries, denied = []) {
  const { plainPrs, taskOf, launchPrs } = require('./toolkit-owed-ready-line.cjs');
  const { workNamed } = require('./toolkit-owed-builds.cjs');
  const { heldBrief } = require('./toolkit-gate-brief.cjs');
  const read = entry => ({ gate: entry.gate, assignment: entry.assignment, task: taskOf(entry.assignment), work: workNamed(entry.brief), prs: launchPrs(entry.brief), agentUat: entry.agentUat, at: entry.at, kind: entry.kind, held: heldBrief(entry.brief) });
  const waits = (entries || []).map(read);
  const refused = denied.map(entry => {
    const words = `${entry.title}\n${entry.brief}`;
    return { ...read(entry), kind: entry.kind, passed: entry.passed === true, at: lastTry(entry),
      named: [...[...words.matchAll(/#(\d+)\b/g)].map(match => Number(match[1])), ...plainPrs(words)] };
  });
  const list = [...waits, ...refused.filter(item => !item.passed)];
  const lasting = item => HELD.has(item.kind) || item.kind === 'denied';
  const after = (item, since) => !Number.isFinite(since) || item.at > since || lasting(item);
  // Whether a start of the gate is on one of `prs`, where both name any; `bare`: whether one that names none is too.
  const onPrs = (item, prs, bare) => !prs.length || (item.prs.length ? item.prs.some(number => prs.includes(number)) : bare);
  const NOBODY = () => null;
  return Object.freeze({
    task: issue => list.some(item => item.task !== null && item.task === issue),
    parked: waits.filter(item => (item.gate === 'G0' || item.gate === 'G1') && item.held).length,
    build: issue => list.some(item => (item.gate === 'G0' || item.gate === 'G1') && (item.task === issue || (item.task === null && item.named?.includes(issue)))),
    agentUat: (issue, head) => list.some(item => item.agentUat?.issue === issue && (item.agentUat.head === null || item.agentUat.head === head)),
    review: (pr, since) => list.some(item => item.gate === 'G2' && item.prs.includes(pr) && after(item, since)),
    refused: (gate, task, prs = [], { since = -Infinity, served = false, sole = () => true, ours = NOBODY } = {}) => refused.find(item => item.gate === gate && !(item.passed && served)
      && (item.task !== null ? item.task === task && ours(item) !== false && onPrs(item, prs, true)
        : item.named.length ? item.named.some(number => number === task || prs.includes(number)) : item.at > since && !served && sole(item.at))) ?? null,
    next: (gate, task, prs = [], since, ours = NOBODY) => waits.some(item => item.gate === gate && item.task === task
      && ours(item) !== false && onPrs(item, prs, item.kind === 'denied' || ours(item) === true) && after(item, since)),
  });
}

const LIST_LIMIT = 12;
const titlesOf = (entries, name = nameOf) => entries.length > LIST_LIMIT
  ? `${entries.slice(0, LIST_LIMIT).map(name).join('; ')} and ${entries.length - LIST_LIMIT} more` : entries.map(name).join('; ');

// The one line for the owner, or '' when nothing waits. It says what happens, never asks: the owner's next
// message starts them. A start the app refused on the owner's own turn adds the app's own fallback. Advice
// only the agent can act on stays out of it: keeping chained background work short reaches the controller
// at the refusal itself (refusalContext). `untried` ({ name }) are the gates to start that nobody tried to yet.
function line(entries, untried = []) {
  const all = [...entries, ...untried];
  if (!all.length) return '';
  const head = all.length === 1 ? 'Starts on your next message' : `${all.length} sessions start on your next message`;
  const desktop = entries.filter(entry => entry.fallback === true);
  let tail = '';
  if (desktop.length === all.length) tail = desktop.length === 1 ? '; if it is refused again, start it in the desktop app' : '; if they are refused again, start them in the desktop app';
  else if (desktop.length) tail = `; if ${titlesOf(desktop)} ${desktop.length === 1 ? 'is' : 'are'} refused again, start ${desktop.length === 1 ? 'it' : 'them'} in the desktop app`;
  return `${head}: ${titlesOf(all)}${tail}`;
}

function describe(entry) {
  const uat = entry.agentUat ? `#${entry.agentUat.issue}${entry.agentUat.head ? ` at ${entry.agentUat.head}` : ''}` : 'none';
  const why = `${refusedHow(entry)}${entry.fallback ? ' on a turn the owner opened: if it is refused again, the owner starts it in the desktop app' : ''}${entry.kind === 'denied' ? ': only a turn the owner\'s own message opens tries it again' : ''}`;
  return [`- ${toldAs(entry)} (${why}; ref ${refOf(entry)})`,
    `  assignment: ${entry.assignment || 'none'}; Agent UAT: ${uat}`, '  brief:', ...entry.brief.split(/\r?\n/).map(text => `    ${text}`)].join('\n');
}

// This script's commands as the agent runs them, from this copy of Toolkit.
const listCommand = () => `node "${__filename}" list`;
const dropCommand = ref => `node "${__filename}" drop ${ref} --because "<reason>"`;
// A waiting start's short name for `drop`, as the owed check names its entries.
const refOf = entry => require('./toolkit-owed-turn-end.cjs').refOf({ key: entry.id });


// Whether a turn is under way at the end of `rows` (a transcript's newest entries, oldest first), so a
// message arriving now joins it instead of opening a turn (F5 of the #1467 G0 plan: the app queues it into
// the running turn). Walking back past this message's own rows (user rows that are not tool results,
// attachments) and rows that are not messages, the newest message row decides: a tool call or tool result
// is a turn under way; a reply with no tool call, or a turn-end summary, is a turn that ended, unless a
// Stop hook blocked that end (its blocking error carries the summary's id), which makes the turn go on.
// Nothing to read is no turn.
function turnUnderWay(rows) {
  let summary = null;
  for (let index = (rows || []).length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!row || typeof row !== 'object' || row.isSidechain) continue;
    if (summary !== null) {
      // Only the rows the app writes with a turn-end summary stand between it and its blocking error.
      if (row.type === 'attachment') {
        if (row.attachment?.type === 'hook_blocking_error' && row.attachment.hookEvent === 'Stop' && row.attachment.toolUseID === summary) return true;
        continue;
      }
      if (row.type === 'user' && row.isMeta === true) continue;
      return false;
    }
    const content = row.message?.content;
    if (row.type === 'system' && row.subtype === 'stop_hook_summary') { summary = typeof row.toolUseID === 'string' ? row.toolUseID : ''; continue; }
    // The owner interrupted: the app ends the turn with its marker row after the rejected tool result, and
    // writes no turn-end summary (G2 PR 1815 L3).
    if (row.type === 'user' && interrupted(content)) return false;
    if (row.type === 'assistant') return Array.isArray(content) && content.some(part => part?.type === 'tool_use');
    if (row.type === 'user' && Array.isArray(content) && content.length > 0 && content.every(part => part?.type === 'tool_result')) return true;
  }
  return false;
}

// The sessions the Claude desktop app shows this chat (CLAUDE_CODE_HOST_SESSION_ID) started, written
// since `sinceMs`: { title, at }. None outside the desktop app, and none when the files cannot be read.
function startedFromHere(environment, sinceMs, { localAppData } = {}) {
  const self = String(environment.CLAUDE_CODE_HOST_SESSION_ID || '');
  if (!/^local_[0-9a-f-]{36}$/.test(self)) return [];
  const started = [];
  for (const file of require('./toolkit-claude-desktop-chat.cjs').sessionFiles(environment, { localAppData })) {
    try {
      if (fs.statSync(file).mtimeMs < sinceMs) continue;
      const text = fs.readFileSync(file, 'utf8');
      if (!text.includes(self)) continue;
      const doc = JSON.parse(text);
      if (doc?.spawnedFrom?.sessionId === self) started.push({ title: oneLine(doc.spawnedFrom.title || doc.title), at: Number(doc.createdAt) });
    } catch { /* an unreadable file clears nothing */ }
  }
  return started;
}

// The assignments a gate session was recorded for on this computer (programme.cjs gate-session), for the
// governed repository at `cwd`: { assignment, at } (`at` the record's last write). None when there is no
// governed repository or the records cannot be read: an unread record clears nothing.
function boundAssignments(cwd, { home } = {}) {
  try {
    const scripts = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');
    const root = require(path.join(scripts, 'programme-refresh-trigger.cjs')).governedRoot(cwd);
    if (!root) return [];
    const repository = String(JSON.parse(fs.readFileSync(path.join(root, '.github', 'toolkit-programme.json'), 'utf8').replace(/^\uFEFF/, '')).repository || '');
    const records = require(path.join(scripts, 'programme-attention-cache.cjs')).readGateSessions(repository, home ? { home } : {});
    return boundOf(records);
  } catch { return []; }
}
// The records with a session bound, as `waitingLaunches` reads them.
const boundOf = records => (records || []).filter(record => record.sessions.length && !record.closed).map(record => ({ assignment: record.assignment, at: Date.parse(record.at) }));

// This chat's waiting launches: { entries, begun, note }, `begun` the starts that went through. The note says why none
// could be read. The transcript and session are this chat's own (CLAUDE_CODE_SESSION_ID), or the ones a hook was given; `cwd` names the
// repository whose gate-session records are read.
function read(environment, { nowMs = Date.now(), localAppData, home, cwd = process.cwd(), file = route().transcriptFor(environment), sessionId = environment.CLAUDE_CODE_SESSION_ID, windowBytes } = {}) {
  if (!file) return { entries: [], note: 'no transcript for this chat was found (CLAUDE_CODE_SESSION_ID), so refused session starts were not checked' };
  let scan;
  // The start calls the turn-end check reads (its scanTranscript), so both skip copied rows by one rule:
  // a branch's copied rows never count, and a continuation's count unless the chat they name went on.
  try { scan = require('./toolkit-owed-check-hook.cjs').scanTranscript(file, sessionId, nowMs, { windowBytes }); } catch { return { entries: [], note: `this chat's transcript could not be read (${path.basename(file)}), so refused session starts were not checked` }; }
  const given = { ...scan.starts, nowMs };
  // `controller`: this chat acted as the controller (the owed check's own test, scanTranscript).
  const controller = scan.controller === true;
  const starts = scan.turns.at(-1)?.starts === true;
  const { entries: first, denied } = waitingLaunches(given);
  // Every assignment a start here named and that is not to be asked for as a gate nobody tried: launched, held (the
  // owner said No), or denied by the safety check and so waiting under its own brief.
  const assigned = [...scan.launchedAssignments, ...[...denied, ...first.filter(entry => entry.kind === 'denied')].map(entry => entry.assignment).filter(Boolean)];
  const begun = given.calls.filter(call => !given.errors.has(call.id) && /session_id: local_/.test(textOf(given.results.get(call.id)))).map(startOf);
  // `cut`: only the newest part of a very long transcript was read, so an older start is not among these.
  const cut = scan.window !== null;
  if (!first.length && !denied.length) return { cut, entries: [], denied: [], begun, note: null, controller, starts, assigned };
  // Only the session files written since the oldest refusal can clear one.
  const startedTitles = startedFromHere(environment, Math.min(...[...first, ...denied].map(entry => entry.at)), { localAppData });
  const open = waitingLaunches({ ...given, startedTitles, bound: boundAssignments(cwd, { home }) });
  // `ended`: those a turn end found over. `denied`: those of the last day.
  const memory = memoryOf(sessionId, home);
  const ended = endedOf(memory);
  const off = droppedOf(memory);
  return { cut, entries: open.entries.filter(entry => !ended.includes(entry.id) && !off.includes(entry.id)), dropped: open.entries.filter(entry => off.includes(entry.id)).map(entry => ({ ...entry, reason: memory.dropped[entry.id].reason })), denied: open.denied.filter(entry => nowMs - lastTry(entry) <= WINDOW_MS), begun, note: null, controller, starts, assigned };
}

// How much of the end of the transcript is read to tell a turn under way (turnUnderWay).
const TAIL_BYTES = 256 * 1024;
// How far back the prompt hook reads to find the start of an opening row the tail cut (PR 2097 G2 L2): the
// 7 owner rows over 256 KB on the owner's computer from 20 Nov to 14 Dec 2026 all carried a pasted image.
// A longer row drops the advice, and the turn-end missed-turn stop still tells the controller.
const ROW_BYTES = 32 * 1024 * 1024;

// Whether `cwd` is in a repository whose GitHub governance is on: the only place the owed check runs, and so the only
// one where a gate is told to be parked.
function governed(cwd, governanceState) {
  const root = require('../../skills/github-program-reconciler/scripts/programme-refresh-trigger.cjs').governedRoot(cwd);
  return Boolean(root) && require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs').githubGovernanceOn(root, governanceState ? { governanceState } : {});
}

// A hook input's chat, { file, sessionId }, where the owed check runs: a chat with a transcript, in a
// repository whose GitHub governance is on (not read again where the caller knows it: `known`), not started by a
// Toolkit launcher; else null.
function governedChat(input, { environment, governanceState, known = false }) {
  if (!input || typeof input !== 'object') return null;
  const file = typeof input.transcript_path === 'string' && input.transcript_path ? input.transcript_path : null;
  const sessionId = typeof input.session_id === 'string' && input.session_id.trim() ? input.session_id : null;
  if (!file || !sessionId) return null;
  const { LAUNCHER_MARKERS } = require('./toolkit-governed-repo.cjs');
  if (LAUNCHER_MARKERS.some(name => String(environment[name] || '').trim())) return null;
  return known || governed(input.cwd, governanceState) ? { file, sessionId } : null;
}

// Only the controller's chat counts, as the owed check decides it: never a gate session (its first message
// is a gate brief; G2 PR 1815 M1).
const gateChat = file => Boolean(route().declaredGate(route().parseBrief(route().readTranscript(file, { brief: true, served: false }).brief)));

// The context for the controller right after the app refused one of its session starts (#1467 row 40), from
// the start_session hook's PostToolUseFailure event (Claude Code sends an MCP tool's error result there, with
// the result text as `error`). A refusal that waits for the owner (go or desktop) waits for a turn the
// owner's own message opens, and an owner message sent while this turn runs joins it and opens none, so the
// controller is told to keep chained background work short until the start runs and never to retry it in
// this turn. For a start whose gate the owner said No to before this try it gives that step instead: no message
// starts it. The failure it prevents: the advice reached the controller only inside an owed-check stop, so in
// a turn that refused a start and owed nothing else the controller chained long background work and the
// start waited behind it. '' outside the chats promptContext serves (governance on, no launcher, not a gate,
// acted as the controller), for any other error, and when anything cannot be read: it is advice. Accepted
// gap: a start the auto mode classifier denies fires PermissionDenied, which cannot add context, so the
// owner's line and the next owner turn's context still carry that one.
function refusalContext(input, { environment = process.env, nowMs = Date.now(), governanceState, home } = {}) {
  try {
    if (!START.test(String(input?.tool_name || ''))) return '';
    const kind = refusalKind(input.error);
    if (kind !== 'go' && kind !== 'desktop') return '';
    const chat = governedChat(input, { environment, governanceState });
    if (!chat || gateChat(chat.file)) return '';
    const scan = require('./toolkit-owed-check-hook.cjs').scanTranscript(chat.file, chat.sessionId, nowMs);
    if (scan.controller !== true) return '';
    const title = oneLine(input.tool_input?.title) || 'this session';
    const tried = startOf({ input: input.tool_input });
    const held = heldStart(new Map(waitingLaunches({ ...scan.starts, nowMs }).denied.map(entry => [entry.own, entry])), tried.title || `proposal:${tried.proposal}`, tried);
    if (held) return `Toolkit: the app refused ${title}, whose gate the owner had said no to before. ${HELD_STEPS[held.kind]}`;
    if (windingDown(memoryOf(chat.sessionId, home))) return `Toolkit waiting session start: the app refused ${title}, and the owner chose to wind this chat down, so do not try it again here: it is left to the next controller chat.`;
    return [`Toolkit waiting session start: the app refused ${title}; it waits for a turn the owner's own message opens, and an owner message sent while this turn runs joins it and opens none.`,
      'Keep chained background work in this turn short until it starts: no long waits, watchers or sleeps chained after this, so this turn can end.',
      'Never retry it in this turn; the owner owes no go-ahead for it.'].join(' ');
  } catch { return ''; }
}

// Who opened the turn this prompt starts: 'owner', 'event' (a side-session event), 'unsure' (the owner, as far as
// the hook can tell), 'unmarked' (its row does not say) or null. Where the app wrote the prompt's opening row
// (promptOpening), the row decides and
// never the text (#2069 S1). With none (Claude Code from 2.1.347 writes it after the hook), only what the app
// itself marks in the text can be told apart, so the advice says what to do if someone else sent the message. The
// failure it prevents: in the 14 days to 19 Dec 2026 no owner turn on those versions was told of its waiting starts (none
// of 89).
const NOT_OWNERS = /^\s*<(?:system-reminder|task-notification|cross-session-message|agent-message|ci-monitor-event|scheduled-task)\b/;
function openedBy(opening, input) {
  if (opening) return ownerOpening(opening) ? 'owner' : sideEventOpening(opening) ? 'event' : ['person', 'unnamed'].includes(senderOf(opening)) ? 'unmarked' : null;
  if (typeof input.prompt_id !== 'string' || !input.prompt_id || typeof input.prompt !== 'string') return null;
  if (sideEventText(input.prompt)) return 'event';
  const { author } = require('./toolkit-claude-owner-prompt.cjs').ownerPrompt(input);
  return author === 'other' || NOT_OWNERS.test(afterReminders(input.prompt) ?? input.prompt) ? null : 'unsure';
}

// What the app refused earlier, for the top of a turn `by` opened.
function refusedText(entries, by) {
  if (!entries.length) return '';
  const desktop = entries.filter(entry => entry.fallback === true);
  return [`Toolkit waiting session starts: the app refused ${entries.length === 1 ? 'this session start' : `these ${entries.length} session starts`} earlier, and they wait for a turn the owner's own message opens, ${by === 'event' ? 'or a side-session event right after one, as this is' : 'which this message does'}.`,
    `Start ${entries.length === 1 ? 'it' : 'them'} first, before any other tool call, each with its same title and brief: ${titlesOf(entries, toldAs)}. Briefs: ${listCommand()}.`,
    `If one is refused again, never retry it in this turn${desktop.length ? `; for ${titlesOf(desktop, toldAs)}, tell the owner in one plain line to start it in the desktop app (the app's own fallback)` : ''}. The owner owes no go-ahead for them.`].join(' ');
}

// Whether a session start came in a turn after the one whose end was saved (`mark`, its `turn` as "<turn index>:<opening
// ms>"), or null where that turn is further back than ROW_BYTES, or 'late' where the time
// ran out first (`until`). Then the saved turn end no
// longer says what waits: a start denied since waits under its own brief, so it is not asked for again as a gate
// nobody tried, nor is one made since asked for twice
// (PR 2225 G2 M1: a turn interrupted, or whose check crashed or was cut off, saves nothing). Turns, not clocks, decide:
// the saved turn is found by its number however long it was (#1808 row 188), and only a row older than it by number
// and by time ends the look, since a clock put back stamps later turns earlier.
function overtaken({ file, sessionId }, mark, until) {
  const [index, opened] = typeof mark?.turn === 'string' ? mark.turn.split(':').map(Number) : [];
  if (!Number.isFinite(opened)) return true;
  const rows = require('./toolkit-transcript-tail.cjs').entriesBack(file, { wanted: /"turnPosition"|start_session/, limit: ROW_BYTES, until });
  let started = false;
  for (let next = rows.next(); ; next = rows.next()) {
    if (next.done) return next.value === null ? 'late' : next.value ? true : null;
    const row = next.value;
    if (typeof row.sessionId === 'string' && row.sessionId !== sessionId) continue;
    if (triedIn(row)) started = true;
    if (!turnOpening(row)) continue;
    const at = Date.parse(row.timestamp);
    if (row.turnPosition.turnIndex === index) { if (at === opened) return false; } else if (started || (at < opened && row.turnPosition.turnIndex < index)) return true;
  }
}
const triedIn = row => row?.type === 'assistant' && Array.isArray(row.message?.content) && row.message.content.some(part => part?.type === 'tool_use' && START.test(String(part.name || '')));
const memoryOf = (sessionId, home) => require('./toolkit-owed-check-hook.cjs').chatMemory(sessionId, { home }).read();
const CUT = 'Only the newest part of this chat\'s transcript was read, so a start refused before it is not counted.';
// What the owner's `wind-down yes` leaves out of every line from now on, or '': the starts that wait at this moment, read
// from the chat's own transcript, and the gates the last turn end named that no start since was for (PR 2327 G2 L10: it
// named that turn end's starts, so one started since read as left out and one first refused since was missing). Where the
// transcript cannot be read it says so and names what that turn end did. A read that failed or was cut is said even with
// nothing to name, since none found is then not none waiting (PR 2338 G2 L2).
function leftOut(memory, environment, { sessionId, ...options }) {
  const found = read({ ...environment, CLAUDE_CODE_SESSION_ID: sessionId }, options);
  const names = found.note ? [...(Array.isArray(memory?.refused) ? memory.refused : []).map(toldAs), ...untriedStarts(memory).map(entry => entry.name)]
    : [...found.entries.map(toldAs), ...stillUntried(memory, found)];
  const see = `See the refused ones with ${listCommand()}.\n`;
  const cut = found.cut ? ` ${CUT}` : '';
  if (found.note) return `This chat's transcript could not be read, so ${names.length ? `these are the ones its last turn end named, and a start made or refused since is not counted: ${titlesOf(names, name => name)}. ${see}` : 'the starts that wait now are not known, and its last turn end named none.\n'}`;
  if (!names.length) return cut ? `No start that waits was found.${cut}\n` : '';
  return `Left out from now on, and named again after a \`wind-down no\`: ${titlesOf(names, name => name)}.${cut} ${see}`;
}
// The gates the last turn end named, by name, that no start tried since is for, whether it went through, waits or was
// refused by the owner (`found`, read). A name of several tasks keeps the ones left. The names are the turn end's own:
// "the next gate of #6, #9", "the build of #7", "the review of PR #21 (#7)", "the agent UAT of #34", "g1-7-a on #7".
function stillUntried(memory, { entries, denied, begun, assigned }) {
  const { launchPrs, taskOf } = require('./toolkit-owed-ready-line.cjs');
  const used = new Set(assigned.map(assignmentId));
  const since = [...begun, ...entries, ...denied].filter(entry => !(lastTry(entry) <= memory?.checked_at));
  const builds = new Set(since.filter(entry => entry.gate === 'G0' || entry.gate === 'G1').map(entry => taskOf(entry.assignment)));
  const reviews = since.filter(entry => entry.gate === 'G2').map(entry => ({ task: taskOf(entry.assignment), prs: launchPrs(entry.brief) }));
  const uats = new Set(since.map(entry => entry.agentUat?.issue).filter(Boolean));
  const reviewOf = name => { const [, prs = '', task = ''] = /^the (?:review|recheck) of (?:PR (#\d+(?:, #\d+)*))?(?: ?\(?#(\d+))?/.exec(name) || []; return prs || task ? { prs: numbersOf(prs), task: Number(task) } : null; };
  const untried = untriedStarts(memory, { assigned });
  return untried.flatMap(({ name }) => {
    const review = reviewOf(name);
    if (review) {
      const left = review.prs.filter(number => !reviews.some(made => made.prs.includes(number)));
      // A start that names no pull request may be for any of its task's reviews, so it ends one only where that is the one.
      const alone = untried.filter(other => reviewOf(other.name)?.task === review.task).length === 1;
      return (review.prs.length ? left.length : true) && !(alone && reviews.some(made => !made.prs.length && made.task === review.task)) ? [name] : [];
    }
    const uat = /^the agent UAT of #(\d+)/.exec(name);
    if (uat) return uats.has(Number(uat[1])) ? [] : [name];
    const next = /^(the (?:next gate|build)[^#]*)(#\d+(?:, #\d+)*)(.*)$/.exec(name);
    if (next) {
      const left = numbersOf(next[2]).filter(number => !builds.has(number));
      return left.length ? [`${next[1]}${left.map(number => `#${number}`).join(', ')}${next[3]}`] : [];
    }
    return used.has(assignmentId(name)) ? [] : [name];
  });
}
const numbersOf = text => [...text.matchAll(/#(\d+)/g)].map(match => Number(match[1]));
// The waiting starts a turn end found over, by call id, as that memory holds them.
const endedOf = memory => (Array.isArray(memory?.ended) ? memory.ended : []);
// The ones the controller dropped, by call id: { id: { at, reason } }.
// The newest drops, by count and never by age: a clock that jumped ahead for a while would bring a dropped start back.
const droppedIn = memory => Object.fromEntries(Object.entries(memory?.dropped || {}).slice(-50));
const droppedOf = memory => Object.keys(memory?.dropped || {});
// What a turn end keeps of the starts in that memory: those over, those dropped (from `previous`) and those that wait.
function toKeep({ ended, waiting }, previous) {
  const dropped = droppedIn(previous);
  return { ...(ended.length ? { ended } : {}), ...(Object.keys(dropped).length ? { dropped } : {}),
    ...(waiting.length ? { refused: waiting.map(({ title, at, proposal, fallback }) => ({ title, at, ...(proposal ? { proposal } : {}), ...(fallback ? { fallback } : {}) })) } : {}) };
}
// Why the agent UAT of #issue has not started, by `found` (read), or null where no refused start of it is known.
function uatNotStarted(found, issue) {
  const of = list => (list || []).find(entry => entry.agentUat?.issue === issue);
  const told = (entry, how, next) => `The agent UAT start for #${issue}, "${entry.title}", was refused by ${how}. Nothing was written. ${next}, then record STARTED.`;
  const waits = of(found.entries), dropped = of(found.dropped), denied = of(found.denied);
  if (waits) return told(waits, 'the app and has not started since', 'It waits for the owner\'s next message, which needs no ask: start it first in that turn, before any other tool call');
  if (dropped) return told(dropped, `the app and then dropped (${dropped.reason}), so it has not started`, 'Start it anew in a turn the owner\'s own message opens');
  return denied ? told(denied, 'the owner and has not started since', 'Only the owner brings it up again: wait for their yes, start it in the turn it opens') : null;
}
const windingDown = memory => new (require('./toolkit-owed-check-wind-down.cjs').WindDown)(memory?.wind_down).winding;
// The gates the last turn end named and nobody started (the owed check's `memory`, `starts`: { name, id }), less those
// a start here named since.
function untriedStarts(memory, { assigned, denied } = {}) {
  // A start denied or held since that turn end (its own end was cut off) may be one of them under another name.
  if ((denied || []).some(entry => lastTry(entry) > memory?.checked_at)) return [];
  const starts = memory?.starts;
  const used = new Set((assigned || []).map(assignmentId));
  return (Array.isArray(starts) ? starts : []).filter(entry => typeof entry?.name === 'string' && !(entry.id && used.has(entry.id)));
}
function untriedText(starts) {
  if (!starts.length) return '';
  const parked = starts.some(entry => entry.id) ? ` Parked: ${require('./toolkit-owed-parked-gates.cjs').PARK}.` : '';
  return `Toolkit gates to start: the last turn end named ${titlesOf(starts, entry => `${entry.name}${entry.id ? ` (parked, assignment id ${entry.id})` : ''}`)}. The app allows session starts in this turn, so start each one still needed first, before other work.${parked} If one is refused, never retry it in this turn. The owner owes no go-ahead for them.`;
}

// The turn this prompt opens: { by (openedBy), rows (this chat's own at the transcript's end) }, or null where none can
// be read, nobody it can tell opened one, or a turn is under way, which the message then joins.
function openedTurn(input) {
  const { readTail } = require('./toolkit-transcript-tail.cjs');
  const { transcript_path: file, session_id: sessionId, prompt_id: promptId } = input;
  // A message longer than the tail (a pasted image: PR 2097 G2 L2) has its opening row cut at the tail's
  // start, so that row is read whole once more, as far back as ROW_BYTES.
  for (const wholeLine of [0, ROW_BYTES]) {
    const tail = readTail(file, TAIL_BYTES, { wholeLine });
    if (!tail) return null;
    const rows = tail.entries.filter(row => typeof row?.sessionId !== 'string' || row.sessionId === sessionId);
    const opening = promptOpening(rows, promptId);
    if (!opening && !wholeLine && !tail.complete && typeof promptId === 'string' && promptId) continue;
    const by = openedBy(opening, input);
    return by && !turnUnderWay(rows) ? { by, rows } : null;
  }
  return null;
}

// Whether one of `rows` is a session start that came back as an error.
function refusedIn(rows) {
  const tried = new Set(rows.filter(triedIn).flatMap(row => row.message.content.map(part => part?.id)));
  return rows.some(row => row?.type === 'user' && Array.isArray(row.message?.content) && row.message.content.some(part => part?.type === 'tool_result' && part.is_error === true && tried.has(part.tool_use_id)));
}
const OUT_OF_TIME = () => `Toolkit waiting session starts: this computer ran out of time checking for session starts that wait for the owner's message, so any there are is not named here. See them with ${listCommand()} and start each one it lists first, with its same title and brief; the next turn end names any gate still to start. The owner owes no go-ahead for them.`;

// The context for the top of a turn the app allows session starts in (#1467 S1, M3 rows 4 and 5): this chat's
// waiting launches and the gates its last turn end named but nobody started, to start first, before any other tool
// call. Such a turn is the owner's, or a side-session event right after one (openedBy); over Remote Control the app
// refuses starts in that event too, so one refused there waits for the owner's message. '' in any other turn, when
// a turn is under way (the message joins it and starts nothing, F5), outside a repository whose GitHub governance
// is on (where the owed check runs), in a session a Toolkit launcher started, in a gate session or a chat that has
// not acted as the controller (the owed check's own two tests), when nothing waits, and when anything cannot
// be read: it is advice, so a failure only drops it. With no `room` for the scan (a computer at full load starts the
// hook late) it says what the last turn end saved in its memory, which only a governed controller's chat has, and where
// that no longer holds, that the time ran out and how to see the list (#1808 row 123); a turn
// after a side-session event is then left to its turn end (PR 2219 G2 L7: the line was dropped without a word). Cost per message in a governed repository: one read of
// the transcript's last 256 KB and, when no turn is under way, one scan of the whole transcript (the owed check's
// scanTranscript, about 0.55 s for a 39 MB transcript on the owner's computer) plus, only when a refusal is found,
// the desktop session files written since it.
function promptContext(input, { environment = process.env, nowMs = Date.now(), localAppData, home, governanceState, room = true, until } = {}) {
  try {
    const chat = governedChat(input, { environment, governanceState, known: !room });
    const turn = chat && openedTurn(input);
    if (!turn || turn.by === 'unmarked') return '';
    const { file, sessionId } = chat;
    const { by, rows } = turn;
    const memory = memoryOf(sessionId, home);
    // Left to the next controller chat, and named again after a `wind-down no`.
    if (windingDown(memory)) return '';
    const said = (...texts) => {
      const all = texts.filter(Boolean);
      if (all.length && by === 'unsure') all.push('If another session or the app sent this message, start none of them now.');
      return all.join(' ');
    };
    const answer = (entries, starts) => said(refusedText(entries, by), untriedText(starts));
    if (!room) {
      if (by === 'event') return '';
      if (memory && overtaken(chat, memory.mark, until) === false) {
        return answer((Array.isArray(memory.refused) ? memory.refused : []).filter(entry => nowMs - entry.at <= WINDOW_MS), untriedStarts(memory));
      }
      // A chat this check keeps a memory of is a controller's; another is one only where a start of its own was refused.
      return require('./toolkit-owed-check-hook.cjs').controllersChat(sessionId, { home }) || (refusedIn(rows) && !gateChat(file)) ? said(OUT_OF_TIME()) : '';
    }
    if (gateChat(file)) return '';
    const { entries, denied, note, controller, starts, assigned } = read(environment, { nowMs, localAppData, home, cwd: input.cwd, file, sessionId });
    if (note || controller !== true) return '';
    // `starts` is the newest turn's: the one before an event whose row is not written yet, else the event's own.
    if (by === 'event' && (!starts || entries.some(entry => entry.kind === 'desktop'))) return '';
    // A start the safety check denied, newly made since that turn end, may be one of its gates under another name.
    const since = [...denied, ...entries.filter(entry => entry.kind === 'denied')];
    const named = by === 'event' ? entries.filter(entry => !ownerTurnOnly(entry)) : entries;
    const past = memory ? overtaken(chat, memory.mark, until) : true;
    // Out of time only for the gates nobody tried yet: said where the last turn end named any.
    if (past === 'late' && untriedStarts(memory).length) return said(refusedText(named, by), OUT_OF_TIME());
    return answer(named, past === false ? untriedStarts(memory, { assigned, denied: since }) : []);
  } catch { return ''; }
}

const USAGE = 'Usage: node repo/scripts/toolkit-claude-waiting-launches.cjs list | drop <ref> --because "<reason>"\n';
// `list`: this chat's waiting launches, from its own transcript and the desktop app's started sessions. `drop` takes one
// off for good, with the reason kept beside it: a later try the app refuses waits again as its own.
function main(argv = process.argv.slice(2), { environment = process.env, stdout = process.stdout, nowMs = Date.now(), localAppData, home, cwd, windowBytes } = {}) {
  const [command, ref, flag, reason, ...rest] = argv;
  const drops = command === 'drop' && ref && flag === '--because' && oneLine(reason) && !rest.length;
  if (!drops && !(command === 'list' && argv.length === 1)) { stdout.write(USAGE); return 2; }
  const { entries, dropped = [], note, cut } = read(environment, { nowMs, localAppData, home, cwd, windowBytes });
  if (note) { stdout.write(`Waiting launches cannot be listed: ${note}.\n`); return 1; }
  if (drops) {
    const named = entries.filter(entry => refOf(entry) === ref);
    if (named.length !== 1) { stdout.write(`Not dropped: no waiting start has the ref ${ref}. See them with ${listCommand()}\n`); return 1; }
    const store = require('./toolkit-owed-check-hook.cjs').chatMemory(environment.CLAUDE_CODE_SESSION_ID, { home });
    // Only a turn end of a controller's chat starts that memory, and one that cannot be read is never written over.
    const saved = store.update(memory => memory && ({ ...memory, dropped: { ...droppedIn(memory), [named[0].id]: { at: nowMs, reason: oneLine(reason) } }, refused: (memory.refused || []).filter(entry => entry.at !== named[0].at || entry.title !== named[0].title) }));
    stdout.write(saved ? `Dropped: ${toldAs(named[0])}. It is not named or started again; start it anew if it is wanted after all.\n` : 'Not dropped: this chat\'s owed-check memory could not be read or saved. Try again after its next turn end.\n');
    return saved ? 0 : 1;
  }
  const lines = entries.length ? [line(entries), ...entries.map(describe), `One no longer wanted: ${dropCommand('<ref>')}`] : ['No waiting launches.'];
  if (entries.length && windingDown(memoryOf(environment.CLAUDE_CODE_SESSION_ID, home))) lines.unshift('The owner chose to wind this chat down, so start none of these here.');
  stdout.write(`${[...lines, ...dropped.map(entry => `Dropped: ${toldAs(entry)} (${entry.reason})`), ...(cut ? [CUT] : [])].join('\n')}\n`);
  return 0;
}

module.exports = Object.freeze({ HELD_STEPS, WINDOW_MS, boundOf, coverOf, droppedIn, droppedOf, endedOf, governed, leftOut, line, listCommand, main, openedTurn, ownerOpening, promptContext, promptOpening, read, refusalContext, refusalKind, sideEventOpening, startedFromHere, toKeep, turnEnd, turnRefused, turnUnderWay, uatNotStarted, waitingLaunches, without, workOf });

// Run once this file has loaded: a module a command reads loads this one again by name, which Node refuses while the
// running program is still loading and its exports are frozen.
if (require.main === module) setImmediate(() => { process.exitCode = main(); });
