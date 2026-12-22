'use strict';

// SQAG takeover review A1 (18 December 2026): a workflow file the protection reader cannot follow left
// default-branch protection unverified, and that was said everywhere as "could not be read": S7's one
// generic line, rows 1.1 and 1.6 NOT READ, and a session-start note that sent agents to check the GitHub
// sign-in and the network. The cause (the file and its line) is now carried through: S7 names it, row
// 1.6 holds it for the controller's workflow fix, row 1.1 follows the protection row, and nothing is
// raised as not read. A GitHub read that fails still says "could not be read".

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const protection = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
const workflows = require(path.join(scripts, 'toolkit-governance-workflows.cjs'));

const CI = [
  'name: CI',
  'on:',
  '  pull_request:',
  '  push:',
  '    branches:',
  '      - main',
  'jobs:',
  '  tests:',
  '    runs-on: ubuntu-latest',
  '  validate:',
  '    needs: [tests]',
  '    if: ${{ always() }}',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - name: Verify',
  '        env:',
  '          TEST_LEGS: ${{ toJSON(needs) }}',
  '        run: node repo/scripts/run-tests.cjs --verify-ci summaries',
  '',
].join('\n');
// A real-world weekly job whose top-level permissions are a flow mapping with something in it: still
// outside the reader's subset (line 8).
const WEEKLY = [
  'name: Weekly helper check',
  '',
  'on:',
  '  schedule:',
  '    - cron: "17 1 * * 1"',
  '  workflow_dispatch:',
  '',
  'permissions: {contents: read}',
  '',
  'jobs:',
  '  check:',
  '    runs-on: ubuntu-24.04',
  '    steps:',
  '      - run: python scripts/check_helper_updates.py',
  '',
].join('\n');
const BINDING = `${JSON.stringify({
  schema: 'toolkit.programme-binding.v1', repository: 'example-owner/example-repo', parent_issue: 1,
  record_prefix: 'INT-EX-', writer_prefix: 'INT-EX-',
  store: { kind: 'github', repository: 'example-owner/example-store', branch: 'main', path: 'state/' },
  required_checks: ['validate'], dependency_updates: { auto_merge: 'patch-minor' },
})}\n`;

function repo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-workflow-cause-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = args => childProcess.execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  git(['init', '--quiet']);
  for (const [key, value] of [['maintenance.auto', 'false'], ['gc.auto', '0'], ['core.autocrlf', 'false']]) git(['config', key, value]);
  git(['remote', 'add', 'origin', 'https://github.com/example-owner/example-repo.git']);
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), CI);
  fs.writeFileSync(path.join(root, '.github', 'workflows', 'weekly.yml'), WEEKLY);
  fs.writeFileSync(path.join(root, '.github', 'toolkit-programme.json'), BINDING);
  security.writeSecurityFiles(root, { workflow: true });
  git(['add', '--all']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'merged']);
  return { root, commit: git(['rev-parse', 'HEAD']) };
}

// GitHub as it reads with everything in place: the check required and pinned, merge commits only, and
// every free security setting on, auto-merge allowed.
const PROTECTED = () => ({ ok: true, default_branch: 'main', repository: { allow_merge_commit: true, allow_squash_merge: false, allow_rebase_merge: false }, classic: null, toolkit_ruleset: null, rules: [
  { type: 'pull_request', ruleset_id: 7, parameters: { allowed_merge_methods: ['merge'] } },
  { type: 'required_status_checks', ruleset_id: 7, parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'validate', integration_id: 15368 }] } },
] });
const SECURITY = () => ({
  ok: true, visibility: 'public', allow_auto_merge: true, delete_branch_on_merge: 'enabled', alerts: 'enabled', security_updates: 'enabled',
  secret_scanning: 'enabled', push_protection: 'enabled', code_scanning: 'enabled', private_reporting: 'enabled',
  binding: { status: 'ok', text: BINDING }, advanced_codeql: null,
});
const ALL_RUN = workflows.workflowState('example-owner/example-repo', { reader: () => ({ ok: true, actions: true, workflows: [...workflows.WORKFLOW_FILES, ...workflows.GUARD_FILES].map(entry => ({ path: entry.file, state: 'active' })) }) });

function settingsFor(protectionResult, securityResult) {
  return summary.settingsRows({ rulesetResult: { status: 'present' }, keepState: null, protectionResult, securityResult, workflows: ALL_RUN });
}
function rowsFor(settings) {
  return summary.summaryRows({ repository: 'example-owner/example-repo', defaultBranch: 'main', store: null, parents: [], task: { auto_merge: 'after-gates', dependency: 'patch-minor' }, requiredChecks: ['validate'], settings, files: null, permissions: {}, app: null, copies: null, stale: null });
}
const cell = (rows, key) => rows.rows.find(row => row.key === key).status;

