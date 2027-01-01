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

// The newest question among `rows` (oldest first) that still waits for its answer, or null: 'question', the app's question
// tool with no answer back, or 'box', a turn-end box that asks with no message since.
function asksNow(rows) {
  let open = null;
  for (const row of rows) {
    if (row.type === 'user') {
      const answers = parts(row).filter(part => part?.type === 'tool_result');
      if (answers.length < parts(row).length || !answers.length) open = null;
      else if (answers.some(part => part.tool_use_id === open?.id && (open.tool === 'question' || part.is_error === true))) open = null;
    }
    for (const part of row.type === 'assistant' ? parts(row) : []) {
      if (part?.type !== 'tool_use') continue;
      if (part.name === 'AskUserQuestion') open = { tool: 'question', id: part.id };
      else if (/(?:^|__)wrap_up$/.test(String(part.name)) && String(part.input?.ask || '').trim()) open = { tool: 'box', id: part.id };
    }
  }
  return open?.tool ?? null;
}

// Whether the chat handed its gate over, by where it stands (whereStands), and read no job since: one that did has a new round to
// give, so the board raises it when it falls silent (#1808 row 412). A question in that turn's end box does not undo it, a later
// one does. What waits unread is not known here.
function handedOver(read, gate) {
  const { handed, spent, asked, turn } = read ? require('./toolkit-owed-ready-line.cjs').whereStands(read, { gate }) : {};
  return Boolean(handed) && !spent && (!asked || asked === turn);
}

// `of({ session, role })`: { seen } (milliseconds) or { stopped }, for the chat of one gate session entry, or null.
class ClaudeChats {
  #env; #deps; #files = null;
  constructor({ env = process.env, deps = {} } = {}) { this.#env = env; this.#deps = deps; }

  of({ session, role }) {
    try {
      const record = this.#record(session);
      if (!record || record.isArchived === true) return null;
      const { SideTranscripts, sideTurns } = require('./toolkit-side-turns.cjs');
      const projects = path.join(this.#env.CLAUDE_CONFIG_DIR || path.join(this.#deps.home || os.homedir(), '.claude'), 'projects');
      const ids = [record.lastAssistantCliSessionId, record.cliSessionId].map(String).filter(id => /^[0-9a-f-]{36}$/i.test(id));
      const found = new SideTranscripts(path.join(projects, '-', '-')).find([...new Set(ids)]);
      const tail = found && require('./toolkit-transcript-tail.cjs').readTail(found.file, TAIL_BYTES);
      const rows = (tail?.entries || []).filter(row => row.isSidechain !== true && ['user', 'assistant'].includes(row.type) && Number.isFinite(timeOf(row.timestamp)));
      const last = rows.findLast(row => row.type === 'assistant');
      if (!last) return null;
      const limit = limitStop(last);
      if (limit) return { stopped: limit };
      const lastAt = timeOf(last.timestamp);
      const asks = asksNow(rows);
      // The app stamps a turn's edge as it starts too, so what the chat did is read up to now, never up to that edge.
      const between = Number(record.lastTurnEdgeAt) >= Number(record.latestUserFrameAt || 0);
      if (between && asks !== 'question' && handedOver(sideTurns(found.file, found.id, -Infinity, Infinity), role)) return { stopped: { why: 'returned', at: isoOf(lastAt) } };
      if (asks) return { stopped: { why: 'owner', at: isoOf(lastAt) } };
      if (between && tail.complete && this.#parked(rows)) return { stopped: { why: 'parked', at: isoOf(lastAt) } };
      return { seen: timeOf(rows.at(-1).timestamp) };
    } catch { return null; }
  }

  // Whether this session's app can open chat `session`, by the app's own files, which it keeps in one folder for each account
  // and organisation: { open: true }; { open: false, kept, folder } for one kept under another account (`kept`), or nowhere here,
  // with the folder it worked in where that is still there; null when it cannot tell: no folder shows which account this session
  // is, some folder could not be read, or the chat is under another organisation of the same account.
  reach(session) {
    try {
      const failed = [];
      const files = require('./toolkit-claude-desktop-chat.cjs').sessionFiles(this.#env, { ...this.#deps, failed });
      const owner = file => { const at = path.dirname(file); return { account: path.basename(path.dirname(at)), organisation: path.basename(at) }; };
      const of = id => files.filter(file => path.basename(file) === `${id}.json`);
      const own = of(this.#env.CLAUDE_CODE_HOST_SESSION_ID).map(owner);
      const kept = of(session);
      if (!own.length) return null;
      if (kept.some(file => own.some(mine => mine.account === owner(file).account && mine.organisation === owner(file).organisation))) return { open: true, folder: null };
      if (failed.length || kept.some(file => own.some(mine => mine.account === owner(file).account))) return null;
      return { open: false, kept: kept.length > 0, folder: ClaudeChats.#folder(kept[0]) };
    } catch { return null; }
  }

  // The folder a chat's record says it worked in, or null where it names none that is still there.
  static #folder(file) {
    try {
      const { cwd } = JSON.parse(fs.readFileSync(file, 'utf8'));
      return typeof cwd === 'string' && path.isAbsolute(cwd) && fs.statSync(cwd).isDirectory() ? cwd : null;
    } catch { return null; }
  }

  // Whether the chat is still at its first turn, which its brief holds to READY. Another chat's message, its go-ahead, opens
  // a turn too, though Claude Code marks that row as its own.
  #parked(rows) {
    const opened = rows.filter(row => row.type === 'user' && !parts(row).some(part => part?.type === 'tool_result') && (row.isMeta !== true || row.origin?.kind === 'peer'));
    const text = typeof opened[0]?.message?.content === 'string' ? opened[0].message.content : parts(opened[0]).map(part => part?.text || '').join('\n');
    return opened.length === 1 && require('./toolkit-gate-route.cjs').parseBrief(text).held;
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
