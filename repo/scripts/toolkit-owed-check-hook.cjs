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
//   removes it from the cache; an answer in chat alone never clears it. The turn end right after
//   a stop shows them too. A step the controller names on its **Needs you:** list itself is kept until it is closed
//   by number (toolkit-owner-steps.cjs, `step add|close|wait|ready|list`), as a question is
//   (toolkit-owner-questions.cjs);
// - findings due: open programme findings new for 4 hours or more (24 for the catch-all codes; at once for
//   those due the same turn: a pull request ready to board a train while a landing is in flight, a bot's
//   pull request), or acknowledged past their due time, from this computer's attention cache, listed one
//   line per code so every code is named (two or more of a code as one line: the count and the oldest);
// - acknowledged findings whose next step is the owner's (ack --owner), within their due time: each ack
//   listed once, for that turn's Needs-you list, with a check of the evidence before naming an owner test;
// - gate sessions due: open CLOSE_DUE findings (a finished gate whose session close is not recorded), except
//   one whose chat has live work under another assignment (WorkingChats, INT-TK421-1727).
//   Before a stop that would show either from the cache, the parent document is read once live
//   (parentRecheck, within 8 seconds): an entry the parent shows answered since the cache was written
//   drops, and one the parent does not hold at all stays; a failed read keeps the cached ones and is listed itself;
// - finished side sessions: sessions this one started in the Claude desktop app that are not archived,
//   not running, have every pull request merged or closed and no step waiting on the owner, except one at
//   work under a newer assignment (WorkingChats);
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
// - builds and plans parked beyond the one the project keeps, each named once to archive (ParkedGates.surplus), and a
//   review at work whose pull request was handed over at a new head it was not given, said once (readyLine), as is one
//   that looks dead (ParkedGates.dead);
// - gate records owed: a gate this session launched with no `programme.cjs gate-session` record, and an
//   archived gate session whose close is not recorded. A record is what programme.cjs accepted, read
//   from this computer's own cache (programme-attention-cache.cjs), never the words of a command. A
//   gate held at its first turn (heldBrief) owes its record once it was sent its go-ahead, or its assignment is given. A start
//   records itself (programme-gate-starts.cjs), so only one whose write did not land is listed. Also an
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
// - governance items for the controller: what a governance table here handed to the controller ("your
//   controller, task #n"), until a table reads its row current; in a controller's session only
//   (toolkit-owed-check-governance.cjs controllerItems).
// - the programme file behind this Toolkit: the merged programme file's min_toolkit below the release
//   this check runs from, or a value a newer release derives missing, once per release; in a
//   controller's session only (toolkit-owed-check-governance.cjs programmeBehind).
// - ready work nobody is on (row 10), in a Claude desktop controller chat only: FIX_DUE, an open PR whose
//   newest verdict at its head is a FAIL or a PASS the round cap reads as a fix owed (round 1 with Lows or
//   open Mediums) while its builder session
//   (the cache's record, else a session this chat started that the app shows with that PR) sits idle with
//   no message from this chat since the verdict; RESULT_UNREAD, a session this chat started that ended a turn
//   that did work, with nothing done about it here since (no message to it, archive or programme.cjs
//   record naming it after that turn ended). Its turns since this chat last acted on it are read from
//   its own transcript: it is listed when any of them did work (a turn with no tool call, a
//   background-task wake that wrote and sent nothing, or a turn this chat's message started that wrote
//   nothing, is no result), naming the end of the newest working turn; a transcript that cannot be read
//   is listed. A turn with no return block, verdict, plain-word hand-over or question is a pause, not a result, while a background job
//   the session started is not back or it is already on a newer turn; a pause of 2 hours is listed as one. Also a message from such a session with nothing sent to it, archived or
//   recorded for it here since, nor its plain news passed on to the other gate chat of its pull request, once per message. While sessions it started are at work, also a missing waiter:
//   the background command whose end wakes this chat when one returns (toolkit-claude-session-waiter.cjs, #1808).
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
//   re-check, so with the landing read's own 8 seconds the live reads take at most 16 of the hook's 60);
//   a task whose every prerequisite cleared is named to start when a free lane comes to it, before the next sweep
//   raises UNBLOCKED. The failure it prevents: a task freed between sweeps sat for up to a
//   sweep while lanes idled.
// - rows that wait on a person, a reply or a live step (#1808 row 392), in a controller's session: an owner record or the
//   result of the owner's test posted on their task since they were last checked, read live in one GraphQL request
//   (recordedRead), the last within the same deadline as the prerequisites. No other check reads it before the next sweep, and such a
//   row came back only a day after its last check.
// - free lanes (#1467), in a controller's session, from the same live landing read and the attention
//   cache's builds and next picks, in the order they are taken: one per free lane, leaving out a task whose own
//   ready pull request waits to land (toolkit-owed-landing-items.cjs freeSlots). A task a governance row waits
//   on goes before any queue pick, and with every lane in use the plan, or build with no pull request yet, with
//   the highest queue number gives its lane to it (toolkit-owed-check-governance.cjs governancePause, #1546 row 161).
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
// - one line in a long chat: a transcript past the read window is read from its newest part, and the line says so and that
//   `controller takeover` in a new chat works at any time (#1546 row 258, INT-TK1546-15);
// - reads that did not finish (#1808, INT-TK421-1733; toolkit-owed-unread.cjs), each with the step that repairs
//   it or does the same by hand; a gate chat's turn record that could not be saved; and the daily slow-CI result.
// Apart from those bounded gh reads (the landing read, the parent re-check and the prerequisite read), made
// only for a controller's session, it reads only local files (no git or other network call), and it never
// writes to GitHub. The local files are read first, so a live read only ever makes the list fresher, and none
// starts on a computer too slow for it (LiveGate, INT-TK421-1735). It stops a turn when the list has an entry it has not shown this session before; at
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
// Whether a turn end stops, how often, and what a pass after a stop sends back is toolkit-owed-turn-end.cjs
// TurnEnd; `wait <ref>|all --because "<reason>"` records why a listed entry waits. A turn end the pass after a
// stop lets through shows the owner only the line naming the session starts their next message starts (#1467).
// The owner sees their own steps and nothing else (toolkit-claude-hook-route.cjs): what this check could not
// read, or its own failure, is the controller's to repair.
//
// Separately, any governed local chat (not only the controller's) gets one line to the owner at its first
// turn end while this computer's Toolkit permission lines are out of date (permissionsNote); never a stop.
//
// Codex is not covered: it runs toolkit-programme-checkpoint-hook.cjs alone at turn end, which speaks to a builder
// only; its session start carries the permissions line.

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
// from its newest part, and a line says so (scanTranscript).
const TRANSCRIPT_WINDOW_BYTES = 256 * 1024 * 1024;
// How long a turn end reads the desktop app's session files. The host ends it at 60 s, no live read starts past 15 s, and its
// other parts took 6 s and more. At full load, or on a first read of files just written, about 40 files a second were read.
const SESSION_FILES_MS = 8 * 1000;
const LIST_LIMIT = 12;
// A launch record is owed right after the launch, so launches older than LAUNCH_WINDOW_MS are not
// checked (an older one predates the check or was settled long ago); archives are checked for a week.
const LAUNCH_WINDOW_MS = 24 * 60 * 60 * 1000;
const ARCHIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
// An assignment kept on this computer with no launch recorded this long after it was given is owed (#1467).
const UNLAUNCHED_MS = 30 * 60 * 1000;
// A session that paused on its own background work is listed once its pause is this long.
const PAUSE_MS = 2 * 60 * 60 * 1000;
// An attention cache this old says the background refresh keeps failing (it runs hourly).
const CACHE_OLD_MS = 3 * 60 * 60 * 1000;
// The folders of the open builds are read last, and not once the check has run this long.
const FOLDERS_BY_MS = 40 * 1000;

const { LANES_UNREAD, aside, freeSlots, lanesNotHeld, movedHeads, nextBuilds, oneLine, reviewCapItems, sayOnlySaved } = require('./toolkit-owed-landing-items.cjs');
const waitingLaunches = () => require('./toolkit-claude-waiting-launches.cjs');
const gateStarts = () => require('../../skills/github-program-reconciler/scripts/programme-gate-starts.cjs');
const takeoverChat = require('./toolkit-owed-check-takeover.cjs');
const { FREED_STEP, LiveGate, closedRead, freedItems, landingRead, notesRead, parentRecheck, recordedRead, unblockRead, unblockedStep } = require('./toolkit-owed-live-reads.cjs');
const { givenWork, recordedWork, workNamed } = require('./toolkit-owed-builds.cjs');
const { backgroundAssign, beingAssigned, controllerRuns } = require('./toolkit-controller-runs.cjs');
const { BACK_MS, NEXT_GATE, NEW_HEAD, assignmentId, commitsIn, firstClosing, keptHere, launchPrs, messagePrs, noWork, readyNow, reports, taskOf } = require('./toolkit-owed-ready-line.cjs');
const { LaneOrder } = require('./toolkit-owed-lane-order.cjs');
const { DEAD_REVIEW, GO_AHEAD, PARK, ParkedGates, archiveItems, reviewSteps } = require('./toolkit-owed-parked-gates.cjs');
const { ChatMemory, RESTATED, TurnEnd, hashOf, refOf, waitable } = require('./toolkit-owed-turn-end.cjs');
const { UnreadReads, heldWhy, unsavedWhy } = require('./toolkit-owed-unread.cjs');
const { ArchivedChats, WorkingChats } = require('./toolkit-owed-working-chats.cjs');
const { SideTranscripts, TAIL_BYTES, UUID, messageIn, onlyAnswers, onlyWaits, pausedNow, sideTurns, toolText } = require('./toolkit-side-turns.cjs');
const { addOwnerLines } = require('./toolkit-claude-hook-route.cjs');
const sha = text => crypto.createHash('sha256').update(text).digest('hex');

function boundRepository(root) {
  try { return String(JSON.parse(fs.readFileSync(path.join(root, BINDING_FILE), 'utf8').replace(/^\uFEFF/, '')).repository || ''); }
  catch { return ''; }
}

// ---- transcript ----------------------------------------------------------------------------------

// Whether the chat with this session id went on after `sinceMs`, read from its own transcript beside
// this one. False when that transcript is gone or cannot be read.
function wentOn(file, sessionId, sinceMs) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return false;
  const tail = require('./toolkit-transcript-tail.cjs').readTail(path.join(path.dirname(file), `${sessionId}.jsonl`), TAIL_BYTES);
  return (tail ? tail.entries : []).some(row => (row.type === 'user' || row.type === 'assistant') && !row.isSidechain && Date.parse(row.timestamp) > sinceMs);
}

