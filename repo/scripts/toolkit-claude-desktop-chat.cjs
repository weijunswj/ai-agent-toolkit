'use strict';

// The Claude desktop app's own record of a chat, read for Claude Code's hooks only (no Codex entry
// loads this file). Two readers:
//
//   - sessionFiles lists the app's session files:
//     <LOCALAPPDATA>/Claude-Data/claude_<account>/claude-code-sessions/<a>/<b>/local_<id>.json.
//   - rewindAncestors says whether the app's own record proves that this Claude Code session is the
//     app's Rewind of an earlier session of the same chat, and which earlier sessions it came from.
//
// The failure it prevents: the app's Rewind moves a chat onto a new Claude Code session id and runs
// no session-start hook for it, so the chat the owner started loses its session-start mark and the
// merge card refuses with "no readable session-start mark" (#1807; 6 of 6 rewinds from 21 Nov to
// 4 Dec 2026). The session-mark owner (toolkit-governance-gate.cjs SessionEpochs) asks this reader
// through its neutral `continuation` input and carries the earlier session's mark over, exactly.
//
// Default deny. Proof needs every one of: no Toolkit launcher marker; the host-session variable
// Toolkit exports to a session's shell absent or naming this session; the app's chat id in
// CLAUDE_CODE_HOST_SESSION_ID (`local_<uuid>`); exactly one session file named for that chat, a
// plain file of at most 4 MB that parses as one JSON object whose sessionId is that chat id and
// whose cliSessionId is this session; and a rewindEdges list (at most 256 items, each { parent,
// child } of session uuids, no child twice) with one edge whose child is this session. The earlier
// sessions are its parent, then that parent's own parent in the same record, and so on, at most
// four, with no repeat. Nothing typed is read. Anything else is no proof (null), or, where the
// record is there but cannot be trusted, a refusal the merge hold names.
//
// Accepted gaps (hook-design playbook, Proportionate): an agent that deliberately edits the app's
// session record to add a Rewind edge naming its own session could borrow the earlier session's
// mark, the same class as hand-editing Toolkit's user state; and a fork the app records anywhere but
// rewindEdges, or the terminal's own --fork-session, stays without a mark.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { LAUNCHER_MARKERS } = require('./toolkit-governed-repo.cjs');

const CHAT_ID = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_RECORD_BYTES = 4 * 1024 * 1024;
const MAX_EDGES = 256;
const MAX_STEPS = 4;
// The variable Toolkit's Claude Code session start exports to the session's shell
// (toolkit-governance-gate.cjs HOST_SESSION_VARIABLE).
const HOST_SESSION_VARIABLE = 'TOOLKIT_HOST_SESSION';
const UNREADABLE = 'continuation-record-unreadable';

// The Claude desktop app's session files.
function sessionFiles(env, deps = {}) {
  const base = path.join(deps.localAppData || env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Claude-Data');
  const files = [];
  const list = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  for (const account of list(base)) {
    if (!account.isDirectory() || !/^claude_/.test(account.name)) continue;
    const sessions = path.join(base, account.name, 'claude-code-sessions');
    for (const a of list(sessions)) {
      if (!a.isDirectory()) continue;
      for (const b of list(path.join(sessions, a.name))) {
        if (!b.isDirectory()) continue;
        for (const entry of list(path.join(sessions, a.name, b.name))) {
          if (entry.isFile() && /^local_.*\.json$/.test(entry.name)) files.push(path.join(sessions, a.name, b.name, entry.name));
        }
      }
    }
  }
  return files;
}

const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// { ancestors: [id, ...] } when the app's record proves `sessionId` is a Rewind of an earlier
// session of the same chat (nearest first); { refused: reason } when the record is there but cannot be
// trusted; null when nothing proves a Rewind (not the desktop app, another chat, no edge).
function rewindAncestors(sessionId, environment = process.env, deps = {}) {
  const env = environment || {};
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  if (LAUNCHER_MARKERS.some(name => typeof env[name] === 'string' && env[name].trim() !== '')) return null;
  if (Object.hasOwn(env, HOST_SESSION_VARIABLE) && env[HOST_SESSION_VARIABLE] !== sessionId) return null;
  const chat = env.CLAUDE_CODE_HOST_SESSION_ID;
  if (typeof chat !== 'string' || !CHAT_ID.test(chat)) return null;
  const files = sessionFiles(env, deps).filter(file => path.basename(file) === `${chat}.json`);
  if (files.length === 0) return null;
  if (files.length > 1) return { refused: UNREADABLE };
  let record;
  try {
    const stat = fs.lstatSync(files[0]);
    if (!stat.isFile() || stat.size > MAX_RECORD_BYTES) return { refused: UNREADABLE };
    record = JSON.parse(fs.readFileSync(files[0], 'utf8'));
  } catch { return { refused: UNREADABLE }; }
  return recordProof(record, chat, sessionId);
}

// The proof one parsed record gives for `sessionId` of chat `chat` (see rewindAncestors).
function recordProof(record, chat, sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId) || typeof chat !== 'string' || !CHAT_ID.test(chat)) return null;
  if (!plainObject(record) || record.sessionId !== chat) return { refused: UNREADABLE };
  // The record is the chat's own, but another Claude Code session now runs it (an agent's own
  // headless fork inherits the chat id): nothing here is about this session.
  if (record.cliSessionId !== sessionId) return null;
  if (!Object.hasOwn(record, 'rewindEdges')) return null;
  const edges = record.rewindEdges;
  if (!Array.isArray(edges) || edges.length > MAX_EDGES) return { refused: UNREADABLE };
  const parentOf = new Map();
  for (const edge of edges) {
    if (!plainObject(edge) || typeof edge.parent !== 'string' || typeof edge.child !== 'string'
      || !SESSION_ID.test(edge.parent) || !SESSION_ID.test(edge.child) || edge.parent === edge.child || parentOf.has(edge.child)) return { refused: UNREADABLE };
    parentOf.set(edge.child, edge.parent);
  }
  if (!parentOf.has(sessionId)) return null;
  const seen = new Set([sessionId]);
  const ancestors = [];
  for (let at = sessionId; parentOf.has(at) && ancestors.length < MAX_STEPS;) {
    at = parentOf.get(at);
    if (seen.has(at)) return { refused: UNREADABLE };
    seen.add(at);
    ancestors.push(at);
  }
  return { ancestors };
}

// The function the session-mark owner takes as its `continuation` input, bound to this hook call's
// environment. A reader failure is a refusal, never a proof.
function continuation(environment = process.env, deps = {}) {
  return sessionId => {
    try { return rewindAncestors(sessionId, environment, deps); } catch { return { refused: UNREADABLE }; }
  };
}

module.exports = Object.freeze({ continuation, recordProof, rewindAncestors, sessionFiles, MAX_EDGES, MAX_RECORD_BYTES, MAX_STEPS });
