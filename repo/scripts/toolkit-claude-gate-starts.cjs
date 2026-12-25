'use strict';

// The Claude adapter of programme-gate-starts.cjs (skills/github-program-reconciler): how the Claude desktop app names a
// chat, which session a start returned, and whether the app shows one as archived. It changes nothing.

const fs = require('node:fs');
const path = require('node:path');

const HOST = 'claude-code';
// The desktop app's own session id, the only one a start here returns.
const SESSION = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// This chat's own id as the app set it, or null outside the desktop app.
const selfOf = environment => environment?.CLAUDE_CODE_HOST_SESSION_ID || null;

// The session a start_session result names, or null. The app's own line names it as `(session_id: <id>`; a title it repeats
// may hold such text too, so only the one id the call itself did not hold counts.
function startedSession(input) {
  const ids = new Set([...JSON.stringify(input.tool_response ?? '').matchAll(/\(session_id: (local_[0-9a-f-]{36})(?=[,)])/g)].map(match => match[1]));
  const [id] = ids;
  return ids.size === 1 && SESSION.test(id) && !JSON.stringify(input.tool_input ?? '').includes(id) ? id : null;
}

// Whether the app shows a session as archived, from its own file; false where no file says so.
function archivedIn(environment, deps) {
  const files = require('./toolkit-claude-desktop-chat.cjs').sessionFiles(environment, deps);
  return session => files.filter(file => path.basename(file) === `${session}.json`).some(file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).isArchived === true; } catch { return false; } });
}

module.exports = Object.freeze({ HOST, SESSION, archivedIn, selfOf, startedSession });