// Whether a brief holds the started session at its first turn (its `First turn:` line names READY); any
// other wording holds nothing, so its record is owed. One reader, shared with the route check.
const { givesJob, heldBrief } = require('./toolkit-gate-brief.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

// The session a message was sent to: its id, the name or title the app gave it, or that title with the
// `[ref]` the agent listing adds. A message with no text (a bare idle subscription) sends nothing on.
function messageTarget(name, input) {
  if (/(?:^|__)send_message$/.test(name)) return String(input.session_id || '');
  return /(?:^|__)SendMessage$/.test(name) && String(input.message || '').trim() ? String(input.to || '').replace(/ \[[0-9a-f]+\]$/, '') : '';
}

// What this session's own transcript rows show: whether it acted as the controller (a gate it launched,
// or programme.cjs run with --controller), the gate sessions it launched, when a held one was sent its
// go-ahead, the sessions it archived, and the takeovers it claimed (`claims`). Calls the host refused (is_error) do not count, except that
// refused archive_session calls are counted per session in `refused`, over the whole chat (no window, so
// a refusal is never forgotten while the chat lives), and that a claim which may have landed before its command failed
// counts (toolkit-owed-check-takeover.cjs claimOf).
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
// in order, each opening row (toolkit-message-sender.cjs turnOpening: a user row with a turn number,
// never tool results or a compaction summary, #2069 S1) that carries a new turn number, `owner` when it is
// the owner's own message (ownerOpening: origin and turnOrigin human, not meta; a message the owner sends
// into a running turn is a queued_command attachment instead and opens nothing, F5 of the G0 plan), `starts`
// when the app allows session starts in it (the owner's, or a side-session event right after such a turn);
// `stops`, how many turn ends a Stop hook blocked in each turn (stopRow), in a list by the number of turns opened
// before them; `kills`, the Stop hooks the host ended on their time limit ({ turn, at, ms }, its hook_cancelled
// attachment, 16 Dec 2026); and `acted`, how many stops of the turn now ending came before its last act (lastAct).
// All are told by a row's place, never by its time: a clock that moves back would otherwise lift the limit on
// stops, which is read from here (G2 M1 on PR 2139). Each start call carries its own place too (`turn`,
// `ownerTurn`; toolkit-claude-waiting-launches.cjs).
//
// A transcript longer than the window (`windowBytes`, #1808 row 32, INT-TK421-1691) is read from its newest part
// only, and `window` says its size and how much was read. Older rows do not count: a launch there is read from the
// gate-session records alone. Accepted gaps: a refused archive older than the window
// may be asked for again; a chat whose controller acts all predate it reads as no controller.
function scanTranscript(file, sessionId, nowMs = Date.now(), { windowBytes = TRANSCRIPT_WINDOW_BYTES } = {}) {
  const out = { file, controller: false, launches: [], claims: [], archiveCalls: new Map(), messages: [], records: [], assigns: [], peers: [], refused: new Map(), starts: { calls: [], results: new Map(), errors: new Set() }, turns: [], stops: [], kills: [], acted: 0, window: null };
  let opened = 0;
  let turnIndex = null;
  let passes = new Set();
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
  // The orders this chat was given to run a claim, whether the owner made it the controller, and the calls that claimed a
  // takeover, whose answers are read whatever they say.
  const orders = [];
  let appointed = false;
  const claimCalls = [];
  // When this chat itself began: its first assistant row that was not carried over.
  let beganMs = null;
  const { turnOpening } = require('./toolkit-message-sender.cjs'), { ownerOpening, sideEventOpening, turnRefused } = waitingLaunches();
  // The messages sessions sent here (peer rows), in order.
  const peers = [];
  for (const [index, line] of lines.entries()) {
    const began = beganMs === null && line.includes('"type":"assistant"') && line.includes(sessionId) && !line.includes('"requestSessionId"');
    if (!began && !/start_session|Started session|archive_session|set_session_effort|SendMessage|send_message|--controller|--host-session|"is_error":true|\\"success\\":\s*false|"kind":"peer"|"turnPosition"|"hook_blocking_error"|"hook_cancelled"|TOOLKIT RELAY PACK v1|Command [^"\\]{0,60}\bID: /.test(line) && !claimCalls.some(id => line.includes(id))) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || row.isSidechain || row.forkedFrom !== undefined || (typeof row.sessionId === 'string' && row.sessionId !== sessionId)) continue;
    const at = Date.parse(row.timestamp);
    if (turnOpening(row) && row.turnPosition.turnIndex !== turnIndex && Number.isFinite(at)) {
      turnIndex = row.turnPosition.turnIndex;
      opened = index;
      passes = new Set();
      out.turns.push({ index: turnIndex, at, owner: ownerOpening(row), starts: ownerOpening(row) || (sideEventOpening(row) && out.turns.at(-1)?.starts === true) });
    }
    const turn = out.turns.length;
    if (stopRow(row, passes)) out.stops[turn] = passes.size;
    if (row.type === 'attachment' && row.attachment?.type === 'hook_cancelled' && row.attachment.hookEvent === 'Stop' && row.attachment.timedOut === true && Number.isFinite(at)) out.kills.push({ turn, at, ms: Number(row.attachment.durationMs) || 0 });
    const message = messageIn(row);
    if (message && CLAUDE_SESSION.test(message.by)) peers.push({ from: message.by, at: message.at, id: typeof row.uuid === 'string' && row.uuid ? row.uuid : sha(line).slice(0, 32), text: message.text });
    const from = typeof row.requestSessionId === 'string' && row.requestSessionId !== sessionId ? row.requestSessionId : null;
    if (began && row.type === 'assistant') beganMs = Date.parse(row.timestamp);
    const content = row.message?.content;
    const said = takeoverChat.saidIn(row);
    if (said.order) orders.push(said.order);
    appointed ||= said.appoints;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      // Only the chat's own assistant rows are calls it made: a model request body (api-request-blob)
      // repeats old calls with no time (182 sends in the 2-3 Dec chat; G2 L1 on PR 1726).
      if (part.type === 'tool_use' && typeof part.input?.command === 'string' && /\btakeover\b/.test(part.input.command) && part.input.command.includes('--apply')) claimCalls.push(String(part.id));
      if (part.type === 'tool_use' && row.type === 'assistant') calls.push({ ...part, at: Date.parse(row.timestamp), from, turn, ownerTurn: out.turns.at(-1)?.owner === true && !passes.size });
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
      // The app's own answer on this turn decides over who opened it: the owner's message may have joined one under way.
      if (call.turn && errors.has(call.id) && turnRefused(results.get(call.id))) out.turns[call.turn - 1].starts = false;
    }
    if (/(?:^|__)set_session_effort$/.test(name)) for (const launch of out.launches) if (launch.session === input.session_id) launch.raise = { failed: errors.has(call.id) || input.effort !== launch.pin };
    const runs = /^(?:Bash|PowerShell)$/.test(name) && typeof input.command === 'string' ? controllerRuns(name, input.command) : [];
    const claims = runs.map(words => takeoverChat.claimOf(words, { text: results.get(call.id), failed: errors.has(call.id), at: call.at, orders: orders.filter(order => order.pack || !appointed) })).filter(Boolean);
    out.claims.push(...claims);
    if (claims.length) out.controller = true;
    if (errors.has(call.id)) {
      // A refused gate start is still the controller's act (a refused start never launched anything).
      if (gate) out.controller = true;
      // An archive the app refused, counted per session: the call and its one retry.
      const session = String(input.session_id);
      if (/(?:^|__)archive_session$/.test(name) && CLAUDE_SESSION.test(session)) out.refused.set(session, (out.refused.get(session) || 0) + 1);
      continue;
    }
    const assign = backgroundAssign(call, results.get(call.id));
    if (assign) out.assigns.push(assign);
    if (start) {
      // A proposal nobody started is not a launch, nor is a cloud start, whose result names no session
      // of this app (accepted gap).
      const started = /\(session_id: (local_[0-9a-f-]{36})(?:, name: ([^)\n]+))?/.exec(results.get(call.id) || '');
      if (!gate || !started) continue;
      out.controller = true;
      if (CLAUDE_SESSION.test(started[1])) out.launches.push({ session: started[1], call: input, gate, title: oneLine(input.title), names: [started[1], started[2], input.title].filter(Boolean), held: heldBrief(brief), age, at: call.at, assignment: parseBrief(brief, { opening: false }).assignment, prs: launchPrs(brief), work: workNamed(brief), commits: commitsIn(brief), pin: parseBrief(brief, { opening: false }).route?.effort || null, effort: input.effort || null });
    } else if (/(?:^|__)(?:SendMessage|send_message)$/.test(name)) {
      if (/^\s*\{"success":\s*false/.test(results.get(call.id) || '')) continue;
      const target = messageTarget(name, input);
      if (target) out.messages.push({ target, at: call.at, order: givesJob(input.message), text: String(input.message).trim(), commits: commitsIn(input.message), job: messagePrs(input.message), prs: messagePrs(input.message, 'G2') });
      // The first message after the launch is the go-ahead, and the day to record in starts there.
      for (const launch of out.launches) if (launch.held && target && launch.names.includes(target)) Object.assign(launch, { held: false, age, goAheadAt: call.at, ...givenWork(launch, input.message) });
    } else if (/(?:^|__)(?:un)?archive_session$/.test(name)) {
      // The last call for each chat the app did not refuse, and when this chat last archived it.
      const archived = !/unarchive_session$/.test(name);
      if (CLAUDE_SESSION.test(String(input.session_id))) out.archiveCalls.set(input.session_id, { archived, at: call.at, archivedAt: archived ? call.at : out.archiveCalls.get(input.session_id)?.archivedAt });
    } else if (runs.length) {
      out.controller = true;
      // A programme record the controller made, with its time (RESULT_UNREAD reads what it names).
      out.records.push({ command: input.command, at: call.at });
    }
  }
  // Every assignment a launch here named, at any age: such an assignment was launched (#1467).
  out.launchedAssignments = [...new Set(out.launches.map(launch => launch.assignment).filter(Boolean))];
  out.peers = peers;
  if (passes.size) out.acted = lastAct(lines.slice(opened), sessionId);
  return out;
}

// Whether `row` is a Stop hook's block of a turn end (the host's hook_blocking_error attachment) that `passes`, a
// turn's blocked turn ends, does not hold yet; it is added. The host writes one row per hook that blocked, each with
// the id of that turn end, so two hooks that block the same one are one stop.
function stopRow(row, passes) {
  if (row.type !== 'attachment' || row.attachment?.type !== 'hook_blocking_error' || row.attachment.hookEvent !== 'Stop') return false;
  const before = passes.size;
  passes.add(row.attachment.toolUseID || row);
  return passes.size > before;
}

// Tools that only read or keep this app's own plan: a call to one is no work on a stop's list.
const ONLY_READS = /^(?:Read|Grep|Glob|LS|NotebookRead|ToolSearch|TodoWrite|TaskGet|TaskList)$|__(?:update_plan|wrap_up|mark_chapter)$/;
// How many stops of the turn in `lines` came before its last call that worked and did more than read. Any such call
// counts, on purpose: whether it was about an entry is not judged, and an entry still owed is listed again at
// the next stop.
function lastAct(lines, sessionId) {
  const calls = new Map();
  const passes = new Set();
  let acted = 0;
  for (const line of lines) {
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"') && !line.includes('"hook_blocking_error"')) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || row.isSidechain || (typeof row.sessionId === 'string' && row.sessionId !== sessionId)) continue;
    if (stopRow(row, passes) || !Array.isArray(row.message?.content)) continue;
    for (const part of row.message.content) {
      if (part?.type === 'tool_use' && row.type === 'assistant' && !ONLY_READS.test(String(part.name || ''))) calls.set(part.id, passes.size);
      else if (part?.type === 'tool_result' && part.is_error !== true && calls.has(part.tool_use_id)) acted = Math.max(acted, calls.get(part.tool_use_id));
    }
  }
  return acted;
}

// ---- desktop session files ---------------------------------------------------------------------

// The Claude desktop app's session files (toolkit-claude-desktop-chat.cjs).
const { sessionFiles, startStep, waiterOwed } = require('./toolkit-claude-desktop-chat.cjs');

const FORMAT_NOTE = 'the Claude desktop app\'s session files are not in the format this check knows, so finished side sessions were not checked';

// Sessions this one started that look finished: not archived, every pull request merged or closed, the
// last turn's summary current, and nothing waiting on the owner. A session with no pull request is left
// to the programme's CLOSE_DUE finding and never guessed. Also what the file says of each one's archive
// (ArchivedChats), and which went on past their first turn. The files written since this one started are read
// newest first for SESSION_FILES_MS, one at least, and `left` says how many were not reached (#1808 row 467), null with none. Kept
// beside the chat's memory are another chat's, not read again until they change, and its own (0), read each time: so the next turn end reaches the rest.
function finishedSideSessions(self, env, deps) {
  const files = sessionFiles(env, deps);
  const none = note => ({ due: [], movedOn: new Set(), unread: new Set(), started: [], note, left: null });
  const ownFile = files.find(file => path.basename(file) === `${self}.json`);
  if (!ownFile) return none('this session\'s own file was not found among the Claude desktop app\'s session files, so finished side sessions were not checked');
  let own;
  try { own = JSON.parse(fs.readFileSync(ownFile, 'utf8')); } catch { return none(FORMAT_NOTE); }
  if (own?.sessionId !== self || typeof own.isArchived !== 'boolean' || !Number.isFinite(own.createdAt)) return none(FORMAT_NOTE);
  const due = [];
  // `unread`: the sessions whose file is there but could not be read this time, so nothing takes them as ended.
  const [movedOn, unread] = [new Set(), new Set()];
  const started = [];
  const missed = (file, error) => { if (error?.code !== 'ENOENT') unread.add(path.basename(file, '.json')); };
  const memory = new ChatMemory(stateFile(self, deps).replace(/\.json$/, '.files'), STATE_SCHEMA), known = memory.read()?.others || {}, others = {};
  // A file last written before this session started cannot be a session it started.
  const newer = files.filter(file => file !== ownFile).map(file => { try { return { file, at: fs.statSync(file).mtimeMs }; } catch (error) { missed(file, error); return null; } }).filter(entry => entry?.at >= own.createdAt).sort((a, b) => b.at - a.at);
  const clock = deps.filesClock || (() => performance.now()), by = clock() + SESSION_FILES_MS;
  let left = 0, late = false;
  for (const { file, at } of newer) {
    const name = hashOf(file), mine = known[name] === 0;
    if (known[name] === at) { others[name] = at; continue; }
    if (late && !mine) { left += 1; missed(file); continue; }
    let doc;
    try {
      const text = fs.readFileSync(file, 'utf8');
      doc = text.trimEnd().endsWith('}') && !text.includes(self) ? null : JSON.parse(text);
    } catch (error) { missed(file, error); continue; } finally { late ||= !mine && clock() >= by; }
    if (doc?.spawnedFrom?.sessionId !== self) { others[name] = at; continue; }
    if (typeof doc.isArchived !== 'boolean' || (doc.prs !== undefined && !Array.isArray(doc.prs)) || !CLAUDE_SESSION.test(String(doc.sessionId))) return none(FORMAT_NOTE);
    others[name] = 0;
    started.push({ session: doc.sessionId, names: [doc.sessionId, doc.title, doc.spawnedFrom.title].filter(Boolean).map(String), title: oneLine(doc.spawnedFrom.title || doc.title), at: Number(doc.createdAt), askedAt: Number(doc.latestUserFrameAt || doc.createdAt),
      archived: doc.isArchived, archivedAt: Number(doc.archiveSetAtMs), kept: doc.autoArchiveExempt === true, effort: typeof doc.effort === 'string' ? doc.effort : null, turns: Number(doc.completedTurns) || 0, endedAt: Number(doc.lastTurnEdgeAt), running: !(Number(doc.lastTurnEdgeAt) >= Number(doc.latestUserFrameAt || 0)),
      // Its own transcript's ids: the one its last reply went to first.
      cli: [...new Set([doc.lastAssistantCliSessionId, doc.cliSessionId].map(String).filter(id => UUID.test(id)))],
      // The pull requests the app shows as its own work (FIX_DUE's builder where no gate record names one).
      // The app lists a PR under every session that touched it; a reviewer's entry carries onlySeen, so it
      // is skipped (G2 H1 on PR 1727). Each keeps its repository, matched ignoring case (G2 L1).
      prs: (doc.prs || []).filter(pr => pr?.onlySeen !== true).map(pr => ({ number: Number(pr?.prNumber), repo: String(pr?.repo || '').toLowerCase(), state: pr?.state }))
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
  for (const list of [due, started]) list.sort((a, b) => (a.session < b.session ? -1 : 1));
  // One that cannot be saved costs a second read of these files, never an answer.
  if (Object.entries(others).some(([name, at]) => known[name] !== at)) memory.write({ others });
  return { due, movedOn, unread, started, note: null, left: left ? `${left} of the Claude desktop app's session files written since this chat started were not read in the ${SESSION_FILES_MS / 1000} seconds a turn end has for them, so a side session among them was not checked; the next one goes on with them` : null };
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

// The free lanes to fill (toolkit-owed-landing-items.cjs freeSlots): each ready pull request names
// its tasks (programme-state.cjs readyTasks, from the cached picks and builds and the open bodies' claims), so
// only its own task's next build is held.
function slotsHere({ root, repository, cache, landing, ready, deps, cover, governed }) {
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const commands = new (require('./toolkit-landing-commands.cjs').LandingCommands)(deps.home ? { userHome: deps.home } : {});
  const report = () => require(path.join(SCRIPTS, 'landing-route.cjs')).readyReport({
    ready: state.readyTasks(ready, { open: landing.open, repository, tracked: [...(cache?.lanes?.picks || []), ...(cache?.lanes?.builds || [])] }),
    findStep: args => commands.train('find', args) });
  return freeSlots({ cache, landing, report, cover, governed, liveLanes: () => (deps.liveLanes || (() => liveLanesHere(root, repository, deps)))() });
}

// The free-lane half of MERGE_WAIT_IDLE (INT-TK421-1445, -1526): a merge waiting for the owner's card holds no
// lane (INT-TK1808-31), so the free lanes go to other work. The live lanes are kept only on this computer (toolkit-controller-settings.cjs, one file
// per repository), so the sweep cannot count them; this check does, at the controller's turn end. While the
// live landing read finds a merge that waits only for the owner and fewer pull request cycles run than live_lanes
// allows (the attention cache's `lanes`, programme-state.cjs lanesInUse), the first of the pick order
// (freeLanePick; a task whose own pull request is the one waiting, or that the sweep already names to start
// stacked, is left out) is named to start in a free lane (a task with a chat at work for another slice), with the controller's chores as its own to-do. With every lane in use, the sweep's stacked-wait findings read "start it when a lane
// frees" (`full`). Lanes or settings that cannot be read are a note while it matters, never a guess.
function freeLanes({ root, repository, cache, landing, deps, cover, governed = [] }) {
  const out = { items: [], notes: [], full: null };
  const stacked = new Set((cache?.net || []).filter(entry => entry.code === 'MERGE_WAIT_IDLE' && ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.issue));
  const waits = landing.read ? landing.ownerWait : [];
  if (!waits.length && !stacked.size) return out;
  let live = null;
  try { live = (deps.liveLanes || (() => liveLanesHere(root, repository, deps)))(); } catch { live = null; }
  if (!Number.isInteger(live)) {
    out.notes.push({ kind: 'settings', text: LANES_UNREAD });
    return out;
  }
  if (!cache?.lanes) {
    out.notes.push({ kind: 'cache:lanes', text: lanesNotHeld(cache?.lanes_unknown) });
    return out;
  }
  const free = live - cache.lanes.in_use;
  const inUse = `${cache.lanes.in_use} ${cache.lanes.in_use === 1 ? 'lane' : 'lanes'} in use, cap ${live}`;
  out.full = free <= 0 ? `every lane is in use (${inUse})` : null;
  // A pick whose start already waits for the owner's next message is not asked for again (#2069 S2).
  const { LANDING, PICK_ORDER, NEW_WORK, landingText, picksWithout, startPicks } = require(path.join(SCRIPTS, 'programme-queue-numbers.cjs'));
  // Work a governance row waits on goes before any queue pick (#1546 row 161).
  const first = governed.find(issue => !cover?.task(issue)) ?? null;
  const next = startPicks(picksWithout(cache.lanes.picks, waits).filter(entry => !stacked.has(entry.issue) && !cover?.task(entry.issue)), { lanesFree: free, limit: 1 })[0];
  const pick = first ?? next?.issue;
  // A pick with a chat at work stays in its place: its lane is for another conflict-free slice (INT-TK1808-9).
  const running = !first && (next?.more || (cache.lanes.working || []).some(entry => entry.issue === pick));
  if (free <= 0 || !waits.length || !pick) return out;
  const lands = !first && next.group === LANDING;
  const prs = waits.map(number => `#${number}`).join(', ');
  // The controller's chores (INT-TK421-1529): its own to-do now, never a lane's.
  const { CONTROLLER_CHORES } = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const chores = cache.lanes.chores;
  const more = chores.count > chores.items.length ? `, and ${chores.count - chores.items.length} more` : '';
  const due = chores.items.filter(entry => !(lands && next.landing.prs.some(({ issue }) => issue === entry.issue)));
  const todo = due.length ? `; the controller's to-do now, never a lane's: ${due.map(entry => `#${entry.issue} ${CONTROLLER_CHORES[entry.kind]}`).join(', ')}${more}` : '';
  out.items.push({ key: `freelane:${pick}:${waits.join(',')}`, landing: lands, section: 'freelane', daily: true, live: true, name: `the next gate of #${pick}`,
    text: `${inUse}, so ${free} free, while PR ${prs} wait${waits.length === 1 ? 's' : ''} only for the owner's merge card: ${lands ? `land ${landingText(next.landing)}` : `start ${running ? `another conflict-free slice of #${pick} beside its open work, if it has one, else the next task in queue order` : `#${pick}`}`}, ${first ? 'first, as governance waits on it (it goes before any queue pick)' : next.owed ? 'first, as an earlier start skipped it with no chat to open' : PICK_ORDER[next.group ?? NEW_WORK].why}, in a free lane${todo}` });
  return out;
}

// This computer's lane cap for the repository at `root` (1 to 9, 9 by default), or null for a settings file
// that cannot be used.
function liveLanesHere(root, repository, deps) {
  const registryOptions = deps.home ? { userHome: deps.home, testOnly: true } : {};
  const repositoryId = deps.repositoryId || require('./toolkit-governance-state.cjs').governanceState(root, registryOptions).repository_id;
  return require('./toolkit-controller-settings.cjs').liveLanes({ repositoryId, repository, registryOptions });
}

// FIX_DUE and RESULT_UNREAD (row 10): ready work nobody is on, read only in a Claude desktop controller chat
// (INT-TK421-1451), from the live verdicts, the cache's builders, the desktop app's session files and this
// chat's own transcript. Each item stops the turn once (its key names the verdict or the turn end).
const RESULT_WINDOW_MS = 24 * 60 * 60 * 1000;
function fixesOwed({ repository, transcript, side, archived, cache, cacheModule, landing, env, deps }) {
  const items = [];
  const notes = [];
  const sentTo = (names, sinceMs) => transcript.messages.some(message => names.includes(message.target) && message.at > sinceMs);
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
  const fromDesktop = number => side.started.filter(entry => !archived.has(entry.session) && entry.prs.some(pr => pr.number === number && pr.repo === own)).sort((a, b) => b.at - a.at)[0] || null;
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
        archived: archived.shown(doc.sessionId, { archived: doc.isArchived === true, archivedAt: Number(doc.archiveSetAtMs) }), idle: Number(doc.lastTurnEdgeAt) >= Number(doc.latestUserFrameAt || 0) };
    } else {
      const found = fromDesktop(verdict.number);
      // A PR with no builder found is never checked silently. The cache lists builders only, so it cannot
      // tell a programme task's PR with none recorded from a PR no task owns (another lane's or a bot's).
      if (!found && !cache?.builders) { uncached += 1; continue; }
      if (!found) {
        notes.push({ kind: 'builder', text: `PR #${verdict.number} has ${what} at ${verdict.head.slice(0, 7)}, but no builder session is recorded for it (no programme task owns it, or its task recorded none) and no session this chat started shows it as its own, so whether a builder sits idle was not checked` });
        continue;
      }
      builder = { session: found.session, title: found.title || found.session, names: found.names, archived: false, idle: !found.running };
    }
    const at = Date.parse(verdict.at);
    if (!Number.isFinite(at) || builder.archived || !builder.idle) continue;
    const names = [...builder.names, ...transcript.launches.filter(launch => launch.session === builder.session).flatMap(launch => launch.names)].filter(Boolean).map(String);
    if (sentTo(names, at)) continue;
    items.push({ key: `fixdue:${verdict.number}:${verdict.head}:${verdict.at}`, section: 'fixdue', live: true,
      text: `PR #${verdict.number} at ${verdict.head.slice(0, 7)}: ${what}, and its builder ${builder.title} (session_id ${builder.session}) is idle with no message from here since the verdict` });
  }
  if (uncached) notes.push({ kind: 'cache:builders', text: `whether the builder of ${uncached === 1 ? 'one pull request' : `${uncached} pull requests`} sits idle after a FAIL, Lows or open Mediums was not checked: the attention cache does not hold the open pull requests' builders (${heldWhy(cache?.builders_unknown)}), and no session this chat started shows ${uncached === 1 ? 'it' : 'them'} as its own` });
  return { items, notes };
}

// The session results and messages not acted on (the same window and rules as above), from local files only.
// `checkDue(session)`: whether a session marked as still at work has reached its next check time (TurnEnd).
// `working` names the sessions still at work, whose return this chat waits for; `gates` is the chat's parked gates.
function resultsOwed({ repository, transcript, side, archived, nowMs, self, cover, recorded, waiting, checkDue = () => false, deps }) {
  const items = [];
  const notes = [];
  const working = [];
  transcript = recordedWork(transcript, recorded);
  const own = String(repository).toLowerCase();
  // When this chat last acted on a session: a message to it, or a programme record naming it or its assignment.
  const names = (command, id) => Boolean(id) && command.split(/[^\w.-]+/).includes(id);
  const actedAt = (targets, session, assignment) => Math.max(-Infinity, ...[
    ...transcript.messages.filter(message => targets.includes(message.target)).map(message => message.at),
    ...transcript.records.filter(record => record.command.includes(session) || names(record.command, assignmentId(assignment))).map(record => record.at),
  ].filter(Number.isFinite));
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
  const readOf = entry => (found => (found ? sideTurns(found.file, found.id, -Infinity, entry.endedAt) : null))(transcripts.find(entry.cli));
  const paused = read => pausedNow(read) && nowMs - read.movedAt < PAUSE_MS;
  const gates = new ParkedGates({ repository, transcript, side, archived, recorded, waiting, readOf: entry => (read => read && { turns: read.turns, paused: paused(read), open: pausedNow(read), newer: read.newer, stopped: read.stopped, movedAt: read.movedAt })(readOf(entry)), nowMs, pauseMs: PAUSE_MS });
  // The ready lines a live read of the pull requests may change: { items, again(landing) } (rejudge in owedList).
  const live = [];
  let unread = 0;
  const backBy = performance.now() + BACK_MS;
  for (const entry of side.started) {
    const launch = transcript.launches.find(item => item.session === entry.session);
    // A session still held at its first turn (its brief's first-turn line, no go-ahead sent yet) replied
    // READY as asked: that is no result to act on until its go-ahead (a reviewer parked with its builder).
    if (archived.has(entry.session) || launch?.held) continue;
    if (entry.running && nowMs - entry.askedAt < RESULT_WINDOW_MS) working.push(entry);
    if (entry.running || entry.turns < 1 || !Number.isFinite(entry.endedAt) || (nowMs - entry.endedAt > RESULT_WINDOW_MS && !checkDue(entry.session)) || finished.has(entry.session)) continue;
    const read = readOf(entry);
    const names = [...entry.names, ...(launch ? launch.names : [])];
    const orders = transcript.messages.filter(message => names.includes(message.target));
    const { stands, ready, untold } = readyNow({ read, entry, launch, self, orders, nowMs, backBy, transcript, own, cover, gates });
    if (untold) items.push(untold);
    if (read && (read.newer || stands?.waits || (read.running > 0 && !reports(read.turns.at(-1), launch)))) working.push(entry);
    // The hand-over an unread order overtook is told once that order is read and worked on, or has lain unread (whereStands).
    if (stands?.waits) continue;
    // A G1 or G0 whose newest working turn is ready for its next gate gets the ready line, or nothing once
    // that gate started: never also a generic result (#1808 row 8). A message to it does not clear it.
    if (ready) {
      const take = found => { gates.settle(launch, found.settles); items.push(...found.items); return found; };
      take(ready);
      if (ready.again) live.push({ items: ready.items, again: landing => take(ready.again(landing)) });
      continue;
    }
    const since = Math.max(actedAt(names, entry.session, launch?.assignment), stands?.taken ?? -Infinity);
    if (since > entry.endedAt) continue;
    const turns = read ? read.turns.filter(turn => turn.lastAt > since) : null;
    // A pause is no result either (pausedNow); one that goes on for PAUSE_MS may be a job that ended in silence.
    const idle = turn => !firstClosing(turn, read.turns, launch) && (quiet(turn) || (pausedNow(read) && !reports(turn, launch)));
    if (turns && turns.every(idle)) {
      const pausing = pausedNow(read) ? turns.filter(turn => !noWork(turn) && !onlyAnswers(turn, self)).at(-1) : null;
      if (pausing && nowMs - pausing.lastAt >= PAUSE_MS) {
        items.push({ key: `paused:${entry.session}:${pausing.lastAt}`, section: 'result', session: entry.session, text: `${entry.title || '(no title)'}: session_id ${entry.session}, paused for ${Math.floor((nowMs - pausing.lastAt) / 3600000)} hours on its own background work: check it is still running` });
      }
      continue;
    }
    if (!turns) unread += 1;
    // The newest turn that did work, when a quiet turn came after it: the item names that turn's end, so
    // the controller reads it and not only the quiet last reply (G2 L3 on PR 1726 round 2).
    const worked = turns ? turns.filter(turn => !idle(turn)).at(-1) : null;
    const when = worked && worked !== turns.at(-1)
      ? `its turn that did work ended at ${new Date(worked.lastAt).toISOString().slice(0, 16)}Z (later turns did none)`
      : `its turn ended at ${new Date(entry.endedAt).toISOString().slice(0, 16)}Z`;
    // A turn that could not be read may have reported something, so no mark holds it back.
    const reportedAt = turns ? turns.filter(turn => reports(turn, launch)).at(-1)?.lastAt : entry.endedAt;
    items.push({ key: `result:${entry.session}:${entry.endedAt}`, section: 'result', session: entry.session, ...(reportedAt ? { reportedAt } : {}), text: `${entry.title || '(no title)'}: session_id ${entry.session}, ${when}${keptHere(stands, entry, { by: backBy, deps })}` });
  }
  if (unread) notes.push({ kind: 'side-transcripts', text: `${unread} session turn${unread === 1 ? '' : 's'} listed under "Session results not acted on" could not be read from ${unread === 1 ? 'its' : 'their'} own transcript, so whether ${unread === 1 ? 'it' : 'each'} did any work was not checked` });
  // A message a session this chat started sent here, with nothing sent to it, archived or recorded for it
  // since (the same test as RESULT_UNREAD). Keyed on what was done about that session, not on any tool
  // call: 9 of 10 stops that caught owed work on 2-3 Dec came after a message that began the turn and a
  // tool call that did something else (G2 M2 on PR 1726). Listed once per message. The answer
  // rule is not applied here: a message sent to that session before this one arrived says nothing about
  // whether this chat saw this one.
  const started = new Map(side.started.map(entry => [entry.session, entry]));
  for (const peer of transcript.peers) {
    const entry = started.get(peer.from);
    if (!entry || archived.has(entry.session) || !Number.isFinite(peer.at) || nowMs - peer.at > RESULT_WINDOW_MS) continue;
    const launch = transcript.launches.find(item => item.session === entry.session);
    if (launch?.held || actedAt([...entry.names, ...(launch ? launch.names : [])], entry.session, launch?.assignment) > peer.at || gates.passedOn(peer, launch, transcript.messages)) continue;
    items.push({ key: `peer:${peer.id}`, section: 'message', text: `${entry.title || '(no title)'}: session_id ${peer.from}, its message at ${Number.isFinite(peer.at) ? `${new Date(peer.at).toISOString().slice(0, 16)}Z` : 'an unknown time'}` });
  }
  return { items, notes, working, gates, live };
}

// The findings due and the assignment closes owed, from a list of open net findings in the attention
// cache's shape (the cache's own, or the parent's as read live before a stop). `live` names the landing
// codes the live landing read restates; `working` the chats with live work (WorkingChats). A close due is
// left out while its chat works on. `fallback` picks the new findings a failed live read would have named at
// once (a moved head, a freed task): those are listed from the last sweep at any age.
function netItems(net, { cache, cacheModule, live, nowMs, full = null, working = null, fallback = null }) {
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const items = [];
  const callout = state.netCallout(net.filter(entry => entry.code !== 'CLOSE_DUE' && !(live.has(entry.code) && entry.state === 'new')
    && !(cache.agent_uats && entry.code === 'AGENT_UAT_UNSTARTED' && (cacheModule.agentUatDecidedAt(cache, entry.issue) ?? -Infinity) >= Date.parse(entry.changed_at))), nowMs);
  // Unanswered for CATCH_ALL_HOURS or more (since raised, or since its acknowledgement fell due): it stops
  // every turn end until answered (#1467 S4, INT-TK421-1492).
  const every = entry => entry.hours >= state.CATCH_ALL_HOURS;
  const issueOf = new Map(net.map(entry => [entry.id, entry.issue]));
  if (fallback) {
    const called = new Set(callout.entries.map(entry => entry.id));
    for (const entry of net.filter(item => item.state === 'new' && !called.has(item.id) && fallback(item))) {
      callout.entries.push({ id: entry.id, ref: `#${entry.issue}`, code: entry.code, state: 'new', hours: Math.max(0, Math.floor((nowMs - Date.parse(entry.changed_at)) / 3600000)) });
    }
  }
  for (const entry of callout.entries) {
    const age = entry.state === 'overdue' ? `acknowledged and ${entry.hours} h past its due time` : `new for ${entry.hours} h`;
    // A stacked start while every lane is in use waits for a lane to free (freeLanes `full`).
    const wait = entry.code === 'MERGE_WAIT_IDLE' && full ? `; ${full}, so start it stacked when a lane frees` : '';
    items.push({ key: `finding:${entry.id}:${entry.state}`, section: 'findings', daily: entry.state === 'new', every: every(entry), ...(entry.state === 'new' && RESTATED.has(entry.code) ? { fact: `${entry.code}:${issueOf.get(entry.id)}` } : {}),
      code: entry.code, ref: entry.ref, age, text: `${entry.code} on ${entry.ref} (${entry.id}), ${age}${wait}` });
  }
  for (const entry of net) {
    if (entry.code !== 'CLOSE_DUE') continue;
    const called = state.netCallout([entry], nowMs).entries[0] || null;
    const overdue = entry.state === 'acknowledged' && Boolean(called);
    if (entry.state !== 'new' && !overdue) continue;
    if (working?.named(entry)) continue;
    items.push({ key: `close:${entry.id}`, section: 'close', daily: entry.state === 'new', every: Boolean(called) && every(called),
      text: `assignment ${entry.kind || '(unknown)'} on #${entry.issue} (finding ${entry.id})` });
  }
  return items;
}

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


// A gate chat's turn record that could not be saved in the last day (programme-checkpoint.cjs): the chat itself
// cannot tell anyone, so its controller checks its work and records it.
function unrecordedTurns(root, nowMs, deps) {
  return require(path.join(SCRIPTS, 'programme-checkpoint.cjs')).failedRecordsAt(root, deps).filter(({ at }) => nowMs - Date.parse(at) < LAUNCH_WINDOW_MS).map(({ name, hash, issue, assignment, code, whose, byHand }) => ({
    key: `gaterecord:${hash}:${issue}:${assignment}:${code}`, section: 'gaterecord',
    text: `${whose}: the record of that turn was not saved (${unsavedWhy(code)}); its name is ${name}. ${byHand}`,
  }));
}

// Whether an app keeps its chats, and so their folders, off this computer.
const keptElsewhere = host => ['claude-code-cloud', 'claude-projects'].includes(host);
// The builds on this computer whose work no remote has for two hours or more, and the open ones not read (#1546,
// toolkit-unsaved-work.cjs). The pass after a stop reads no folder again.
function unsavedBuilds({ root, repository, recorded, cache, deps, gate, unread }) {
  if (recorded === null) { unread.add('unsaved', 'the open builds on this computer could not be listed, so whether their work is on GitHub was not read'); return []; }
  const { LIST_AFTER_MS, UnsavedBuilds } = require('./toolkit-unsaved-work.cjs');
  const builds = new UnsavedBuilds({ repository, root, records: recorded, working: cache?.lanes?.working ? { sessions: cache.lanes.working.map(chat => chat.session), at: cache.lanes_as_of } : null, elsewhere: keptElsewhere, deps });
  const found = builds.list(() => (gate.shut?.after ? 0 : FOLDERS_BY_MS - gate.runningMs));
  for (const { key, text } of found.unread) unread.add(`unsaved:${key}`, text);
  // A closed build has no chat to message, so it is told once a day.
  return found.items.map(({ key, text, closed }) => ({ key: `unsaved:${key}`, section: 'unsaved', ...(closed ? { daily: true } : { again: LIST_AFTER_MS }), text }));
}

// The controller's notes in the evidence store are old, or something landed since they were saved (#1546 row 257): one item,
// told once a day per save. GitHub is asked at most once an hour while nothing is due (no landing missed that way is 2 hours
// old), and each time while they are due; not in a turn end whose live reads already fail, which is told as such. `kept` is the
// last read, in this chat's memory.
function notesOwed({ root, env, deps, gate, unread, kept, nowMs, repository }) {
  const { ControllerNotes } = require('./toolkit-controller-notes-file.cjs');
  if (!(kept?.repository === hashOf(repository) && kept.read_at <= nowMs && nowMs - kept.read_at < 60 * 60 * 1000 && !ControllerNotes.overdue(kept, nowMs))) {
    const found = unread.liveFailed ? null : notesRead({ root, env, deps, gate });
    if (found?.failed) unread.live(found.failed.what, found.failed);
    if (!found?.notes) return { items: [], notes: kept };
    kept = { ...found.notes, read_at: nowMs, repository: hashOf(repository) };
  }
  const why = ControllerNotes.overdue(kept, nowMs);
  return { notes: kept, items: why ? [{ key: `notes:${kept.saved_at}`, section: 'notes', daily: true, live: true, text: `The notes a new chat takes over from: ${why}` }] : [] };
}

// The list, local files first: everything this computer holds is worked out before any live read, so a slow
// computer still gets it (`gate`, toolkit-owed-live-reads.cjs LiveGate). What could not be read goes to
// `unread` (toolkit-owed-unread.cjs), whose items the caller adds once every read is done.
function owedList({ root, repository, transcript, cache, cacheModule, refreshing = false, self, env, deps, unread = new UnreadReads(), gate = new LiveGate(), checkDue, tasks, sessionId = null, ended = [], dropped = [], notes }) {
  const command = args => require('./toolkit-user-state.cjs').programmeCommand(args, { userHome: deps.home });
  const nowMs = deps.nowMs ?? Date.now();
  const controller = Boolean(transcript && transcript.controller);
  const items = [];
  let movedOn = new Set();
  const side = self ? finishedSideSessions(self, env, deps) : null;
  const archived = new ArchivedChats({ transcript, side, nowMs });
  const toArchive = entries => archiveItems(entries.filter(entry => !archived.has(entry.session) && !working.has(cacheModule.gateSessionHash(entry.session))), transcript?.refused);
  // The gate sessions recorded on this computer: read before the waiting starts, which a session recorded for
  // the same assignment clears (#2069), and for the gate records owed below.
  const recorded = transcript ? cacheModule.readGateSessions(repository, deps) : [];
  const working = new WorkingChats(cache, recorded);
  // Read first: a start item a waiting launch already covers is not owed (#2069 S2, coverOf).
  let waitingRead = waitingLaunches().turnEnd({ transcript, side, recorded, nowMs, ended, dropped });
  unread.addAll(waitingRead.notes);
  // So is one the owner said No to: only they bring it up again (`denied`, the held starts).
  let cover = waitingLaunches().coverOf(waitingRead.entries, waitingRead.denied);
  const refusedStarts = [...waitingRead.entries, ...waitingRead.denied];
  // Ready work nobody is on, and the gates parked for it: only here, in a Claude desktop controller chat (row 10).
  const desktop = controller && side && !side.note;
  const results = desktop ? resultsOwed({ repository, transcript, side, archived, nowMs, self, cover, recorded, waiting: refusedStarts, checkDue, deps }) : null;
  if (side) {
    ({ movedOn } = side);
    if (side.note || side.left) unread.add(side.note ? 'desktop-files' : 'desktop-files:rest', side.note || side.left);
    items.push(...toArchive(side.due));
  }
  if (results) {
    items.push(...results.items, ...waiterOwed(results.working, tasks));
    unread.addAll(results.notes);
  }
  if (controller) {
    const governance = require('./toolkit-owed-check-governance.cjs');
    items.push(...governance.unreadRows(repository, deps), ...governance.controllerItems(repository, deps), ...governance.programmeBehind(root, deps), ...unrecordedTurns(root, nowMs, deps));
  }
  // Read at every controller turn end: an assignment kept here with no launch is owed too (#1467).
  if (recorded === null) unread.add('gate-sessions', 'the gate sessions recorded on this computer could not be read, so gate launches, closes and assignments with no launch recorded were not checked');
  else if (transcript) {
    // A launch belongs to the programme of the folder its chat opens in, which may be another repository's (#2366 row 12): its
    // records are read there. `null`: a folder this computer cannot read, so its assignment is not looked up here.
    const adapter = require('./toolkit-claude-gate-starts.cjs');
    const placeOf = launch => (adapter.namesPlace(launch.call) ? adapter.programmeOf(launch.call, root, deps.governanceState) : { repository, root });
    const places = new Map(transcript.launches.map(launch => [launch, placeOf(launch)]));
    const writing = beingAssigned(transcript.assigns, tasks, nowMs);
    const isHere = place => place?.repository.toLowerCase() === repository.toLowerCase();
    for (const launch of transcript.launches) {
      const place = places.get(launch);
      const there = Boolean(place) && !isHere(place);
      const known = there ? cacheModule.readGateSessions(place.repository, deps) || [] : recorded;
      // A session still held at its first turn owes no record yet, and one already archived none any more. One whose own
      // assignment is given and names no session is owed at once and at any age, whatever else that session is recorded for (#2366).
      if (archived.has(launch.session) || writing.has(launch.session)) continue;
      if (!(place && gateStarts().unrecorded(known, assignmentId(launch.assignment))) && ((launch.held && !movedOn.has(launch.session)) || launch.age > LAUNCH_WINDOW_MS
        || known.some(record => record.sessions.includes(cacheModule.gateSessionHash(launch.session))))) continue;
      // A start whose own background write still runs is not owed yet; any other is, with the command that records it (#2366).
      const start = place && gateStarts().owedStart({ repository: place.repository, root: there ? place.root : null, assignment: assignmentId(launch.assignment), host: 'claude-code', session: launch.session, recorded: known, nowMs, deps });
      if (start?.writing) continue;
      items.push({ key: `record:${launch.session}`, section: 'record', daily: true, text: `${launch.gate} "${launch.title || '(no title)'}": session_id ${launch.session}${start?.over ? `: its assignment ${assignmentId(launch.assignment)} is closed or over, so nothing records it. Archive the chat, or give its work a new assignment that names it` : start ? `: run ${command(start.args)}` : place ? '' : ': it opened in a folder whose programme this computer cannot read, so take the task and assignment from its brief'}` });
    }
    // Only an assignment whose current session was archived owes a close, not one that went on in another.
    const gone = new Set(archived.ownSince(ARCHIVE_WINDOW_MS).map(session => cacheModule.gateSessionHash(session)));
    for (const { assignment, sessions, closed } of recorded) {
      if (closed || !gone.has(sessions.at(-1))) continue;
      items.push({ key: `closed:${assignment}`, section: 'closed', daily: true, text: `assignment ${assignment} (its session was archived)` });
    }
    // An assignment kept on this computer with no host UNLAUNCHED_MS after it was given, and no session for it
    // here: none this chat launched, unless it is archived, or is waiting to start names it (#1467 row 15). A launch this chat
    // made in this repository owes its record above instead; one whose folder this computer cannot place may be a parked start
    // that nothing above lists, so its assignment is (#2366 row 21). A record an older Toolkit wrote (no host) is never listed. A brief's
    // Assignment line often adds a note after the id, and the record holds the id alone (PR 2121 G2 L1).
    const named = new Set([...transcript.launches.filter(launch => !archived.has(launch.session) && isHere(places.get(launch))), ...refusedStarts].map(entry => assignmentId(entry.assignment)).filter(Boolean));
    for (const { issue, assignment, host, sessions, closed, at } of recorded) {
      const age = nowMs - Date.parse(at);
      if (host !== null || sessions.length || closed || named.has(assignment) || !(age >= UNLAUNCHED_MS)) continue;
      items.push({ key: `unlaunched:${issue}:${assignment}`, section: 'unlaunched', daily: true, goesOn: /^g2/i.test(assignment) || !Array.isArray(cache?.builders) || cache.builders.some(entry => entry.issue === issue), name: `${assignment} on #${issue}`,
        text: `#${issue} assignment ${assignment}: assigned ${cacheModule.ageText(age)} ago, no launch recorded here: start, record or close it${gateStarts().knownStarts({ repository, issue, assignment, self, recorded, deps }).map(start => start.say(command)).join('')}` });
    }
  }

  // The live reads, and what is judged from them.
  const landing = controller ? landingRead({ root, repository, env, deps, gate }) : { read: false, items: [], notes: [] };
  unread.addAll(landing.notes);
  if (landing.read && sessionId) new (require('./toolkit-claude-held-merge-store.cjs').HeldMerges)(stateFile(sessionId, { home: deps.home }), nowMs).keepOpen(repository, landing.open.map(pr => pr.number));
  if (landing.failed) unread.live(landing.failed.what, landing.failed);
  // A ready line that turns on whether a review is still at work, or on which pull request the head is, is judged again
  // with what GitHub shows: a verdict posted there ends that review though its chat goes on (#1808 row 287).
  if (landing.read) for (const line of results?.live || []) {
    const kept = items.filter(item => !line.items.includes(item));
    items.splice(0, items.length, ...kept, ...line.again(landing).items);
  }
  // A builder whose every pull request has a verdict at the head it returned, or a PASS that still stands there, waits for no
  // review, whoever gave it.
  const stands = new Set((landing.carried || []).map(one => `${one.number}:${one.head}`));
  for (const item of items.filter(entry => entry.covers?.length && (!entry.parked || entry.unmatched) && entry.covers.every(key => stands.has(key) || (landing.posted || []).some(one => `${one.number}:${one.head}` === key && Date.parse(one.at) > entry.since)))) {
    items.splice(items.indexOf(item), 1);
    results.gates.unsettle(item.builder);
  }
  const held = new Set((cache?.held_landings || []).map(entry => `${entry.pr}:${entry.head}`));
  const notHeld = ({ pr, head }) => !held.has(`${pr}:${head}`);
  const waiting = landing.items.filter(notHeld);
  items.push(...waiting.map(({ pr, head, ...item }) => item));
  const capHeld = reviewCapItems(landing);
  items.push(...capHeld.items);
  unread.addAll(capHeld.notes);
  const governanceOwed = require('./toolkit-owed-check-governance.cjs');
  const lanesLive = () => (deps.liveLanes || (() => liveLanesHere(root, repository, deps)))();
  const paused = controller ? require('./toolkit-governance-parts.cjs').pausedOf(deps.home ? { userHome: deps.home, testOnly: true } : {}, repository) : [];
  const waitsOn = controller ? governanceOwed.governanceTasks(repository, deps) : [];
  const openNow = landing.read ? new Set(landing.open.map(pr => pr.number)) : null;
  const closedTasks = closedRead({ root, env, deps, gate, issues: waitsOn, parked: results?.gates.doubted(cache?.lanes, openNow),
    starts: waitingLaunches().workOf(waitingRead.entries), over: waitingLaunches().workOf(waitingRead.all.entries.filter(entry => waitingRead.ended.includes(entry.id))) });
  if (closedTasks.failed) unread.live(closedTasks.failed.what, closedTasks.failed);
  // A start whose work is over waits for nothing and covers nothing (#1808 row 232), until that work opens again (row 247).
  waitingRead = waitingLaunches().without(waitingRead, [...waitingRead.ended.filter(id => !closedTasks.reopened.includes(id)), ...closedTasks.ended]);
  cover = waitingLaunches().coverOf(waitingRead.entries, waitingRead.denied);
  items.push(...waitingRead.items);
  if (results) {
    results.gates.learn(closedTasks.done.prs, items);
    items.push(...toArchive(results.gates.unused({ lanes: cache?.lanes, closed: closedTasks.done.tasks, open: openNow })));
  }
  const openTasks = waitsOn.filter(issue => !closedTasks.closed.includes(issue));
  const governed = governanceOwed.governanceStarts(cache, openTasks);
  items.push(...require('./toolkit-owed-check-paused.cjs').pausedItems(paused, openTasks));
  const slots = controller ? slotsHere({ root, repository, cache, landing, ready: [...waiting.map(item => ({ number: item.pr, head: item.head })), ...(landing.ejected || []).filter(({ number, head }) => notHeld({ pr: number, head }))], deps, cover, governed }) : { items: [], notes: [], picked: false, held: [] };
  unread.addAll(slots.notes);
  const lanes = controller ? freeLanes({ root, repository, cache, landing, deps, cover, governed }) : { items: [], notes: [], full: null };
  if (controller) items.push(...governanceOwed.governancePause({ cache, governed, paused, liveLanes: lanesLive }));
  // Picks the slot item named are the free lane's too, so its single pick is left out only then; one landing alone stays the free
  // lane's, whose line also names the controller's to-do.
  const alone = slots.items.some(item => item.lands === 1) && lanes.items.some(item => item.landing);
  items.push(...(alone ? [] : slots.items), ...(alone || !slots.picked ? lanes.items : []));
  unread.addAll(lanes.notes);
  if (desktop) {
    const fixes = fixesOwed({ repository, transcript, side, archived, cache, cacheModule, landing, env, deps });
    items.push(...fixes.items);
    unread.addAll(fixes.notes);
  }
  // The gates to start early, parked, and the builds and plans parked beyond the one kept. A section above that starts
  // work now in a free lane also takes the parked ones, so then no next one is asked for and none is called too many.
  const starting = items.some(item => ['slots', 'freelane'].includes(item.section));
  const picks = starting ? [] : nextBuilds({ cache, landing, held: slots.held }).filter(entry => !governed.includes(entry.issue));
  if (results) {
    const order = new LaneOrder({ lanes: cache?.lanes, first: openTasks, ...aside({ cache, landing, held: slots.held }) });
    items.push(...results.gates.raises({ landing }), ...results.gates.dead({ landing }), ...results.gates.items({ cover, landing, lanes: cache?.lanes, picks, order }));
    if (!starting && landing.read) items.push(...toArchive(results.gates.surplus({ lanes: cache?.lanes, recorded, order })));
  }
  // A moved head with no review running (#1808, INT-TK421-1703), after the ready lines it defers to.
  if (controller && landing.moved?.length) {
    const covered = new Set(items.flatMap(item => item.covers || []));
    const heads = movedHeads({ repository, landing, transcript: recordedWork(transcript, recorded), archived, recorded, cache, covered, cover, assignmentId, nowMs });
    items.push(...heads.items);
    for (const head of heads.unfinished) unread.live(head.what, head);
  }
  sayOnlySaved(items, landing.saves);
  for (const item of items) for (const key of ['covers', 'builder', 'since', 'prs', 'tell', 'unmatched']) delete item[key];

  // The codes the live landing read restates, left to it once it worked; and what a failed one leaves to the
  // cache. A review of the task started after a moved head was found answers it, as movedHeads reads it.
  const live = landing.read ? new Set(['LAND_DUE', 'TRAIN_BOARD_DUE']) : new Set();
  const since = (at, entry) => at > Date.parse(entry.changed_at);
  const reviewed = entry => (recorded || []).some(record => !record.closed && /^g2/i.test(record.assignment) && record.issue === entry.issue && since(Date.parse(record.at), entry))
    || recordedWork(transcript, recorded).launches.some(launch => launch.gate === 'G2' && taskOf(launch.assignment) === entry.issue && since(launch.at, entry)) || cover.task(entry.issue);
  // Tasks freed since the last sweep, read live: only in a controller's session (INT-TK421-1529).
  const freed = controller ? unblockRead({ root, cache, env, deps, cover, gate }) : { items: [], notes: [], info: [] };
  items.push(...unread.took(freed), ...(controller ? freedItems(cache) : []));
  if (desktop) require('./toolkit-owed-checks-done.cjs').addTo({ items, unread }, { repository, transcript, side, archived, self, env, deps, gate }, pending => (results.working.length ? [] : waiterOwed(pending, tasks, 'whose checks have not finished or that read an order')));
  const fallback = entry => (entry.code === 'PR_HEAD_MOVED' && landing.failed && !reviewed(entry)) || (entry.code === 'UNBLOCKED' && freed.failed && !cover.task(entry.issue));
  const findings = { cache, cacheModule, live, nowMs, full: lanes.full, working, fallback };
  if (!cache || !Array.isArray(cache.net)) {
    unread.add('cache:net', `findings due were not checked: the attention cache is missing or older than this check${refreshing ? ' (a refresh has started in the background)' : ''}`);
  } else {
    // A landed task whose owed agent UAT has not started (#1430): listed until its start is recorded.
    if (cache.agent_uats) {
      for (const entry of cache.agent_uats) {
        // A start for it that waits for the owner's next message covers it (#2069 S2).
        if (cover.agentUat(entry.issue, entry.at_head)) continue;
        items.push({ key: `agentuat:${entry.issue}:${entry.at_head}`, section: 'agentuat', name: `the agent UAT of #${entry.issue}`, restates: `AGENT_UAT_UNSTARTED:${entry.issue}`, text: `#${entry.issue} at ${entry.at_head.slice(0, 7)}${entry.pr ? ` (PR #${entry.pr})` : ''}` });
      }
    } else {
      unread.add('cache:agent_uats', `landed tasks whose agent UAT has not started were not checked: the attention cache does not hold the owed agent UATs (${heldWhy(cache.agent_uats_unknown)})`);
    }
    // A live landing read restates the cache's new landing findings, so those are left to it (`live`); an
    // acknowledged one (from before they became act-only) still stops the turn once past its due time.
    // The cache's own agent-UAT list, patched on every accepted controller write, restates the sweep's
    // AGENT_UAT_UNSTARTED for a task it decided after that finding was raised, so such a finding is left
    // to it; one raised later (a UAT recorded owed from another computer) still stops the turn.
    items.push(...netItems(cache.net, findings));
    markRestated(items, cache.net, nowMs);
    // An ack whose next step is the owner's (ack --owner), still within its due time: listed once per ack
    // for this turn's Needs-you list (#1390 waited three days behind acks on an owner UAT nobody asked for).
    const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
    for (const entry of cache.net) {
      if (entry.state !== 'acknowledged' || !entry.owner_next || state.ackOverdue(entry, nowMs)) continue;
      // A close handed to the owner is already its own owner step.
      if (entry.code === 'READY_TO_CLOSE' && (cache.owner_steps || []).some(step => step.kind === 'close_ok' && step.issue === entry.issue)) continue;
      items.push({ key: `ownerack:${entry.id}:${entry.changed_at}`, section: 'ownerack', daily: false,
        text: `${entry.code} on ${entry.issue ? `#${entry.issue}` : '-'}: ${oneLine(entry.owner_next, 200)} (finding ${entry.id})` });
    }
  }
  if (working.note) unread.addAll([working.note]);
  if (controller) items.push(...unsavedBuilds({ root, repository, recorded, cache, deps, gate, unread }));
  const kept = controller ? notesOwed({ root, env, deps, gate, unread, kept: notes, nowMs, repository }) : { items: [], notes };
  items.push(...kept.items);
  // The rows a record posted on their task since the last look may settle (#1808 row 392), only there too: the caller asks last.
  const records = () => (controller ? recordedRead({ root, cache, env, deps, gate, nowMs }) : {});
  return { items, unread, records, notes: kept.notes, findings, command, landing: new (require('./toolkit-landing-commands.cjs').LandingCommands)(deps.home ? { userHome: deps.home } : {}), waiting: waitingRead.entries, ended: waitingRead.ended,
    automated: (transcript?.turns || []).at(-1)?.starts === false, turned: Boolean(transcript?.turns?.length) };
}

// ---- owner steps -----------------------------------------------------------------------------------

// The owner steps that can run now, from the cache's list (programme-owner-steps.cjs): a decision, an OK
// to close, or a test whose needed Toolkit version is at or below the version a new chat on this computer
// loads (installedToolkitVersion). A test that needs a newer version stays quiet until it arrives; one
// whose needed or installed version is not known is shown, never dropped. Returns the block items (a new
// one stops the turn once, so the controller tells the owner under its exact title), the owner's lines, each with its
// step (toolkit-claude-hook-route.cjs OWNER_STEPS), and any unfinished read. A step leaves the list only when the controller's record removes it from the cache.
function ownerStepsDue({ cache, cacheModule, env, deps, nowMs }) {
  if (!cache || !Array.isArray(cache.net)) return { items: [], lines: [], notes: [] };
  if (!Array.isArray(cache.owner_steps)) {
    return { items: [], lines: [], notes: [{ kind: 'cache:owner_steps', text: `the steps waiting on the owner were not checked: the attention cache does not hold them (${heldWhy(cache.owner_steps_unknown || 'MALFORMED')})` }] };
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
  const { heldTitle } = require('./toolkit-owner-held-steps.cjs');
  const items = [];
  const lines = [];
  for (const step of cache.owner_steps) {
    const pr = step.pr ? `PR #${step.pr}` : '';
    let what;
    if (step.kind === 'decision') what = step.merge ? `merge OK owed on #${step.issue}${pr ? ` (${pr})` : ''}` : `a decision on #${step.issue}${pr ? ` (${pr})` : ''}`;
    else if (step.kind === 'close_ok') what = `your OK to close #${step.issue}${pr ? ` (${pr} merged)` : ''}`;
    else {
      if (step.needs !== null && step.needs !== 'unknown' && known && compare && compare(step.needs, installed) > 0) continue;
      const version = step.needs === null ? '' : step.needs === 'unknown' ? ' (the Toolkit version it needs is not known)'
        : known ? ` (needs Toolkit ${step.needs}; ${installed} is installed)` : ` (needs Toolkit ${step.needs}; the installed version is not known)`;
      what = `your test of #${step.issue}${pr ? ` on ${pr}` : ''}${version}`;
    }
    items.push({ key: `owner:${step.issue}:${step.merge ? 'merge' : step.kind}:${step.at_head || ''}`, section: 'owner', daily: true, text: what, title: heldTitle(step) });
    lines.push({ step: step.kind === 'uat' ? 'test' : step.kind === 'close_ok' ? 'close-ok' : step.merge ? 'merge-ok' : 'decide', text: `Waiting on you: ${what}${asOf}.` });
  }
  if (lines.length > LIST_LIMIT) lines.splice(LIST_LIMIT, lines.length, { step: 'decide', text: `Waiting on you: ${lines.length - LIST_LIMIT} more steps; the controller lists them.` });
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
  takesteps: { title: 'This chat\'s controller takeover is not done', step: takeoverChat.step },
  waitmiss: { title: 'Owner turn ended without the waiting session starts', step: () => `Start each first at the owner's next message, before any other tool call, with its same title and brief (${waitingLaunches().listCommand()} prints them); the prompt hook lists them at the top of that turn. Never retry it in this turn: a start after this stop may be refused because of the stop. While starts wait keep chained background work short: an owner message sent into a running turn opens no turn. Drop one no longer wanted (the same list says how). It is not the owner's step: keep it off the Needs you list: the owner owes no go-ahead for it.` },
  declined: { title: 'Work that waits on a start the owner said no to', step: () => waitingLaunches().HELD_STEPS.declined },
  unblocked: { title: 'Tasks whose prerequisites cleared since the last sweep (read live from GitHub)', step: unblockedStep },
  freed: { title: 'Tasks whose last wait ended: a pass took the met blockers out', step: () => FREED_STEP },
  recorded: { title: 'Rows whose answer may be there: a record was posted on their task (read live from GitHub)', step: command => `Each named row waited on a person, a reply or a live step. Read the record on its task, then settle the row this turn: tick it (${command('row-write --issue <n> --tick <words>')}), reword it, or, where it still waits, confirm it (${command('row-write --issue <n> --confirm <rows> --waits <person|reply|live> --reason <why>')}).` },
  landing: { title: 'Ready pull requests left waiting (read live from GitHub)', step: (command, rows, landing) => landing.landingRule(rows.find(row => row.red)?.red, rows.some(row => row.apart)) },
  reviewcap: { title: 'G2 findings with no row, or verdicts that cannot land (round cap, read live from GitHub)', step: () => 'For each finding with no row, add the DONE WHEN row on the named task page this turn, its text starting `**PR <n> G2 <id> (` (one row may name several ids, `L1 and L2`; a delta review writes `G2d`), so the pull request lands; for a `then=text` Low, fix the pull request body or wording first and tick its row. Never send these findings back to the builder for a fix round. For a verdict that cannot land, ask its reviewer to post it again with `Lows:`, `Mediums:` and one `Finding:` line per finding, each Low marked `then=row|fix|text`.' },
  agentuat: { title: 'Landed tasks whose agent UAT has not started', step: command => `Start each now in its own lane, in parallel with the gate lane, with the line Agent UAT: #<n> at <its head> in its brief, then record its start: ${command('update --issue <n> --patch <file>')} with private.agent_uat { "state": "STARTED", "at_head": "<its head>", "evidence": "<where it runs>" }. A landing is not done until each start is recorded.` },
  slots: { title: 'Free lanes to fill (read live from GitHub)', step: (command, rows, landing, turn) => rows.every(row => row.lands) ? 'Land each pull request named in a free lane: where it says what is in the way, have its builder repair that first.' : `Each free lane is owed work: start one gate per free lane${turn.automated ? '' : ' this turn'}, the named tasks (${command('show --queue')} shows every queue number and what can start). If you hold a lane on purpose, such as for the usage pace, record the wait.` },
  freelane: { title: 'Free lanes while a merge waits for the owner', step: (command, rows, landing, turn) => `A lane is free while a merge waits for the owner: start the named task's gate${turn.automated ? '' : ' this turn'} (${command('show --queue')} shows every queue number and what can start). If you hold the lane on purpose, such as for the usage pace, record the wait.` },
  govpause: { title: 'Governance work waits for a lane', step: (command, rows, landing, turn) => `Governance setup goes first. For a gate named: stop its chat's turn (it keeps its context; never archive or close it, also when its interrupted gate is listed to close: acknowledge that until it is resumed), then interrupt the gate, which is what frees its lane (${command('interrupt --issue <n> --slice <name> --reason "governance goes first"')}), start the governance task's gate in that lane${turn.automated ? '' : ' this turn'} and record the pause so each turn end names it until it is resumed (${require('./toolkit-owed-check-paused.cjs').pauseCommand()}). Where none is named, ${command('show --queue')} lists every lane: the same interrupt frees one shown as G0 or G1 with no pull request; with none of those, land what is ready first and start the governance task in the lane that frees. If you hold it on purpose, record the wait.` },
  paused: { title: 'Lanes paused for governance work', step: () => require('./toolkit-owed-check-paused.cjs').pausedStep() },
  fixdue: { title: 'Fixes owed, with the builder idle', step: () => 'Send each builder its findings this turn (the verdict comment and its report) and ask for the sibling check (gate rules), so it fixes them and every sibling case at its next turn; or say in the PR why the fix waits.' },
  ready: { title: 'Ready for the next gate', step: (command, rows, landing, turn) => `${rows.every(row => row.parked) ? '' : `Start each gate that has not started${turn.automated ? '' : ', this turn'}. `}${rows.some(row => row.parked) ? `${GO_AHEAD}. ` : ''}${rows.some(row => row.next === 'G2') ? reviewSteps(command, 'claude-code') : ''}`.trim() },
  park: { title: 'Gates to start now, parked, so each begins with no owner turn', step: (command, rows) => `The app allows session starts in this turn and only messages in most later ones, so start each now: ${PARK}.${rows.some(row => row.queued) ? ' One build or plan is kept parked for the whole project, whatever number of lanes it has, so park the one named by queue number and no other.' : ''} Where no such gate will follow (a LIGHT change has no review), record the wait.` },
  newhead: { title: 'Reviews at work whose pull request has a new head', step: () => NEW_HEAD },
  deadreview: { title: 'Reviews that look dead', step: () => DEAD_REVIEW },
  unsaved: { title: 'Builds whose work is only on this computer', step: () => 'Message each build\'s chat now to save its branch to GitHub at the end of the step it is on (its own turn end gives it the one line, privacy check first). Where the chat is gone, its work is in the folder it was bound in: save it from there before that folder is cleaned up.' },
  notes: { title: 'Controller\'s notes to save', step: () => { const run = args => require('./toolkit-user-state.cjs').scriptCommand('toolkit-controller-notes.cjs', args); return `Keep what ${run('draft')} prints in a file, bring its sections up to date with what only this chat knows, then run ${run('save --file <file> --store <a full clone of the evidence store> --session <this controller\'s name>')}.`; } },
  moved: { title: 'Pull requests whose head moved past their G2 PASS, with no review running (read live from GitHub)', step: (command, rows, landing) => `Each needs a delta review (\`${landing.train('find', '--pr <n>')}\` says so): assign it this turn (${command('assign --issue <task> --role G2 --assignment g2d-<task>-pr<n>')}, its id naming pr<n>) and start it, or send a reviewer parked for it its go-ahead. A builder saying only the owner's merge OK is left does not make it ready. If the head should not have moved, say why in the pull request.` },
  checksdone: { title: 'Builds whose checks finished with no hand-over (read live from GitHub)', step: () => require('./toolkit-owed-checks-done.cjs').STEP },
  result: { title: 'Session results not acted on', step: () => 'Read each session\'s final report now and act on it this turn: record it (gate-session, return, update), send the next step, or archive the session once its work is stored. One still at work (its own tests or CI) or parked on purpose has no result yet: mark it with `wait <ref> --because "<reason>" --check <hours>h` (the command below), and this check lists it again then, or once it reports.' },
  watch: { title: 'Sessions still at work, with nothing set to wake this chat when one returns', step: startStep },
  message: { title: 'Session messages not acted on', step: () => 'Read each message now and act on it this turn: answer it, record what it reports, or send the next step. One that only acknowledges needs nothing.' },
  owner: { title: 'Steps waiting on the owner that can run now', step: command => `Name each one to the owner in your closing message, on the **Needs you:** list, by its exact title given at the end of this message, then what it needs in one plain line. ${UAT_EVIDENCE} From then on this check shows its own line to the owner at every turn end until the step is recorded; in a chat the owner did not start it cannot, so name each in every message to the owner. When the owner decides, record it on the task (${command('update --issue <n> --patch <file>')}, or ${command('return')} for a gate's return), file any follow-up and act on it.` },
  ownerack: { title: 'Acknowledged findings whose next step is the owner\'s', step: () => `Put each in this turn's Needs you list once, as the owner's step in plain words, only if the owner can do it now; if it still waits on something else, ack it again with your own next step instead (that replaces the owner's step and keeps the due time). ${UAT_EVIDENCE}` },
  findings: { title: 'Findings due', step: command => `Answer each as the parent's holder: fix it, or run ${command('ack --finding <id> --next "<step>"')} or ${command('dispose --finding <id> --reason "<why>"')} (${command('attention')} lists them).` },
  behind: { title: 'Programme file behind this Toolkit', step: () => `For what Toolkit sets, open the update pull request now, unasked: ${require('./toolkit-governance-state.cjs').governanceCommand('programme-update')} prepares it (an update already open is named instead, or brought up to date first when an older Toolkit made it with less); with task auto-merge on, one that only raises min_toolkit lands once its checks pass (programme-update brings one behind main up to date first and says so; it is not ready until its checks pass at the new head), only after the eligibility check it names, run alone for that exact head, exits 0, with one notice to the owner after, and any other goes to the owner's merge card. For an answer never given, ask the owner once, in plain words, and pass their answer to ${require('./toolkit-governance-state.cjs').governanceCommand('setup')}.` },
  controllerfix: { title: 'Governance items for your controller', step: () => `These are yours, not the owner's: work the task each names (start its gate, or land its pull request: its gate takes the next lane before any queue pick), or file one under the programme parent where none is named; an item the table settles itself (a yes, or a step for your agent) you settle in your own turn. Never leave it as a line the table showed. Each leaves this list once ${require('./toolkit-governance-state.cjs').governanceCommand('setup')} reads its row current.` },
  unread: { title: 'Governance rows Toolkit could not read', step: () => `Their table rows show what Toolkit's own records hold, not a live read. Find out why and fix it yourself (the GitHub sign-in with gh auth status, the network, the app's settings file), then run ${require('./toolkit-governance-state.cjs').governanceCommand('setup')} to read them again; ask the owner only for a step that is truly theirs, as a plain ask.` },
  close: { title: 'Gate sessions due to close', step: command => `Run ${command('attention')} for each session, archive it with the app's archive_session tool (never this session), then run ${command(`gate-session ${CLOSED}`)}. ${ONE_CALL} ${LIVE_WORK} ${RETRY} give the owner that chat's name and its link (the app's get_session tool gives its \`link\`) with a plain ask to archive it themselves, run ${command('ack --finding <id> --next "owner archives it by hand: the app refused archive_session"')}, and once it is archived run the gate-session line above.` },
  side: { title: 'Finished side sessions, not archived', step: () => `Archive each with the app's archive_session tool once its report is stored; one whose work goes on stays open, with no message about it. ${ONE_CALL} ${LIVE_WORK} ${RETRY} this check lists it once for the owner.` },
  spare: { title: 'Builds and plans parked beyond the one kept', step: () => `One build or plan is kept parked for the project, the next in lane order. Archive each one named here with the app's archive_session tool: it did no work, and its task gets a fresh one when its turn comes. Read its chat first; if it has work or a go-ahead after all, keep it. ${ONE_CALL} This check names each once.` },
  stepwait: { title: 'Owner steps put aside for a day or more', step: () => `Read whether what each waits on is there. If it is, run ${hookCommand('step ready N<n>')} and put the step on the Needs you list; if not, run ${hookCommand('step wait N<n> --on "<what>"')} again; close one no longer needed with ${hookCommand('step close N<n> --because "<why>"')}.` },
  refused: { title: 'Archive refused by the app', step: () => 'Give the owner, in one plain message, each chat\'s name and its link (the app\'s get_session tool gives its `link`) and ask them to archive it themselves in the app. Never call archive_session for these again: this check lists each one once and never asks for it again.' },
  record: { title: 'Gate launches with no gate-session record', step: command => `Record each: ${command('gate-session --issue <n> --assignment <id> --host claude-code --host-session <session_id>')}. If it answers STALE_ASSIGNMENT, the assignment predates session records and needs nothing more.` },
  closed: { title: 'Archived gate sessions with no close record', step: command => `Record each: ${command(`gate-session ${CLOSED}`)}.` },
  gaterecord: { title: 'Gate chats whose last turn was not recorded', step: command => `Check each chat's work (${command('show --issue <n>')}, its branch and its report), then record its return yourself: ${command('return --record')} says how. Where nothing is left to record, or no return ends the line, ${command('dispose --finding <its name> --reason "<what you found>"')} ends it.` },
  slowci: { title: 'This repository\'s own CI is slow', step: () => `Nothing waits on it: ${require('./toolkit-slow-ci.cjs').CONTROLLER_STEP}.` },
  reads: { title: 'Reads that did not finish', step: () => 'Do each step above yourself now; none of them is the owner\'s unless it says so.' },
  unlaunched: { title: 'Gate assignments with no launch recorded', step: command => `Start each gate now in its lane with its brief, or stop a live one: ${command('interrupt --issue <n> --reason <why>')}. If its session already runs (an earlier chat may have launched it), record it: ${command('gate-session --issue <n> --assignment <id> --host <host> [--host-session <id>]')}. If the assignment already ended (accepted, replaced or interrupted from another computer), close it here: ${command('gate-session --issue <n> --assignment <id> --closed')}.` },
});

// The sections whose step starts a session; `ready` only for a row with no parked session (a go-ahead is a message).
const STARTS = Object.freeze(['agentuat', 'slots', 'freelane', 'govpause', 'unblocked', 'moved', 'unlaunched']);
const startsOwed = items => items.some(item => (STARTS.includes(item.section) && !item.lands) || (item.section === 'ready' && !item.parked));
// In a turn the owner's own message did not open, the Claude desktop app may refuse session starts (#2069 S2, gap D
// of its G0 plan): each due start is called once, and the refusal is its record (a waiting launch, which the
// prompt hook lists at the owner's next message and which then covers the item: coverOf). The failure it
// prevents: on 12-13 Dec 2026 the same starts were asked for at every turn end and refused again.
const ONCE = 'The app may refuse session starts in this turn (it allows them in a turn the owner\'s own message opened and in a side-session event right after one): call start_session once for each start named above; a refused one waits for the owner\'s next message (the prompt hook lists it at the top of that turn, and this check stops asking for it), so never call it again before then.';

// `said`: the notes of the reads, the texts of the owner's own lists (`kept`), what the recorded waits hold back, the
// passed-over entries (`passed`, how many; `refs`, those this pass did not read again) and whether the last check
// was cut off.
function reasonText(items, command, { cacheAge = null, waiting = [], landing = new (require('./toolkit-landing-commands.cjs').LandingCommands)(), automated = false, notes = [], waits = [], passed = 0, refs = [], cutOff = false, kept = [] } = {}) {
  const turn = { automated };
  // The owner reads none of this (INT-TK421-1365). The reply after a stop is only a Needs-you list or a
  // single "." (INT-TK421-1525): the app refuses an empty reply, so a stop that asked for none got a status
  // paragraph instead (106 of 116 stop replies on 2-3 Dec 2026). Text an owner step needs (the merge summary
  // the safety floor relies on, an exact line a step gives) stays in its item, and a task auto-merge landing
  // keeps its one-line notice (INT-TK421-1528). Only this stop's text says so; every other turn end is as the
  // host does it.
  const lines = ['Toolkit owed check: this turn leaves work owed. Do each owed item now, or record the reason it waits. Then reply with only a **Needs you:** numbered list of the owner\'s own steps, each item "**Title:** what they do", when a step is theirs (steps below that go to the owner included), or a single "." when none is. With no owner step the reply is that bare ".": no **Needs you:** heading, and nothing else but the landing notice below. List a step only once the owner can do it now: one that still waits on a deploy, a merge, a review or anything else stays off the list, with the wait recorded as a blocker on its task (a readable one where it fits, which ends by itself: `pr #<n>: note: ...`, `task #<n>: note: ...` or `toolkit <x.y.z>: note: ...`), until that is done; a wait for a free lane or the pick order goes in its next_action, never a blocker. An owner step\'s needed text stays in its item as given: the merge summary before Toolkit\'s merge card, and any exact line a step below gives. A pull request landed this turn under task auto-merge adds its one-line notice (what landed, its effect, how to undo it) after the list or the ".". No other status, summary or list of what you did, and never repeat your last message: only a question the owner has not answered and a step of theirs that is not done stay on the list, each whole and in the words they saw before.'];
  if (cutOff) lines.push('', 'The last check was cut off by the host\'s time limit, so this list covers both turns.');
  if (passed) lines.push('', `${passed} ${passed === 1 ? 'entry' : 'entries'} of the last stop ${passed === 1 ? 'was' : 'were'} passed over: still owed, with nothing done since and no wait recorded. Do each now, or record why it waits.${refs.length ? ` Not read again here, so still as that stop listed ${refs.length === 1 ? 'it' : 'them'}: ref ${refs.join(', ')}.` : ''}`);
  for (const [section, spec] of Object.entries(SECTIONS)) {
    const rows = items.filter(item => item.section === section);
    if (!rows.length) continue;
    // Findings come from the attention cache; an old cache may list findings already answered.
    const asOf = cacheAge && (section === 'findings' || section === 'close') ? `, from the attention cache as of ${cacheAge} ago` : '';
    // Findings group by code (#1467 S4), one line per code with no cap, so every code is named however
    // long the backlog (G2 M1 on PR 1731: a 12-line cap left six codes unnamed); 75 codes at most.
    const shown = section === 'findings' ? groupByCode(rows) : section === 'freed' ? [rows.map(item => item.text).join(', ')] : rows.map(item => (waitable(item) ? `${item.text} (ref ${refOf(item)})` : item.text));
    const limit = section === 'findings' || section === 'reads' ? Infinity : LIST_LIMIT;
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
  for (const text of kept) lines.push('', text);
  if (waits.length) lines.push('', `Held back by a wait you recorded (${waits.length}):`, ...waits.slice(0, LIST_LIMIT).map(text => `- ${text}`));
  if (notes.length) lines.push('', ...notes.map(note => `${note}.`));
  if (items.some(waitable)) lines.push('', `A wait is recorded with this command, never written in the reply: ${hookCommand('wait <ref>|all --because "<reason>"')} (for 24 hours, or until the entry changes${items.some(item => item.read) ? '; one on a read that did not finish covers this read only' : ''}; findings and closes take ack or dispose instead, and an owner step goes on the Needs you list).`);
  const refused = items.some(item => item.section === 'refused') ? ' An archive the app refused is listed in this stop only and never again.' : '';
  lines.push('', `This check runs again when you end the turn, and sends the reply back when entries listed here for the first time were left with nothing done and no wait recorded. Later turns stop again when an entry is added to this list, at every turn end while an entry unanswered for 24 hours or more stays on it, and once a day while another entry not yet answered (acknowledged, disposed or done) stays on it.${items.some(item => item.again) ? ' The open steps of the takeover are named again once an hour has passed since they last were, until each is settled.' : ''}${refused}`);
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

const chatMemory = (sessionId, deps) => new ChatMemory(stateFile(sessionId, deps), STATE_SCHEMA);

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
    pruneOld(stamp);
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

// Stamps of chats older than a month, and saves a check that was cut off left beside a memory file, are removed
// when a new chat writes its stamp, so they never pile up; a month-old chat that resumes gets the line once more. Ages
// are measured from the new stamp's file time, never the computer's clock: this check's own save is in the folder
// then, and a clock ahead of the file times would make it look old.
const STAMP_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
function pruneOld(stamp) {
  const folder = path.dirname(stamp);
  try {
    const newest = fs.statSync(stamp).mtimeMs;
    for (const name of fs.readdirSync(folder)) {
      if (!/\.(?:permissions|waiter|files|tmp|draft)$/.test(name)) continue;
      const file = path.join(folder, name);
      try { if (newest - fs.statSync(file).mtimeMs > STAMP_KEEP_MS) fs.rmSync(file, { force: true }); } catch { /* the next new chat tries again */ }
    }
  } catch { /* nothing to prune */ }
}

// ---- whose chat this is ---------------------------------------------------------------------------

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

// The daily slow-CI findings (toolkit-slow-ci.cjs) as items of the controller's list, each once. It reads this
// computer's record only and may start the day's check in the background. Not in a cloud session, whose computer
// is thrown away.
function slowCiItems(root, env, deps) {
  if (env.CLAUDE_CODE_REMOTE === 'true') return [];
  const slowCi = require('./toolkit-slow-ci.cjs');
  const record = deps.slowCi || new slowCi.SlowCiRecord({ environment: env, ...(deps.home ? { registryOptions: { userHome: deps.home, testOnly: true } } : {}) });
  const found = record.current(root);
  return found ? slowCi.turnEndEntries(found).map(({ key, text }) => ({ key: `slowci:${key}`, section: 'slowci', text })) : [];
}

// The owed check, with the permissions line added to whatever it says. Its memory is saved by `commit`, once the
// answer is out, so a run the host cuts off tells this chat nothing and remembers nothing.
function evaluate(input, deps = {}) {
  const result = owedCheck(input, deps);
  const line = permissionsNote(input, deps);
  // One fixed sentence, built in the tests from the real counts; if it ever could not be, the stop or list it joins stays.
  return line ? { ...result, output: addOwnerLines([{ step: 'set-permissions', text: line }], result.output).output } : result;
}
function check(input, deps = {}) {
  const { commit, ...result } = evaluate(input, deps);
  if (commit) commit();
  return result;
}

const sizeText = bytes => (bytes >= 1024 * 1024 ? `${Math.round(bytes / (1024 * 1024))} MB` : `${Math.round(bytes / 1024)} KB`);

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
    catch { notes.push({ kind: 'transcript', text: 'this chat\'s transcript could not be read, so nothing owed here was checked' }); }
    if (transcript?.window) notes.push({ kind: 'transcript', text: `this session's transcript is past the owed check's read window, so only its newest ${sizeText(transcript.window.read)} was read; anything older comes from the gate-session records on this computer` });
  } else {
    notes.push({ kind: 'transcript', text: 'the host gave no transcript of this chat, so nothing owed here was checked' });
  }
  // Only a session that acted as the controller is stopped; with a transcript that could not be read, only one
  // this check already knew as the controller's (owedCheck).
  if (transcript && !transcript.controller) return { done: { outcome: 'NOT_CONTROLLER', output: null } };
  return { root, repository, sessionId, transcript, notes };
}

// Returns { output } (the JSON the host reads, or null to stay silent), an outcome for tests, and `commit`, which
// saves this chat's memory once the output is printed.
function owedCheck(input, deps = {}) {
  const env = deps.env || process.env;
  if (!input || typeof input !== 'object') return { outcome: 'NO_INPUT', output: null };
  if (input.hook_event_name !== undefined && input.hook_event_name !== 'Stop') return { outcome: 'NOT_STOP', output: null };
  const chat = controllerChat(input, env, deps);
  if (chat.done) return chat.done;
  const { root, repository, sessionId, transcript, notes } = chat;
  const nowMs = deps.nowMs ?? Date.now();
  const clock = deps.clock || (() => deps.nowMs ?? Date.now());
  const memory = chatMemory(sessionId, deps);
  const previous = memory.read();
  if (!transcript && !previous) return { outcome: 'UNREADABLE', output: null };
  const afterStop = input.stop_hook_active === true;
  const turn = new TurnEnd({ memory: previous, nowMs, transcript, afterStop });
  const gate = new LiveGate({ clock, startedAt: deps.startedAt ?? clock(), closed: turn.noLive });
  // The reply format, read in code (#1467 row 108, #1808 row 59; toolkit-owner-format.cjs replyNote), only in a
  // chat its transcript shows acting as the controller.
  const { ownerFormat } = require('./toolkit-owner-format.cjs');
  // The questions the owner has not answered, the ones this reply asks included (#1808).
  const ownerQuestions = require('./toolkit-claude-owner-questions.cjs');
  const asked = transcript ? ownerQuestions.turnEnd({ input, repository, sessionId, deps, needsYou: ownerFormat.asksOwner(input.last_assistant_message) })
    : { open: [], missing: [], notes: [] };
  const hostSession = String(env.CLAUDE_CODE_HOST_SESSION_ID || '');
  const self = CLAUDE_SESSION.test(hostSession) ? hostSession : null;
  const cacheModule = require(path.join(SCRIPTS, 'programme-attention-cache.cjs'));
  const cache = cacheModule.readCache(repository, deps);
  // The owner's own steps that are not done, the ones this reply names included (#1808 row 308).
  const steps = transcript ? ownerQuestions.stepsEnd({ input, repository, deps, needsYou: ownerFormat.asksOwner(input.last_assistant_message), held: cache?.owner_steps })
    : ownerQuestions.NO_STEPS;
  // A fault of the reply's shape and those against the lists are said together: a list gives its own only once.
  const [ownerAsks, ownerDoes] = [require('./toolkit-owner-questions.cjs'), require('./toolkit-owner-steps.cjs')];
  const faults = transcript ? [ownerFormat.replyNote(input.last_assistant_message), ownerAsks.listFault(asked), ownerDoes.listFault(steps)].filter(Boolean) : [];
  const reply = faults.length ? { outcome: faults[0].outcome, note: faults.map(fault => fault.note).join('\n\n') } : null;
  const refreshing = startRefresh({ root, repository, cache, cacheModule, env, deps });
  const unread = new UnreadReads();
  unread.addAll([...notes, ...asked.notes, ...steps.notes]);
  const cacheAgeMs = cache ? nowMs - Date.parse(cache.as_of) : 0;
  if (transcript && cacheAgeMs > CACHE_OLD_MS) unread.add('cache-old', `the attention cache is ${cacheModule.ageText(cacheAgeMs)} old, though a background refresh should run every hour`);
  const command = args => require('./toolkit-user-state.cjs').programmeCommand(args, { userHome: deps.home });
  const owed = transcript ? owedList({ root, repository, transcript, cache, cacheModule, refreshing, self, env, deps, unread, gate, checkDue: session => turn.checkDue(session), tasks: input.background_tasks, sessionId, ended: waitingLaunches().endedOf(previous), dropped: waitingLaunches().droppedOf(previous), notes: previous?.notes }) : { items: [], waiting: [], ended: waitingLaunches().endedOf(previous) };
  // The owner steps lead the list; they need the transcript too, since only a controller's chat shows them.
  const owner = transcript ? ownerStepsDue({ cache, cacheModule, env, deps, nowMs }) : { items: [], lines: [], notes: [] };
  unread.addAll(owner.notes);
  const kept = [ownerAsks.stopText(asked.open), ownerDoes.stopText(steps, owner.items.map(item => item.title))].filter(Boolean);
  owed.items.unshift(...owner.items);
  owed.items.push(...steps.items);
  if (transcript) owed.items.push(...slowCiItems(root, env, deps));
  // While the takeover this chat claimed has open steps they come first, and the starts of new work are left out (`settle`).
  let taken = takeoverChat.owedBy(transcript?.claims || [], cacheModule.readTakeover(repository, deps));
  if (taken.state === 'damaged') unread.add('takeover', 'the open steps of the takeover this chat ran are kept in a file on this computer that cannot be read');
  const settle = list => {
    const kept = list.filter(item => !(taken.state === 'open' && takeoverChat.holds(item)));
    return [...takeoverChat.items(taken, list.length - kept.length), ...kept];
  };
  // The owner's own lines, at every turn end that does not stop, in a chat the owner started only: the steps waiting
  // on them that programme state holds, each other step and question of theirs still open that this reply does not
  // show (#1808), then one line naming the session starts their next message starts (#1467 S1). A line that cannot be
  // built goes on the controller's list instead.
  const lines = [...owner.lines, ...ownerQuestions.ownerLines(asked.missing, steps.missing)];
  // A gate to park is a step only in a turn the app allows starts in; in any other it joins that line alone.
  const parks = owed.automated ? owed.items.filter(item => item.section === 'park') : [];
  owed.items = owed.items.filter(item => !parks.includes(item));
  const untried = owed.turned ? turn.open(settle([...owed.items, ...parks])).items.filter(item => item.name) : [];
  if (owed.waiting.length + untried.length) lines.push({ step: 'next-message-starts', text: waitingLaunches().line(owed.waiting, untried) });
  const owners = addOwnerLines(lines);
  if (owners.unbuilt.length && ownerStartedChat(env, deps)) unread.add('owner-line', owners.unbuilt.map(({ text }) => `a line for the owner could not be shown to them: "${oneLine(text, 200)}"`).join('; '));
  const given = { attention: command('attention'), steps: command('takeover-steps'), bind: command('bind --issue <n> --assignment <id> --session <session_id>'), show: args => command(`show ${args}`), record: command('gate-session --issue <n> --assignment <id> --host claude-code --host-session <session_id>'),
    refreshLog: require(path.join(SCRIPTS, 'programme-refresh-trigger.cjs')).lastRunFile(deps, root), folder: memory.folder, asOf: cache ? cacheModule.ageText(cacheAgeMs) : '', since: name => turn.unreadSince(name), dry: () => (gate.read.size ? null : turn.drySince) };
  const says = { format: Boolean(reply), needsYou: ownerFormat.asksOwner(input.last_assistant_message), saved: !turn.behind };
  const judge = () => {
    const all = [...settle(owed.items), ...unread.items(given)];
    const { items, waiting } = turn.open(all);
    return { all, items, waiting, decision: turn.decide(items, says) };
  };
  let judged = judge();
  // A stop that would show findings or closes from the cache reads them live once first (S5): entries answered since
  // the cache was written drop, and the stop is decided again on what is left. A read that fails keeps the cached
  // entries.
  let rechecked = false, reread = false;
  const recheck = () => {
    if (reread || !(judged.decision.list && judged.items.some(item => ['findings', 'close', takeoverChat.ID].includes(item.section) || item.every && item.restates))) return;
    reread = true;
    const fresh = parentRecheck({ root, env, deps, gate });
    if (fresh?.failed) unread.live(fresh.failed.what, fresh.failed);
    else if (fresh) {
      taken = takeoverChat.owedBy(transcript.claims, fresh.takeover);
      if (Array.isArray(cache?.net)) {
        const kept = cache.net.filter(entry => !fresh.held.has(entry.id));
        owed.items = [...owed.items.filter(item => item.section !== 'findings' && item.section !== 'close'), ...netItems([...fresh.net, ...kept], owed.findings)];
        markRestated(owed.items, [...fresh.net, ...kept], nowMs);
        // Only a list read wholly live carries no cache age.
        rechecked = kept.length === 0;
      }
    }
    judged = judge();
  };
  recheck();
  // The heaviest live read comes last, so that no other loses its time to it (PR 2472 G2 L2).
  if (owed.records) {
    owed.items.push(...unread.took(owed.records()));
    judged = judge();
    recheck();
  }
  // Past NET_LIMIT open net findings the cache keeps the most actionable and newest (programme-state.cjs
  // cacheNet: work-queue and new findings first); a live read lists them all.
  if (!rechecked && Array.isArray(cache?.net) && cache.net.length >= cacheModule.NET_LIMIT) {
    unread.info(`The attention cache holds only the ${cacheModule.NET_LIMIT} most actionable open findings (work-queue and new ones first, the newest first), so the least actionable and oldest may be missing here (run ${given.attention} to list them all)`);
  }
  const cutOff = turn.cutOff;
  const remember = () => ({ ...turn.after(judged.decision, judged.items, { liveFailed: unread.liveFailed, slow: gate.slow || cutOff, finishedAt: clock(), all: judged.all, worked: gate.read, whole: Boolean(transcript) }), ...(untried.length ? { starts: untried.map(({ name, id }) => ({ name, ...(id ? { id } : {}) })) } : {}),
    ...(owed.notes ? { notes: owed.notes } : {}), ...waitingLaunches().toKeep(owed, previous) });
  const prepared = memory.prepare(remember());
  if (!prepared && says.saved) {
    says.saved = false;
    judged = judge();
  }
  if (!says.saved && judged.decision.list) {
    unread.add('memory', 'what this check already told you could not be saved');
    judged.items.push(...unread.items(given).filter(item => item.key === 'read:memory'));
  }
  const commit = () => { if (judged.decision.stop) { steps.told(); asked.told?.(); } return prepared && memory.commit(); };
  const { decision, items, waiting } = judged;
  if (decision.stop) {
    const reads = items.filter(item => item.section === 'reads');
    // Findings read live just now carry no cache age.
    const cacheAge = !rechecked && cacheAgeMs > cacheModule.STALE_MS ? cacheModule.ageText(cacheAgeMs) : null;
    const reason = decision.list
      ? [reasonText(items, command, { cacheAge, waiting: owed.waiting, landing: owed.landing, automated: owed.automated === true, notes: unread.notes, waits: waiting, passed: decision.passed.length, refs: decision.refs, cutOff, kept }), reply?.note]
      : [reply.note, ...kept, ...(reads.length ? [`${SECTIONS.reads.title}:\n${reads.map(item => `- ${item.text}`).join('\n')}`] : [])];
    return { outcome: !decision.list ? reply.outcome : afterStop ? 'SENT_BACK' : 'BLOCK', output: { decision: 'block', reason: reason.filter(Boolean).join('\n\n') }, commit };
  }
  const output = owners.output && ownerStartedChat(env, deps) ? owners.output : null;
  if (afterStop) return { outcome: 'ALREADY_BLOCKED', output, commit };
  return { outcome: output ? 'REMINDED' : items.length + waiting.length ? 'SHOWN' : 'NOTHING_OWED', output, commit };
}

// The check itself failed. Nothing is known of what is owed, so a chat this check knew as a controller's is told
// once a day per error and no other chat ever is. Any failure here stays silent.
function crashed(input, error, deps) {
  try {
    const { LAUNCHER_MARKERS } = require('./toolkit-governed-repo.cjs');
    if (input?.hook_event_name !== 'Stop' || input.stop_hook_active === true || LAUNCHER_MARKERS.some(name => String((deps.env || process.env)[name] || '').trim())) return null;
    const memory = chatMemory(String(input.session_id || ''), deps);
    const previous = memory.read();
    const nowMs = deps.nowMs ?? Date.now();
    const where = /([\w.-]+\.cjs:\d+)/.exec(String(error?.stack || ''))?.[1] || 'unknown place';
    const what = `${oneLine(error?.code || error?.name || 'Error', 40)} at ${where}`;
    const seen = previous?.crash?.[hashOf(what)];
    if (!previous || (Number.isSafeInteger(seen) && seen <= nowMs && nowMs - seen < LAUNCH_WINDOW_MS)) return null;
    // Its stop is no pass of the list, so the memory carries no mark for the next one to miss.
    if (!memory.prepare({ ...previous, mark: undefined, crash: { [hashOf(what)]: nowMs } })) return null;
    const unread = new UnreadReads();
    unread.add('crash', `the check itself failed (${what}), so nothing owed at this turn end was listed`);
    const attention = require('./toolkit-user-state.cjs').programmeCommand('attention', { userHome: deps.home });
    return { output: { decision: 'block', reason: `Toolkit owed check: ${unread.items({ attention })[0].text}. Then reply with only a **Needs you:** numbered list of the owner's own steps, or a single ".".` }, commit: () => memory.commit() };
  } catch { return null; }
}

function main(deps = {}) {
  const print = result => {
    if (result?.output) (deps.stdout || process.stdout).write(`${JSON.stringify(result.output)}\n`);
    if (result?.commit) result.commit();
  };
  let input = null;
  try {
    input = JSON.parse((deps.stdin !== undefined ? deps.stdin : fs.readFileSync(0, 'utf8')) || '{}');
  } catch { return 0; /* unreadable input: nothing to check against, and nothing may block */ }
  // The process's own start, so the time Node took to load on a busy computer counts too.
  const given = { startedAt: deps.nowMs ?? Math.round(globalThis.performance.timeOrigin), ...deps };
  let result;
  try { result = evaluate(input, given); } catch (error) { result = crashed(input, error, given); }
  print(result);
  return 0;
}

// A command of this script as the controller runs it, in this chat's own shell.
const hookCommand = args => `node ${quotedPath(__filename)} ${args}`;
const CLI_SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// `wait <ref>|all --because "<reason>" [--check <hours>h] [--session <id>]` (TurnEnd.command): the chat is the Claude Code
// session `CLAUDE_CODE_SESSION_ID` names, as the turn-end hook's session_id does. Returns the exit code.
function waitMain(args, deps = {}) {
  const env = deps.env || process.env;
  const memory = given => {
    const sessionId = given ?? String(env.CLAUDE_CODE_SESSION_ID || '');
    return CLI_SESSION.test(sessionId) ? chatMemory(sessionId, deps) : null;
  };
  const refusal = `toolkit-owed-check-hook.cjs wait needs this chat's session id: run it from this chat's own shell (CLAUDE_CODE_SESSION_ID), or pass --session <session id> (the Claude Code session id, not the desktop app's local_ one).\n`;
  return TurnEnd.command(args, { memory, refusal, nowMs: deps.nowMs ?? Date.now(), stdout: deps.stdout || process.stdout, stderr: deps.stderr || process.stderr });
}
// The question list of the governed repository at `cwd`, or null.
function questionsHere(cwd, deps = {}) {
  const root = require(path.join(SCRIPTS, 'programme-refresh-trigger.cjs')).governedRoot(cwd);
  return root ? require('./toolkit-owner-questions.cjs').OwnerQuestions.of(boundRepository(root), deps) : null;
}
// Whether this check keeps a memory of the chat, which it does for a controller's chat only.
const controllersChat = (sessionId, deps = {}) => Boolean(sessionId) && chatMemory(String(sessionId), deps).kept;
// `question add|close|reword|list` (OwnerQuestions.command), in a checkout of the repository.
function questionMain(args, deps = {}) {
  const stderr = deps.stderr || process.stderr;
  const questions = questionsHere(deps.cwd || process.cwd(), deps);
  if (!questions) { stderr.write('Not saved: run this in a checkout of the repository whose controller this chat is.\n'); return 1; }
  return require('./toolkit-owner-questions.cjs').OwnerQuestions.command(args, { questions, stdout: deps.stdout || process.stdout, stderr });
}
// The owner's steps that are not done, of the governed repository at `cwd`, or null; and
// `step add|close|wait|ready|list` (OwnerSteps.command), in a checkout of it.
function stepsHere(cwd, deps = {}) {
  const root = require(path.join(SCRIPTS, 'programme-refresh-trigger.cjs')).governedRoot(cwd);
  return root ? require('./toolkit-owner-steps.cjs').OwnerSteps.of(boundRepository(root), deps) : null;
}
function stepMain(args, deps = {}) {
  const stderr = deps.stderr || process.stderr;
  const steps = stepsHere(deps.cwd || process.cwd(), deps);
  if (!steps) { stderr.write('Not saved: run this in a checkout of the repository whose controller this chat is.\n'); return 1; }
  return require('./toolkit-owner-steps.cjs').OwnerSteps.command(args, { steps, stdout: deps.stdout || process.stdout, stderr });
}
const pauseMain = name => (args, deps = {}) => {
  const { PausedLanes } = require('./toolkit-owed-check-paused.cjs');
  const root = require(path.join(SCRIPTS, 'programme-refresh-trigger.cjs')).governedRoot(deps.cwd || process.cwd());
  return PausedLanes.command(name, args, { lanes: PausedLanes.at(root, deps), nowMs: deps.nowMs ?? Date.now(), stdout: deps.stdout || process.stdout, stderr: deps.stderr || process.stderr });
};
// `gone <assignment> [--drive-lost]` (UnsavedBuilds.gone), in a checkout of the repository.
function goneMain(args, deps = {}) {
  const root = require(path.join(SCRIPTS, 'programme-refresh-trigger.cjs')).governedRoot(deps.cwd || process.cwd());
  const say = (stream, text, code) => { stream.write(`${text}\n`); return code; };
  const stderr = deps.stderr || process.stderr;
  const { DRIVE_LOST, UnsavedBuilds } = require('./toolkit-unsaved-work.cjs');
  const driveLost = args[1] === DRIVE_LOST;
  if (args.length !== (driveLost ? 2 : 1) || !root) return say(stderr, 'Nothing ended: give one assignment id, in a checkout of the repository whose controller this chat is.', 1);
  const repository = boundRepository(root);
  const records = require(path.join(SCRIPTS, 'programme-attention-cache.cjs')).readGateSessions(repository, deps);
  if (records === null) return say(stderr, 'Nothing ended: the gate records on this computer are damaged.', 1);
  try { return say(deps.stdout || process.stdout, new UnsavedBuilds({ repository, root, records, working: null, elsewhere: keptElsewhere, deps }).gone(args[0], { driveLost }), 0); } catch (error) { return say(stderr, error.message, 1); }
}
const COMMANDS = Object.freeze({ gone: goneMain, wait: waitMain, question: questionMain, step: stepMain, pause: pauseMain('pause'), resume: pauseMain('resume') });

module.exports = Object.freeze({ PAUSE_MS, boundRepository, chatMemory, check, goneMain, keptElsewhere, main, resultsOwed, stateFile, controllersChat, pauseMain, questionMain, questionsHere, stepMain, stepsHere, waitMain, ownerStartedChat, scanTranscript, finishedSideSessions, owedList, reasonText, STATE_SCHEMA });

// The hook itself runs with no word; one that names no command is refused, never taken for a turn end.
function run([word, ...args]) {
  if (word === undefined) return main();
  if (Object.hasOwn(COMMANDS, word)) return COMMANDS[word](args);
  process.stderr.write(`Nothing done: "${word}" is no command of toolkit-owed-check-hook.cjs (${Object.keys(COMMANDS).join(', ')}).\n`);
  return 2;
}
if (require.main === module) process.exitCode = run(process.argv.slice(2));