test('red-first: a workflow file the reader cannot follow is named in S7, rows 1.1 and 1.6 and the session start, never as a read to check the sign-in for', (t) => {
  const { root, commit } = repo(t);
  const protectionResult = protection.defaultBranchProtection(root, { requiredChecks: ['validate'], reader: PROTECTED, commit });
  assert.equal(protectionResult.status, 'unverified');
  const cause = '.github/workflows/weekly.yml: it is outside the YAML subset this check follows (line 8 has a value starting with "{" (a YAML indicator))';
  const securityResult = security.dependencySecurity(root, { reader: SECURITY, protectionResult, commit });
  // S7 names the file and its line, never "could not be read".
  assert.equal(securityResult.checks.S7.status, 'unverified', 'never confirmed while protection is not');
  assert.doesNotMatch(securityResult.checks.S7.details.join('\n'), /could not be read/);
  assert.match(securityResult.checks.S7.details.join('\n'), /weekly\.yml: [^]*\(line 8 /);
  assert.deepEqual(securityResult.checks.S7.cause, [cause]);
  assert.deepEqual(protection.workflowCause(protectionResult), [cause]);
  // Row 1.6 holds it for the controller's workflow fix, with the file and line; row 1.1 follows 1.5.
  const settings = settingsFor(protectionResult, securityResult);
  assert.match(settings.details.security.join('\n'), /^Held for your controller's fix: dependency auto-merge waits until default-branch protection is confirmed, which the repository's own workflow files stop: \.github\/workflows\/weekly\.yml: [^\n]*\(line 8 [^\n]*; it waits until your controller's workflow fix has landed$/m);
  assert.doesNotMatch(settings.details.security.join('\n'), /Not checked here yet/);
  const rows = rowsFor(settings);
  assert.match(cell(rows, 'task-auto-merge'), /^OUT OF DATE - chosen ON, but dependency auto-merge waits [^]*weekly\.yml[^]*line 8 /);
  assert.doesNotMatch(cell(rows, 'security'), /NOT READ/);
  assert.match(cell(rows, 'protection'), /^OUT OF DATE/);
  // Nothing about it is raised as not read, so no session start sends agents to the sign-in or network.
  const raised = rows.unread.map(entry => entry.key);
  for (const key of ['task-auto-merge', 'security', 'protection']) assert.ok(!raised.includes(key), `${key} is not raised as not read: ${JSON.stringify(rows.unread)}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-workflow-cause-state-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const registryOptions = { testOnly: true, stateDirectory: path.join(dir, 'state') };
  const state = { state: 'ENABLED', rule: 'M1', materials_complete: true, programme_records_bind: true, root: dir, repository_id: 'repo-id-1', repository: 'example-owner/example-repo' };
  parts.record(registryOptions, state.repository_id, { storeRepository: 'example-owner/example-store', app: { variable: 'found', secret: 'found' }, store: { state: 'usable' } });
  parts.recordUnread(registryOptions, state.repository_id, rows.unread, { repository: state.repository });
  const lines = parts.sessionLines(state, registryOptions, { now: () => new Date().toISOString(), store: 'example-owner/example-store', startCheck: () => {} });
  assert.doesNotMatch(lines.join('\n'), /could not read [^]*(Auto-merge|Security|Branch protection)/);

  // The session start names the file and its line instead, until a read finds the lines gone.
  const note = () => parts.sessionLines(state, registryOptions, { now: () => new Date().toISOString(), store: 'example-owner/example-store', startCheck: () => {} }).join('\n');
  const save = result => parts.record(registryOptions, state.repository_id, { app: { variable: 'found', secret: 'found' }, workflowCause: parts.workflowCauseOf({ protectionResult: result }) });
  save(protectionResult);
  assert.ok(note().includes(`Toolkit cannot confirm default-branch protection on example-owner/example-repo because of the repository's own workflow files: ${cause}. The GitHub sign-in and the network are fine, so check neither.`), note());
  assert.match(note(), /rewrite that line in plain block YAML with the same meaning, in a pull request/);
  assert.doesNotMatch(note().split('\n').find(line => line.includes('weekly.yml')), /gh auth status/);
  save(protection.defaultBranchProtection(root, { requiredChecks: ['validate'], reader: () => ({ ok: false, reason: 'gh-request-failed' }), commit }));
  assert.ok(note().includes(cause), 'a read that failed keeps the last result');
  fs.writeFileSync(path.join(root, '.github', 'workflows', 'weekly.yml'), WEEKLY.replace('permissions: {contents: read}', 'permissions: {}'));
  const git = args => childProcess.execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-am', 'fixed']);
  save(protection.defaultBranchProtection(root, { requiredChecks: ['validate'], reader: PROTECTED, commit: git(['rev-parse', 'HEAD']) }));
  assert.doesNotMatch(note(), /weekly\.yml/, 'an empty permissions map reads as empty, and the note ends');
});

test('a GitHub read that fails still says could not be read, with or without a workflow file to fix', (t) => {
  const { root, commit } = repo(t);
  const failed = () => ({ ok: false, reason: 'gh-request-failed' });
  const protectionResult = protection.defaultBranchProtection(root, { requiredChecks: ['validate'], reader: failed, commit });
  const securityResult = security.dependencySecurity(root, { reader: SECURITY, protectionResult, commit });
  assert.equal(securityResult.checks.S7.status, 'unverified');
  assert.equal(securityResult.checks.S7.cause, undefined);
  assert.deepEqual(securityResult.checks.S7.details, ['the repository settings or default-branch protection could not be read']);
  // The allow auto-merge setting itself unread: the generic line too, even beside a workflow cause.
  const settingUnread = security.dependencySecurity(root, { reader: () => ({ ...SECURITY(), allow_auto_merge: 'unreadable' }), protectionResult: protection.defaultBranchProtection(root, { requiredChecks: ['validate'], reader: PROTECTED, commit }), commit });
  assert.deepEqual(settingUnread.checks.S7.details, ['the repository settings or default-branch protection could not be read']);
  const rows = rowsFor(settingsFor(protectionResult, securityResult));
  assert.match(cell(rows, 'task-auto-merge'), /^NOT READ/);
  assert.ok(rows.unread.some(entry => entry.key === 'task-auto-merge'), 'still raised as not read');
});
