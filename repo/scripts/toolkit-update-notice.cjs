'use strict';

// The one notice a session gets when its own session start moved the managed Toolkit checkout:
// both versions, what changed (the changelog's bullet titles between them), a pointer to the global
// rules when their source changed, and a new-session line when hooks or the skill list changed.
// The bridge prints it once, from the run that moved the checkout, so a session start that finds
// nothing new prints nothing. It stays well inside the host's 10,000-character hook limit.

const os = require('node:os');
const path = require('node:path');
const { harnessFile, SOURCE: GLOBAL_RULES_SOURCE } = require('./toolkit-global-rules.cjs');

const VERSION_FILE = 'repo/contracts/toolkit-local-bridge/version.json';
const CHANGELOG = 'repo/docs/CHANGELOG.md';
const MAX_CHANGES = 15;
const MAX_LINE = 160;
const HOOK_FILES = Object.freeze({ 'claude-plugin': '.claude-plugin/hooks/hooks.json', 'codex-plugin': '.codex-plugin/hooks/hooks.json', repo: '.claude-plugin/hooks/hooks.json' });
const SKILL_FILE = /^skills\/[^/]+\/SKILL\.md$/;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
// Said once, by the first notice after a move finds that no setup run on this computer recorded the
// settings it showed (setup ran before Toolkit recorded them), so newer settings cannot be counted.
const UNRECORDED_SETTINGS = "Toolkit settings may have been added since this computer's last setup: tell the user once to say setup toolkit to see them.";

function compare(left, right) {
  const a = SEMVER.exec(left), b = SEMVER.exec(right);
  for (let index = 1; index <= 3; index += 1) {
    const diff = Number(a[index]) - Number(b[index]);
    if (diff) return Math.sign(diff);
  }
  return 0;
}

// The bullet titles (the bold lead of each bullet, else its start) of every changelog entry newer
// than `from` and not newer than `to`, newest first.
function changesBetween(changelog, from, to) {
  if (!SEMVER.test(from) || !SEMVER.test(to)) return [];
  const titles = [];
  let inRange = false;
  for (const line of String(changelog || '').split(/\r?\n/)) {
    const heading = /^## (\d+\.\d+\.\d+)\b/.exec(line);
    if (heading) { inRange = compare(heading[1], from) > 0 && compare(heading[1], to) <= 0; continue; }
    if (!inRange || !line.startsWith('- ')) continue;
    const bold = /^- \*\*(.+?):?\*\*/.exec(line);
    const text = (bold ? bold[1] : line.slice(2)).replace(/:$/, '').trim();
    titles.push(text.length > MAX_LINE ? `${text.slice(0, MAX_LINE - 3)}...` : text);
  }
  return titles;
}

