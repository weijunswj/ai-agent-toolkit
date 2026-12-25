'use strict';

// The Claude adapter of programme-gate-starts.cjs (skills/github-program-reconciler): how the Claude desktop app names a
// chat, which session a start returned, whether the app shows one as archived, and which programme a start opens in. It
// changes nothing.

const fs = require('node:fs');
const os = require('node:os');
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

// Whether a start_session call names a place of its own; without one its chat opens in the caller's project.
const namesPlace = call => Boolean(call && (call.cwd || call.host || call.preset || call.target === 'ssh'));

// The folder such a call opens its chat in, or null where this computer cannot read it: another computer's, a saved
// environment's, or one that is not here. A path is never looked up on this computer for a start on another one.
function folderOf(call) {
  if (call.host || call.preset || call.target === 'ssh' || typeof call.cwd !== 'string') return null;
  const folder = call.cwd.trim().replace(/^~(?=$|[\\/])/, () => os.homedir());
  try { return path.isAbsolute(folder) && fs.statSync(folder).isDirectory() ? folder : null; } catch { return null; }
}

// The programme a start belongs to, { repository, root }: that of the folder its chat opens in, the caller's own `cwd` where
// the call names no place. null where that folder holds none with governance on, or cannot be read.
function programmeOf(call, cwd, governanceState) {
  const { boundRepository, governedRoot } = require('../../skills/github-program-reconciler/scripts/programme-refresh-trigger.cjs');
  try {
    const root = governedRoot(namesPlace(call) ? folderOf(call) : cwd);
    const { githubGovernanceOn } = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
    if (!root || !githubGovernanceOn(root, governanceState ? { governanceState } : {})) return null;
    const repository = boundRepository(root);
    return repository ? { repository, root: root.split(path.sep).join('/') } : null;
  } catch { return null; }
}

module.exports = Object.freeze({ HOST, SESSION, archivedIn, namesPlace, programmeOf, selfOf, startedSession });
