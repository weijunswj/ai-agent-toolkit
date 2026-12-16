'use strict';

// The Claude desktop app runs the Toolkit copy from the user's claude.ai account, and only
// claude.ai updates it. This module finds the app's account-plugin folders and holds the one text
// that tells the owner how to bring that copy up to date: the session-start reminder, the install
// check and setup use it from here, and a test keeps the daily check-in task's steps equal to
// STEPS_TEXT. It loads nothing but Node's own modules, so the session-start hook can use it.

const fs = require('node:fs');
const path = require('node:path');

// The Claude desktop app keeps plugins from the user's claude.ai account in
// %LOCALAPPDATA%\Claude-Data\claude_<package>\rpm\<a>\<b>\, with a manifest.json listing each plugin's id.
// Returns those folders, or [] when the app is not installed. Read only.
function claudeAccountPluginFolders(environment = process.env) {
  const base = environment.LOCALAPPDATA ? path.join(environment.LOCALAPPDATA, 'Claude-Data') : '';
  const folders = [];
  const children = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()); } catch { return []; } };
  for (const app of children(base).filter((entry) => entry.name.startsWith('claude_'))) {
    const rpm = path.join(base, app.name, 'rpm');
    for (const first of children(rpm)) for (const second of children(path.join(rpm, first.name))) folders.push(path.join(rpm, first.name, second.name));
  }
  // In name order, so every reader sees the same first copy whatever order the disk lists them in.
  return folders.sort();
}

const VERSION = /^\d+\.\d+\.\d+$/;
function readJsonIfExists(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

// The newest Toolkit version among the account copies in `folders` (account-plugin folders), or ''
// when there is none.
function claudeAccountToolkitVersion(folders) {
  const { compareVersions } = require('./toolkit-version.cjs');
  const versions = [];
  for (const folder of folders) {
    let manifest;
    try { manifest = readJsonIfExists(path.join(folder, 'manifest.json')); } catch { continue; }
    for (const plugin of Array.isArray(manifest?.plugins) ? manifest.plugins : []) {
      if (plugin?.name !== 'ai-agent-toolkit' || typeof plugin.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(plugin.id)) continue;
      let pluginJson;
      try { pluginJson = readJsonIfExists(path.join(folder, plugin.id, '.claude-plugin', 'plugin.json')); } catch { continue; }
      if (VERSION.test(pluginJson?.version || '')) versions.push(pluginJson.version);
    }
  }
  return versions.sort(compareVersions).pop() || '';
}

// The Toolkit version a new chat on this computer loads, so a check can say whether a test that needs
// a version can run now. In the Claude desktop app (CLAUDE_CODE_ENTRYPOINT claude-desktop) that is the
// copy in the signed-in account's own account-plugin folder, rpm\<first 8 characters of
// CLAUDE_CODE_ACCOUNT_UUID>\<first 8 of CLAUDE_CODE_ORGANIZATION_UUID>: the app keeps other accounts'
// copies beside it, so the newest of all folders may be one this account never loads. '' when that
// folder or its copy cannot be read, never a guess. Anywhere else, `runningVersion`, the copy this chat
// runs (a terminal or IDE chat may load a newer one when it starts again).
function installedToolkitVersion(environment = process.env, runningVersion = '') {
  if (environment.CLAUDE_CODE_ENTRYPOINT !== 'claude-desktop') return VERSION.test(String(runningVersion || '')) ? runningVersion : '';
  const prefix = value => (/^[0-9a-f]{8}/i.exec(String(value || '')) || [''])[0].toLowerCase();
  const account = prefix(environment.CLAUDE_CODE_ACCOUNT_UUID), organisation = prefix(environment.CLAUDE_CODE_ORGANIZATION_UUID);
  if (!account || !organisation) return '';
  const own = claudeAccountPluginFolders(environment)
    .filter((folder) => path.basename(folder).toLowerCase() === organisation && path.basename(path.dirname(folder)).toLowerCase() === account);
  return claudeAccountToolkitVersion(own);
}

const STEPS = Object.freeze([
  'On claude.ai, open Customize > Plugins, open the ai-agent-toolkit marketplace, check that Sync automatically is on, and click Check for updates.',
  'If it is still behind, remove only the ai-agent-toolkit plugin on claude.ai in a web browser (not the marketplace), and let it reinstall.',
  'If it is still stuck, remove the marketplace and add weijunswj/ai-agent-toolkit again with Sync automatically on.',
  'Then fully quit and reopen the Claude app and start a new chat. Open chats keep the old copy.',
]);

const STEPS_TEXT = STEPS.map((step, index) => `${index + 1}. ${step}`).join(' ');

// The notice for an account copy older than this PC's Toolkit, naming both versions.
function accountCopyBehind(accountVersion, localVersion) {
  return `The Toolkit copy from your claude.ai account is ${accountVersion}; this PC has ${localVersion}. The Claude app runs the account copy, and only claude.ai updates it: ${STEPS_TEXT}`;
}

function isOlder(left, right) {
  const { SEMVER, compareVersions } = require('./toolkit-version.cjs');
  if (!SEMVER.test(left || '') || !SEMVER.test(right || '')) return false;
  return compareVersions(left, right) < 0;
}

// Setup's line for the Claude app: setup cannot update the account copy, and when it is behind,
// the install check's "Claude app account copy" row gives the steps.
function claudeAppCopyLine(accountVersion, localVersion) {
  if (!accountVersion) return 'no claude.ai copy found on this PC';
  const line = `claude.ai copy ${accountVersion}, which only claude.ai updates`;
  return isOlder(accountVersion, localVersion)
    ? `${line}; it is behind this PC, so follow the "Claude app account copy" steps under Install check`
    : line;
}

// The session start's output while the app's copy needs the owner. Hook text on stdout reaches only the model, so
// what the owner must act on (`steps`) goes to them twice over: as the hook's owner message, and as a context line
// asking the session to say it in its first reply.
function refreshReminder(lines, steps) {
  const { addOwnerLines } = require('./toolkit-claude-hook-route.cjs');
  const said = `Toolkit update reminder for the owner: ${steps.join('\n')} Say this reminder to the owner once, in your first reply.`;
  return addOwnerLines(steps.map(text => ({ step: 'refresh-app-copy', text })), { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: [...lines, said].join('\n') } }).output;
}

module.exports = Object.freeze({ refreshReminder, STEPS, STEPS_TEXT, claudeAccountPluginFolders, claudeAccountToolkitVersion, installedToolkitVersion, accountCopyBehind, claudeAppCopyLine });
