'use strict';

// What a session this chat started did, read from its own transcript: SideTranscripts finds the file and sideTurns reads
// its turns. For the turn-end owed check (toolkit-owed-check-hook.cjs), its waiter, the build-checks look
// (toolkit-owed-checks-done.cjs) and the signs that a gate chat ended (toolkit-claude-chat-signs.cjs).
//
// The failure it prevents: a side session's quiet last turn hid an earlier one that did work, so its result was never
// acted on. It only reads, and a transcript that is gone or unreadable gives null, never "nothing was done".

const fs = require('node:fs');
const path = require('node:path');
const { givesJob } = require('./toolkit-gate-brief.cjs');

// How much of the end of another chat's transcript is read to see when it last went on.
const TAIL_BYTES = 1024 * 1024;
// How far back the start of its newest turn is looked for, where that part does not hold it: of 7,450 builders' turns in the 30
// days to 31 Dec 2026, 1,742 were longer than that part and the longest was 46.5 MB.
const TURN_BYTES = 64 * 1024 * 1024;

function toolText(content) {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map(part => (part && typeof part.text === 'string' ? part.text : '')).join('\n') : '';
}

// Claude Code's own interrupt marker, as a whole user message: plain text or one text part.
const INTERRUPT = /^\[Request interrupted by user(?: for tool use)?\]$/;
function interrupted(content) {
  if (typeof content === 'string') return INTERRUPT.test(content.trim());
  return Array.isArray(content) && content.length === 1 && content[0]?.type === 'text' && INTERRUPT.test(String(content[0].text).trim());
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Project folders searched for a side session's transcript, at most.
const PROJECT_FOLDERS_MAX = 5000;
// A turn's rows end by its turn edge; rows this long after it belong to a later turn.
const EDGE_SLACK_MS = 60 * 1000;
// A question for the owner: the app's question tool, or a turn-end box that asks.
const ASKS = part => String(part.name || '') === 'AskUserQuestion' || (/(?:^|__)wrap_up$/.test(String(part.name || '')) && Boolean(String(part.input?.ask || '').trim()));
// A tool call that leaves something behind for others: a push, a store save, a pull request, issue or
// programme write, or a file edit. A message sent is counted on its own.
const PUSHES = /\bgit(?:[ \t]+-\S+(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|[^\s"'-]\S*))?)*[ \t]+push(?![\w-])/;
const WRITE_COMMAND = /toolkit-store\.cjs save|gh (?:pr|issue) (?:create|new|comment|edit|merge|close|reopen)|gh api .*(?:-X (?:POST|PATCH|PUT)|--method (?:POST|PATCH|PUT)|-[fF] body)|programme\.cjs (?:checkpoint|handover|bind)/;
// A git call that makes a commit on this computer: work like a file edit, however it was made (#1808 row 412). Of 7,913 such
// calls of builders in 30 days, 2,268 were no plain `git commit`: a folder named first, a merge, a cherry-pick. One only tried
// (`--no-commit`, as a trial merge is) makes none, nor does a fast-forward. The words alone never say whose commit it is or where
// it went: madeSince (toolkit-unsaved-work.cjs) asks git that.
const COMMITS = /\bgit(?:[ \t]+-\S+(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|[^\s"'-]\S*))?)*[ \t]+(?:commit|merge|cherry-pick|revert|rebase|am)(?![\w-])(?![^\n;&|]*[ \t]--(?:no-commit|dry-run|abort|quit|ff-only)\b)/;
// Where the last call of `pattern` stands in a command, or -1.
const lastOf = (pattern, text) => [...text.matchAll(new RegExp(pattern, 'g'))].at(-1)?.index ?? -1;
// The folder a command's last `git commit` ran in, by its own words: `git -C <folder>`, else the `cd` before it, else `cwd`, where the
// call ran. Null for any other call that makes one, as a trial merge does.
const PLACE = /\b(?:git[ \t]+-C|cd)[ \t]+("[^"\n]*"|'[^'\n]*'|[^\s;&|]+)/g;
function commitFolder(command, cwd) {
  const { 0: call, index } = [...command.matchAll(new RegExp(COMMITS, 'g'))].at(-1);
  if (!call.endsWith('commit')) return null;
  const named = [...command.slice(0, index + call.length).matchAll(PLACE)].at(-1)?.[1].replace(/^["']|["']$/g, '') ?? '.';
  return path.resolve(cwd ?? '.', process.platform === 'win32' ? named.replace(/^\/([a-z])(?=\/)/i, '$1:') : named);
}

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

// The session that sent a message. The app may write the sender as a pipe address with the session beside it.
const senderOf = origin => String(origin.fromSession || origin.from || '');
// The message of another chat that `row` holds, or null: { by, at, sentAt, text, bodies, helper }. The app writes it in the row that
// opened a turn or, for one given in the middle of a turn, in a `queued_command` attachment; the sender by its session id, or by
// the address of a pipe with that id beside it; and several that waited in one row, the words of each in `members` (`bodies`)
// under the time of the first (#1808 row 444: of 6,336 in the 30 days to 31 Dec 2026, 1,052 came in the middle of a turn or by a pipe). One
// read in the middle of a turn has no time of sending (`sentAt` null), and `helper` marks a report of this chat's own helper.
function messageIn(row) {
  const { origin, prompt } = row.attachment?.type === 'queued_command' ? row.attachment : { origin: row.origin, prompt: row.message?.content };
  if (origin?.kind !== 'peer') return null;
  const bodies = (origin.members ?? []).map(member => String(member?.body ?? '').trim());
  return { by: senderOf(origin), at: Date.parse(row.timestamp), sentAt: Number.isFinite(row.sentAtMs) ? row.sentAtMs : null, text: toolText(prompt), bodies, helper: Boolean(origin.senderTaskId) };
}
// The messages of other chats that `rows`, a log in its own order, put in the queue and never took out: the app writes a row as one
// goes in, with its whole text, and one as it is taken out, by that text where it is given in the middle of a turn, else the
// oldest (of 1,461 rows that put one in, in 4 days of December 2026, each was taken out so). A helper's report has another tag.
const SENT = /^\s*<cross-session-message\s[^>]*?\bfrom="([^"]+)"/;
function queuedIn(rows) {
  const waiting = [];
  for (const { operation, content, timestamp } of rows) {
    if (operation === 'enqueue') waiting.push({ content: String(content ?? ''), at: Date.parse(timestamp) });
    else if (typeof content === 'string') waiting.splice(...(at => (at < 0 ? [0, 0] : [at, 1]))(waiting.findIndex(item => item.content === content)));
    else if (operation === 'dequeue') waiting.shift();
  }
  return waiting.flatMap(({ content, at }) => (by => (by ? [{ at, by, text: content, order: givesJob(content) }] : []))(SENT.exec(content)?.[1]));
}
// The side session's turns that ended after `sinceMs` and by `endedAt`, read from the end of its own
// transcript: each one's start and what started it (a message, and which session sent it; a
// background-task wake; its brief or another prompt), when its own last row was written (`lastAt`), its tool calls, how many of them wrote something
// or sent a message, how many left something for others (`delivers`: a push, store or GitHub write, a
// message, a question), whether its last git call that may have made a commit was followed by a push that went through (`kept`: true for none,
// false for one, null where it made no such call) and the folder of its last commit (`keptIn`, commitFolder), the background waits it started that had not come back by its end (`waits`), its
// calls with no result yet (`open`) and its last reply text (`text`). Also how many background jobs any of them started had not come back by now
// (`running`), and whether the session is on a newer turn already, one its own finished job woke included, or
// went on with the turn the app marked as ended (`newer`), when it was stopped, where nothing has woken it since
// (`stopped`, else null), when its newest own row was written, whatever its turn (`movedAt`), the running jobs themselves
// (`jobs`: { at, command }), the messages other chats sent that it has read (`heard`: messageIn's answers in the
// order read, each with `job`, whether it gives an assignment or a job; a helper's report gives none), from when on what it read is known (`from`, -Infinity for all of it), the ones another chat sent that still wait in its queue
// (`queued`: { at, by, text, order }, `order` whether it gives a job), and, where the part read
// does not hold the start of its newest turn, `back(by)`, else null: it reads on to that start, so `heard` and `from` cover
// that whole turn, and gives true, null where the time ran out (`by`, on performance.now()'s clock), or false where the start is
// past TURN_BYTES or the log cannot be read. A message sent in such a turn was called read before (#1808 row 412):
// { turns, running, newer, stopped, movedAt, jobs, heard, queued, from, back }. Null when neither that turn nor a later one is there.
function sideTurns(file, cliId, sinceMs, endedAt) {
  const tail = require('./toolkit-transcript-tail.cjs').readTail(file, TAIL_BYTES);
  if (!tail) return null;
  const until = at => tail.entries.filter(row => !row.isSidechain && (typeof row.sessionId !== 'string' || row.sessionId === cliId)
    && Number.isFinite(Date.parse(row.timestamp)) && Date.parse(row.timestamp) <= at);
  const opens = row => row.type === 'user' && !(Array.isArray(row.message?.content) && row.message.content.length > 0 && row.message.content.every(part => part?.type === 'tool_result')) && (row.isMeta !== true || row.origin?.kind === 'peer');
  const newer = tail.entries.some(row => !row.isSidechain && ((opens(row) && Date.parse(row.timestamp) > endedAt) || (row.type === 'assistant' && Date.parse(row.timestamp) > endedAt + EDGE_SLACK_MS)));
  // A session that wrote on past what the tail holds is read from there, so its pause is timed from its last row.
  const rows = [until(endedAt + EDGE_SLACK_MS), newer ? until(Infinity) : []].find(found => found.some(row => row.type === 'assistant'));
  if (!rows) return null;
  // The rows before the tail's first turn start belong to a turn whose start is not in the tail.
  let turn = { from: 'unknown', by: null, tools: 0, writes: 0, sends: 0, delivers: 0, kept: null, keptIn: null, waits: new Set(), open: new Set(), asks: false, lastAt: -Infinity, text: '' };
  // The calls of the turn that may have made a commit or pushed one, in order: whether each left one unpushed.
  const kept = new Map();
  const keep = (id, unpushed) => { if (unpushed === null) kept.delete(id); else kept.set(id, unpushed); turn.kept = [...kept.values()].at(-1) ?? null; };
  const turns = [turn];
  const commitCalls = new Set();
  let starts = 0;
  const running = new Map();
  const heard = [];
  const hears = row => {
    const message = messageIn(row);
    if (message) heard.push({ ...message, job: !message.helper && [message.text, ...message.bodies].some(givesJob) });
  };
  // The app's notice that a background job ended names the call that started it.
  const ended = text => [...String(text ?? '').matchAll(/<tool-use-id>([^<]+)<\/tool-use-id>/g)].map(match => match[1]);
  const own = row => row.type === 'assistant' || (row.type === 'user' && Array.isArray(row.message?.content) && row.message.content.some(part => part?.type === 'tool_result'));
  for (const row of rows) {
    const content = row.message?.content;
    hears(row);
    if (opens(row)) {
      const kind = row.origin?.kind;
      if (kind === 'task-notification') for (const id of ended(typeof content === 'string' ? content : toolText(content))) running.delete(id);
      turn = { from: kind === 'peer' ? 'message' : kind === 'task-notification' ? 'task' : starts === 0 && tail.complete ? 'brief' : 'other',
        by: kind === 'peer' ? senderOf(row.origin) : null, tools: 0, writes: 0, sends: 0, delivers: 0, kept: null, keptIn: null, waits: new Set(), open: new Set(), asks: false, lastAt: Date.parse(row.timestamp), text: '' };
      turns.push(turn);
      kept.clear();
      starts += 1;
      continue;
    }
    // Its own rows are its replies and its tools' results. What the app writes between two turns (a message put in the
    // queue, a compaction, a late hook note) is no part of the one before: a queued message counted as the end of a
    // builder's turn, so a review told to go in between read as never told (#1808 row 287).
    if (own(row)) turn.lastAt = Math.max(turn.lastAt, Date.parse(row.timestamp));
    if (row.type === 'user' && Array.isArray(content)) for (const part of content) if (part?.type === 'tool_result') turn.open.delete(part.tool_use_id);
    // A background call the app refused never started, so nothing of it runs (PR 2218's builder, #1030 row 136).
    if (row.type === 'user' && Array.isArray(content)) for (const part of content) if (part?.type === 'tool_result' && part.is_error === true) {
      turn.waits.delete(part.tool_use_id); running.delete(part.tool_use_id);
      // A call that failed pushed nothing, and may have failed behind a commit it made.
      if (kept.has(part.tool_use_id)) keep(part.tool_use_id, commitCalls.has(part.tool_use_id) || null);
    }
    // A background wait whose result came back within the turn is no longer running. Claude Code records a
    // result that lands mid-turn as a `queued_command` attachment whose prompt holds the notification.
    if (row.type === 'attachment' && row.attachment?.type === 'queued_command') for (const id of ended(row.attachment.prompt)) { turn.waits.delete(id); running.delete(id); }
    if (row.type !== 'assistant' || !Array.isArray(content)) continue;
    for (const part of content) {
      // The turn's last reply text, where its toolkit-return block sits (the ready line reads it).
      if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) turn.text = part.text;
      if (part?.type !== 'tool_use') continue;
      turn.tools += 1;
      turn.open.add(part.id);
      const name = String(part.name || '');
      const command = String(part.input?.command || '');
      if (/(?:^|__)(?:SendMessage|send_message)$/.test(name)) { turn.sends += 1; turn.delivers += 1; }
      else {
        const pushes = PUSHES.test(command), commits = COMMITS.test(command), sends = pushes || WRITE_COMMAND.test(command);
        if (sends || commits || /^(?:Edit|Write|NotebookEdit)$/.test(name)) turn.writes += 1;
        if (sends) turn.delivers += 1;
        if (commits) { commitCalls.add(part.id); turn.keptIn = commitFolder(command, row.cwd); }
        if (pushes || commits) keep(part.id, !pushes || (commits && lastOf(COMMITS, command) > lastOf(PUSHES, command)));
      }
      if (ASKS(part)) { turn.delivers += 1; turn.asks = true; }
      if (name === 'Monitor' || (/^(?:Bash|PowerShell)$/.test(name) && part.input?.run_in_background === true)) { turn.waits.add(String(part.id || '')); running.set(String(part.id || ''), { at: Date.parse(row.timestamp), command }); }
    }
  }
  // The app writes its own mark as the last row of a turn it stopped.
  const last = until(Infinity).filter(row => row.type === 'assistant' || opens(row)).at(-1);
  const stopped = last?.type === 'user' && interrupted(last.message?.content) ? Date.parse(last.timestamp) : null;
  // The app writes a summary of a long chat in the middle of a turn, stamped with an older time: no start of one (turnOpening),
  // and the file's own order counts, not the times.
  const back = by => {
    let ended = false;
    const rowsBack = function* () { ended = yield* require('./toolkit-transcript-tail.cjs').entriesBack(file, { wanted: /"turnPosition"|"queued_command"|"queue-operation"/, limit: TURN_BYTES, until: by }); };
    const waiting = [];
    try {
      for (const row of rowsBack()) {
        if (row.type === 'queue-operation') { waiting.unshift(row); continue; }
        if (row.isSidechain || Date.parse(row.timestamp) > Date.parse(rows.at(-1).timestamp)) continue;
        hears(row);
        if (require('./toolkit-message-sender.cjs').turnOpening(row)) { read.from = Date.parse(row.timestamp); read.queued = queuedIn(waiting); return true; }
      }
    } catch { return false; /* A log that cannot be read shows no start. */ }
    return ended === null ? null : false;
  };
  const movedAt = Math.max(...until(Infinity).filter(row => own(row) || opens(row)).map(row => Date.parse(row.timestamp)));
  const read = { turns: turns.filter(item => item.lastAt > sinceMs), running: running.size, newer, stopped, movedAt, jobs: [...running.values()], heard, queued: queuedIn(until(Infinity).filter(row => row.type === 'queue-operation')), from: tail.complete ? -Infinity : Date.parse(rows[0].timestamp), back: tail.complete || rows.some(row => opens(row) && row.isCompactSummary !== true) ? null : back };
  return read;
}

// A turn that a message from this chat (`self`) started and that wrote nothing only answers that message:
// no new report (#1467 S7).
const onlyAnswers = (turn, self) => turn.from === 'message' && Boolean(self) && turn.by === self && turn.writes === 0;
// A turn that left its own background wait running (a CI watch, a monitor) with no new head, verdict,
// report or question (nothing pushed, saved or written to GitHub, no message, no question) only waits:
// its result comes at a later turn, when the wait returns (#1467; 4 Dec 2026, 00:20-01:05Z, about ten
// stops on parked sessions that edited local drafts and waited on CI). A local file edit alone is no
// result while a wait runs.
const onlyWaits = turn => turn.waits.size > 0 && turn.delivers === 0;
// A session paused, and has nothing to act on, while a background job it started in any turn is not back or it
// is already on a newer turn. In 7 days of December 2026, 406 of 844 listed results were such pauses: a
// builder that pushed and then waits for CI did deliver something, so onlyWaits alone listed it.
const pausedNow = read => read.running > 0 || read.newer;

module.exports = Object.freeze({ SideTranscripts, TAIL_BYTES, UUID, interrupted, messageIn, onlyAnswers, onlyWaits, pausedNow, sideTurns, toolText });
