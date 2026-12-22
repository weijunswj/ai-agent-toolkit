'use strict';

// What this computer sees of a gate's chat (#1808 row 258): when it last did something, or why it stopped. A pass on
// the controller's computer reads it for each live gate and keeps it on the gate session entry (programme-state.cjs
// validateGateSessions), so every reader of the state, the cloud sweep included, calls a chat quiet by the same facts.
//
// The failures it prevents: a checkpoint is written only as a turn ends, so a builder in one turn of over three hours
// read as quiet while it worked; and a chat stopped at a usage limit, one that handed over, one that asked the owner
// and one parked for its go-ahead read as quiet though each stopped for a known reason.
//
// It reads the Claude desktop app's own files and changes nothing: only chats of this computer, and nothing it is not
// sure of. A chat it cannot find or read gets no sign, so the recorded ones decide. The formats are the app's and
// Claude Code's own and may change; then it gives no sign, and a working chat may read quiet until the next checkpoint.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPO_SCRIPTS = path.join(__dirname, '..', '..', '..', 'repo', 'scripts');
const TAIL_BYTES = 1024 * 1024;
// A sign is written only this long after the last recorded one, well inside the quiet limit, so a chat at work costs
// one state write an hour.
const SEEN_STEP_MS = 60 * 60 * 1000;

const timeOf = value => Date.parse(String(value ?? ''));
const isoOf = ms => new Date(ms).toISOString();
const parts = row => (Array.isArray(row?.message?.content) ? row.message.content : []);

// The stop at a usage limit a chat's last reply is, or null: Claude Code writes the refusal as the reply, with the time the
// limit resets in seconds. A short rate limit it retries by itself has no such mark.
function limitStop(row) {
  if (row?.isApiErrorMessage !== true || row.apiError !== 'usage_limit_reached') return null;
  const resets = Number(row.apiErrorParams?.rate_limit_info?.resetsAt ?? row.quotaLimits?.resetsAt);
  return { why: 'limit', at: isoOf(timeOf(row.timestamp)), ...(Number.isSafeInteger(resets) && resets > 0 ? { until: isoOf(resets * 1000) } : {}) };
}

// Whether the newest question among `rows` (oldest first) still waits for its answer: the app's question tool with no
// answer back, or a turn-end box that asks with no message since.
function asksNow(rows) {
  let open = null;
  for (const row of rows) {
    if (row.type === 'user') {
      const answers = parts(row).filter(part => part?.type === 'tool_result');
      if (answers.length < parts(row).length || !answers.length) open = null;
      else if (open?.tool === 'question' && answers.some(part => part.tool_use_id === open.id)) open = null;
    }
    for (const part of row.type === 'assistant' ? parts(row) : []) {
      if (part?.type !== 'tool_use') continue;
      if (part.name === 'AskUserQuestion') open = { tool: 'question', id: part.id };
      else if (/(?:^|__)wrap_up$/.test(String(part.name)) && String(part.input?.ask || '').trim()) open = { tool: 'box', id: part.id };
    }
  }
  return open !== null;
}

