'use strict';

// What a session this chat started did, read from its own transcript: SideTranscripts finds the file and sideTurns reads
// its turns. For the turn-end owed check (toolkit-owed-check-hook.cjs), its waiter, the build-checks look
// (toolkit-owed-checks-done.cjs) and the signs that a gate chat ended (toolkit-claude-chat-signs.cjs).
//
// The failure it prevents: a side session's quiet last turn hid an earlier one that did work, so its result was never
// acted on. It only reads, and a transcript that is gone or unreadable gives null, never "nothing was done".

const fs = require('node:fs');
const path = require('node:path');

// How much of the end of another chat's transcript is read to see when it last went on.
const TAIL_BYTES = 1024 * 1024;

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
const WRITE_COMMAND = /git push|toolkit-store\.cjs save|gh (?:pr|issue) (?:create|new|comment|edit|merge|close|reopen)|gh api .*(?:-X (?:POST|PATCH|PUT)|--method (?:POST|PATCH|PUT)|-[fF] body)|programme\.cjs (?:checkpoint|handover|bind)/;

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
// The side session's turns that ended after `sinceMs` and by `endedAt`, read from the end of its own
// transcript: each one's start and what started it (a message, and which session sent it; a
// background-task wake; its brief or another prompt), when its own last row was written (`lastAt`), its tool calls, how many of them wrote something
// or sent a message, how many left something for others (`delivers`: a push, store or GitHub write, a
// message, a question), the background waits it started that had not come back by its end (`waits`), its
// calls with no result yet (`open`) and its last reply text (`text`). Also how many background jobs any of them started had not come back by now
// (`running`), and whether the session is on a newer turn already, one its own finished job woke included, or
// went on with the turn the app marked as ended (`newer`), when it was stopped, where nothing has woken it since
// (`stopped`, else null), when its newest own row was written, whatever its turn (`movedAt`), the running jobs themselves
// (`jobs`: { at, command }), the messages other chats sent that it has read (`heard`: { by, at, sentAt }, in the order read; one
// read in the middle of a turn has no time of sending), and from when on its rows were read (`from`, -Infinity for all of them):
// { turns, running, newer, stopped, movedAt, jobs, heard, from }. Null when neither that turn nor a later one is there.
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
  let turn = { from: 'unknown', by: null, tools: 0, writes: 0, sends: 0, delivers: 0, waits: new Set(), open: new Set(), asks: false, lastAt: -Infinity, text: '' };
  const turns = [turn];
  let starts = 0;
  const running = new Map();
  const heard = [];
  const hears = (origin, row) => heard.push({ by: senderOf(origin), at: Date.parse(row.timestamp), sentAt: Number.isFinite(row.sentAtMs) ? row.sentAtMs : null });
  // The app's notice that a background job ended names the call that started it.
  const ended = text => [...String(text ?? '').matchAll(/<tool-use-id>([^<]+)<\/tool-use-id>/g)].map(match => match[1]);
  const own = row => row.type === 'assistant' || (row.type === 'user' && Array.isArray(row.message?.content) && row.message.content.some(part => part?.type === 'tool_result'));
  for (const row of rows) {
    const content = row.message?.content;
    if (opens(row)) {
      const kind = row.origin?.kind;
      if (kind === 'peer') hears(row.origin, row);
      if (kind === 'task-notification') for (const id of ended(typeof content === 'string' ? content : toolText(content))) running.delete(id);
      turn = { from: kind === 'peer' ? 'message' : kind === 'task-notification' ? 'task' : starts === 0 && tail.complete ? 'brief' : 'other',
        by: kind === 'peer' ? senderOf(row.origin) : null, tools: 0, writes: 0, sends: 0, delivers: 0, waits: new Set(), open: new Set(), asks: false, lastAt: Date.parse(row.timestamp), text: '' };
      turns.push(turn);
      starts += 1;
      continue;
    }
    // Its own rows are its replies and its tools' results. What the app writes between two turns (a message put in the
    // queue, a compaction, a late hook note) is no part of the one before: a queued message counted as the end of a
    // builder's turn, so a review told to go in between read as never told (#1808 row 287).
    if (own(row)) turn.lastAt = Math.max(turn.lastAt, Date.parse(row.timestamp));
    if (row.type === 'user' && Array.isArray(content)) for (const part of content) if (part?.type === 'tool_result') turn.open.delete(part.tool_use_id);
    // A background call the app refused never started, so nothing of it runs (PR 2218's builder, #1030 row 136).
    if (row.type === 'user' && Array.isArray(content)) for (const part of content) if (part?.type === 'tool_result' && part.is_error === true) { turn.waits.delete(part.tool_use_id); running.delete(part.tool_use_id); }
    // A background wait whose result came back within the turn is no longer running. Claude Code records a
    // result that lands mid-turn as a `queued_command` attachment whose prompt holds the notification.
    if (row.type === 'attachment' && row.attachment?.type === 'queued_command') for (const id of ended(row.attachment.prompt)) { turn.waits.delete(id); running.delete(id); }
    if (row.type === 'attachment' && row.attachment?.type === 'queued_command' && row.attachment.origin?.kind === 'peer') hears(row.attachment.origin, row);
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
      else if (/^(?:Edit|Write|NotebookEdit)$/.test(name) || WRITE_COMMAND.test(command)) { turn.writes += 1; if (WRITE_COMMAND.test(command)) turn.delivers += 1; }
      if (ASKS(part)) { turn.delivers += 1; turn.asks = true; }
      if (name === 'Monitor' || (/^(?:Bash|PowerShell)$/.test(name) && part.input?.run_in_background === true)) { turn.waits.add(String(part.id || '')); running.set(String(part.id || ''), { at: Date.parse(row.timestamp), command }); }
    }
  }
  // The app writes its own mark as the last row of a turn it stopped.
  const last = until(Infinity).filter(row => row.type === 'assistant' || opens(row)).at(-1);
  const stopped = last?.type === 'user' && interrupted(last.message?.content) ? Date.parse(last.timestamp) : null;
  const movedAt = Math.max(...until(Infinity).filter(row => own(row) || opens(row)).map(row => Date.parse(row.timestamp)));
  return { turns: turns.filter(item => item.lastAt > sinceMs), running: running.size, newer, stopped, movedAt, jobs: [...running.values()], heard, from: tail.complete ? -Infinity : Date.parse(rows[0].timestamp) };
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

module.exports = Object.freeze({ SideTranscripts, TAIL_BYTES, UUID, interrupted, onlyAnswers, onlyWaits, pausedNow, sideTurns, toolText });
