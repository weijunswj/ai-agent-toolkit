#!/usr/bin/env node
'use strict';

// Turn-end (Stop) owed check for Claude Code: the controller's session in a governed repository is
// stopped, with the exact steps, when this turn leaves owed work behind, and again while it stays
// unanswered (every turn end once a day old, else daily; see below):
// - steps waiting on the owner that can run now (a decision, a merge OK owed for a merge held for the
//   owner, an OK to close, a test whose needed Toolkit version this computer's app has), from the attention
//   cache's owner steps (programme-owner-steps.cjs). A held merge is its own step, never folded into a test.
//   The failure it prevents: an owner step that can run sits unseen because nobody reminds the owner.
//   Besides the stops, while any such step is open every other turn end of a chat the owner started
//   shows the owner one "Waiting on you:" line per step (a systemMessage), until the controller's record
//   removes it from the cache; an answer in chat alone never clears it. Accepted gap: the turn end right
//   after a stop shows no line (the host says it follows a block); the stop told the controller to name
//   each step in that closing message;
// - findings due: open programme findings new for 4 hours or more (24 for the catch-all codes; at once for
//   those due the same turn: a pull request ready to board a train while a landing is in flight, a bot's
//   pull request), or acknowledged past their due time, from this computer's attention cache, listed one
//   line per code so every code is named (two or more of a code as one line: the count and the oldest);
// - acknowledged findings whose next step is the owner's (ack --owner), within their due time: each ack
//   listed once, for that turn's Needs-you list, with a check of the evidence before naming an owner test;
// - gate sessions due: open CLOSE_DUE findings (a finished gate whose session close is not recorded), except
//   one whose chat this computer recorded at work under another open assignment (chatWorksOn, INT-TK421-1727).
//   Before a stop that would show either from the cache, the parent document is read once live
//   (parentRecheck, within 8 seconds): an entry the parent shows answered since the cache was written
//   drops, and one the parent does not hold at all stays; a failed read keeps the cached ones, with a note;
// - finished side sessions: sessions this one started in the Claude desktop app that are not archived,
//   not running, have every pull request merged or closed and no step waiting on the owner, except one at
//   work under a newer assignment (chatWorksOn);
// - archives the app refused: a finished side session whose archive_session call this chat's own rows
//   show refused twice (the call, then the one retry: with the input the refusal quotes, or, for live
//   work, after the session was asked to stop its background tasks). It leaves the
//   side list, is listed once so the owner gets the chat's name and link to archive it by hand, and is
//   never asked for again in this chat. The failure it prevents: a session the app will not archive is
//   asked for again at every later stop, so the controller keeps calling a refused tool. Read from each
//   call's is_error field only, never its text. Accepted gaps: a gate session due to close (CLOSE_DUE
//   names no session id) is not tied to its refusals, so the controller acknowledges that finding; two
//   refusals for a passing reason (live work, an owner's no) also list the session, which the owner then
//   archives by hand;
// - gate records owed: a gate this session launched with no `programme.cjs gate-session` record, and an
//   archived gate session whose close is not recorded. A record is what programme.cjs accepted, read
//   from this computer's own cache (programme-attention-cache.cjs), never the words of a command. A
//   gate held at its first turn (heldBrief) owes its record only once it was sent its go-ahead. Also an
//   assignment with no launch recorded (#1467): `assign` and `reopen` keep the assignment on this computer
//   with no host, and one still with no host and no session 30 minutes on, that no launch or waiting start of
//   this chat names, is listed ("no launch recorded here: start, record or close it") until its launch, an
//   interrupt, a successor or its close is recorded. The failure it prevents: a planned launch the controller
//   never tried was listed nowhere. It says "no launch recorded", not "never launched": after a takeover an
//   earlier chat may have launched it unrecorded, and an assignment that ended on another computer is closed
//   here with gate-session --closed (the step names both).
// - ready pull requests left waiting: read live from GitHub at this turn end (landingRead: the open list
//   and one batched boarding read with gh, within 8 seconds), each ready pull request the landing rule
//   says should be landing now (LAND_DUE with main free, TRAIN_BOARD_DUE while a landing is in flight).
//   From the same read, the round cap's holds (reviewCapItems, review-cap.cjs): a PASS whose findings
//   land as rows (round-1 Lows marked row or text, any finding from round 2) and have no row, or a
//   `then=text` Low's row not ticked, or whose count lines or findings block do not read.
// - landed tasks whose agent UAT has not started: the attention cache's agent_uats list, patched on
//   each accepted controller write, so recording a merge with its UAT owed stops that same turn end.
// - governance rows not read: the parts a governance table on this computer could not read, which it
//   showed from Toolkit's own records (toolkit-governance-parts.cjs unreadOf), until a read takes them
//   off; in a controller's session only (toolkit-owed-check-governance.cjs unreadRows).
// - the programme file behind this Toolkit: the merged programme file's min_toolkit below the release
//   this check runs from, or a value a newer release derives missing, once per release; in a
//   controller's session only (toolkit-owed-check-governance.cjs programmeBehind).
// - ready work nobody is on (row 10), in a Claude desktop controller chat only: FIX_DUE, an open PR whose
//   newest verdict at its head is a FAIL or a PASS the round cap reads as a fix owed (round 1 with Lows or
//   open Mediums) while its builder session
//   (the cache's record, else a session this chat started that the app shows with that PR) sits idle with
//   no message from this chat since the verdict; RESULT_UNREAD, a session this chat started that ended a turn
//   that did work with nothing done about it here since (no message to it, archive or programme.cjs
//   record naming it after that turn ended). Its turns since this chat last acted on it are read from
//   its own transcript: it is listed when any of them did work (a turn with no tool call, a
//   background-task wake that wrote and sent nothing, or a turn this chat's message started that wrote
//   nothing, is no result), naming the end of the newest working turn; a transcript that cannot be read
//   is listed, with a note. Also a message from such a session with nothing sent to it, archived or
//   recorded for it here since, once per message.
// - session starts the app refused (toolkit-claude-waiting-launches.cjs) are never owed and never the
//   owner's step (#1467 S1): every turn end that does not stop shows the owner one line naming the starts
//   their next message starts, and a stop for other work tells the controller not to retry them. Only a
//   turn the owner opened that ends with one still waiting from before it stops (waitmiss), once per such
//   turn, so the controller starts it first at the next owner turn; a message the owner sends into a
//   running turn opens no turn and stops nothing. A start item a waiting launch already covers (its task, its
//   agent UAT, its review) is not owed (#2069 S2), and in a turn the owner's own message did not open, where
//   the app may refuse starts, the stop asks for one start_session call per start and none again before the
//   owner's next message: the refusal is the record, and the waiting launch then covers it.
// - a stop that would show cached findings or closes reads the parent document once first, live and
//   read-only (parentRecheck, within 8 seconds): what the parent shows answered drops, the rest stays.
// - tasks whose prerequisites cleared (INT-TK421-1529), in a controller's session: the attention cache's
//   tasks that wait only on tasks closing or pull requests merging (its `waits`), each prerequisite read
//   live and read-only in one GraphQL request (unblockRead, sharing one 8-second deadline with the parent
//   re-check, so with the landing read's own 8 seconds the live reads take at most 16 of the hook's 30);
//   a task whose every prerequisite cleared is named first for the next free lane, before the next sweep
//   raises UNBLOCKED; one that waited only on its own pull request never left its lane, so it is named to
//   continue in its own lane (#1467). The failure it prevents: a task freed between sweeps sat for up to a
//   sweep while lanes idled.
// - free build slots (#1467), in a controller's session, from the same live landing read and the attention
//   cache's builds and pick order: one pick per free slot under the open-PR cap, leaving out a task whose own
//   ready pull request waits to land (toolkit-owed-landing-items.cjs freeSlots).
// - pull requests whose head moved with no review running (#1808, INT-TK421-1703), in a controller's
//   session, from the same live landing read: every open pull request whose head moved past its last
//   passing review by more than a clean main merge or a version-only bump (g2-verdict.cjs movedPast with
//   the carry reader, the judge `toolkit-merge-train.cjs find` uses), while no review of that head is
//   assigned or running: no G2 this chat launched for it after that PASS (parked ones included, archived
//   ones not), and no open G2 assignment recorded on this computer after that PASS for it (its id naming
//   pr<N>, or its task the attention cache's builders give). It is named whether or not the builder's
//   return was recorded; a ready line for the same pull request and head names it instead. The failure it
//   prevents: on 10 Dec 2026 PR 1977 sat about 30 minutes after a Lows fix round whose report carried no
//   return block, though the train finder already said it needed a delta review.
// - a long chat's wind-down (#1808 row 32, INT-TK421-1691; toolkit-owed-check-wind-down.cjs): a transcript
//   past the read window is read from its newest part; the chat then asks the owner once whether to wind down
//   (`wind-down yes|no` records the answer), and on yes lists any session started after it, leaves out the
//   starts this check would name, and asks once for `controller takeover` at the first quiet point.
// Apart from those bounded gh reads (the landing read, the parent re-check and the prerequisite read), made
// only for a controller's session, it reads only local files (no git or other network call), and it never
// writes to GitHub. It stops a turn when the list has an entry it has not shown this session before; at
// every turn end while an entry unanswered for 24 hours or more stays (a finding or gate close, or a ready
// pull request or agent UAT start whose finding has gone that long, counted since raised or since its
// acknowledgement fell due); and again a day after its last stop while another entry not yet answered
// stays (anything but a finding acknowledged past its due time by under 24 hours, which stops once, and a
// refused archive, which is listed in one stop only). The failure it prevents: a finding never answered
// stays silent for the rest of a long chat after its one stop.
//
// Who counts as the controller is decided the same in every Claude Code entry point (desktop app, CLI in
// a terminal, IDE extensions, headless): no variable the host sets decides it, only this session's
// transcript (its own rows show it acted as the controller, see scanTranscript; its first message is not
// a gate brief) and Toolkit's own launcher marks (toolkit-governed-repo.cjs LAUNCHER_MARKERS). For a
// controller's session, CLAUDE_CODE_HOST_SESSION_ID finds the desktop app's session files; they add the
// finished side sessions section (which can stop a turn by itself) and drop launch records owed for
// sessions the app shows archived. Without them that part is skipped and the rest still runs.
// It never stops a turn when the host says this stop already follows a hook block; that turn end shows the
// owner only the line naming the session starts their next message starts (#1467), when one waits.
// Anything it cannot read is one visible note and never a block. A failed live GitHub read names its cause
// (timed out, or the HTTP status): the agent reads it in any stop of that turn end, and the owner sees it once,
// after LIVE_FAILS_SHOWN turn ends in a row (#1808: a slow computer showed the owner six such notes in three days).
//
// Separately, any governed local chat (not only the controller's) gets one line to the owner at its first
// turn end while this computer's Toolkit permission lines are out of date (permissionsNote); never a stop.
//
// Codex is not covered: it runs toolkit-programme-checkpoint-hook.cjs alone at turn end, which never
// prints; its session start carries the permissions line.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPTS = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');
const STATE_SCHEMA = 'toolkit.owed-check.v1';
const BINDING_FILE = path.join('.github', 'toolkit-programme.json');
const CLAUDE_SESSION = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PR_STATES = new Set(['OPEN', 'MERGED', 'CLOSED']);
// The most of the end of this session's transcript read, so the hook stays inside its timeout; a longer one is read
// from its newest part, and the chat asks the owner once whether to wind down (scanTranscript, WindDown).
const TRANSCRIPT_WINDOW_BYTES = 256 * 1024 * 1024;
// How much of the end of another chat's transcript is read to see when it last went on.
const TAIL_BYTES = 1024 * 1024;
// Desktop session files read per turn end, at most; past it the check says it stopped early.
const SESSION_FILES_MAX = 5000;
const LIST_LIMIT = 12;
// Refused archives remembered as told, per chat, at most.
const TOLD_LIMIT = 500;
// An entry not yet answered stops the controller's turn again this long after the last stop.
const DAY_MS = 24 * 60 * 60 * 1000;
// A launch record is owed right after the launch, so launches older than LAUNCH_WINDOW_MS are not
// checked (an older one predates the check or was settled long ago); archives are checked for a week.
const LAUNCH_WINDOW_MS = 24 * 60 * 60 * 1000;
const ARCHIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
// An assignment kept on this computer with no launch recorded this long after it was given is owed (#1467).
const UNLAUNCHED_MS = 30 * 60 * 1000;

const { freeSlots, movedHeads, oneLine, reviewCapItems } = require('./toolkit-owed-landing-items.cjs');
const { NEXT_GATE, launchPrs, readyLine, taskOf } = require('./toolkit-owed-ready-line.cjs');
const { WindDown } = require('./toolkit-owed-check-wind-down.cjs');
const sha = text => crypto.createHash('sha256').update(text).digest('hex');

function boundRepository(root) {
  try { return String(JSON.parse(fs.readFileSync(path.join(root, BINDING_FILE), 'utf8').replace(/^﻿/, '')).repository || ''); }
  catch { return ''; }
}

// ---- transcript ----------------------------------------------------------------------------------

function toolText(content) {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map(part => (part && typeof part.text === 'string' ? part.text : '')).join('\n') : '';
}