class ChatSigns {
  #env; #deps; #ready; #files = null;
  #read = new Map();
  // `ready`: { seen, stopped }, whether every Toolkit copy the repository allows reads each key (programme-readers.cjs).
  constructor({ env = process.env, deps = {}, ready }) { this.#env = env; this.#deps = deps; this.#ready = ready; }

  // A task's document with this computer's signs on its live gates' open sessions; the same object when none is new.
  note(doc) {
    const sessions = doc?.private?.gate_sessions;
    if (!this.#ready.seen || !Array.isArray(sessions)) return doc;
    const live = new Set(require('./programme-state.cjs').jobsOf(doc).live().filter(({ doc: view }) => ['ASSIGNED', 'ACTIVE'].includes(view.gate.state)).map(({ doc: view }) => view.gate.assignment?.id));
    const next = sessions.map(entry => (entry.host === 'claude-code' && entry.session && !entry.closed_at && live.has(entry.assignment) ? this.#noted(entry) : entry));
    return next.every((entry, index) => entry === sessions[index]) ? doc : { ...doc, private: { ...doc.private, gate_sessions: next } };
  }

  #noted(entry) {
    const sign = this.of(entry);
    if (!sign) return entry;
    if (sign.stopped) return !this.#ready.stopped || JSON.stringify(sign.stopped) === JSON.stringify(entry.stopped) ? entry : { ...entry, stopped: sign.stopped };
    const { stopped, ...rest } = entry;
    const recorded = Math.max(...[entry.seen_at, entry.at].map(timeOf).filter(Number.isFinite));
    const seen = sign.seen - recorded >= SEEN_STEP_MS ? { ...rest, seen_at: isoOf(sign.seen) } : rest;
    return stopped || seen !== rest ? seen : entry;
  }

  // { seen } (milliseconds) or { stopped }, for the chat of one gate session entry, or null.
  of({ session, role }) {
    if (!this.#read.has(session)) this.#read.set(session, this.#look(session, role));
    return this.#read.get(session);
  }

  #look(session, role) {
    try {
      const record = this.#record(session);
      if (!record || record.isArchived === true) return null;
      const hook = require(path.join(REPO_SCRIPTS, 'toolkit-owed-check-hook.cjs'));
      const projects = path.join(this.#env.CLAUDE_CONFIG_DIR || path.join(this.#deps.home || os.homedir(), '.claude'), 'projects');
      const ids = [record.lastAssistantCliSessionId, record.cliSessionId].map(String).filter(id => /^[0-9a-f-]{36}$/i.test(id));
      const found = new hook.SideTranscripts(path.join(projects, '-', '-')).find([...new Set(ids)]);
      const tail = found && require(path.join(REPO_SCRIPTS, 'toolkit-transcript-tail.cjs')).readTail(found.file, TAIL_BYTES);
      const rows = (tail?.entries || []).filter(row => row.isSidechain !== true && ['user', 'assistant'].includes(row.type) && Number.isFinite(timeOf(row.timestamp)));
      const last = rows.findLast(row => row.type === 'assistant');
      if (!last) return null;
      const limit = limitStop(last);
      if (limit) return { stopped: limit };
      const lastAt = timeOf(last.timestamp);
      if (asksNow(rows)) return { stopped: { why: 'owner', at: isoOf(lastAt) } };
      const ended = Number(record.lastTurnEdgeAt);
      if (ended >= Number(record.latestUserFrameAt || 0)) {
        const turns = hook.sideTurns(found.file, found.id, -Infinity, ended)?.turns || [];
        if (turns.length && require(path.join(REPO_SCRIPTS, 'toolkit-owed-ready-line.cjs')).reports(turns.at(-1), { gate: role })) return { stopped: { why: 'returned', at: isoOf(lastAt) } };
        if (tail.complete && this.#parked(rows)) return { stopped: { why: 'parked', at: isoOf(lastAt) } };
      }
      return { seen: timeOf(rows.at(-1).timestamp) };
    } catch { return null; }
  }

  // Whether the chat is still at its first turn, which its brief holds to READY.
  #parked(rows) {
    const opened = rows.filter(row => row.type === 'user' && !parts(row).some(part => part?.type === 'tool_result') && row.isMeta !== true);
    const text = typeof opened[0]?.message?.content === 'string' ? opened[0].message.content : parts(opened[0]).map(part => part?.text || '').join('\n');
    return opened.length === 1 && require(path.join(REPO_SCRIPTS, 'toolkit-gate-brief.cjs')).heldBrief(text);
  }

  // The app's own record of the chat, or null when there is none or more than one.
  #record(session) {
    this.#files ??= require(path.join(REPO_SCRIPTS, 'toolkit-claude-desktop-chat.cjs')).sessionFiles(this.#env, this.#deps);
    const own = this.#files.filter(file => path.basename(file) === `${session}.json`);
    if (own.length !== 1) return null;
    const record = JSON.parse(fs.readFileSync(own[0], 'utf8'));
    return record?.sessionId === session ? record : null;
  }
}

module.exports = Object.freeze({ ChatSigns, SEEN_STEP_MS });