// A file under the home folder as ~/..., so the notice names no private path.
function homeRelative(file, environment) {
  const home = (process.platform === 'win32' ? environment.USERPROFILE || environment.HOME : environment.HOME || environment.USERPROFILE) || os.homedir();
  const relative = path.relative(home, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? `~/${relative.replace(/\\/g, '/')}` : file.replace(/\\/g, '/');
}

// `git(args)` returns { ok, stdout } for a git command in the checkout. `hooksRunCheckout` is true
// when this session's hooks run from the checkout itself (Claude Code running Toolkit in place), so
// the next hook call already runs the new scripts. `unrecordedSettings` is true while the bridge owes
// UNRECORDED_SETTINGS (no setup rows recorded on this computer, and no notice has printed it yet), and
// `unrecordedApps` lists each app owed its own line (unrecordedAppsPhrase). Returns '' when the run
// moved nothing.
function updateNotice({ git, fromCommit, toCommit, changedFiles = [], syncSource = 'claude-plugin', hooksRunCheckout = false, environment = process.env, unsetSettings = {}, unrecordedSettings = false, unrecordedApps = [] }) {
  if (!fromCommit || !toCommit || fromCommit === toCommit) return '';
  const show = (commit, file) => { const result = git(['show', `${commit}:${file}`]); return result.ok ? result.stdout : ''; };
  const versionAt = (commit) => { try { return JSON.parse(show(commit, VERSION_FILE)).version || ''; } catch { return ''; } };
  const from = versionAt(fromCommit);
  const to = versionAt(toCommit);
  // The same version on both commits (a change not yet released) is told apart by commit.
  const byCommit = !from || !to || from === to;
  const label = (version, commit) => (byCommit ? `${version ? `${version} at ` : ''}${commit.slice(0, 7)}` : version);
  const lines = [`Toolkit update notice: this session start updated Toolkit on this computer from ${label(from, fromCommit)} to ${label(to, toCommit)}.`];
  if (hooksRunCheckout) lines.push("Toolkit's hook scripts in this session run the new code from the next tool call.");
  const unset = unsetSettingsPhrase(unsetSettings);
  if (unset) lines.push(unset);
  if (unrecordedSettings === true) lines.push(UNRECORDED_SETTINGS);
  const unrecorded = unrecordedAppsPhrase(unrecordedApps);
  if (unrecorded) lines.push(unrecorded);
  const titles = changesBetween(show(toCommit, CHANGELOG), from, to);
  if (titles.length) {
    lines.push(`What changed (${CHANGELOG}):`);
    for (const title of titles.slice(0, MAX_CHANGES)) lines.push(`- ${title}`);
    if (titles.length > MAX_CHANGES) lines.push(`- and ${titles.length - MAX_CHANGES} more in ${CHANGELOG}`);
  }
  const changed = new Set(changedFiles.map((file) => String(file).replace(/\\/g, '/')));
  if (changed.has(GLOBAL_RULES_SOURCE)) {
    const harness = syncSource === 'codex-plugin' ? 'codex' : 'claude-code';
    lines.push(`Toolkit's global rules changed: before your next step, read the GLOBAL-RULES block in ${homeRelative(harnessFile(harness, environment), environment)} again; it replaces the copy this session loaded.`);
  }
  const skillsAddedOrRemoved = () => {
    const result = git(['diff', '--name-only', '--diff-filter=AD', fromCommit, toCommit, '--', 'skills']);
    return result.ok && result.stdout.split(/\r?\n/).some((file) => SKILL_FILE.test(file.trim()));
  };
  if (changed.has(HOOK_FILES[syncSource] || HOOK_FILES.repo) || skillsAddedOrRemoved()) {
    lines.push('New or changed hooks and newly added skills take effect only in a new session; this session keeps the ones it started with.');
  }
  return lines.join('\n');
}

// One sentence for each app whose setup rows a newer release added have no value on this computer yet
// (the bridge counts them per app after a move), naming the app whose refresh asks them, or '' for none.
// The update notice and a chat's mid-conversation rules refresh both carry it. App names come from the
// switch registry beside this script.
function unsetSettingsPhrase(unset) {
  const counts = unset && typeof unset === 'object' && !Array.isArray(unset)
    ? Object.entries(unset).filter(([, count]) => Number.isInteger(count) && count > 0) : [];
  if (!counts.length) return '';
  return counts.map(([app, count]) => {
    const name = appName(app);
    return `${count} new ${name} Toolkit setting${count === 1 ? ' has' : 's have'} no value yet: tell the user once to say refresh toolkit in ${name}.`;
  }).join(' ');
}

// One sentence for each app whose plugin ran on this computer but whose setup recorded no rows, while
// another app's setup did (that app's setup ran before Toolkit recorded them), so its newer settings
// cannot be counted. The bridge marks each app said once the notice that says it is decided.
function unrecordedAppsPhrase(apps) {
  const list = Array.isArray(apps) ? apps.filter((app) => typeof app === 'string' && app) : [];
  return list.map((app) => {
    const name = appName(app);
    return `Toolkit settings may have been added since ${name}'s last setup on this computer: tell the user once to say setup toolkit in ${name} to see them.`;
  }).join(' ');
}

// An app's name from the switch registry beside this script, else its own id.
function appName(app) {
  let names = {};
  try { names = JSON.parse(require('node:fs').readFileSync(path.join(__dirname, '..', 'contracts', 'toolkit-switches.json'), 'utf8')).setup_app_names || {}; } catch { /* the app's own id */ }
  return typeof names[app] === 'string' ? names[app] : app;
}

module.exports = Object.freeze({ MAX_CHANGES, UNRECORDED_SETTINGS, changesBetween, unrecordedAppsPhrase, unsetSettingsPhrase, updateNotice });
