'use strict';

// Whether the Claude Code settings let a session archive another chat without asking: the one fact the
// controller takeover needs to decide if the owner must be asked (INT-TK1678-1). The takeover finds this
// file by the app it runs in (toolkit-<app>-archive-allow.cjs), so an app with no such file asks nothing.
// Reads only, in the order Claude Code reads them: the user settings, then the repository's shared and
// local settings. A deny or ask line on the tool wins over any allow line, as it does in Claude Code.

const fs = require('node:fs');
const path = require('node:path');

const TOOL = 'mcp__ccd_session_mgmt__archive_session';
const ALLOW_LINE = TOOL;
const SERVER = 'mcp__ccd_session_mgmt';
// The forms Claude Code's permission rules take for one tool of an MCP server.
const COVERS = new Set([TOOL, SERVER, `${SERVER}__*`]);

function settingsFiles({ home, root, environment }) {
  const user = environment.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  return [path.join(user, 'settings.json'), ...(root ? [path.join(root, '.claude', 'settings.json'), path.join(root, '.claude', 'settings.local.json')] : [])];
}

function permissions(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')).permissions;
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
}

// True only when a line allows the archive and no line asks or denies: a file that is missing or cannot
// be read allows nothing, so the owner is asked rather than the archive refused later.
function archiveAllowed({ home, root = null, environment = process.env }) {
  const held = settingsFiles({ home, root, environment }).map(permissions);
  const any = key => held.some(entry => Array.isArray(entry[key]) && entry[key].some(line => COVERS.has(line)));
  return any('allow') && !any('deny') && !any('ask');
}

module.exports = Object.freeze({ ALLOW_LINE, archiveAllowed });
