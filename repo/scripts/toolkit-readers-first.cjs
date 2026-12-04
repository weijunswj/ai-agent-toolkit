'use strict';

// A governed repository's min_toolkit moves only to a release older Toolkit copies cannot read (owner,
// 4 December 2026, INT-TK421-1542). A change that adds something older copies refuse or get wrong (a
// programme record field, a finding code, a format or a governance rule) says so with a "### Readers
// first" section in its changelog fragment, naming what it adds; the bump folds the section under the
// release, so this copy's changelog names the newest such release. The programme file update
// (toolkit-governance-summary.cjs programmeUpdate: the turn-end check, refresh governance and
// programme-update) raises min_toolkit to that release, never on a release without the section.
// The failure this prevents: every release, patches included, opened a programme file pull request in
// every governed repository (nine here between 2 and 4 December 2026), though min_toolkit only has to
// move for readers before writers.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HEADING = '### Readers first';
// The last release before the section existed. Releases up to it carried no section, so each counted
// as needing the raise: a repository behind it is still raised to it.
const BASELINE = '3.247.1';
const CHANGELOG_FILE = path.join(__dirname, '..', 'docs', 'CHANGELOG.md');
const STATE_REL_PATH = 'skills/github-program-reconciler/scripts/programme-state.cjs';

const version = () => require('./toolkit-version.cjs');

// The newest release whose changelog entry holds a "### Readers first" section with something in it,
// or null. The changelog lists the newest release first; reading stops at the baseline, below which
// no release can matter.
function readersFirstRelease(text) {
  const { compareVersions } = version();
  let release = null;
  let flagged = false;
  let inSection = false;
  for (const line of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const heading = /^## (\d+\.\d+\.\d+)(?:\s.*)?$/.exec(line);
    if (heading) {
      if (release && flagged) return release;
      release = heading[1];
      flagged = false;
      inSection = false;
      if (compareVersions(release, BASELINE) < 0) return null;
      continue;
    }
    if (line.startsWith('### ')) { inSection = line.trimEnd() === HEADING; continue; }
    if (inSection && release && line.trim()) flagged = true;
  }
  return release && flagged ? release : null;
}

// The release a governed repository's min_toolkit is raised to when this copy runs `running`: the
// newest flagged release, at least the baseline, never past `running`. A changelog that cannot be read
// gives `running`, as before the section existed: a raise is never skipped for want of a read.
function neededRelease(running, { changelogText, changelogFile = CHANGELOG_FILE } = {}) {
  const { compareVersions, SEMVER } = version();
  if (!SEMVER.test(String(running || ''))) return running;
  let text = changelogText;
  if (text === undefined) {
    try { text = fs.readFileSync(changelogFile, 'utf8'); } catch { text = null; }
  }
  if (typeof text !== 'string') return running;
  const flagged = readersFirstRelease(text);
  const needed = flagged && compareVersions(flagged, BASELINE) === 1 ? flagged : BASELINE;
  return compareVersions(needed, running) === 1 ? running : needed;
}

// What older copies read in a programme state module's text: its finding codes and, per record shape,
// its field names. Read from the text (the blocks are plain literals, one shape or code per line), so a
// base commit's module is judged without running it. Null when either block is not found.
function surface(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const block = start => {
    const from = lines.findIndex(line => start.test(line));
    if (from === -1) return null;
    const to = lines.findIndex((line, index) => index > from && /^}\)?;/.test(line));
    return to === -1 ? null : lines.slice(from + 1, to);
  };
  const shapes = block(/^const SHAPES = \{$/);
  const codes = block(/^const FINDING_CODES = Object\.freeze\(\{$/);
  if (!shapes || !codes) return null;
  const fields = new Set();
  for (const line of shapes) {
    const match = /^ {2}(\w+): \{ all: \[([^\]]*)\]/.exec(line);
    if (match) for (const name of match[2].matchAll(/'([^']+)'/g)) fields.add(`${match[1]}.${name[1]}`);
  }
  return { codes: new Set(codes.map(line => /^ {2}([A-Z][A-Z0-9_]*):/.exec(line)?.[1]).filter(Boolean)), fields };
}

// Whether the branch's notes hold a "### Readers first" section with something in it: in a fragment
// it adds, or under the new version heading once bumped (the top changelog entry, when its version
// is not the base's).
function flagged(workspace, base) {
  const { CHANGELOG_REL_PATH, fragmentFiles, topChangelogVersion, changelogHeadings } = require('./toolkit-version-at-merge.cjs');
  const sectioned = text => readersFirstRelease(`## 999999.0.0\n${text}`) !== null;
  for (const rel of fragmentFiles(workspace)) {
    if (sectioned(fs.readFileSync(path.join(workspace, ...rel.split('/')), 'utf8'))) return true;
  }
  let head = '';
  try { head = fs.readFileSync(path.join(workspace, ...CHANGELOG_REL_PATH.split('/')), 'utf8'); } catch { return false; }
  const shown = git(workspace, ['show', `${base}:${CHANGELOG_REL_PATH}`]);
  const top = topChangelogVersion(changelogHeadings(head)[0] || '');
  if (!top || (shown.status === 0 && topChangelogVersion(changelogHeadings(shown.stdout)[0] || '') === top)) return false;
  const lines = head.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex(line => /^## \d+\.\d+\.\d+/.test(line));
  const end = lines.findIndex((line, index) => index > start && /^## /.test(line));
  return sectioned(lines.slice(start + 1, end === -1 ? undefined : end).join('\n'));
}

function git(workspace, args) {
  return spawnSync('git', args, { cwd: workspace, encoding: 'utf8', windowsHide: true });
}

// The CI check: a pull request that adds a programme record field or a finding code (against `base`)
// needs a "### Readers first" section naming it, so governed repositories raise min_toolkit to its
// release before anything writes it. Returns its problems.
function readersFirstProblems({ workspace, base }) {
  if (!base) return [];
  const shown = git(workspace, ['show', `${base}:${STATE_REL_PATH}`]);
  const was = shown.status === 0 ? surface(shown.stdout) : null;
  let now = null;
  try { now = surface(fs.readFileSync(path.join(workspace, ...STATE_REL_PATH.split('/')), 'utf8')); } catch { now = null; }
  if (!was || !now) return [`the programme record fields and finding codes cannot be read from ${STATE_REL_PATH} at the base ${base} and this branch, so the readers-first check cannot run; fetch full history`];
  const added = [
    ...[...now.codes].filter(code => !was.codes.has(code)).map(code => `the finding code ${code}`),
    ...[...now.fields].filter(field => !was.fields.has(field)).map(field => `the programme record field ${field}`),
  ];
  if (!added.length || flagged(workspace, base)) return [];
  return [`this branch adds ${added.join(', ')}, which older Toolkit copies refuse; add a "${HEADING}" section to its changelog fragment naming ${added.length === 1 ? 'it' : 'them'}, so governed repositories raise min_toolkit to this release before anything writes ${added.length === 1 ? 'it' : 'them'}`];
}

module.exports = Object.freeze({ BASELINE, HEADING, neededRelease, readersFirstProblems, readersFirstRelease, surface });