// Whether a shell call runs programme.cjs with --controller: `node <...>/programme.cjs ... --controller`
// as a command it executes, with the script or the flags written out or held in a variable the same call
// sets. A command that only mentions them (a search, a commit message, a file it writes, --help) does
// not count. Accepted gaps, each toward silence: a script file that runs it, a variable set in a loop, by
// `export`, as an array or as a PowerShell splat, a PowerShell variable whose path holds a space, a node
// flag that takes a value, and `cmd //c`. A controller that launched a gate counts without this.
function runsAsController(name, command) {
  if (!/programme\.cjs/.test(command) || !/--controller\b/.test(command)) return false;
  const { scriptCommands, scriptContext } = require('./toolkit-shell-call.cjs');
  let commands;
  try { commands = scriptCommands(command, scriptContext({ tool_name: name, tool_input: { command } })); } catch { return false; }
  const variables = new Map();
  const split = words => words.join(' ').split(/\s+/).map(word => word.replace(/^["']+|["']+$/g, '')).filter(Boolean);
  for (const { words, sourceWords = [] } of commands) {
    // NAME=value (bash), or $name = value and $name=value (PowerShell).
    const assignment = /^\$?([A-Za-z_]\w*)(?:=(.*))?$/s.exec(sourceWords[0] || '');
    if (assignment && (assignment[2] !== undefined || sourceWords[1] === '=')) {
      variables.set(assignment[1], split(assignment[2] ? [assignment[2], ...sourceWords.slice(1)] : sourceWords.slice(sourceWords[1] === '=' ? 2 : 1)));
    }
    const run = words.flatMap(word => {
      const variable = /^\$(?:\{(\w+)\}|(\w+))$/.exec(word);
      return (variable && variables.get(variable[1] || variable[2])) || [word];
    });
    if (!/(?:^|[\\/])node(?:\.exe)?$/i.test(run[0] || '')) continue;
    const script = run.findIndex((word, index) => index > 0 && !word.startsWith('-'));
    if (script < 0 || !/(?:^|[\\/])programme\.cjs$/.test(run[script])) continue;
    const flags = run.slice(script + 1);
    if (flags.includes('--controller') && !flags.includes('--help')) return true;
  }
  return false;
}

// Whether the chat with this session id went on after `sinceMs`, read from its own transcript beside
// this one. False when that transcript is gone or cannot be read.
function wentOn(file, sessionId, sinceMs) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return false;
  const tail = require('./toolkit-transcript-tail.cjs').readTail(path.join(path.dirname(file), `${sessionId}.jsonl`), TAIL_BYTES);
  return (tail ? tail.entries : []).some(row => (row.type === 'user' || row.type === 'assistant') && !row.isSidechain && Date.parse(row.timestamp) > sinceMs);
}

// Whether a brief holds the started session at its first turn (its `First turn:` line names READY); any
// other wording holds nothing, so its record is owed. One reader, shared with the route check.
const { heldBrief } = require('./toolkit-gate-brief.cjs');

// The session a message was sent to: its id, the name or title the app gave it, or that title with the
// `[ref]` the agent listing adds. A message with no text (a bare idle subscription) sends nothing on.
function messageTarget(name, input) {
  if (/(?:^|__)send_message$/.test(name)) return String(input.session_id || '');
  return /(?:^|__)SendMessage$/.test(name) && String(input.message || '').trim() ? String(input.to || '').replace(/ \[[0-9a-f]+\]$/, '') : '';
}

// What this session's own transcript rows show: whether it acted as the controller (a gate it launched,
// or programme.cjs run with --controller), the gate sessions it launched, when a held one was sent its
// go-ahead, and the sessions it archived. Calls the host refused (is_error) do not count, except that
// refused archive_session calls are counted per session in `refused`, over the whole chat (no window, so
// a refusal is never forgotten while the chat lives).
//
// Rows Claude Code copied from another chat do not count:
// - a file copy (the desktop app's Fork, /btw and forked side sessions) keeps the other chat's sessionId;
// - a branch rewrites sessionId and writes forkedFrom on every copied row;
// - a continuation under a new id (the desktop app's rewind of a chat, or a CLI resume with
//   --fork-session) rewrites sessionId and names the old id in requestSessionId on assistant rows. The
//   rows do not say which it was, so they count as this chat's own unless a chat they name went on after
//   this one began; then none of them counts. Accepted gaps, one wrong stop of one chat each: a terminal
//   `/fork` or --fork-session copy, or a desktop side chat the owner rewinds, counts while the
//   controller's chat idles; such a copy in another project folder or worktree counts for good, because
//   the old transcript is not beside it.
// A resume after a restart, and a compaction, keep the session id, so those rows are the chat's own.
//
// It also reads the chat's turn openings and turn-end stops for the waiting launches (#1467 S1): `turns`,
// in order, each opening row (toolkit-claude-waiting-launches.cjs turnOpening: a user row with a turn number,
// never tool results or a compaction summary, #2069 S1) that carries a new turn number, `owner` when it is
// the owner's own message (ownerOpening: origin and turnOrigin human, not meta; a message the owner sends
// into a running turn is a queued_command attachment instead and opens nothing, F5 of the G0 plan);
// `blocks`, the times a Stop hook blocked a turn end (its hook_blocking_error attachment).
//
// A transcript longer than the window (`windowBytes`, #1808 row 32, INT-TK421-1691) is read from its newest part
// only, and `window` says its size and how much was read. Older rows do not count: a launch there is read from the
// gate-session records alone. Accepted gaps until the owner's wind-down: a refused archive older than the window
// may be asked for again; a chat whose controller acts all predate it reads as no controller.
function scanTranscript(file, sessionId, nowMs = Date.now(), { windowBytes = TRANSCRIPT_WINDOW_BYTES } = {}) {
  const out = { file, controller: false, launches: [], archived: [], messages: [], records: [], peers: [], refused: new Map(), starts: { calls: [], results: new Map(), errors: new Set() }, turns: [], blocks: [], window: null };
  let turnIndex = null;
  const size = fs.statSync(file).size;
  let text;
  if (size > windowBytes) {
    text = require('./toolkit-transcript-head.cjs').readSlice(file, size - windowBytes, windowBytes);
    // The part starts mid-line; that partial line is never read.
    const cut = text.indexOf('\n');
    text = cut < 0 ? '' : text.slice(cut + 1);
    out.window = { size, read: windowBytes };
  } else {
    text = fs.readFileSync(file, 'utf8');
  }
  const lines = text.split('\n');
  const errors = new Set();
  const calls = [];
  const results = new Map();
  // When this chat itself began: its first assistant row that was not carried over.
  let beganMs = null;
  const { turnOpening, ownerOpening } = require('./toolkit-claude-waiting-launches.cjs');
  // The messages sessions sent here (peer rows), in order.
  const peers = [];
  for (const line of lines) {
    const began = beganMs === null && line.includes('"type":"assistant"') && line.includes(sessionId) && !line.includes('"requestSessionId"');
    if (!began && !/start_session|Started session|archive_session|SendMessage|send_message|--controller|"is_error":true|\\"success\\":\s*false|"kind":"peer"|"turnPosition"|"hook_blocking_error"/.test(line)) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || row.isSidechain || row.forkedFrom !== undefined || (typeof row.sessionId === 'string' && row.sessionId !== sessionId)) continue;
    const at = Date.parse(row.timestamp);
    if (turnOpening(row) && row.turnPosition.turnIndex !== turnIndex && Number.isFinite(at)) {
      turnIndex = row.turnPosition.turnIndex;
      out.turns.push({ at, owner: ownerOpening(row) });
    }
    if (row.type === 'attachment' && row.attachment?.type === 'hook_blocking_error' && row.attachment.hookEvent === 'Stop' && Number.isFinite(at)) out.blocks.push(at);
    if (row.type === 'user' && row.isMeta === true && row.origin?.kind === 'peer' && CLAUDE_SESSION.test(String(row.origin.from))) {
      peers.push({ from: row.origin.from, at: Date.parse(row.timestamp), id: typeof row.uuid === 'string' && row.uuid ? row.uuid : sha(line).slice(0, 32) });
    }
    const from = typeof row.requestSessionId === 'string' && row.requestSessionId !== sessionId ? row.requestSessionId : null;
    if (began && row.type === 'assistant') beganMs = Date.parse(row.timestamp);
    const content = row.message?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      // Only the chat's own assistant rows are calls it made: a model request body (api-request-blob)
      // repeats old calls with no time (182 sends in the 2-3 Dec chat; G2 L1 on PR 1726).
      if (part.type === 'tool_use' && row.type === 'assistant') calls.push({ ...part, at: Date.parse(row.timestamp), from });
      else if (part.type === 'tool_result') {
        if (part.is_error === true) errors.add(part.tool_use_id);
        results.set(part.tool_use_id, toolText(part.content));
      }
    }
  }
  const { parseBrief, declaredGate } = require('./toolkit-gate-route.cjs');
  const copied = [...new Set(calls.map(call => call.from).filter(Boolean))].some(from => wentOn(file, from, beganMs ?? nowMs));
  for (const call of calls) {
    if (call.from && copied) continue;
    const name = String(call.name || '');
    const input = call.input && typeof call.input === 'object' ? call.input : {};
    const age = Number.isFinite(call.at) ? nowMs - call.at : Infinity;
    const start = /(?:^|__)start_session$/.test(name);
    // The brief as the started session reads it.
    const brief = start ? [input.context === 'fork' ? null : input.background, input.prompt].filter(text => typeof text === 'string').join('\n\n') : '';
    const gate = start ? declaredGate(parseBrief(brief, { opening: false })) : null;
    if (start) {
      // Every start of this chat's own, refused or not, for the waiting launches (#1430 S4).
      out.starts.calls.push(call);
      if (results.has(call.id)) out.starts.results.set(call.id, results.get(call.id));
      if (errors.has(call.id)) out.starts.errors.add(call.id);
    }
    if (errors.has(call.id)) {
      // A refused gate start is still the controller's act (a refused start never launched anything).
      if (gate) out.controller = true;
      // An archive the app refused, counted per session: the call and its one retry.
      const session = String(input.session_id);
      if (/(?:^|__)archive_session$/.test(name) && CLAUDE_SESSION.test(session)) out.refused.set(session, (out.refused.get(session) || 0) + 1);
      continue;
    }
    if (start) {
      // A proposal nobody started is not a launch, nor is a cloud start, whose result names no session
      // of this app (accepted gap).
      const started = /\(session_id: (local_[0-9a-f-]{36})(?:, name: ([^)\n]+))?/.exec(results.get(call.id) || '');
      if (!gate || !started) continue;
      out.controller = true;
      if (CLAUDE_SESSION.test(started[1])) out.launches.push({ session: started[1], gate, title: oneLine(input.title), names: [started[1], started[2], input.title].filter(Boolean), held: heldBrief(brief), age, at: call.at, assignment: parseBrief(brief, { opening: false }).assignment, prs: launchPrs(brief) });
    } else if (/(?:^|__)(?:SendMessage|send_message)$/.test(name)) {
      if (/^\s*\{"success":\s*false/.test(results.get(call.id) || '')) continue;
      const target = messageTarget(name, input);
      if (target) out.messages.push({ target, at: call.at });
      // The first message after the launch is the go-ahead, and the day to record in starts there.
      for (const launch of out.launches) if (launch.held && target && launch.names.includes(target)) Object.assign(launch, { held: false, age, goAheadAt: call.at });
    } else if (/(?:^|__)archive_session$/.test(name)) {
      if (age <= ARCHIVE_WINDOW_MS && CLAUDE_SESSION.test(String(input.session_id))) out.archived.push(input.session_id);
    } else if (/^(?:Bash|PowerShell)$/.test(name) && typeof input.command === 'string' && runsAsController(name, input.command)) {
      out.controller = true;
      // A programme record the controller made, with its time (RESULT_UNREAD reads what it names).
      out.records.push({ command: input.command, at: call.at });
    }
  }
  // Every assignment a launch here named, at any age: such an assignment was launched (#1467).
  out.launchedAssignments = [...new Set(out.launches.map(launch => launch.assignment).filter(Boolean))];
  out.launches = out.launches.filter(launch => launch.age <= LAUNCH_WINDOW_MS);
  out.peers = peers;
  return out;
}

// ---- side transcripts (what a side session's unacted turns did) ------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Project folders searched for a side session's transcript, at most.
const PROJECT_FOLDERS_MAX = 5000;
// A turn's rows end by its turn edge; rows this long after it belong to a later turn.
const EDGE_SLACK_MS = 60 * 1000;
// A question for the owner: the app's question tool, or a turn-end box that asks.
const ASKS = part => String(part.name || '') === 'AskUserQuestion' || (/(?:^|__)wrap_up$/.test(String(part.name || '')) && Boolean(String(part.input?.ask || '').trim()));
// A tool call that leaves something behind for others: a push, a store save, a pull request, issue or
// programme write, or a file edit. A message sent is counted on its own.
const WRITE_COMMAND = /git push|toolkit-store\.cjs save|gh (?:pr|issue) (?:create|comment|edit|merge|close|reopen)|gh api .*(?:-X (?:POST|PATCH|PUT)|--method (?:POST|PATCH|PUT)|-[fF] body)|programme\.cjs (?:checkpoint|handover|bind)/;

// Finds a side session's own transcript by its CLI session ids: beside this chat's transcript first,
// then in the other project folders under the same projects folder (a worktree has its own). Null when
// none is found.
class SideTranscripts {
  #own;
  #folders = null;
  constructor(ownTranscript) { this.#own = ownTranscript; }
  find(ids) {
    for (const id of ids) {
      const beside = path.join(path.dirname(this.#own), `${id}.jsonl`);
      if (fs.existsSync(beside)) return { file: beside, id };
    }
    if (this.#folders === null) {
      const root = path.dirname(path.dirname(this.#own));
      try { this.#folders = fs.readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).slice(0, PROJECT_FOLDERS_MAX).map(entry => path.join(root, entry.name)); }
      catch { this.#folders = []; }
    }
    for (const id of ids) {
      for (const folder of this.#folders) {
        const file = path.join(folder, `${id}.jsonl`);
        if (fs.existsSync(file)) return { file, id };
      }
    }
    return null;
  }
}

// The side session's turns that ended after `sinceMs` and by `endedAt`, read from the end of its own
// transcript: each one's start and what started it (a message, and which session sent it; a
// background-task wake; its brief or another prompt), its tool calls, how many of them wrote something
// or sent a message, how many left something for others (`delivers`: a push, store or GitHub write, a
// message, a question), the background waits it started that had not come back by its end (`waits`) and
// its last reply text (`text`).
// Null when the turn at `endedAt` is not there.
function sideTurns(file, cliId, sinceMs, endedAt) {
  const tail = require('./toolkit-transcript-tail.cjs').readTail(file, TAIL_BYTES);
  if (!tail) return null;
  const rows = tail.entries.filter(row => !row.isSidechain && (typeof row.sessionId !== 'string' || row.sessionId === cliId)
    && Number.isFinite(Date.parse(row.timestamp)) && Date.parse(row.timestamp) <= endedAt + EDGE_SLACK_MS);
  if (!rows.some(row => row.type === 'assistant')) return null;
  // The rows before the tail's first turn start belong to a turn whose start is not in the tail.
  let turn = { from: 'unknown', by: null, tools: 0, writes: 0, sends: 0, delivers: 0, waits: new Set(), lastAt: -Infinity, text: '' };
  const turns = [turn];
  let starts = 0;
  for (const row of rows) {
    const content = row.message?.content;
    const results = Array.isArray(content) && content.length > 0 && content.every(part => part?.type === 'tool_result');
    if (row.type === 'user' && !results && (row.isMeta !== true || row.origin?.kind === 'peer')) {
      const kind = row.origin?.kind;
      turn = { from: kind === 'peer' ? 'message' : kind === 'task-notification' ? 'task' : starts === 0 && tail.complete ? 'brief' : 'other',
        by: kind === 'peer' ? String(row.origin.from || '') : null, tools: 0, writes: 0, sends: 0, delivers: 0, waits: new Set(), lastAt: Date.parse(row.timestamp), text: '' };
      turns.push(turn);
      starts += 1;
      continue;
    }
    turn.lastAt = Math.max(turn.lastAt, Date.parse(row.timestamp));
    // A background wait whose result came back within the turn is no longer running. Claude Code records a
    // result that lands mid-turn as a `queued_command` attachment whose prompt holds the notification.
    if (row.type === 'attachment' && row.attachment?.type === 'queued_command' && turn.waits.size) {
      for (const [, id] of String(row.attachment.prompt ?? '').matchAll(/<tool-use-id>([^<]+)<\/tool-use-id>/g)) turn.waits.delete(id);
    }
    if (row.type !== 'assistant' || !Array.isArray(content)) continue;
    for (const part of content) {
      // The turn's last reply text, where its toolkit-return block sits (the ready line reads it).
      if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) turn.text = part.text;
      if (part?.type !== 'tool_use') continue;
      turn.tools += 1;
      const name = String(part.name || '');
      const command = String(part.input?.command || '');
      if (/(?:^|__)(?:SendMessage|send_message)$/.test(name)) { turn.sends += 1; turn.delivers += 1; }
      else if (/^(?:Edit|Write|NotebookEdit)$/.test(name) || WRITE_COMMAND.test(command)) { turn.writes += 1; if (WRITE_COMMAND.test(command)) turn.delivers += 1; }
      if (ASKS(part)) turn.delivers += 1;
      if (name === 'Monitor' || (/^(?:Bash|PowerShell)$/.test(name) && part.input?.run_in_background === true)) turn.waits.add(String(part.id || ''));
    }
  }
  return turns.filter(item => item.lastAt > sinceMs);
}

// A turn that did no work is no result to act on (INT-TK421-1525, S1): one with no tool call (an
// acknowledgement, "Parked", "Holding", a held session's READY), or a background-task wake that wrote
// nothing and sent nothing. On 2-3 Dec 2026, 36 of 116 stops listed such a turn.
const noWork = turn => turn.tools === 0 || (turn.from === 'task' && turn.writes === 0 && turn.sends === 0);
// A turn that a message from this chat (`self`) started and that wrote nothing only answers that message:
// no new report (#1467 S7).
const onlyAnswers = (turn, self) => turn.from === 'message' && Boolean(self) && turn.by === self && turn.writes === 0;
// A turn that left its own background wait running (a CI watch, a monitor) with no new head, verdict,
// report or question (nothing pushed, saved or written to GitHub, no message, no question) only waits:
// its result comes at a later turn, when the wait returns (#1467; 4 Dec 2026, 00:20-01:05Z, about ten
// stops on parked sessions that edited local drafts and waited on CI). A local file edit alone is no
// result while a wait runs.
const onlyWaits = turn => turn.waits.size > 0 && turn.delivers === 0;

// ---- desktop session files ---------------------------------------------------------------------

// The Claude desktop app's session files (toolkit-claude-desktop-chat.cjs).
const { sessionFiles } = require('./toolkit-claude-desktop-chat.cjs');

const FORMAT_NOTE = 'the Claude desktop app\'s session files are not in the format this check knows, so finished side sessions were not checked';

// Sessions this one started that look finished: not archived, every pull request merged or closed, the
// last turn's summary current, and nothing waiting on the owner. A session with no pull request is left
// to the programme's CLOSE_DUE finding and never guessed. Also which of them are archived, and which
// went on past their first turn.
function finishedSideSessions(self, env, deps) {
  const files = sessionFiles(env, deps);
  const none = note => ({ due: [], archived: new Set(), movedOn: new Set(), started: [], note });
  if (files.length > SESSION_FILES_MAX) return none(`there are over ${SESSION_FILES_MAX} desktop session files, so finished side sessions were not checked`);
  const ownFile = files.find(file => path.basename(file) === `${self}.json`);
  if (!ownFile) return none('this session\'s own file was not found among the Claude desktop app\'s session files, so finished side sessions were not checked');
  let own;
  try { own = JSON.parse(fs.readFileSync(ownFile, 'utf8')); } catch { return none(FORMAT_NOTE); }
  if (own?.sessionId !== self || typeof own.isArchived !== 'boolean' || !Number.isFinite(own.createdAt)) return none(FORMAT_NOTE);
  const due = [];
  const archived = new Set();
  const movedOn = new Set();
  const started = [];
  for (const file of files) {
    if (file === ownFile) continue;
    // A file last written before this session started cannot be a session it started.
    try { if (fs.statSync(file).mtimeMs < own.createdAt) continue; } catch { continue; }
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    if (!text.includes(self)) continue;
    let doc;
    try { doc = JSON.parse(text); } catch { continue; }
    if (doc?.spawnedFrom?.sessionId !== self) continue;
    if (typeof doc.isArchived !== 'boolean' || (doc.prs !== undefined && !Array.isArray(doc.prs)) || !CLAUDE_SESSION.test(String(doc.sessionId))) return none(FORMAT_NOTE);
    if (doc.isArchived) archived.add(doc.sessionId);
    started.push({ session: doc.sessionId, names: [doc.sessionId, doc.title, doc.spawnedFrom.title].filter(Boolean).map(String), title: oneLine(doc.spawnedFrom.title || doc.title), at: Number(doc.createdAt),
      archived: doc.isArchived, turns: Number(doc.completedTurns) || 0, endedAt: Number(doc.lastTurnEdgeAt), running: !(Number(doc.lastTurnEdgeAt) >= Number(doc.latestUserFrameAt || 0)),
      // Its own transcript's ids: the one its last reply went to first.
      cli: [...new Set([doc.lastAssistantCliSessionId, doc.cliSessionId].map(String).filter(id => UUID.test(id)))],
      // The pull requests the app shows as its own work (FIX_DUE's builder where no gate record names one).
      // The app lists a PR under every session that touched it; a reviewer's entry carries onlySeen, so it
      // is skipped (G2 H1 on PR 1727). Each keeps its repository, matched ignoring case (G2 L1).
      prs: (doc.prs || []).filter(pr => pr?.onlySeen !== true).map(pr => ({ number: Number(pr?.prNumber), repo: String(pr?.repo || '').toLowerCase() }))
        .filter(pr => Number.isInteger(pr.number) && pr.number > 0 && pr.repo) });
    // Past its first turn: a second turn ended, or a message came after the first one did.
    if (doc.completedTurns >= 2 || (doc.completedTurns >= 1 && doc.latestUserFrameAt > doc.lastTurnEdgeAt)) movedOn.add(doc.sessionId);
    // autoArchiveExempt: the owner asked the app to keep this session.
    if (doc.isArchived || doc.autoArchiveExempt === true || !Array.isArray(doc.prs) || !doc.prs.length) continue;
    if (doc.prs.some(pr => !PR_STATES.has(pr?.state))) return none(FORMAT_NOTE);
    if (doc.prs.some(pr => pr.state === 'OPEN')) continue;
    const summary = doc.postTurnSummary;
    if (!summary || typeof summary !== 'object' || doc.postTurnSummaryFor !== doc.lastAssistantUuid) continue;
    if (summary.status_category === 'blocked' || String(summary.needs_action || '').trim()) continue;
    if (doc.turnWrapUp?.needsUser === true || doc.interruptedAwaitingPerson) continue;
    // Running: a user message arrived after the last turn ended.
    if (!(Number(doc.lastTurnEdgeAt) >= Number(doc.latestUserFrameAt || 0))) continue;
    due.push({ session: doc.sessionId, title: oneLine(doc.spawnedFrom.title || doc.title), prs: doc.prs.map(pr => Number(pr.prNumber)).filter(Number.isInteger) });
  }
  return { due, archived, movedOn, started, note: null };
}

// ---- the owed list ---------------------------------------------------------------------------------

// A controller's turn end keeps this computer's attention cache fresh: with no cache, or one over an
// hour old, it starts `programme.cjs refresh` in the background, at most once per 15 minutes per
// repository. Never in a cloud session (its GitHub link may not reach the programme store, and its
// machine is thrown away), and never where governance reads are switched off (a test run) unless a
// starter is given. True when a refresh started.
function startRefresh({ root, repository, cache, cacheModule, env, deps }) {
  const nowMs = deps.nowMs ?? Date.now();
  if (cache && nowMs - Date.parse(cache.as_of) <= cacheModule.STALE_MS) return false;
  if (env.CLAUDE_CODE_REMOTE === 'true') return false;
  if (!deps.startRefresh && env.TOOLKIT_GOVERNANCE_OFFLINE === '1') return false;
  if (!cacheModule.claimBackgroundStart(repository, { ...deps, now: () => new Date(nowMs).toISOString() })) return false;
  try {
    (deps.startRefresh || require(path.join(SCRIPTS, 'programme-refresh-trigger.cjs')).startRefresh)(root, deps);
    return true;
  } catch { return false; }
}

// The live landing read at a controller's turn end (#1430): a ready pull request left waiting against
// the landing rule (programme-state.cjs landingDue: LAND_DUE with main free, TRAIN_BOARD_DUE while a
// landing is in flight) is listed at this same turn end, not when the attention cache next refreshes
// (up to an hour later). It reads GitHub with gh: the open list, then one batched boarding read that also
// names our own login, all within LANDING_DEADLINE_MS (about 1 to 5 seconds as a rule). Any failure,
// timeout or unreadable programme file is one note, never a stop; a GitHub failure's note (`failed`) names
// its cause and reaches the owner only after LIVE_FAILS_SHOWN turn ends in a row. Where governance reads are
// switched off (a test run) it reads nothing unless a transport is given. A ready pull request held on purpose (its LAND_DUE or
// TRAIN_BOARD_DUE disposed with the reason, at that head) is left out: the attention cache lists those
// (`held_landings`), so the dispose quiets it here too until the head moves. It also hands back each
// open pull request's verdict at its head (FIX_DUE).
const LANDING_DEADLINE_MS = 8000;
// The turn ends in a row whose live reads failed before the owner hears of it.
const LIVE_FAILS_SHOWN = 3;
// The merged programme file, validated (throws when it cannot be read or is not valid).
function validBinding(root, state) {
  return state.validateBinding(JSON.parse(fs.readFileSync(path.join(root, BINDING_FILE), 'utf8').replace(/^﻿/, '')));
}
// How a live read's last gh call ended, so its note can say why the read failed: the failures it prevents
// telling apart are a timeout and a GitHub error, both `GH_FAILED` before (#1808: 6 such notes in one
// repository in 3 days, with nothing to say which). A thrown error follows the last call, so that call is
// its cause: ran out of time, an HTTP status that is no success, gh not signed in, no answer at all, else the
// error's own code. The message is never shown.
class LiveRead {
  #last = null;
  #limitMs;
  constructor(limitMs) { this.#limitMs = limitMs; }
  // `transport` with each request's outcome kept.
  watch(transport) {
    const keep = (method, apiPath, body, options) => {
      this.#last = null;
      try {
        const response = transport.request(method, apiPath, body, options);
        this.#last = { status: response?.status };
        return response;
      } catch (error) { this.#last = { error }; throw error; }
    };
    return new Proxy(transport, { get: (target, key) => (key === 'request' ? keep : target[key]) });
  }
  why(error) {
    const { status, error: thrown } = this.#last || {};
    if (thrown?.details?.timed_out) return `timed out: its gh calls share ${this.#limitMs / 1000} seconds`;
    if (Number.isInteger(status) && (status < 200 || status > 299)) return `GitHub answered HTTP ${status}`;
    if (error?.code === 'GH_AUTH') return 'gh is not signed in';
    if (thrown) return `gh gave no answer (${oneLine(thrown.code || 'unreadable', 40)})`;
    return oneLine(error?.code || 'unreadable', 40);
  }
}

function landingRead({ root, repository, env, deps }) {
  if (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1') return { read: false, items: [], verdicts: null, ownerWait: null, moved: null, open: null, note: null };
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  let binding;
  try { binding = validBinding(root, state); }
  catch { return { read: false, items: [], verdicts: null, ownerWait: null, moved: null, open: null, note: 'the programme file could not be read, so ready pull requests left waiting were not checked' }; }
  const live = new LiveRead(LANDING_DEADLINE_MS);
  const unread = failed => ({ read: false, items: [], verdicts: null, ownerWait: null, moved: null, open: null, note: null, failed });
  try {
    const transport = live.watch(deps.landingTransport || deadlineTransport(state, LANDING_DEADLINE_MS));
    // The train finder's carry reader on the same deadline: a moved head it cannot read counts as needing a review.
    const carries = require(path.join(SCRIPTS, 'programme-owner-steps.cjs')).carryReader({ transport, repository });
    // The open list once, for the landing rule and the free build slot count (slotsHere) alike.
    const reader = new state.ProgrammeGraphReader({ transport, repository });
    const open = reader.graphPullRequests('open', () => {}).filter(pr => pr.state === 'OPEN');
    // First, so its boarding read also names our login: ownAccount then needs no call of its own.
    const due = state.landingDue({ reader, binding, now: new Date(deps.nowMs ?? Date.now()).toISOString(), open, carries });
    // Only our own account's pull requests are judged (own-account.cjs). With our login unread this is a
    // failed read, as the sweep's ACCOUNT_UNREAD is: the cache's landing findings still stop the turn.
    const account = reader.ownAccount();
    if (!account.known) return unread(`your GitHub login could not be read (${oneLine(account.reason, 80)}), so ready pull requests left waiting were not checked here`);
    // Main red at its head (the same read MAIN_RED comes from): the landing step says to fix main first.
    const red = due.main_red && !due.main_red.unread && typeof due.main_red.head === 'string' ? due.main_red.head.slice(0, 7) : null;
    // The landing in flight ('train #N', main's required checks or one landing alone), null with none: the
    // wind-down's quiet point waits for none (toolkit-owed-check-wind-down.cjs).
    return { read: true, note: null, open, account, inflight: typeof due.inflight === 'string' ? due.inflight : null, verdicts: Array.isArray(due.verdicts) ? due.verdicts : [], ownerWait: Array.isArray(due.owner_wait) ? due.owner_wait.map(entry => entry.number) : [],
      moved: Array.isArray(due.moved) ? due.moved : [], items: due.ready.map(entry => ({ key: `landing:${entry.code}:${entry.number}:${entry.head}`, section: 'landing',
        restates: `${entry.code}:${entry.number}`, pr: entry.number, head: entry.head, ...(red ? { red } : {}), text: `${entry.code} on PR #${entry.number}: ${oneLine(entry.detail, 200)}` })) };
  } catch (error) {
    return unread(`the live read of the open pull requests did not finish (${live.why(error)}), so ready pull requests left waiting were not checked here`);
  }
}

// A gh transport whose calls all end by one deadline from now.
function deadlineTransport(state, budgetMs) {
  const { spawnSync } = require('node:child_process');
  const deadline = Date.now() + budgetMs;
  const run = (command, args, options) => {
    const left = deadline - Date.now();
    if (left <= 0) return { error: Object.assign(new Error('the read deadline passed'), { code: 'ETIMEDOUT' }) };
    return spawnSync(command, args, { ...options, timeout: Math.max(1, Math.min(options.timeout || left, left)) });
  };
  return new state.GitHubTransport({ ghPath: state.resolveExecutable('gh'), timeoutMs: budgetMs, run });
}

// Free build slots (toolkit-owed-landing-items.cjs freeSlots), counted as assign counts them: this turn
// end's live open list plus the cached builds (programme-state.cjs buildLoad); each ready pull request names
// its tasks (programme-state.cjs readyTasks, from the cached picks and builds and the open bodies' claims), so
// only its own task's next build is held.
function slotsHere({ root, repository, cache, landing, ready, deps, cover }) {
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const commands = new (require('./toolkit-landing-commands.cjs').LandingCommands)(deps.home ? { userHome: deps.home } : {});
  const loadReport = builds => require(path.join(SCRIPTS, 'landing-route.cjs')).loadReport({ load: state.buildLoad({ open: landing.open, builds, repository, account: landing.account }),
    ready: state.readyTasks(ready, { open: landing.open, repository, tracked: [...(cache?.lanes?.picks || []), ...builds] }),
    findStep: args => commands.train('find', args) });
  return freeSlots({ repository, cache, landing, loadReport, cover, liveLanes: () => (deps.liveLanes || (() => liveLanesHere(root, repository, deps)))() });
}

// The free-lane half of MERGE_WAIT_IDLE (INT-TK421-1445, -1526): a merge waiting for the owner's card
// holds no lane. The live lanes are kept only on this computer (toolkit-controller-settings.cjs, one file
// per repository), so the sweep cannot count them; this check does, at the controller's turn end. While the
// live landing read finds a merge that waits only for the owner and fewer lanes are in use than live_lanes
// allows (the attention cache's `lanes`, programme-state.cjs lanesInUse), the next task in the pick order
// (freeLanePick; a task whose own pull request is the one waiting, or that the sweep already names to start
// stacked, is left out) is named to start in a free lane, with the controller's chores as its own to-do. With every lane in use, the sweep's stacked-wait findings read "start it when a lane
// frees" (`full`). Lanes or settings that cannot be read are a note while it matters, never a guess. With no
// lane cap (the settings say `uncapped`, INT-TK421-1673) every lane is free, so the next pick is named.
function freeLanes({ root, repository, cache, landing, deps, cover }) {
  const out = { items: [], notes: [], full: null };
  const stacked = new Set((cache?.net || []).filter(entry => entry.code === 'MERGE_WAIT_IDLE' && ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.issue));
  const waits = landing.read ? landing.ownerWait : [];
  if (!waits.length && !stacked.size) return out;
  let live = null;
  try { live = (deps.liveLanes || (() => liveLanesHere(root, repository, deps)))(); } catch { live = null; }
  const uncapped = live === 'uncapped';
  if (!Number.isInteger(live) && !uncapped) {
    out.notes.push(`this computer has no readable controller settings for ${repository}, so free lanes while a merge waits for the owner were not checked (a controller takeover makes them, moving the evidence store's copy, else from Toolkit's default)`);
    return out;
  }
  if (!cache?.lanes) {
    out.notes.push(`the attention cache for ${repository} does not hold the lanes in use (${cache?.lanes_unknown || 'NOT_RECORDED'}), so free lanes while a merge waits for the owner were not checked`);
    return out;
  }
  const free = uncapped ? Infinity : live - cache.lanes.in_use;
  out.full = free <= 0 ? `every lane is in use (${cache.lanes.in_use} of ${live})` : null;
  // A pick whose start already waits for the owner's next message is not asked for again (#2069 S2).
  const pick = cache.lanes.picks.find(entry => !stacked.has(entry.issue) && !waits.includes(entry.pr) && !cover?.task(entry.issue))?.issue;
  if (free <= 0 || !waits.length || !pick) return out;
  const prs = waits.map(number => `#${number}`).join(', ');
  // The controller's chores (INT-TK421-1529): its own to-do now, never a lane's.
  const { CONTROLLER_CHORES } = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const chores = cache.lanes.chores;
  const more = chores.count > chores.items.length ? `, and ${chores.count - chores.items.length} more` : '';
  const todo = chores.items.length ? `; the controller's to-do now, never a lane's: ${chores.items.map(entry => `#${entry.issue} ${CONTROLLER_CHORES[entry.kind]}`).join(', ')}${more}` : '';
  out.items.push({ key: `freelane:${pick}:${waits.join(',')}`, section: 'freelane', daily: true,
    text: `${uncapped ? 'no lane cap' : `${free} of ${live} lanes free`} (${cache.lanes.in_use} in use) while PR ${prs} wait${waits.length === 1 ? 's' : ''} only for the owner's merge card: start #${pick}, the next task in the pick order (held, then paused work first, then the queue; a controller chore is never the pick), in a free lane${todo}` });
  return out;
}

// Lane-hops (INT-TK421-1603, -1604): a lane stays on its task until every row is done, and CI, review and
// owner waits never free it; only a prerequisite on another task does. The attention cache's `lanes.held`
// lists the open tasks their lanes hold (programme-state.cjs heldTasks). While as many tasks are held as
// this computer has live lanes, a gate this session launched for a task not on that list started a new task
// in a held lane; more held tasks than lanes means a lane already did. The task is read off the brief's
// Assignment line (taskOf); a launch whose task it cannot read is left out. Unknown live lanes or held
// tasks are a note, never a guess.
// With no lane cap (`uncapped`, INT-TK421-1673) nothing is a lane-hop, and nothing is noted.
function laneHops({ root, repository, cache, transcript, deps }) {
  const out = { items: [], notes: [] };
  const launches = transcript.launches.map(launch => ({ ...launch, task: taskOf(launch.assignment) })).filter(launch => launch.task);
  const held = Array.isArray(cache?.lanes?.held) ? cache.lanes.held : null;
  if (!launches.length && !held?.length) return out;
  let live = null;
  try { live = (deps.liveLanes || (() => liveLanesHere(root, repository, deps)))(); } catch { live = null; }
  if (live === 'uncapped') return out;
  if (!Number.isInteger(live) || held === null) {
    if (launches.length) out.notes.push(`${held === null ? `the attention cache for ${repository} does not list the tasks their lanes hold (${cache?.lanes ? 'an older Toolkit wrote it' : cache?.lanes_unknown || 'NOT_RECORDED'})` : `this computer has no readable controller settings for ${repository}`}, so this turn's gate launches were not checked for lane-hops`);
    return out;
  }
  const named = held.map(number => `#${number}`).join(', ');
  if (held.length >= live) {
    for (const launch of launches.filter(entry => !held.includes(entry.task))) {
      out.items.push({ key: `lanehop:${launch.session}`, section: 'lanehop', daily: false,
        text: `${launch.gate} "${launch.title || '(no title)'}" started #${launch.task} while every lane holds a task with open rows (${held.length} of ${live}: ${named})` });
    }
  }
  if (held.length > live) out.items.push({ key: `lanehop:over:${held.join(',')}:${live}`, section: 'lanehop', daily: true,
    text: `${held.length} tasks are held for ${live} lanes (${named}): a lane left a task with open rows` });
  return out;
}

// This computer's live lanes for the repository at `root` ('uncapped' for no cap), or null with no readable
// settings file.
function liveLanesHere(root, repository, deps) {
  const registryOptions = deps.home ? { userHome: deps.home, testOnly: true } : {};
  const repositoryId = deps.repositoryId || require('./toolkit-governance-state.cjs').governanceState(root, registryOptions).repository_id;
  return require('./toolkit-controller-settings.cjs').liveLanes({ repositoryId, repository, registryOptions });
}

// Unblocks seen at the next turn (INT-TK421-1529, #1467 S6): the cache's tasks that wait only on a close or
// a merge (programme-state.cjs prerequisiteWaits), every prerequisite read live in one GraphQL request
// within the deadline it shares with the parent re-check (recheckTransport). A task whose every prerequisite cleared (its issue closed, its pull request
// merged) is listed, named first for the next free lane, or, when it waited only on its own pull request,
// to continue in its own lane. Returns { items, notes, failed? } (`failed`: a GitHub failure's note, as
// landingRead's); where governance reads are off (a test run) it reads nothing unless a transport is given.
function unblockRead({ root, cache, env, deps, cover }) {
  if (!cache || !Array.isArray(cache.net)) return { items: [], notes: [] };
  if (!Array.isArray(cache.waits)) {
    const why = cache.waits_unknown === 'NOT_RECORDED' ? 'an older Toolkit wrote the attention cache' : `they could not be read (${oneLine(cache.waits_unknown || 'MALFORMED', 40)})`;
    return { items: [], notes: [`tasks waiting on a close or a merge were not checked, because ${why}; the next refresh lists them`] };
  }
  if (!cache.waits.length || (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1')) return { items: [], notes: [] };
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const note = why => `the live read of the prerequisites tasks wait on did not finish (${why}), so tasks freed since the last sweep were not checked`;
  let binding;
  try { binding = validBinding(root, state); }
  catch { return { items: [], notes: [note('programme file unreadable')] }; }
  const live = new LiveRead(PARENT_DEADLINE_MS);
  const failed = error => ({ items: [], notes: [], failed: note(live.why(error)) });
  // At most PREREQUISITE_LIMIT prerequisites in the one request, in the cache's task order; a prerequisite
  // left unread reads as not met, with a note.
  const wanted = [...new Map(cache.waits.flatMap(entry => entry.on).map(wait => [`${wait.kind}${wait.number}`, wait])).values()];
  const read = wanted.slice(0, PREREQUISITE_LIMIT);
  const notes = wanted.length > read.length ? [`only ${PREREQUISITE_LIMIT} of the ${wanted.length} prerequisites tasks wait on were read live, so a task waiting on the rest waits for the next sweep`] : [];
  const tasks = read.filter(wait => wait.kind === 'task').map(wait => wait.number).sort((a, b) => a - b);
  const prs = read.filter(wait => wait.kind === 'pr').map(wait => wait.number).sort((a, b) => a - b);
  const [owner, name] = binding.repository.split('/');
  const fields = [...tasks.map(number => `t${number}: issue(number:${number}) { state }`), ...prs.map(number => `p${number}: pullRequest(number:${number}) { merged }`)].join('\n');
  let found;
  try {
    const transport = readOnlyTransport(live.watch(recheckTransport(state, deps)));
    const response = transport.request('POST', 'graphql', { query: `query prerequisiteStates($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields}}}`, variables: { owner, name } });
    found = response?.status === 200 ? response.json?.data?.repository : null;
  } catch (error) {
    return failed(error);
  }
  if (!found) return failed({ code: 'refused' });
  // Met: the issue is closed (completed or not planned), the pull request merged. Anything unread is unmet.
  const met = wait => (wait.kind === 'task' ? found[`t${wait.number}`]?.state === 'CLOSED' : found[`p${wait.number}`]?.merged === true);
  // A task whose every wait was its own pull request never left its lane (#1467 row 49): it continues in
  // its own lane; only a task another task or pull request held is named for the next free lane.
  const items = cache.waits.filter(entry => entry.on.every(met) && !cover?.task(entry.issue)).map(entry => {
    const what = entry.on.map(wait => (wait.kind === 'task' ? `#${wait.number} closed` : `PR #${wait.number} merged`)).join(', ');
    const own = entry.on.every(wait => wait.own === true);
    return { key: `unblocked:${entry.issue}:${entry.on.map(wait => `${wait.kind}${wait.number}`).join(',')}`, section: 'unblocked', own,
      text: `#${entry.issue}: ${what}${own ? ' (its own pull request: it continues in its own lane)' : ''}` };
  });
  return { items, notes };
}

// FIX_DUE and RESULT_UNREAD (row 10): ready work nobody is on, read only in a Claude desktop controller chat
// (INT-TK421-1451), from the live verdicts, the cache's builders, the desktop app's session files and this
// chat's own transcript. Each item stops the turn once (its key names the verdict or the turn end).
const RESULT_WINDOW_MS = 24 * 60 * 60 * 1000;
function readyWork({ repository, transcript, side, cache, cacheModule, landing, env, deps, nowMs, self, cover }) {
  const items = [];
  const notes = [];
  const sentTo = (names, sinceMs) => transcript.messages.some(message => names.includes(message.target) && message.at > sinceMs);
  // When this chat last acted on a session: a message to it, or a programme record naming it or its assignment.
  const actedAt = (names, session, assignment) => Math.max(-Infinity, ...[
    ...transcript.messages.filter(message => names.includes(message.target)).map(message => message.at),
    ...transcript.records.filter(record => record.command.includes(session) || (assignment && record.command.includes(assignment))).map(record => record.at),
  ].filter(Number.isFinite));
  // FIX_DUE: the builder of each open PR whose newest verdict at its head owes a fix (a FAIL, or a PASS the
  // round cap reads as a fix owed: round 1 with Lows or open Mediums; from round 2 they are rows, the
  // controller's, review-cap.cjs). Its builder is the one the cache records, else the newest unarchived
  // session this chat started that the desktop app shows with that PR of this repository as its own, not
  // one it only saw (#1467 S2).
  const owed = (landing.verdicts || []).filter(entry => entry.verdict === 'FAIL' || entry.state === 'fix');
  const byHash = new Map();
  if (owed.length && cache?.builders) {
    for (const path_ of sessionFiles(env, deps)) {
      const id = /^(local_[0-9a-f-]{36})\.json$/.exec(path.basename(path_));
      if (id && CLAUDE_SESSION.test(id[1])) byHash.set(cacheModule.gateSessionHash(id[1]), path_);
    }
  }
  const own = String(repository).toLowerCase();
  const fromDesktop = number => side.started.filter(entry => !entry.archived && entry.prs.some(pr => pr.number === number && pr.repo === own)).sort((a, b) => b.at - a.at)[0] || null;
  let uncached = 0;
  for (const verdict of owed) {
    const counts = [[verdict.lows, 'Low'], [verdict.mediums, 'open Medium']].filter(([count]) => count > 0).map(([count, word]) => `${count} ${word}${count === 1 ? '' : 's'}`);
    const what = verdict.verdict === 'FAIL' ? 'a FAIL' : `a PASS with ${counts.join(' and ')}`;
    const recorded = cache?.builders ? cache.builders.find(entry => entry.pr === verdict.number) : null;
    let builder;
    if (recorded) {
      const where = byHash.get(recorded.builder);
      if (!where) continue;
      let doc;
      try { doc = JSON.parse(fs.readFileSync(where, 'utf8')); } catch { continue; }
      if (!doc) continue;
      builder = { session: doc.sessionId, title: oneLine(doc.spawnedFrom?.title || doc.title || doc.sessionId), names: [doc.sessionId, doc.title, doc.spawnedFrom?.title],
        archived: doc.isArchived === true, idle: Number(doc.lastTurnEdgeAt) >= Number(doc.latestUserFrameAt || 0) };
    } else {
      const found = fromDesktop(verdict.number);
      // A PR with no builder found is never checked silently. The cache lists builders only, so it cannot
      // tell a programme task's PR with none recorded from a PR no task owns (another lane's or a bot's).
      if (!found && !cache?.builders) { uncached += 1; continue; }
      if (!found) {
        notes.push(`PR #${verdict.number} has ${what} at ${verdict.head.slice(0, 7)}, but no builder session is recorded for it (no programme task owns it, or its task recorded none) and no session this chat started shows it as its own, so whether a builder sits idle was not checked; if a task owns it, record its builder with gate-session --issue <n> --assignment <id> --host claude-code --host-session <session_id>`);
        continue;
      }
      builder = { session: found.session, title: found.title || found.session, names: found.names, archived: false, idle: !found.running };
    }
    const at = Date.parse(verdict.at);
    if (!Number.isFinite(at) || builder.archived || !builder.idle) continue;
    const names = [...builder.names, ...transcript.launches.filter(launch => launch.session === builder.session).flatMap(launch => launch.names)].filter(Boolean).map(String);
    if (sentTo(names, at)) continue;
    items.push({ key: `fixdue:${verdict.number}:${verdict.head}:${verdict.at}`, section: 'fixdue',
      text: `PR #${verdict.number} at ${verdict.head.slice(0, 7)}: ${what}, and its builder ${builder.title} (session_id ${builder.session}) is idle with no message from here since the verdict` });
  }
  if (uncached) notes.push(`the attention cache does not hold the open pull requests' builders (${cache?.builders_unknown || 'NOT_RECORDED'}) and no session this chat started shows ${uncached === 1 ? 'one pull request' : `${uncached} pull requests`} owing a fix as its own, so whether ${uncached === 1 ? 'its builder sits' : 'their builders sit'} idle after a FAIL, Lows or open Mediums was not checked`);
  // RESULT_UNREAD: a session this chat started ended a turn that did work, and nothing here since names
  // it. Its turns since this chat last acted on it are read from its own transcript, so a quiet turn (a
  // read-only task wake, a "Linked sessions now" wake) never hides an earlier working one; a transcript
  // that cannot be read is listed (S1, G2 M1 on PR 1726).
  // Acted on: a message to the session, an archive, or a programme record naming it or its assignment,
  // made after the turn ended. A message sent while a turn ran says nothing about that turn's result,
  // which did not exist yet (G2 M1 on PR 1736). A turn that only answers a message from here (it wrote
  // nothing) is no new result (#1467 row 9); replayed on the controller's chat of 2-3 Dec 2026, that
  // rule lists 140 session turns instead of 142.
  const quiet = turn => noWork(turn) || onlyAnswers(turn, self) || onlyWaits(turn);
  const finished = new Set(side.due.map(entry => entry.session));
  const transcripts = new SideTranscripts(transcript.file);
  let unread = 0;
  for (const entry of side.started) {
    if (entry.archived || entry.running || entry.turns < 1 || !Number.isFinite(entry.endedAt) || nowMs - entry.endedAt > RESULT_WINDOW_MS || finished.has(entry.session)) continue;
    const launch = transcript.launches.find(item => item.session === entry.session);
    // A session still held at its first turn (its brief's first-turn line, no go-ahead sent yet) replied
    // READY as asked: that is no result to act on until its go-ahead (a reviewer parked with its builder).
    if (launch?.held || transcript.archived.includes(entry.session)) continue;
    const readTurns = () => {
      const found = transcripts.find(entry.cli);
      return found ? sideTurns(found.file, found.id, -Infinity, entry.endedAt) : null;
    };
    // A G1 or G0 whose newest working turn is ready for its next gate gets the ready line, or nothing once
    // that gate started: never also a generic result (#1808 row 8). A message to it does not clear it.
    let all;
    if (NEXT_GATE[launch?.gate]) {
      all = readTurns();
      const ready = all ? readyLine({ entry, launch, turns: all, quiet, transcript, own, cover }) : null;
      if (ready) {
        if (ready.item) items.push(ready.item);
        continue;
      }
    }
    const names = [...entry.names, ...(launch ? launch.names : [])];
    const since = actedAt(names, entry.session, launch?.assignment);
    if (since > entry.endedAt) continue;
    if (all === undefined) all = readTurns();
    const turns = all ? all.filter(turn => turn.lastAt > since) : null;
    if (turns && turns.every(quiet)) continue;
    if (!turns) unread += 1;
    // The newest turn that did work, when a quiet turn came after it: the item names that turn's end, so
    // the controller reads it and not only the quiet last reply (G2 L3 on PR 1726 round 2).
    const worked = turns ? turns.filter(turn => !quiet(turn)).at(-1) : null;
    const when = worked && worked !== turns.at(-1)
      ? `its turn that did work ended at ${new Date(worked.lastAt).toISOString().slice(0, 16)}Z (later turns did none)`
      : `its turn ended at ${new Date(entry.endedAt).toISOString().slice(0, 16)}Z`;
    items.push({ key: `result:${entry.session}:${entry.endedAt}`, section: 'result', text: `${entry.title || '(no title)'}: session_id ${entry.session}, ${when}` });
  }
  if (unread) notes.push(`${unread} session turn${unread === 1 ? '' : 's'} listed under "Session results not acted on" could not be read from ${unread === 1 ? 'its' : 'their'} own transcript, so whether ${unread === 1 ? 'it' : 'each'} did any work was not checked`);
  // A message a session this chat started sent here, with nothing sent to it, archived or recorded for it
  // since (the same test as RESULT_UNREAD). Keyed on what was done about that session, not on any tool
  // call: 9 of 10 stops that caught owed work on 2-3 Dec came after a message that began the turn and a
  // tool call that did something else (G2 M2 on PR 1726). Listed once per message. The answer
  // rule is not applied here: a message sent to that session before this one arrived says nothing about
  // whether this chat saw this one.
  const started = new Map(side.started.map(entry => [entry.session, entry]));
  for (const peer of transcript.peers) {
    const entry = started.get(peer.from);
    if (!entry || entry.archived || transcript.archived.includes(entry.session) || !Number.isFinite(peer.at) || nowMs - peer.at > RESULT_WINDOW_MS) continue;
    const launch = transcript.launches.find(item => item.session === entry.session);
    if (launch?.held || actedAt([...entry.names, ...(launch ? launch.names : [])], entry.session, launch?.assignment) > peer.at) continue;
    items.push({ key: `peer:${peer.id}`, section: 'message', text: `${entry.title || '(no title)'}: session_id ${peer.from}, its message at ${Number.isFinite(peer.at) ? `${new Date(peer.at).toISOString().slice(0, 16)}Z` : 'an unknown time'}` });
  }
  return { items, notes };
}

// The findings due and the assignment closes owed, from a list of open net findings in the attention
// cache's shape (the cache's own, or the parent's as read live before a stop). `live` names the landing
// codes the live landing read restates; `recorded` the gate sessions recorded on this computer. A close due
// is left out while its chat works on (worksOn).
function netItems(net, { cache, cacheModule, live, nowMs, full = null, recorded = null }) {
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const items = [];
  const callout = state.netCallout(net.filter(entry => entry.code !== 'CLOSE_DUE' && !(live.has(entry.code) && entry.state === 'new')
    && !(cache.agent_uats && entry.code === 'AGENT_UAT_UNSTARTED' && (cacheModule.agentUatDecidedAt(cache, entry.issue) ?? -Infinity) >= Date.parse(entry.changed_at))), nowMs);
  // Unanswered for CATCH_ALL_HOURS or more (since raised, or since its acknowledgement fell due): it stops
  // every turn end until answered (#1467 S4, INT-TK421-1492).
  const every = entry => entry.hours >= state.CATCH_ALL_HOURS;
  for (const entry of callout.entries) {
    const age = entry.state === 'overdue' ? `acknowledged and ${entry.hours} h past its due time` : `new for ${entry.hours} h`;
    // A stacked start while every lane is in use waits for a lane to free (freeLanes `full`).
    const wait = entry.code === 'MERGE_WAIT_IDLE' && full ? `; ${full}, so start it stacked when a lane frees` : '';
    items.push({ key: `finding:${entry.id}:${entry.state}`, section: 'findings', daily: entry.state === 'new', every: every(entry),
      code: entry.code, ref: entry.ref, age, text: `${entry.code} on ${entry.ref} (${entry.id}), ${age}${wait}` });
  }
  for (const entry of net) {
    if (entry.code !== 'CLOSE_DUE') continue;
    const called = state.netCallout([entry], nowMs).entries[0] || null;
    const overdue = entry.state === 'acknowledged' && Boolean(called);
    if (entry.state !== 'new' && !overdue) continue;
    if (worksOn(entry, net, recorded)) continue;
    items.push({ key: `close:${entry.id}`, section: 'close', daily: entry.state === 'new', every: Boolean(called) && every(called),
      text: `assignment ${entry.kind || '(unknown)'} on #${entry.issue} (finding ${entry.id})` });
  }
  return items;
}

// A chat this computer recorded under more than one assignment works on while one of them is open and not due
// to close itself, so no list asks to archive it: the failure it prevents is the controller archiving a builder
// that went on under a newer assignment (INT-TK421-1727). `session` is the hash the records keep. Accepted
// gap: an assignment closed from another computer keeps its record open here, so its chat's older close is
// listed by `attention` alone.
function chatWorksOn(session, net, recorded) {
  const own = (recorded || []).filter(record => session && record.sessions.at(-1) === session);
  const due = new Set((net || []).filter(entry => entry.code === 'CLOSE_DUE').map(entry => `${entry.issue}:${entry.kind}`));
  return own.length > 1 && own.some(record => !record.closed && !due.has(`${record.issue}:${record.assignment}`));
}
// The same for the chat of the assignment a close due names. The sweep leaves such a close out
// (programme-state.cjs closeDueOf), but the cache can hold one raised before the chat was bound again.
const worksOn = (close, net, recorded) => chatWorksOn((recorded || []).find(record => record.issue === close.issue && record.assignment === close.kind)?.sessions.at(-1), net, recorded);

// A landing or agent-UAT item restates a cached finding (netItems leaves that finding to it). When the
// finding it restates (same code and pull request or task) is unanswered for CATCH_ALL_HOURS or more, the
// item stops every turn end, as the finding would (G2 H1 on PR 1731: a day-old LAND_DUE read live as
// ready stopped once per head, then never again). `net` is the cached list, or the parent's as re-read.
function markRestated(items, net, nowMs) {
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const dayOld = new Set(net.filter(entry => (state.netCallout([entry], nowMs).entries[0]?.hours ?? -1) >= state.CATCH_ALL_HOURS)
    .map(entry => `${entry.code}:${entry.issue}`));
  for (const item of items) if (item.restates) item.every = dayOld.has(item.restates);
}

// The one live re-check before a stop (#1467 S5): the attention cache can hold a finding or close already
// answered since it was written (1-2 stops on 2-3 Dec 2026 re-raised one). Before a stop that shows
// cached findings or closes, the parent document is read once from the state store within the gh
// deadline it shares with the unblock read (recheckTransport): a cached entry the parent shows answered drops, and one the parent does
// not hold at all (a read behind the cache) stays. Returns { net, held } or { note }; where governance reads are off (a test run) it reads nothing unless a
// transport is given, and returns null.
const PARENT_DEADLINE_MS = 8000;
// The most prerequisites the turn-end prerequisite read asks GitHub for in its one request.
const PREREQUISITE_LIMIT = 100;
// The gh deadlines one turn end spends on live reads, each started once: the landing read's, and the one
// the unblock read and the parent re-check share (G2 L3 on PR 1733: each had its own, so a turn end could
// spend 24 seconds of the hook's 30 on live reads). A test pins their total under the hook's timeout.
const LIVE_READ_DEADLINES_MS = Object.freeze({ landing: LANDING_DEADLINE_MS, recheck: PARENT_DEADLINE_MS });
const recheckTransports = new WeakMap();
// The gh transport the unblock read and the parent re-check share for this turn end (`deps` is one per
// run): one deadline for both. A given transport (a test) is used as it is.
function recheckTransport(state, deps) {
  if (deps.landingTransport) return deps.landingTransport;
  if (!recheckTransports.has(deps)) recheckTransports.set(deps, deadlineTransport(state, PARENT_DEADLINE_MS));
  return recheckTransports.get(deps);
}
function parentRecheck({ root, env, deps }) {
  if (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1') return null;
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const failed = why => ({ note: `the live re-check of the parent's findings did not finish (${why}), so the findings and closes below are as the attention cache holds them` });
  let binding;
  try { binding = validBinding(root, state); }
  catch { return failed('programme file unreadable'); }
  const live = new LiveRead(PARENT_DEADLINE_MS);
  try {
    const transport = readOnlyTransport(live.watch(recheckTransport(state, deps)));
    const { doc } = state.openStore({ transport, binding }).read('parent', binding.parent_issue);
    if (!doc) return failed('no parent document');
    return { net: state.openFindings(doc.attention).filter(entry => state.NET_CODES.has(entry.code))
      .map(entry => ({ id: entry.id, code: entry.code, issue: entry.issue ?? null, kind: state.KIND_CODES.has(entry.code) ? entry.kind ?? null : null, state: entry.state, changed_at: entry.changed_at, due: entry.due ?? null })),
      // Every finding the parent holds, answered or open: a cached one it does not hold at all was raised
      // after the read's copy (a lagging read), so it stays (G2 L1 on PR 1729).
      held: new Set((Array.isArray(doc.attention) ? doc.attention : []).map(entry => entry?.id).filter(Boolean)) };
  } catch (error) {
    return failed(error.readOnly ? 'the store asked to write; nothing sent' : live.why(error));
  }
}

// The re-check's transport refuses every call that could write before it is sent: a store whose read
// heals itself (a branch-store binding recomputing its checkpoint or restoring its branch) gives the note
// instead of writing from a turn-end hook (G2 L2 on PR 1729). GraphQL queries pass; mutations do not.
function readOnlyTransport(transport) {
  const refuse = what => Object.assign(new Error(`the turn-end re-check never writes (${what})`), { readOnly: true });
  const mutation = query => /^\s*mutation\b/.test(String(query || ''));
  return new Proxy(transport, {
    get(target, key) {
      if (key === 'request') {
        return (method, apiPath, body, options) => {
          const read = method === 'GET' || (method === 'POST' && apiPath === 'graphql' && !mutation(body?.query));
          if (!read) throw refuse(`${method} ${apiPath}`);
          return target.request(method, apiPath, body, options);
        };
      }
      if (key === 'graphql') {
        return (query, variables) => {
          if (mutation(query)) throw refuse('a GraphQL mutation');
          return target.graphql(query, variables);
        };
      }
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function owedList({ root, repository, transcript, cache, cacheModule, refreshing = false, self, env, deps }) {
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const command = args => require('./toolkit-user-state.cjs').programmeCommand(args, { userHome: deps.home });
  const attention = command('attention');
  const nowMs = deps.nowMs ?? Date.now();
  const items = [];
  const notes = [];
  let archived = new Set();
  let movedOn = new Set();
  const side = self ? finishedSideSessions(self, env, deps) : null;
  // The gate sessions recorded on this computer: read before the waiting starts, which a session recorded for
  // the same assignment clears (#2069), and for the gate records owed below.
  const recorded = transcript ? cacheModule.readGateSessions(repository, deps) : [];
  // Read first: a start item a waiting launch already covers is not owed (#2069 S2, coverOf).
  const waitingRead = require('./toolkit-claude-waiting-launches.cjs').turnEnd({ transcript, side, recorded, nowMs });
  const waitingStarts = waitingRead.entries;
  items.push(...waitingRead.items);
  notes.push(...waitingRead.notes);
  const cover = require('./toolkit-claude-waiting-launches.cjs').coverOf(waitingStarts);
  const landing = transcript && transcript.controller ? landingRead({ root, repository, env, deps }) : { read: false, items: [], note: null };
  if (landing.note) notes.push(landing.note);
  // The GitHub failures of this turn end's live reads: told to the agent in a stop, and to the owner only once
  // they have failed LIVE_FAILS_SHOWN turn ends in a row (owedCheck).
  const failed = landing.failed ? [landing.failed] : [];
  const held = new Set((cache?.held_landings || []).map(entry => `${entry.pr}:${entry.head}`));
  const waiting = landing.items.filter(item => !held.has(`${item.pr}:${item.head}`));
  items.push(...waiting.map(({ pr, head, ...item }) => item));
  const capHeld = reviewCapItems(landing);
  items.push(...capHeld.items);
  notes.push(...capHeld.notes);
  const slots = transcript && transcript.controller ? slotsHere({ root, repository, cache, landing, ready: waiting.map(item => ({ number: item.pr, head: item.head })), deps, cover }) : { items: [], notes: [], picked: false };
  items.push(...slots.items);
  notes.push(...slots.notes);
  const lanes = transcript && transcript.controller ? freeLanes({ root, repository, cache, landing, deps, cover }) : { items: [], notes: [], full: null };
  // Picks the slot item named are the free lane's too, so its single pick is left out only then.
  if (!slots.picked) items.push(...lanes.items);
  notes.push(...lanes.notes);
  const hops = transcript && transcript.controller ? laneHops({ root, repository, cache, transcript, deps }) : { items: [], notes: [] };
  items.push(...hops.items);
  notes.push(...hops.notes);
  if (!cache || !Array.isArray(cache.net)) {
    notes.push(`the attention cache for ${repository} is missing or older than this check, so findings due were not checked (${refreshing ? 'a refresh has started in the background' : `run ${attention} to refresh it`})`);
  } else {
    // A live landing read restates the cache's new landing findings, so those are left to it; an
    // acknowledged one (from before they became act-only) still stops the turn once past its due time.
    // The cache's own agent-UAT list, patched on every accepted controller write, restates the sweep's
    // AGENT_UAT_UNSTARTED for a task it decided after that finding was raised, so such a finding is left
    // to it; one raised later (a UAT recorded owed from another computer) still stops the turn.
    const live = landing.read ? new Set(['LAND_DUE', 'TRAIN_BOARD_DUE']) : new Set();
    // A landed task whose owed agent UAT has not started (#1430): listed until its start is recorded.
    if (cache.agent_uats) {
      for (const entry of cache.agent_uats) {
        // A start for it that waits for the owner's next message covers it (#2069 S2).
        if (cover.agentUat(entry.issue, entry.at_head)) continue;
        items.push({ key: `agentuat:${entry.issue}:${entry.at_head}`, section: 'agentuat', restates: `AGENT_UAT_UNSTARTED:${entry.issue}`, text: `#${entry.issue} at ${entry.at_head.slice(0, 7)}${entry.pr ? ` (PR #${entry.pr})` : ''}` });
      }
    } else {
      notes.push(`the attention cache for ${repository} does not hold the owed agent UATs (${cache.agent_uats_unknown || 'NOT_RECORDED'}), so landed tasks whose agent UAT has not started were not checked (run ${attention} to refresh it)`);
    }
    items.push(...netItems(cache.net, { cache, cacheModule, live, nowMs, full: lanes.full, recorded }));
    markRestated(items, cache.net, nowMs);
    // An ack whose next step is the owner's (ack --owner), still within its due time: listed once per ack
    // for this turn's Needs-you list (#1390 waited three days behind acks on an owner UAT nobody asked for).
    for (const entry of cache.net) {
      if (entry.state !== 'acknowledged' || !entry.owner_next || state.ackOverdue(entry, nowMs)) continue;
      items.push({ key: `ownerack:${entry.id}:${entry.changed_at}`, section: 'ownerack', daily: false,
        text: `${entry.code} on ${entry.issue ? `#${entry.issue}` : '-'}: ${oneLine(entry.owner_next, 200)} (finding ${entry.id})` });
    }
    // Tasks freed since the last sweep, read live: only in a controller's session (INT-TK421-1529).
    if (transcript && transcript.controller) {
      const freed = unblockRead({ root, cache, env, deps, cover });
      items.push(...freed.items);
      notes.push(...freed.notes);
      if (freed.failed) failed.push(freed.failed);
    }
  }
  if (transcript && transcript.controller) {
    const governance = require('./toolkit-owed-check-governance.cjs');
    items.push(...governance.unreadRows(repository, deps), ...governance.programmeBehind(root, deps));
  }
  if (side) {
    ({ archived, movedOn } = side);
    if (side.note) notes.push(side.note);
    for (const entry of side.due) {
      if (chatWorksOn(cacheModule.gateSessionHash(entry.session), cache?.net, recorded)) continue;
      // Refused twice: the call and its one retry. It is the owner's to archive now, listed once.
      if ((transcript?.refused?.get(entry.session) || 0) >= 2) {
        items.push({ key: `refused:${entry.session}`, section: 'refused', daily: false, text: `${entry.title || '(no title)'}: session_id ${entry.session}` });
        continue;
      }
      items.push({ key: `side:${entry.session}`, section: 'side', daily: true,
        text: `${entry.title || '(no title)'}: session_id ${entry.session}${entry.prs.length ? `, PR ${entry.prs.map(n => `#${n}`).join(', ')} merged or closed` : ''}` });
    }
    // Ready work nobody is on: only here, in a Claude desktop controller chat (row 10).
    if (transcript && transcript.controller && !side.note) {
      const work = readyWork({ repository, transcript, side, cache, cacheModule, landing, env, deps, nowMs, self, cover });
      items.push(...work.items);
      notes.push(...work.notes);
    }
  }
  // Read at every controller turn end: an assignment kept here with no launch is owed too (#1467).
  if (recorded === null) notes.push('the gate sessions recorded on this computer could not be read, so gate launches, closes and assignments with no launch recorded were not checked');
  else if (transcript) {
    for (const launch of transcript.launches) {
      // A session still held at its first turn owes no record yet, and one already archived none any more.
      if ((launch.held && !movedOn.has(launch.session)) || archived.has(launch.session)) continue;
      if (recorded.some(record => record.sessions.includes(cacheModule.gateSessionHash(launch.session)))) continue;
      items.push({ key: `record:${launch.session}`, section: 'record', daily: true, text: `${launch.gate} "${launch.title || '(no title)'}": session_id ${launch.session}` });
    }
    // Only an assignment whose current session was archived owes a close, not one that went on in another.
    const gone = new Set(transcript.archived.map(session => cacheModule.gateSessionHash(session)));
    for (const { assignment, sessions, closed } of recorded) {
      if (closed || !gone.has(sessions.at(-1))) continue;
      items.push({ key: `closed:${assignment}`, section: 'closed', daily: true, text: `assignment ${assignment} (its session was archived)` });
    }
    // An assignment kept on this computer with no host UNLAUNCHED_MS after it was given, and no session for it
    // here: none this chat launched or is waiting to start names it (#1467 row 15). A launch this chat
    // made owes its record above instead; a record an older Toolkit wrote (no host) is never listed.
    const named = new Set([...(transcript.launchedAssignments || []), ...[...transcript.launches, ...waitingStarts].map(entry => entry.assignment)].filter(Boolean));
    for (const { issue, assignment, host, sessions, closed, at } of recorded) {
      const age = nowMs - Date.parse(at);
      if (host !== null || sessions.length || closed || named.has(assignment) || !(age >= UNLAUNCHED_MS)) continue;
      items.push({ key: `unlaunched:${issue}:${assignment}`, section: 'unlaunched', daily: true,
        text: `#${issue} assignment ${assignment}: assigned ${cacheModule.ageText(age)} ago, no launch recorded here: start, record or close it` });
    }
  }
  // A moved head with no review running (#1808, INT-TK421-1703), after the ready lines it defers to.
  if (transcript && transcript.controller && landing.moved?.length) {
    const covered = new Set(items.flatMap(item => item.covers || []));
    items.push(...movedHeads({ landing, transcript, recorded, cache, covered, cover }));
  }
  for (const item of items) delete item.covers;
  // `read`: what the wind-down reads at this same turn end (the live landing read and the desktop app's sessions).
  return { items, notes, failed, recorded, command, landing: new (require('./toolkit-landing-commands.cjs').LandingCommands)(deps.home ? { userHome: deps.home } : {}), full: lanes.full, live: landing.read ? new Set(['LAND_DUE', 'TRAIN_BOARD_DUE']) : new Set(), waiting: waitingStarts,
    automated: (transcript?.turns || []).at(-1)?.owner === false,
    read: { landing, side } };
}

// ---- owner steps -----------------------------------------------------------------------------------

// The owner steps that can run now, from the cache's list (programme-owner-steps.cjs): a decision, an OK
// to close, or a test whose needed Toolkit version is at or below the version a new chat on this computer
// loads (installedToolkitVersion). A test that needs a newer version stays quiet until it arrives; one
// whose needed or installed version is not known is shown, never dropped. Returns the block items (a new
// one stops the turn once, so the controller tells the owner in its own words), the owner's lines and
// any note. A step leaves the list only when the controller's record removes it from the cache.
function ownerStepsDue({ cache, cacheModule, env, deps, nowMs }) {
  if (!cache || !Array.isArray(cache.net)) return { items: [], lines: [], notes: [] };
  if (!Array.isArray(cache.owner_steps)) {
    const why = cache.owner_steps_unknown === 'NOT_RECORDED' ? 'an older Toolkit wrote the attention cache' : `they could not be read (${cache.owner_steps_unknown || 'MALFORMED'})`;
    return { items: [], lines: [], notes: [`the steps waiting on the owner were not checked, because ${why}; the next refresh lists them`] };
  }
  // The installed version is read (two small local files) only when a test names the version it needs.
  let installed = '';
  let compare = null;
  if (cache.owner_steps.some(step => step.kind === 'uat' && step.needs !== null && step.needs !== 'unknown')) {
    try {
      const versions = require('./toolkit-version.cjs');
      compare = versions.compareVersions;
      installed = (deps.installedVersion || (() => require('./toolkit-claude-account-copy.cjs').installedToolkitVersion(env, versions.TOOLKIT_VERSION)))();
    } catch { installed = ''; }
  }
  const known = /^\d+\.\d+\.\d+$/.test(String(installed || ''));
  const ageMs = cache.owner_steps_as_of ? nowMs - Date.parse(cache.owner_steps_as_of) : 0;
  const asOf = ageMs > cacheModule.STALE_MS ? ` (as of ${cacheModule.ageText(ageMs)} ago)` : '';
  const items = [];
  const lines = [];
  for (const step of cache.owner_steps) {
    const pr = step.pr ? `PR #${step.pr}` : '';
    let what;
    if (step.kind === 'decision') what = step.merge ? `merge OK owed on #${step.issue}${pr ? ` (${pr})` : ''}` : `a decision on #${step.issue}${pr ? ` (${pr})` : ''}`;
    else if (step.kind === 'close_ok') what = `your OK to close #${step.issue}${pr ? ` (${pr} merged, agent test passed)` : ''}`;
    else {
      if (step.needs !== null && step.needs !== 'unknown' && known && compare && compare(step.needs, installed) > 0) continue;
      const version = step.needs === null ? '' : step.needs === 'unknown' ? ' (the Toolkit version it needs is not known)'
        : known ? ` (needs Toolkit ${step.needs}; ${installed} is installed)` : ` (needs Toolkit ${step.needs}; the installed version is not known)`;
      what = `your test of #${step.issue}${pr ? ` on ${pr}` : ''}${version}`;
    }
    items.push({ key: `owner:${step.issue}:${step.merge ? 'merge' : step.kind}:${step.at_head || ''}`, section: 'owner', daily: true, text: what });
    lines.push(`Waiting on you: ${what}${asOf}.`);
  }
  if (lines.length > LIST_LIMIT) lines.splice(LIST_LIMIT, lines.length, `Waiting on you: ${lines.length - LIST_LIMIT} more steps; the controller lists them.`);
  return { items, lines, notes: [] };
}

// Each section's step; `command` builds a runnable programme.cjs line (the shared helper).
const CLOSED = '--issue <n> --assignment <id> --closed';
// When the app refuses an archive_session call and quotes the input it wanted, one retry with exactly
// that input archives it; a second refusal makes it the owner's to archive by hand.
const RETRY = 'If the app refuses and quotes an input, call it once more with exactly that input (its `session` label included; never build the label yourself). If it refuses again, leave it:';
// Batched with other calls, each archive or stop call is refused and asked for again on its own, and a stop
// that failed once leaves a session running (weekly audit, 2 Dec 2026).
const ONE_CALL = 'Send each archive_session or stop_session call alone in its own message, never batched with other calls; if a stop_session call fails, retry it once before reporting it.';
// An archive refused for live work is often a leftover background task (a test-result wait kept a builder
// live after its merge, 5 Dec 2026): the session is asked to stop it before the one retry.
const LIVE_WORK = 'If it refuses because the session still has live work, first message that session to stop its background tasks (CI or test watchers left after its pull request landed) and reply, then call it once more.';
// An owner test nobody needed to ask for (#1390): evidence the controller can read may already settle it.
const UAT_EVIDENCE = 'Before naming an owner test (UAT), check whether evidence you can read settles it (an agent UAT that passed, the merged pull request\'s UAT: line, the checks at its head); if it does, record that instead of asking.';
const SECTIONS = Object.freeze({
  waitmiss: { title: 'Owner turn ended without the waiting session starts', step: () => `Start each first at the owner's next message, before any other tool call, with its same title and brief (${require('./toolkit-claude-waiting-launches.cjs').listCommand()} prints them); the prompt hook lists them at the top of that turn. Never retry it in this turn: a start after this stop may be refused because of the stop. While starts wait keep chained background work short: an owner message sent into a running turn opens no turn. It is not the owner's step: keep it off the Needs you list: the owner owes no go-ahead for it.` },
  winddown: { title: 'This chat\'s transcript passed the owed check\'s read window', step: () => `Ask the owner once, in plain words, whether to wind this chat down and hand over to a fresh controller chat; this check never asks again in this chat. Record their answer: \`${windDownCommand('yes')}\` or \`${windDownCommand('no')}\`. On yes this chat starts no new gate or session, lets the ones in flight finish their turns and lands what is ready, and this check asks for the handover at the first quiet point (no landing in flight, no session this chat started still working). On no nothing more is asked.` },
  windstart: { title: 'Sessions started after the owner chose to wind down', step: () => 'The owner chose to wind this chat down: start no new gate or session here. Let each one listed finish its turn or stop it, and say in your closing message why it started; new work waits for the next controller chat.' },
  takeover: { title: 'Wind-down reached a quiet point', step: () => 'Ask the owner, in one plain line, to type `controller takeover` as their whole message in a new chat; that chat takes over as controller. This check asks once.' },
  unblocked: { title: 'Tasks whose prerequisites cleared since the last sweep (read live from GitHub)', step: (command, rows) => unblockedStep(command, rows) },
  landing: { title: 'Ready pull requests left waiting (read live from GitHub)', step: (command, rows, landing) => landing.landingRule(rows.find(row => row.red)?.red) },
  reviewcap: { title: 'G2 findings with no row, or verdicts that cannot land (round cap, read live from GitHub)', step: () => 'For each finding with no row, add the DONE WHEN row on the named task page this turn, its text starting `**PR <n> G2 <id> (` (one row may name several ids, `L1 and L2`; a delta review writes `G2d`), so the pull request lands; for a `then=text` Low, fix the pull request body or wording first and tick its row. Never send these findings back to the builder for a fix round. For a verdict that cannot land, ask its reviewer to post it again with `Lows:`, `Mediums:` and one `Finding:` line per finding, each Low marked `then=row|fix|text`.' },
  agentuat: { title: 'Landed tasks whose agent UAT has not started', step: command => `Start each now in its own lane, in parallel with the gate lane, with the line Agent UAT: #<n> at <its head> in its brief, then record its start: ${command('update --issue <n> --patch <file>')} with private.agent_uat { "state": "STARTED", "at_head": "<its head>", "evidence": "<where it runs>" }. A landing is not done until each start is recorded.` },
  slots: { title: 'Free build slots (read live from GitHub)', step: (command, rows, landing, turn) => `Each free build slot is owed work: start one gate per free slot${turn.automated ? '' : ' this turn'}, the named tasks unless your own rules rank or reserve slots differently (${command('show --queue')} shows the pick order and why; a build takes its slot from its assign). If you hold a slot on purpose, such as for the usage pace, say so in your closing message; this check asks again the next day.` },
  freelane: { title: 'Free lanes while a merge waits for the owner', step: (command, rows, landing, turn) => `A lane is free while a merge waits for the owner: start the named task's gate${turn.automated ? '' : ' this turn'} (${command('show --queue')} shows the pick order and why). If you hold the lane on purpose, such as for the usage pace, say so in your closing message; this check asks again the next day.` },
  lanehop: { title: 'Lane-hops: a new task started while every lane holds a task', step: command => `A lane stays on its task until every row is done: CI, a review, a merge or the owner never free it, only a prerequisite on another task does. Send the lane back to its held task (${command('show --queue')} lists them), or record that prerequisite on the held task as a readable blocker (\`task #<n>: ...\` or \`pr #<n>: ...\`). If the owner chose the start, say so in your closing message.` },
  fixdue: { title: 'Fixes owed, with the builder idle', step: () => 'Send each builder its findings this turn (the verdict comment and its report) and ask for the sibling check (gate rules), so it fixes them and every sibling case at its next turn; or say in the PR why the fix waits.' },
  ready: { title: 'Ready for the next gate', step: (command, rows, landing, turn) => (rows.every(row => row.parked) ? 'Send each parked session its go-ahead this turn.' : `Send the parked session its go-ahead, or start the next gate${turn.automated ? '' : ', this turn'}.`) },
  moved: { title: 'Pull requests whose head moved past their G2 PASS, with no review running (read live from GitHub)', step: (command, rows, landing) => `Each needs a delta review (\`${landing.train('find', '--pr <n>')}\` says so): assign it this turn (${command('assign --issue <task> --role G2 --assignment g2d-<task>-pr<n>')}, its id naming pr<n>) and start it, or send a reviewer parked for it its go-ahead. A builder saying only the owner's merge OK is left does not make it ready. If the head should not have moved, say why in the pull request.` },
  result: { title: 'Session results not acted on', step: () => 'Read each session\'s final report now and act on it this turn: record it (gate-session, return, update), send the next step, or archive the session once its work is stored.' },
  message: { title: 'Session messages not acted on', step: () => 'Read each message now and act on it this turn: answer it, record what it reports, or send the next step. One that only acknowledges needs nothing.' },
  owner: { title: 'Steps waiting on the owner that can run now', step: command => `Name each one to the owner in your closing message, in one plain line in your own words with what it needs. ${UAT_EVIDENCE} From then on this check shows its own line to the owner at every turn end until the step is recorded; in a chat the owner did not start it cannot, so name each in every message to the owner. When the owner decides, record it on the task (${command('update --issue <n> --patch <file>')}, or ${command('return')} for a gate's return), file any follow-up and act on it.` },
  ownerack: { title: 'Acknowledged findings whose next step is the owner\'s', step: () => `Put each in this turn's Needs you list once, as the owner's step in plain words, only if the owner can do it now; if it still waits on something else, ack it again with your own next step instead (that replaces the owner's step and keeps the due time). ${UAT_EVIDENCE}` },
  findings: { title: 'Findings due', step: command => `Answer each as the parent's holder: fix it, or run ${command('ack --finding <id> --next "<step>"')} or ${command('dispose --finding <id> --reason "<why>"')} (${command('attention')} lists them).` },
  behind: { title: 'Programme file behind this Toolkit', step: () => `For what Toolkit sets, open the update pull request now, unasked: ${require('./toolkit-governance-state.cjs').governanceCommand('programme-update')} prepares it (an update already open is named instead, or brought up to date first when an older Toolkit made it with less); with task auto-merge on, one that only raises min_toolkit lands once its checks pass (programme-update brings one behind main up to date first and says so; it is not ready until its checks pass at the new head), only after the eligibility check it names, run alone for that exact head, exits 0, with one notice to the owner after, and any other goes to the owner's merge card. For an answer never given, ask the owner once, in plain words, and pass their answer to ${require('./toolkit-governance-state.cjs').governanceCommand('setup')}.` },
  unread: { title: 'Governance rows Toolkit could not read', step: () => `Their table rows show what Toolkit's own records hold, not a live read. Find out why and fix it yourself (the GitHub sign-in with gh auth status, the network, the app's settings file), then run ${require('./toolkit-governance-state.cjs').governanceCommand('setup')} to read them again; ask the owner only for a step that is truly theirs, as a plain ask.` },
  close: { title: 'Gate sessions due to close', step: command => `Run ${command('attention')} for each session, archive it with the app's archive_session tool (never this session), then run ${command(`gate-session ${CLOSED}`)}. ${ONE_CALL} ${LIVE_WORK} ${RETRY} give the owner that chat's name and its link (the app's get_session tool gives its \`link\`) with a plain ask to archive it themselves, run ${command('ack --finding <id> --next "owner archives it by hand: the app refused archive_session"')}, and once it is archived run the gate-session line above.` },
  side: { title: 'Finished side sessions, not archived', step: () => `Archive each with the app's archive_session tool once its report is stored; one whose work goes on stays open, with no message about it. ${ONE_CALL} ${LIVE_WORK} ${RETRY} this check lists it once for the owner.` },
  refused: { title: 'Archive refused by the app', step: () => 'Give the owner, in one plain message, each chat\'s name and its link (the app\'s get_session tool gives its `link`) and ask them to archive it themselves in the app. Never call archive_session for these again: this check lists each one once and never asks for it again.' },
  record: { title: 'Gate launches with no gate-session record', step: command => `Record each: ${command('gate-session --issue <n> --assignment <id> --host claude-code --host-session <session_id>')}. If it answers STALE_ASSIGNMENT, the assignment predates session records and needs nothing more.` },
  closed: { title: 'Archived gate sessions with no close record', step: command => `Record each: ${command(`gate-session ${CLOSED}`)}.` },
  unlaunched: { title: 'Gate assignments with no launch recorded', step: command => `Start each gate now in its lane with its brief, or stop a live one: ${command('interrupt --issue <n> --reason <why>')}. If its session already runs (an earlier chat may have launched it), record it: ${command('gate-session --issue <n> --assignment <id> --host <host> [--host-session <id>]')}. If the assignment already ended (accepted, replaced or interrupted from another computer), close it here: ${command('gate-session --issue <n> --assignment <id> --closed')}.` },
});

// The unblocked step (#1467 row 49): a task freed by another task or pull request is named first for
// the next free lane; one whose wait was only its own pull request never left its lane and continues there.
function unblockedStep(command, rows) {
  const update = command('update --issue <n> --patch <file>');
  const own = rows.filter(item => item.own).length;
  const free = `Name each${own ? ' other one' : ''} first for the next free lane, ahead of the pick order: remove its met blockers (${update}), then start or resume its gate in that lane. A task that only waited on its \`after\` list starts as it stands.`;
  if (!own) return free;
  if (own === rows.length) return `Each waited only on its own pull request, so it never left its lane: it continues in its own lane. Remove its met blockers (${update}), then resume its gate there.`;
  // The count decides the words (G2 PR 1877 L2): one such task, or several.
  return own === 1
    ? `${free} The one marked as its own pull request waited only on that, so it never left its lane: it continues in its own lane once its met blockers are removed.`
    : `${free} The ${own} marked as their own pull request waited only on that, so they never left their lanes: each continues in its own lane once its met blockers are removed.`;
}

// The sections whose step starts a session; `ready` only for a row with no parked session (a go-ahead is a message).
const STARTS = Object.freeze(['agentuat', 'slots', 'freelane', 'unblocked', 'moved', 'unlaunched']);
const startsOwed = items => items.some(item => STARTS.includes(item.section) || (item.section === 'ready' && !item.parked));
// In a turn the owner's own message did not open, the Claude desktop app may refuse session starts (#2069 S2, gap D
// of its G0 plan): each due start is called once, and the refusal is its record (a waiting launch, which the
// prompt hook lists at the owner's next message and which then covers the item: coverOf). The failure it
// prevents: on 12-13 Dec 2026 the same starts were asked for at every turn end and refused again.
const ONCE = 'This turn was not opened by the owner\'s own message, so the app may refuse session starts in it (it allows one case: a side-sessions-event turn right after the owner\'s own turn, or after another such turn, for a step the owner asked for): call start_session once for each start named above; a refused one waits for the owner\'s next message (the prompt hook lists it at the top of that turn, and this check stops asking for it), so never call it again before then.';

function reasonText(items, notes, command, cacheAge = null, waiting = [], landing = new (require('./toolkit-landing-commands.cjs').LandingCommands)(), turn = { automated: false }) {
  // The owner reads none of this (INT-TK421-1365). The reply after a stop is only a Needs-you list or a
  // single "." (INT-TK421-1525): the app refuses an empty reply, so a stop that asked for none got a status
  // paragraph instead (106 of 116 stop replies on 2-3 Dec 2026). Text an owner step needs (the merge summary
  // the safety floor relies on, an exact line a step gives) stays in its item, and a task auto-merge landing
  // keeps its one-line notice (INT-TK421-1528). Only this stop's text says so; every other turn end is as the
  // host does it.
  const lines = ['Toolkit owed check: this turn leaves work owed. Do each owed item now, or record the reason it waits. Then reply with only a **Needs you:** numbered list of the owner\'s own steps, each item "**Title:** what they do", when a step is theirs (steps below that go to the owner included), or a single "." when none is. With no owner step the reply is that bare ".": no **Needs you:** heading, and nothing else but the landing notice below. List a step only once the owner can do it now: one that still waits on a deploy, a merge, a review or anything else stays off the list, with the wait recorded as a blocker on its task (a readable one where it fits: `pr #<n>: ...`, `task #<n>: ...` or `toolkit <x.y.z>: ...`), until that is done; a wait for a build slot, a free lane or the pick order goes in its next_action, never a blocker. An owner step\'s needed text stays in its item as given: the merge summary before Toolkit\'s merge card, and any exact line a step below gives. A pull request landed this turn under task auto-merge adds its one-line notice (what landed, its effect, how to undo it) after the list or the ".". No other status, summary or list of what you did, and never repeat your last message or ask its question again.'];
  for (const [section, spec] of Object.entries(SECTIONS)) {
    const rows = items.filter(item => item.section === section);
    if (!rows.length) continue;
    // Findings come from the attention cache; an old cache may list findings already answered.
    const asOf = cacheAge && (section === 'findings' || section === 'close') ? `, from the attention cache as of ${cacheAge} ago` : '';
    // Findings group by code (#1467 S4), one line per code with no cap, so every code is named however
    // long the backlog (G2 M1 on PR 1731: a 12-line cap left six codes unnamed); 75 codes at most.
    const shown = section === 'findings' ? groupByCode(rows) : rows.map(item => item.text);
    const limit = section === 'findings' ? Infinity : LIST_LIMIT;
    lines.push('', `${spec.title} (${rows.length}${asOf}):`, ...shown.slice(0, limit).map(text => `- ${text}`));
    if (shown.length > limit) lines.push(`- and ${shown.length - limit} more`);
    lines.push(spec.step(command, rows, landing, turn));
  }
  if (turn.automated && startsOwed(items)) lines.push('', ONCE);
  // Waiting starts are never owed and never the owner's step; a stop for other work says so once, so the
  // controller neither retries them in this turn nor lists them (#1467 S1).
  if (waiting.length && !items.some(item => item.section === 'waitmiss')) {
    lines.push('', `Session starts waiting for the owner's next message (${waiting.length}): ${waiting.slice(0, LIST_LIMIT).map(entry => entry.title || '(no title)').join('; ')}${waiting.length > LIST_LIMIT ? ` and ${waiting.length - LIST_LIMIT} more` : ''}. They start at the top of the owner's next turn (the prompt hook lists them); never retry them in this turn, and never put them on the Needs you list. While they wait keep chained background work short: an owner message sent into a running turn opens no turn.`);
  }
  if (notes.length) lines.push('', ...notes.map(note => `Toolkit could not read everything: ${note}.`));
  const refused = items.some(item => item.section === 'refused') ? ' An archive the app refused is listed in this stop only and never again.' : '';
  lines.push('', `This check stops a turn again when an entry is added to this list, at every turn end while an entry unanswered for 24 hours or more stays on it, and once a day while another entry not yet answered (acknowledged, disposed or done) stays on it.${refused}`);
  return lines.join('\n');
}

// Findings by code, one line each, in the order the oldest of each comes. A code with one finding keeps
// its own line (with the id to answer it by); one with more is the count, the three oldest refs and the
// oldest age (72 missing closing stories on 2 Dec 2026 would have been 72 lines).
function groupByCode(rows) {
  const codes = new Map();
  for (const item of rows) codes.set(item.code, [...(codes.get(item.code) || []), item]);
  return [...codes.values()].map(group => group.length === 1 ? group[0].text
    : `${group[0].code} (${group.length}): ${group.slice(0, 3).map(item => item.ref).join(', ')}${group.length > 3 ? ` and ${group.length - 3} more` : ''}, the oldest ${group[0].age}`);
}

// ---- per-session memory --------------------------------------------------------------------------

function stateFile(sessionId, deps) {
  const hash = require(path.join(SCRIPTS, 'programme-checkpoint.cjs')).sessionHash(sessionId);
  return path.join(deps.home || os.homedir(), '.ai-agent-toolkit', 'user-state', 'owed-check', `${hash}.json`);
}

function readState(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && value.schema === STATE_SCHEMA ? value : null;
  } catch { return null; }
}

function writeState(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify({ schema: STATE_SCHEMA, ...value })}\n`, { mode: 0o600 });
    fs.renameSync(temp, file);
    return true;
  } catch { return false; }
}

// ---- entry -----------------------------------------------------------------------------------------

// ---- permissions line ------------------------------------------------------------------------------

// Once per chat, at its first turn end in a governed repository on this computer: while this computer's
// Toolkit permission lines for Claude Code are missing or old, one line to the owner (a systemMessage,
// never a block; only the owner can add them). The session start gives the agent the same fact
// (toolkit-governance-gate.cjs permissionsLine); this reaches the owner even when the agent did not pass it
// on (INT-TK421-1360). A stamp per chat, saved before the line is shown, makes every later turn end return
// before anything is read; a stamp that cannot be saved shows nothing, so the line never repeats. Cloud
// sessions are not checked, and any failure drops the line.
function permissionsNote(input, deps = {}) {
  try {
    const env = deps.env || process.env;
    if (!input || typeof input !== 'object' || (input.hook_event_name !== undefined && input.hook_event_name !== 'Stop')) return null;
    if (env.CLAUDE_CODE_REMOTE === 'true') return null;
    const sessionId = typeof input.session_id === 'string' && input.session_id.trim() ? input.session_id : null;
    if (!sessionId) return null;
    const stamp = `${stateFile(sessionId, deps).replace(/\.json$/, '')}.permissions`;
    if (fs.existsSync(stamp)) return null;
    const root = require(path.join(SCRIPTS, 'programme-refresh-trigger.cjs')).governedRoot(input.cwd);
    if (!root || !require(path.join(SCRIPTS, 'programme-checkpoint.cjs')).githubGovernanceOn(root, deps)) return null;
    fs.mkdirSync(path.dirname(stamp), { recursive: true });
    fs.writeFileSync(stamp, '', { flag: 'wx', mode: 0o600 });
    pruneStamps(path.dirname(stamp), deps.nowMs ?? Date.now());
    const found = (deps.permissions || (where => require('./toolkit-permissions.cjs').permissionsState(where, { host: 'claude' })))(root);
    if (!found || found.checked !== true || !(found.missing > 0 || found.stale > 0)) return null;
    // Where the lines go: this computer, this repository or both (the count covers both).
    const places = require('./toolkit-permissions.cjs').linesPlaces(found);
    // Never set up here, where the readiness hold applies (toolkit-governance-ready.cjs): governance waits.
    if (permissionsHold(root, found, deps)) {
      return `Toolkit permissions: ${found.app || 'Claude Code'}'s Toolkit permission lines are not set up ${places}, so governance here is held until they are: programme records, gate records and task auto-merge wait. Say toolkit permissions for the one command that sets them up.`;
    }
    const what = [found.missing > 0 ? `${found.missing} missing` : '', found.stale > 0 ? `${found.stale} old` : ''].filter(Boolean).join(', ');
    return `Toolkit permissions: ${found.app || 'Claude Code'}'s Toolkit permission lines ${places} are out of date (${what}). Say toolkit permissions for the one command that brings them up to date; nothing waits on it.`;
  } catch { return null; }
}

// Whether this computer's permissions are the part that holds governance at `root`: never set up, and
// the readiness hold applies there. Any failure reads as no hold.
function permissionsHold(root, found, deps = {}) {
  try {
    const ready = require('./toolkit-governance-ready.cjs');
    const state = (deps.governanceState || (where => require('./toolkit-governance-state.cjs').governanceState(where)))(root);
    // The readiness reads it may be given (merged min_toolkit, saved parts, store) pass through as given.
    const given = Object.fromEntries(['minToolkit', 'parts', 'store'].filter(key => deps[key] !== undefined).map(key => [key, deps[key]]));
    const result = ready.readiness(state, {}, { ...given, permissions: () => found, environment: deps.env || process.env });
    return result.applies && result.missing.some(item => item.part === 'permissions');
  } catch { return false; }
}

// Stamps of chats older than a month are removed when a new chat writes its own, so they never pile up;
// a month-old chat that resumes gets the line once more.
const STAMP_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
function pruneStamps(folder, nowMs) {
  try {
    for (const name of fs.readdirSync(folder)) {
      if (!name.endsWith('.permissions')) continue;
      const file = path.join(folder, name);
      try { if (nowMs - fs.statSync(file).mtimeMs > STAMP_KEEP_MS) fs.rmSync(file, { force: true }); } catch { /* the next new chat tries again */ }
    }
  } catch { /* nothing to prune */ }
}

// ---- slow-CI line ---------------------------------------------------------------------------------

// A session a Toolkit launcher started (a gate, a pinned helper or task profile): nobody reads it.
function launched(env) {
  const { LAUNCHER_MARKERS } = require('./toolkit-governed-repo.cjs');
  return LAUNCHER_MARKERS.some(name => String(env[name] || '').trim());
}

// Whether the owner started this chat, so a line meant for them lands where they read it. Not when a
// Toolkit launcher started it, nor when the Claude desktop app started it from another session
// (start_session or a side chat: its own session file names spawnedFrom), whose turn ends and first
// reply only the session that started it sees. A terminal or IDE chat (no desktop session id) is the
// owner's. A desktop session whose own file cannot be found or read is unknown and counts as not the
// owner's, so the line waits for a chat that is. It walks the desktop session folders, so callers ask
// only when a line is waiting.
function ownerStartedChat(env, deps = {}) {
  if (launched(env)) return false;
  const self = String(env.CLAUDE_CODE_HOST_SESSION_ID || '');
  if (!CLAUDE_SESSION.test(self)) return true;
  const own = sessionFiles(env, deps).find(file => path.basename(file) === `${self}.json`);
  if (!own) return false;
  try {
    const doc = JSON.parse(fs.readFileSync(own, 'utf8'));
    return doc?.sessionId === self && !doc.spawnedFrom;
  } catch { return false; }
}

// The daily slow-CI line (toolkit-slow-ci.cjs) for the owner at turn end, in any local chat in a
// repository with a github.com origin, governed or not: given once per new result, whichever comes
// first, this or a session start; never a block. It reads this computer's record only and may start
// the day's check in the background. Cloud sessions and sessions a launcher started read nothing; a
// side session leaves a waiting line for a chat the owner started (ownerStartedChat). Any failure
// drops the line.
function slowCiNote(input, deps = {}) {
  try {
    const env = deps.env || process.env;
    if (!input || typeof input !== 'object' || (input.hook_event_name !== undefined && input.hook_event_name !== 'Stop')) return null;
    if (env.CLAUDE_CODE_REMOTE === 'true' || typeof input.cwd !== 'string' || !input.cwd || launched(env)) return null;
    const slowCi = require('./toolkit-slow-ci.cjs');
    const record = deps.slowCi || new slowCi.SlowCiRecord({ environment: env });
    const pending = record.peek(input.cwd);
    if (!pending) return null;
    // A result with no finding is saved as shown with no line, in any chat.
    if (!pending.note) { pending.markShown(); return null; }
    return ownerStartedChat(env, deps) && pending.markShown() ? slowCi.turnEndLine(pending.note) : null;
  } catch { return null; }
}

// The owed check, with the permissions and slow-CI lines added to whatever it says.
function check(input, deps = {}) {
  const result = owedCheck(input, deps);
  const lines = [permissionsNote(input, deps), slowCiNote(input, deps)].filter(Boolean);
  if (!lines.length) return result;
  const output = { ...(result.output || {}) };
  output.systemMessage = [output.systemMessage, ...lines].filter(Boolean).join('\n');
  return { ...result, output };
}

// Which chat this turn end is in: { done } (the outcome for a chat this check never stops: an executor, a
// gate, an ungoverned checkout, a chat that has not acted as the controller) or the controller chat's
// { root, repository, sessionId, transcript, notes }.
function controllerChat(input, env, deps) {
  // A session a Toolkit launcher started (a gate, a pinned helper or task profile) is an executor.
  const { LAUNCHER_MARKERS } = require('./toolkit-governed-repo.cjs');
  if (LAUNCHER_MARKERS.some(name => String(env[name] || '').trim())) return { done: { outcome: 'EXECUTOR', output: null } };
  const sessionId = typeof input.session_id === 'string' && input.session_id.trim() ? input.session_id : null;
  if (!sessionId) return { done: { outcome: 'NO_SESSION', output: null } };
  const root = require(path.join(SCRIPTS, 'programme-refresh-trigger.cjs')).governedRoot(input.cwd);
  if (!root) return { done: { outcome: 'NOT_GOVERNED', output: null } };
  const repository = boundRepository(root);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) return { done: { outcome: 'NOT_GOVERNED', output: null } };
  if (!require(path.join(SCRIPTS, 'programme-checkpoint.cjs')).githubGovernanceOn(root, deps)) return { done: { outcome: 'NOT_GOVERNED', output: null } };
  const notes = [];
  let transcript = null;
  const transcriptPath = typeof input.transcript_path === 'string' && input.transcript_path ? input.transcript_path : null;
  if (transcriptPath) {
    const route = require('./toolkit-gate-route.cjs');
    // A gate session (its first message is a gate brief) is never stopped by this check.
    try {
      const brief = route.readTranscript(transcriptPath, { brief: true, served: false }).brief;
      if (route.declaredGate(route.parseBrief(brief))) return { done: { outcome: 'GATE', output: null } };
    } catch { /* an unreadable brief is caught by the scan below */ }
    try { transcript = scanTranscript(transcriptPath, sessionId, deps.nowMs ?? Date.now(), deps.transcriptWindowBytes ? { windowBytes: deps.transcriptWindowBytes } : {}); }
    catch { notes.push('this session\'s transcript could not be read, so gate launches and records were not checked'); }
    const windowNote = WindDown.windowNote(transcript);
    if (windowNote) notes.push(windowNote);
  } else {
    notes.push('the host gave no transcript, so gate launches and records were not checked');
  }
  // Only a session that acted as the controller is stopped; a transcript that could not be read is
  // reported once as a note, never a block.
  if (transcript && !transcript.controller) return { done: { outcome: 'NOT_CONTROLLER', output: null } };
  return { root, repository, sessionId, transcript, notes };
}

// The turn end right after a hook block (the host's stop_hook_active): never a stop and no owed list, only
// the owner's line naming the session starts their next message starts (#1467 row 39), in a
// controller's chat the owner started. The failure it prevents: a stopped turn told the owner nothing about
// the starts waiting for them. Anything it cannot read drops the line.
function waitingOnly(chat, env, deps) {
  try {
    if (!chat.transcript) return null;
    const waiting = require('./toolkit-claude-waiting-launches.cjs');
    const nowMs = deps.nowMs ?? Date.now();
    const given = { ...chat.transcript.starts, turns: chat.transcript.turns, blocks: chat.transcript.blocks, nowMs };
    const first = waiting.waitingLaunches(given).entries;
    if (!first.length) return null;
    // Only the desktop session files written since the oldest refusal can clear one, as `list` reads them.
    const startedTitles = waiting.startedFromHere(env, Math.min(...first.map(entry => entry.at)), { localAppData: deps.localAppData });
    const text = waiting.line(waiting.waitingLaunches({ ...given, startedTitles }).entries);
    return text && ownerStartedChat(env, deps) ? { systemMessage: text } : null;
  } catch { return null; }
}

// Returns { output } (the JSON the host reads, or null to stay silent) and an outcome for tests.
function owedCheck(input, deps = {}) {
  const env = deps.env || process.env;
  if (!input || typeof input !== 'object') return { outcome: 'NO_INPUT', output: null };
  if (input.hook_event_name !== undefined && input.hook_event_name !== 'Stop') return { outcome: 'NOT_STOP', output: null };
  const chat = controllerChat(input, env, deps);
  if (input.stop_hook_active === true) return { outcome: 'ALREADY_BLOCKED', output: chat.done ? null : waitingOnly(chat, env, deps) };
  if (chat.done) return chat.done;
  const { root, repository, sessionId, transcript, notes } = chat;
  // The reply format, read in code (#1467 row 108, #1808 row 59; toolkit-owner-format.cjs replyNote), only in a
  // chat its transcript shows acting as the controller.
  const reply = transcript ? require('./toolkit-owner-format.cjs').ownerFormat.replyNote(input.last_assistant_message) : null;
  const hostSession = String(env.CLAUDE_CODE_HOST_SESSION_ID || '');
  const self = CLAUDE_SESSION.test(hostSession) ? hostSession : null;
  const cacheModule = require(path.join(SCRIPTS, 'programme-attention-cache.cjs'));
  const cache = cacheModule.readCache(repository, deps);
  const refreshing = startRefresh({ root, repository, cache, cacheModule, env, deps });
  const owed = transcript ? owedList({ root, repository, transcript, cache, cacheModule, refreshing, self, env, deps }) : { items: [], notes: [], command: null };
  owed.notes.unshift(...notes);
  // The owner steps lead the list; they need the transcript too, since only a controller's chat shows them.
  const nowMs = deps.nowMs ?? Date.now();
  const owner = transcript ? ownerStepsDue({ cache, cacheModule, env, deps, nowMs }) : { items: [], lines: [], notes: [] };
  owed.items.unshift(...owner.items);
  owed.notes.push(...owner.notes);
  // The owner's own lines, at every turn end that does not stop, in a chat the owner started only: the steps
  // waiting on them, then one line naming the session starts their next message starts (#1467 S1).
  const waitLine = owed.waiting?.length ? require('./toolkit-claude-waiting-launches.cjs').line(owed.waiting) : '';
  const turnEndLines = [...owner.lines, ...(waitLine ? [waitLine] : [])];
  const ownerLines = turnEndLines.length && ownerStartedChat(env, deps) ? turnEndLines : [];
  const file = stateFile(sessionId, deps);
  const previous = readState(file);
  // A long chat's wind-down (#1808 row 32, INT-TK421-1691): while it winds down by the owner's choice the starts
  // this check would name are left out, and its asks join the list.
  const windDown = new WindDown(previous?.wind_down);
  if (transcript) {
    owed.items = owed.items.filter(item => !windDown.holds(item));
    const winding = windDown.items({ transcript, side: owed.read?.side ?? null, landing: owed.read?.landing ?? null });
    owed.items.push(...winding.items);
    owed.notes.push(...winding.notes);
  }
  const hashOf = key => sha(key).slice(0, 16);
  // A refused archive is listed in one stop only: once shown it stays told for the rest of the chat, even
  // if it drops off the list for a while and comes back.
  const toldBefore = Array.isArray(previous?.told) ? previous.told.filter(hash => typeof hash === 'string') : [];
  const told = new Set(toldBefore);
  owed.items = owed.items.filter(item => item.section !== 'refused' || !told.has(hashOf(item.key)));
  const telling = owed.items.filter(item => item.section === 'refused').map(item => hashOf(item.key));
  // Entries are remembered by hash only. A shorter list (owed work done) never stops the turn again.
  const shown = new Set(Array.isArray(previous?.keys) ? previous.keys : []);
  // Every stop lists every entry, so every remembered entry was in the last stop. A memory file from
  // before this rule, or a time that cannot be right, starts the day now.
  const stoppedAt = Number.isSafeInteger(previous?.stopped_at) && previous.stopped_at > 0 && previous.stopped_at <= nowMs ? previous.stopped_at : nowMs;
  const decide = () => {
    const keys = owed.items.map(item => hashOf(item.key)).sort();
    const added = keys.some(key => !shown.has(key));
    const daily = !added && owed.items.some(item => item.daily) && nowMs - stoppedAt >= DAY_MS;
    return { keys, stops: added || daily || owed.items.some(item => item.every) };
  };
  let { keys, stops } = decide();
  // A stop that would show findings or closes from the cache reads them live once first (S5): entries
  // answered since the cache was written drop, and the stop is decided again on what is left. A read that
  // fails keeps the cached entries, with a note.
  let rechecked = false;
  if (stops && owed.live && owed.items.some(item => item.section === 'findings' || item.section === 'close' || item.every && item.restates)) {
    const fresh = parentRecheck({ root, env, deps });
    if (fresh?.note) owed.notes.push(fresh.note);
    else if (fresh) {
      const kept = cache.net.filter(entry => !fresh.held.has(entry.id));
      owed.items = [...owed.items.filter(item => item.section !== 'findings' && item.section !== 'close'), ...netItems([...fresh.net, ...kept], { cache, cacheModule, live: owed.live, nowMs, full: owed.full, recorded: owed.recorded })];
      markRestated(owed.items, [...fresh.net, ...kept], nowMs);
      // Only a list read wholly live carries no cache age.
      rechecked = kept.length === 0;
      ({ keys, stops } = decide());
    }
  }
  // Past NET_LIMIT open net findings the cache keeps the most actionable and newest (programme-state.cjs
  // cacheNet: work-queue and new findings first); a live read lists them all.
  if (!rechecked && Array.isArray(cache?.net) && cache.net.length >= cacheModule.NET_LIMIT) {
    owed.notes.push(`the attention cache holds only the ${cacheModule.NET_LIMIT} most actionable open findings (work-queue and new ones first, the newest first), so the least actionable and oldest may be missing here (run ${owed.command('attention')} to list them all)`);
  }
  const noteDigest = sha(owed.notes.join('\n'));
  const notesChanged = owed.notes.length > 0 && previous?.notes !== noteDigest;
  // A new refused entry always stops the turn (its key is new), so it is told in the stop saved here; the
  // newest TOLD_LIMIT are kept.
  const toldNow = [...toldBefore, ...telling].slice(-TOLD_LIMIT);
  // The wind-down's asks are made once each: a stop that lists one remembers it.
  const wind = (stops ? windDown.after(owed.items, nowMs) : windDown).state;
  // The live reads' GitHub failures: how many turn ends in a row had one, and whether the owner was told of
  // this run of them. One slow read is no news; the count starts again once the reads work.
  const failing = owed.failed || [];
  const before = previous?.live_fails;
  const fails = failing.length ? (Number.isSafeInteger(before?.count) && before.count > 0 ? before.count : 0) + 1 : 0;
  const tellFails = !stops && !reply && fails >= LIVE_FAILS_SHOWN && before?.told !== true;
  const remembered = writeState(file, { keys, notes: noteDigest, stopped_at: stops ? nowMs : stoppedAt, ...(toldNow.length ? { told: toldNow } : {}),
    ...(fails ? { live_fails: { count: fails, told: tellFails || before?.told === true } } : {}),
    ...(Object.values(wind).some(value => value !== null) ? { wind_down: wind } : {}) });
  // Without its memory this check would stop every later turn with the same list, so it only notes.
  const withOwner = text => [text, ...ownerLines].filter(Boolean).join('\n');
  if (stops && !remembered) {
    return { outcome: 'NO_MEMORY', output: { systemMessage: withOwner(`Toolkit owed check: ${owed.items.length} entries owed, but its memory file could not be saved, so the turn was not stopped. Run ${owed.command('attention')} for the findings.`) } };
  }
  // A stop shows no owner line: the turn goes on, and the line comes at the turn end that follows.
  if (stops) {
    // Findings read live just now carry no cache age.
    const ageMs = cache && !rechecked ? nowMs - Date.parse(cache.as_of) : 0;
    const cacheAge = ageMs > cacheModule.STALE_MS ? cacheModule.ageText(ageMs) : null;
    return { outcome: 'BLOCK', output: { decision: 'block', reason: [reasonText(owed.items, [...owed.notes, ...failing], owed.command, cacheAge, owed.waiting || [], owed.landing, { automated: owed.automated === true }), reply?.note].filter(Boolean).join('\n\n') } };
  }
  // The notes this turn end shows; a stop for the reply format alone carries them, since they are
  // remembered as told.
  const noteLines = notesChanged ? owed.notes.map(note => `Toolkit could not read everything for the owed check: ${note}.`) : [];
  if (reply) return { outcome: reply.outcome, output: { decision: 'block', reason: [reply.note, ...noteLines].join('\n\n') } };
  // Without its memory the count never grows, so each failure is told, as every other note then is.
  if (tellFails || (failing.length && !remembered)) noteLines.push(...failing.map(note => `Toolkit could not read everything for the owed check${fails > 1 ? `, ${fails} turn ends in a row` : ''}: ${note}.`));
  if (noteLines.length) return { outcome: 'NOTE', output: { systemMessage: withOwner(noteLines.join('\n')) } };
  if (ownerLines.length) return { outcome: 'REMINDED', output: { systemMessage: withOwner('') } };
  return { outcome: owed.items.length ? 'SHOWN' : 'NOTHING_OWED', output: null };
}

function main(deps = {}) {
  try {
    const raw = deps.stdin !== undefined ? deps.stdin : fs.readFileSync(0, 'utf8');
    const result = check(JSON.parse(raw || '{}'), deps);
    if (result.output) (deps.stdout || process.stdout).write(`${JSON.stringify(result.output)}\n`);
  } catch {
    // Unreadable input or a broken module: nothing to check against, and nothing may block.
  }
  return 0;
}

// The command the controller runs to record the owner's answer to the wind-down ask, in this chat's own shell.
const windDownCommand = answer => `node "${__filename}" wind-down ${answer}`;
const CLI_SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// `wind-down yes|no [--session <id>]` (WindDown.command): the chat is the Claude Code session
// `CLAUDE_CODE_SESSION_ID` names, as the turn-end hook's session_id does. Returns the exit code.
function windDownMain(args, deps = {}) {
  const memory = given => {
    const sessionId = given ?? String((deps.env || process.env).CLAUDE_CODE_SESSION_ID || '');
    if (!CLI_SESSION.test(sessionId)) return null;
    const file = stateFile(sessionId, deps);
    return { read: () => readState(file), write: state => writeState(file, state) };
  };
  const refusal = 'toolkit-owed-check-hook.cjs wind-down needs this chat\'s session id: run it from this chat\'s own shell (CLAUDE_CODE_SESSION_ID), or pass --session <session id> (the Claude Code session id, not the desktop app\'s local_ one).\n';
  return WindDown.command(args, { memory, refusal, nowMs: deps.nowMs ?? Date.now(), stdout: deps.stdout || process.stdout, stderr: deps.stderr || process.stderr });
}

module.exports = Object.freeze({ check, main, windDownMain, ownerStartedChat, scanTranscript, finishedSideSessions, owedList, reasonText, recheckTransport, LIVE_READ_DEADLINES_MS, STATE_SCHEMA });

if (require.main === module) process.exitCode = process.argv[2] === 'wind-down' ? windDownMain(process.argv.slice(3)) : main();
