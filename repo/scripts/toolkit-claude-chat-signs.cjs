'use strict';

// The Claude adapter of programme-chat-signs.cjs (skills/github-program-reconciler): when one gate chat of the Claude
// desktop app last did something, or why it stopped, read from the app's own files on this computer.
//
// It changes nothing and says only what it is sure of: a chat it cannot find or read gets no sign, so the recorded ones
// decide. The formats are the app's and Claude Code's own and may change; then it gives no sign, and a working chat may
// read quiet until its next checkpoint.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TAIL_BYTES = 1024 * 1024;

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

// `of({ session, role })`: { seen } (milliseconds) or { stopped }, for the chat of one gate session entry, or null.
class ClaudeChats {
  #env; #deps; #files = null;
  constructor({ env = process.env, deps = {} } = {}) { this.#env = env; this.#deps = deps; }

  of({ session, role }) {
    try {
      const record = this.#record(session);
      if (!record || record.isArchived === true) return null;
      const hook = require('./toolkit-owed-check-hook.cjs');
      const projects = path.join(this.#env.CLAUDE_CONFIG_DIR || path.join(this.#deps.home || os.homedir(), '.claude'), 'projects');
      const ids = [record.lastAssistantCliSessionId, record.cliSessionId].map(String).filter(id => /^[0-9a-f-]{36}$/i.test(id));
      const found = new hook.SideTranscripts(path.join(projects, '-', '-')).find([...new Set(ids)]);
      const tail = found && require('./toolkit-transcript-tail.cjs').readTail(found.file, TAIL_BYTES);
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
        if (turns.length && require('./toolkit-owed-ready-line.cjs').reports(turns.at(-1), { gate: role })) return { stopped: { why: 'returned', at: isoOf(lastAt) } };
        if (tail.complete && this.#parked(rows)) return { stopped: { why: 'parked', at: isoOf(lastAt) } };
      }
      return { seen: timeOf(rows.at(-1).timestamp) };
    } catch { return null; }
  }

  // Whether the chat is still at its first turn, which its brief holds to READY.
  #parked(rows) {
    const opened = rows.filter(row => row.type === 'user' && !parts(row).some(part => part?.type === 'tool_result') && row.isMeta !== true);
    const text = typeof opened[0]?.message?.content === 'string' ? opened[0].message.content : parts(opened[0]).map(part => part?.text || '').join('\n');
    return opened.length === 1 && require('./toolkit-gate-brief.cjs').heldBrief(text);
  }

  // The app's own record of the chat, or null when there is none or more than one.
  #record(session) {
    this.#files ??= require('./toolkit-claude-desktop-chat.cjs').sessionFiles(this.#env, this.#deps);
    const own = this.#files.filter(file => path.basename(file) === `${session}.json`);
    if (own.length !== 1) return null;
    const record = JSON.parse(fs.readFileSync(own[0], 'utf8'));
    return record?.sessionId === session ? record : null;
  }
}

module.exports = Object.freeze({ HOST: 'claude-code', Chats: ClaudeChats });
