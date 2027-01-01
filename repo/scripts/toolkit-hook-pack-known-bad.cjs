'use strict';

// The hook test pack's known-bad row checks (repo/scripts/toolkit-hook-pack.cjs): a known-bad row is an
// owed fix, so one too old without an issue fails the run, and one whose issue is closed fails
// check-issues.

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

// The hosts a row is known to fail on (none for a passing row).
function knownBadHosts(row) {
  return row.status === 'known-bad' ? (row.known_bad_on || row.hosts) : [];
}

// Known-bad rows are owed fixes, not a resting place: one older than KNOWN_BAD_DAYS fails the run
// unless it names the issue that tracks its fix. Checked by the runner against today's date, never
// inside row validation, so a test clock never trips it.
const KNOWN_BAD_DAYS = 30;
function agedKnownBad(rows, now = Date.now()) {
  return rows.filter(row => row.status === 'known-bad' && row.issue === undefined && /^\d{4}-\d{2}-\d{2}$/.test(row.added || '')
    && now - Date.parse(`${row.added}T00:00:00Z`) > KNOWN_BAD_DAYS * 86400000)
    .map(row => `row ${row.id} has been known-bad since ${row.added} (over ${KNOWN_BAD_DAYS} days; lane: ${row.lane}): fix it, or name the issue that tracks it in "issue"`);
}

// A named issue keeps a known-bad row past its 30 days only while it is open: once it is closed (the
// fix landed, or the task was folded or dropped) the row is fixed, or names the issue that tracks it
// now. One problem per such row, and per row whose issue is a pull request or cannot be read; each
// issue is read once. `readIssue(number)` returns { state, pullRequest } or throws.
function closedIssueRows(rows, readIssue) {
  const answers = new Map();
  const problems = [];
  for (const row of rows) {
    if (row.status !== 'known-bad' || row.issue === undefined) continue;
    if (!answers.has(row.issue)) {
      let answer;
      try { answer = readIssue(row.issue) || {}; } catch (error) { answer = { error: error.message }; }
      answers.set(row.issue, answer);
    }
    const answer = answers.get(row.issue);
    if (answer.error) problems.push(`row ${row.id} names issue ${row.issue}, which could not be read (${answer.error})`);
    else if (answer.pullRequest) problems.push(`row ${row.id} names ${row.issue}, which is a pull request, not an issue: name the issue that tracks the row`);
    else if (answer.state === 'closed') problems.push(`row ${row.id} names issue ${row.issue}, which is closed: fix the row, or name the open issue that tracks it now`);
    else if (answer.state !== 'open') problems.push(`row ${row.id} names issue ${row.issue}, which could not be read (state ${answer.state})`);
  }
  return problems;
}

// Reads an issue or a pull request of `repository` through gh (GH_TOKEN in CI): { state, pullRequest, body }, or throws.
function githubIssue(number, repository) {
  const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const { resolveExecutable } = require('../../skills/github-program-reconciler/scripts/resolve-executable.cjs');
  const response = new GitHubTransport({ ghPath: resolveExecutable('gh', { cwd: ROOT }), timeoutMs: 30000 }).request('GET', `repos/${repository}/issues/${number}`);
  if (response.status !== 200) throw new Error(`GitHub answered ${response.status}`);
  return { state: response.json?.state, pullRequest: Boolean(response.json?.pull_request), body: response.json?.body || '' };
}
// The description of a pull request of the repository that CI runs for.
const pullBody = number => githubIssue(number, process.env.GITHUB_REPOSITORY).body;

module.exports = Object.freeze({ KNOWN_BAD_DAYS, agedKnownBad, closedIssueRows, githubIssue, knownBadHosts, pullBody });
