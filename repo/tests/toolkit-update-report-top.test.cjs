'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; a report open gets an inert stand-in, so no window opens

// The update report's top says in plain words what happened and what to do, for every cause, and the
// session line gives the same cause. A report opens once per problem: the other app meeting it, a start
// that did not look at it and changed technical facts never open it again.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {
  classifyUpdateReport, cleanupUpdateReports, isUpdateReportPath, maybeWriteUpdateReport, printUpdateReportLine
} = require('../scripts/toolkit-local-bridge.cjs');
const { spawnSync } = require('node:child_process');
const { InstallChecks, REPO_ERRORS } = require('../scripts/toolkit-update-report-causes.cjs');
const {
  commitAll, createRepoAutoUpdateFixture, git, isolatedHomeEnv, readJson, repoRoot, run, script, writeFile
} = require('./support/toolkit-local-bridge-fixture.cjs');
const { loadWithCommands } = require('./support/toolkit-fetch-race-fixture.cjs');

const CLAUDE = 'claude-plugin';
const CODEX = 'codex-plugin';
const COMMIT_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const COMMIT_B = 'b1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const RAW = 'RAW-DETAIL';
const DETAILS = '## Details for your AI agent';

// An install check as the code builds it: every check looked, and the ones named need action.
const CHECKS = ['plugin', 'update-record', 'helpers', 'global-rules', 'depth', 'env', 'antigravity-skills'];
const installCheck = (failing = [], { looked = CHECKS, summary = (id) => `${RAW} ${id}` } = {}) => {
  const found = new InstallChecks();
  for (const id of new Set([...looked, ...failing])) {
    found.add(id, failing.includes(id) ? { id, label: `Label ${id}`, status: 'action-required', summary: summary(id), action: `${RAW} action for ${id}` } : null);
  }
  return found.result();
};
const failingCheck = (id) => installCheck([id]);
const passing = installCheck();
const repoFailure = (status, error, extra = {}) => ({ repo: { status, error, repoPath: 'C:\\work\\toolkit', fromCommit: COMMIT_A, ...extra }, nativePluginCache: {} });
const skipped = (error) => repoFailure('skipped', error);
const checked = (check) => ({ repo: { status: 'up-to-date' }, nativePluginCache: {}, installCheck: check });
const codexCopy = (status) => ({ repo: { status: 'up-to-date' }, nativePluginCache: { status, errors: [`${RAW} cache differs`] }, installCheck: null });

// One computer's stored state, seen by any app's session starts, through the real report writer. Only
// the opening is replaced, so each test can count it.
class Computer {
  opened = [];
  #minute = 0;
  constructor(extra = {}) {
    this.state = { update_report_enabled: true, last_update_report_signature: '', last_update_report_cleanup: {}, bridge_versions_by_source: {},
      hub_version: '', update_report_retention_days: 7, repo_path: 'C:\\work\\toolkit', ...extra };
  }

  // `nextReportPath` picks the report's file; by default its name holds the real second, as on a computer.
  start(app, context, { checksum = `${app}-files`, open = false, after = 1, nextReportPath } = {}) {
    this.#minute += after;
    const result = maybeWriteUpdateReport({
      args: { hook: true, repoUpdateNow: false, openUpdateReport: open, suppressUpdateReport: false, syncSource: app },
      hubPath: 'unused', state: this.state, checksum, ...(nextReportPath ? { nextReportPath } : {}),
      context: { ...context, timestamp: new Date(Date.UTC(2026, 11, 16, 1, this.#minute)).toISOString() },
      openReport: (reportPath) => { this.opened.push(reportPath); return { ok: true }; },
    });
    // Each start reads the state back from disk.
    this.state = JSON.parse(JSON.stringify(result.state));
    const lines = [];
    const log = console.log;
    console.log = (line) => lines.push(line);
    try { printUpdateReportLine({ hook: true }, result); } finally { console.log = log; }
    return { ...result, line: lines.join('\n'), text: result.reportPath ? fs.readFileSync(result.reportPath, 'utf8') : '' };
  }
}

function topOf(text) {
  assert.ok(text.includes(`\n${DETAILS}\n`), 'the details have their own heading');
  return text.slice(0, text.indexOf(DETAILS));
}
const field = (top, name) => new RegExp(`^${name}: (.+)$`, 'm').exec(top)?.[1] || '';

// Every cause: what makes it, what the top says happened, and the user's own step (none: only the paste line).
const CAUSES = [
  ['the install check could not run', CLAUDE, checked({ status: 'action-required', checks: [], actions: [`${RAW} no result`] }), /could not check its own installation/, null],
  ['plugin', CLAUDE, checked(failingCheck('plugin')), /not set up correctly in Claude Code, so its safety checks may be off/, null],
  ['update-record', CLAUDE, checked(failingCheck('update-record')), /record of its own updates/, null],
  ['helpers', CLAUDE, checked(failingCheck('helpers')), /old Toolkit files could not be removed/, null],
  ['global-rules in Claude Code', CLAUDE, checked(failingCheck('global-rules')), /rules for Claude Code need a look/, null],
  ['global-rules in Codex', CODEX, checked(failingCheck('global-rules')), /rules for Codex need a look/, null],
  ['depth', CLAUDE, checked(failingCheck('depth')), /Claude Code settings need a fix/, null],
  ['env', CLAUDE, checked(failingCheck('env')), /saved keys need a look/, null],
  ['antigravity-skills', CLAUDE, checked(failingCheck('antigravity-skills')), /could not refresh its skills in Antigravity/, /Close Antigravity, then start a new session/],
  ['copy-records', CLAUDE, checked(failingCheck('copy-records')), /cannot read its record of the skills it copied/, /Say "setup toolkit" in Claude Code/],
  ['depth-record', CLAUDE, checked(failingCheck('depth-record')), /cannot read its record of Claude Code's subagent limit/, /Say "setup toolkit" in Claude Code/],
  ['dirty working tree', CLAUDE, skipped('dirty working tree'), /did not update, because files in its own folder were changed/, null],
  ['fetch failed', CLAUDE, skipped('fetch failed'), /could not check for updates/, /Check your internet connection\. Toolkit tries again at the next start/],
  ['repo_path does not exist', CLAUDE, skipped('repo_path does not exist'), /did not update, because its own folder is missing or not set up the way it expects/, null],
  ['not a git repo', CLAUDE, skipped('not a git repo'), /did not update, because its own folder is missing or not set up the way it expects/, null],
  ['origin remote missing', CLAUDE, skipped('origin remote missing'), /did not update, because its own folder is missing or not set up the way it expects/, null],
  ['remote mismatch', CLAUDE, skipped('remote mismatch'), /did not update, because its own folder is missing or not set up the way it expects/, null],
  ['repo_path not configured', CLAUDE, skipped('repo_path not configured'), /did not update, because its own folder is missing or not set up the way it expects/, null],
  // Nothing has been fetched yet at this point, so the top never says an update was found.
  ['branch switch failed', CLAUDE, skipped('branch switch failed'), /did not update, because its own folder is missing or not set up the way it expects/, null],
  ['not fast-forward', CLAUDE, skipped('not fast-forward'), /did not update, because its own folder does not match the published version/, null],
  ['fast-forward failed', CLAUDE, skipped('fast-forward failed'), /found an update but could not apply it/, null],
  ['validation-failed', CLAUDE, repoFailure('validation-failed', `${RAW} hook-light`, { toCommit: COMMIT_B }), /checks on its own files did not pass, so it did not finish updating/, null],
  ['sync-delegation-failed', CLAUDE, repoFailure('sync-delegation-failed', `${RAW} delegated`, { toCommit: COMMIT_B }), /own folder is up to date, but the last step of its update did not finish/, null],
  ['any other repo error', CLAUDE, skipped(`read current branch failed: ${RAW} ${COMMIT_A} C:\\Users\\someone\\x`), /update did not finish/, null],
  ['Codex copy stale, retried by itself', CODEX, codexCopy('stale'), /Codex still uses an older Toolkit copy/, /Nothing now\. Toolkit tries again at the next start/, { codex_plugin_auto_refresh_enabled: true }],
  ['Codex copy stale, no retry', CODEX, codexCopy('stale'), /Codex still uses an older Toolkit copy/, /Say "setup toolkit" in Codex/],
  ['Codex copy refresh-failed', CODEX, codexCopy('refresh-failed'), /could not update its copy in Codex/, /Say "setup toolkit" in Codex/],
  ['an unknown check', CLAUDE, checked(failingCheck('some-later-check')), /Toolkit needs a look/, null],
];

for (const [name, app, context, happened, step, extra] of CAUSES) {
  test(`the report top says what happened and what to do: ${name}`, () => {
    const computer = new Computer(extra);
    const { text, reportPath, line } = computer.start(app, context);
    assert.match(text, /^# AI Agent Toolkit Update\n\nWhat happened: /, 'it opens with what happened');
    const top = topOf(text);
    assert.match(field(top, 'What happened'), happened);
    const paste = `Toolkit's update needs a look. Read ${reportPath}, fix what it says, and ask me before removing any files or commits, or changing anything outside Toolkit.`;
    if (step) {
      assert.match(field(top, 'What to do'), step);
      assert.match(top, /^If that does not help, paste this line to your AI agent:$/m);
    } else assert.equal(field(top, 'What to do'), 'Paste this line to your AI agent:');
    assert.ok(top.includes(`\n${paste}\n`), 'the paste line names the file really written');
    const words = top.replace(reportPath, '');
    assert.doesNotMatch(words, /\b[0-9a-f]{7,40}\b/i, 'no commit');
    assert.doesNotMatch(words, /[A-Za-z]:\\|\/Users\/|~\//, 'no path but the report\'s own');
    assert.doesNotMatch(words, new RegExp(RAW), 'no raw error');
    assert.doesNotMatch(words, /hook-light|\bhub\b|sync source|plugin cache|hook run|checkout|working tree|fast-forward|repo_path|Triggered from/i, 'no internal name');
    if (JSON.stringify(context).includes(RAW)) assert.match(text.slice(top.length), new RegExp(RAW), 'the raw error stays in the details');
    // The session line gives the same cause, names the file and asks for the owner.
    assert.ok(line.startsWith(`Toolkit: action needed (this session start): ${field(top, 'What happened').replace(/\.$/, '')}`), line);
    assert.ok(line.endsWith(`. Update report: ${path.basename(reportPath)} in the Toolkit update-report folder. Tell the owner before other work.`), line);
    if (step) assert.match(line, step);
    assert.doesNotMatch(line, /\.\./);
    assert.deepEqual(computer.opened, [reportPath]);
    assert.equal(isUpdateReportPath(reportPath), true);
  });
}

test('every error the update can stop on has its own words, taken from the code\'s own list', () => {
  const bridge = fs.readFileSync(path.join(repoRoot, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), 'utf8');
  const update = bridge.slice(bridge.indexOf('function validateAndUpdateRepo('), bridge.indexOf('function compareSemver('));
  assert.doesNotMatch(update, /\berror: ['"`]/, 'a code is named in REPO_ERRORS, never typed in place');
  for (const [, name] of bridge.matchAll(/REPO_ERRORS\.([A-Z_]+)/g)) assert.equal(typeof REPO_ERRORS[name], 'string', name);
  const listed = new Set(CAUSES.map(([name]) => name));
  for (const [name, code] of Object.entries(REPO_ERRORS)) {
    assert.ok(bridge.includes(`REPO_ERRORS.${name}`), `${name} is used`);
    if (name === 'READERS_BUSY') {
      assert.equal(classifyUpdateReport(skipped(code)).actionable, false);
      continue;
    }
    assert.ok(listed.has(code), `${code} has a row in this test's table`);
    const { text } = new Computer().start(CLAUDE, skipped(code));
    assert.doesNotMatch(topOf(text), /update did not finish/, `${code} has its own words`);
  }
});

test('every install check has its own words', () => {
  const health = fs.readFileSync(path.join(repoRoot, 'repo', 'scripts', 'toolkit-install-health.cjs'), 'utf8');
  const ids = new Set([...health.matchAll(/#check\('([a-z-]+)', label, STATUS\.ACTION/g)].map(([, id]) => id));
  assert.deepEqual([...ids].sort(), ['depth', 'env', 'global-rules', 'helpers', 'plugin', 'update-record']);
  for (const id of ids) assert.doesNotMatch(topOf(new Computer().start(CLAUDE, checked(failingCheck(id))).text), /Toolkit needs a look/, id);
});

test('a success says nothing to do, has no paste line and stays closed', () => {
  const refreshed = { status: 'passed', actions: [], checks: [{ id: 'global-rules', label: 'Global rules', status: 'passed', updated: true, run: 'r1', summary: 'refreshed' }] };
  const cases = [
    [CLAUDE, { repo: { status: 'updated', fromCommit: COMMIT_A, toCommit: COMMIT_B, changedFiles: ['a'] } }, 'Toolkit updated itself.'],
    [CLAUDE, { repo: { status: 'up-to-date', toCommit: COMMIT_B, externalAdvanceDetected: true, externalAdvanceFromCommit: COMMIT_A, externalAdvanceToCommit: COMMIT_B } }, 'Toolkit had already been updated before this start.'],
    [CODEX, { repo: { status: 'up-to-date' }, nativePluginCache: { status: 'refreshed', installed_version: '9.9.9' } }, 'Toolkit updated its copy in Codex.'],
    [CLAUDE, { repo: { status: 'up-to-date', branch: 'main', branchSwitchedFrom: 'feature', switchedFromCommit: COMMIT_A } }, 'Toolkit put its own folder back on the version it follows.'],
    [CLAUDE, { repo: { status: 'up-to-date' }, installCheck: refreshed }, 'Toolkit brought its own files on this computer up to date.'],
  ];
  for (const [app, context, happened] of cases) {
    const computer = new Computer();
    const { text, line } = computer.start(app, { nativePluginCache: {}, ...context });
    const top = topOf(text);
    assert.equal(field(top, 'What happened'), happened);
    assert.equal(field(top, 'What to do'), 'Nothing.');
    assert.doesNotMatch(top, /paste/i);
    assert.doesNotMatch(top, /\b[0-9a-f]{7,40}\b/);
    assert.match(text.slice(top.length), /Action needed: none\./);
    assert.deepEqual(computer.opened, [], 'a success never opens by itself');
    assert.equal(line, 'Toolkit local bridge sync complete.');
  }
  const asked = new Computer();
  asked.start(CLAUDE, { repo: { status: 'updated' }, nativePluginCache: {} }, { open: true });
  assert.equal(asked.opened.length, 1, 'one run asked to open its report does');
});

test('two problems at once: the update failure leads, the top says there are more, and the details list both', () => {
  const both = { ...skipped('dirty working tree'), nativePluginCache: { status: 'stale', errors: ['x'] } };
  const { text, line } = new Computer().start(CODEX, both);
  const top = topOf(text);
  assert.match(field(top, 'What happened'), /files in its own folder were changed\. There is more than one problem; the details list them all\.$/);
  const details = text.slice(top.length);
  assert.match(details, /Action needed: the configured Toolkit source checkout .* has uncommitted changes/);
  assert.match(details, /Action needed: enable Codex plugin auto-refresh in setup, or run `setup toolkit`\./);
  assert.match(line, /files in its own folder were changed\. There is more than one problem/);

  // The user's own step leads, and a second problem that needs the agent still gets its line.
  const checks = installCheck(['antigravity-skills', 'some-later-check']);
  const mixed = new Computer().start(CLAUDE, checked(checks));
  assert.match(field(topOf(mixed.text), 'What to do'), /^Close Antigravity/);
  assert.ok(topOf(mixed.text).includes(`For the rest, paste this line to your AI agent:\n\nToolkit's update needs a look. Read ${mixed.reportPath},`));
});

test('one unresolved failure met by both apps in turn opens once', () => {
  const computer = new Computer();
  const first = computer.start(CLAUDE, skipped('fetch failed'));
  for (const app of [CODEX, CLAUDE, CODEX, CLAUDE]) {
    const again = computer.start(app, { ...skipped('fetch failed'), nativePluginCache: app === CODEX ? { status: 'fresh', errors: [] } : {} });
    assert.equal(again.reportPath, '', 'the same facts write no second report');
    assert.match(again.line, /could not check for updates/, `${app} still hears about it`);
    assert.ok(again.line.includes(path.basename(first.reportPath)));
  }
  assert.deepEqual(computer.opened, [first.reportPath]);
  assert.match(computer.start(CLAUDE, skipped('fetch failed')).line, /action needed \(6 session starts in a row since 2026-12-16\)/);
});

test('a copy Toolkit refreshes by itself later does not open the same failure again in that app', () => {
  const computer = new Computer({ codex_plugin_auto_refresh_enabled: true });
  computer.start(CLAUDE, skipped('dirty working tree'));
  const inCodex = computer.start(CODEX, { ...skipped('dirty working tree'), nativePluginCache: { status: 'stale', errors: ['x'] } });
  assert.equal(computer.opened.length, 1);
  assert.match(inCodex.line, /files in its own folder were changed/, 'the failure still leads');
});

test('a healthy start of the other app does not reopen a problem it never looked at', () => {
  const computer = new Computer();
  const first = computer.start(CLAUDE, checked(failingCheck('depth')));
  for (let i = 0; i < 3; i += 1) {
    const healthy = computer.start(CODEX, { repo: { status: 'up-to-date' }, nativePluginCache: { status: 'fresh' }, installCheck: null });
    assert.equal(healthy.line, '', 'one app never reports the other');
    const again = computer.start(CLAUDE, checked(failingCheck('depth')));
    assert.equal(again.reportPath, '');
    assert.match(again.line, /Claude Code settings need a fix/);
  }
  assert.deepEqual(computer.opened, [first.reportPath]);

  // The other way round: a Claude Code start says nothing about Codex's copy.
  const codex = new Computer();
  codex.start(CODEX, codexCopy('refresh-failed'));
  codex.start(CLAUDE, checked(passing));
  codex.start(CODEX, codexCopy('refresh-failed'));
  assert.equal(codex.opened.length, 1);
});

test('a start that could not look does not reopen a problem', () => {
  // Another session was reading Toolkit's files, so this start did not update at all.
  const busy = new Computer();
  busy.start(CLAUDE, skipped('not fast-forward'));
  busy.start(CLAUDE, skipped('readers busy'));
  busy.start(CLAUDE, skipped('not fast-forward'));
  assert.equal(busy.opened.length, 1);

  // An update that failed first never reaches the install check, and an install check that could not run found nothing out.
  const unchecked = new Computer();
  unchecked.start(CLAUDE, checked(failingCheck('env')));
  unchecked.start(CLAUDE, skipped('fetch failed'));
  unchecked.start(CLAUDE, checked(failingCheck('env')));
  unchecked.start(CLAUDE, checked({ status: 'action-required', checks: [], actions: ['x'] }));
  unchecked.start(CLAUDE, checked(failingCheck('env')));
  assert.equal(unchecked.opened.length, 3, 'one for each of the three problems');

  // A shared problem is not settled by a run that has no install check of its own.
  const shared = new Computer();
  shared.start(CLAUDE, checked(failingCheck('antigravity-skills')));
  shared.start('repo', { repo: { status: 'up-to-date' }, nativePluginCache: {}, installCheck: null });
  shared.start(CODEX, checked(failingCheck('antigravity-skills')));
  assert.equal(shared.opened.length, 1, 'both apps refresh the same Antigravity copies');
});

// Every step the update can stop at, in the order it meets them.
const STEPS = [...Object.values(REPO_ERRORS).filter((code) => code !== REPO_ERRORS.READERS_BUSY).map(skipped),
  ...['validation-failed', 'sync-delegation-failed'].map((status) => repoFailure(status, `${RAW} last step`, { toCommit: COMMIT_B }))];
const UNKNOWN_STEP = skipped('read current branch failed: fatal: the index file is damaged');
const BUSY = skipped(REPO_ERRORS.READERS_BUSY);
// How often the report opens when `met` is found, then `between`, then `met` again.
const openings = (met, between, app = CLAUDE, extra = {}) => {
  const computer = new Computer(extra);
  for (const context of [met, between, met]) computer.start(app, context);
  return computer.opened.length;
};

test('the steps are in the order the update runs them', () => {
  const bridge = fs.readFileSync(path.join(repoRoot, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), 'utf8');
  const update = bridge.slice(bridge.indexOf('function validateAndUpdateRepo('), bridge.indexOf('function compareSemver('));
  const names = [...update.matchAll(/error: REPO_ERRORS\.([A-Z_]+)/g)].map(([, name]) => name);
  assert.deepEqual(names, Object.keys(REPO_ERRORS).filter((name) => name !== 'READERS_BUSY'));
});

test('an update that stopped closes the steps before it and no later one', () => {
  for (const [at, met] of STEPS.entries()) {
    const name = met.repo.error;
    for (const [stop, between] of STEPS.entries()) {
      if (stop === at) continue;
      // The stop in between is a problem of its own, so it opens once too.
      assert.equal(openings(met, between), stop > at ? 3 : 2, `${name}, then ${between.repo.error}`);
    }
    assert.equal(openings(met, UNKNOWN_STEP), 2, `${name}, then an error at an unknown step`);
    assert.equal(openings(met, BUSY), 1, `${name}, then a busy start`);
    assert.equal(openings(met, { nativePluginCache: {}, installCheck: passing }), 1, `${name}, then a start without an update`);
    assert.equal(openings(met, checked(passing)), 2, `${name}, then an update that finished`);
  }
  assert.equal(openings(UNKNOWN_STEP, STEPS.at(-1)), 2, 'a later stop proves nothing about an error at an unknown step');
  assert.equal(openings(UNKNOWN_STEP, checked(passing)), 2);
});

test('a different failure under the same words opens, and the same one with another detail does not', () => {
  const other = (text) => skipped(`read current branch failed: ${text}`);
  const computer = new Computer();
  computer.start(CLAUDE, other('fatal: the index file is damaged'));
  computer.start(CLAUDE, other('fatal: no space left on device'));
  assert.equal(computer.opened.length, 2, 'a second, unrelated failure is not hidden by the first');
  const same = new Computer();
  same.start(CLAUDE, other("fatal: Unable to create 'C:/work/one.lock': File exists (process 41)"));
  same.start(CLAUDE, other("fatal: Unable to create 'C:/work/two.lock': File exists (process 97)"));
  assert.equal(same.opened.length, 1);
  const folder = new Computer();
  folder.start(CLAUDE, skipped(REPO_ERRORS.PATH_MISSING));
  folder.start(CLAUDE, skipped(REPO_ERRORS.REMOTE_MISMATCH));
  assert.equal(folder.opened.length, 2);
});

test('a start that only compared Codex\'s copy neither closes its failed refresh nor calls it solved', () => {
  const retries = { codex_plugin_auto_refresh_enabled: true };
  const failed = codexCopy('refresh-failed');
  const compared = { ...BUSY, nativePluginCache: { status: 'stale', errors: ['x'] } };
  const computer = new Computer(retries);
  computer.start(CODEX, failed);
  const middle = computer.start(CODEX, compared);
  assert.match(middle.line, /could not update its copy in Codex/);
  assert.equal(middle.reportPath, '', 'it learned nothing new to write');
  computer.start(CODEX, failed);
  assert.equal(computer.opened.length, 1);
  assert.equal(openings(failed, codexCopy('stale'), CODEX), 2, 'with auto-refresh off the old copy is its own problem, and the failed refresh stays open');
  assert.equal(openings(failed, codexCopy('fresh'), CODEX, retries), 2, 'a copy found current closes it');
  assert.equal(openings(failed, codexCopy('refreshed'), CODEX, retries), 2, 'and so does one just refreshed');
  assert.equal(openings(failed, codexCopy(''), CODEX, retries), 1, 'a copy nobody compared does not');
});

test('an install check that did not look closes nothing', () => {
  for (const id of CHECKS) {
    assert.equal(openings(checked(failingCheck(id)), checked(installCheck([], { looked: CHECKS.filter((other) => other !== id) }))), 1, `${id} skipped`);
    assert.equal(openings(checked(failingCheck(id)), checked(passing)), 2, `${id} passed`);
  }
});

test('changed facts of the same problem write a fresh report without opening it again', () => {
  const computer = new Computer();
  const failed = (from, to) => repoFailure('validation-failed', 'check', { fromCommit: from, toCommit: to });
  computer.start(CLAUDE, failed(COMMIT_A, COMMIT_B), { checksum: 'before' });
  // The files moved although their check failed, so the next start begins at the new commit.
  const same = computer.start(CLAUDE, failed(COMMIT_B, COMMIT_B), { checksum: 'after' });
  assert.equal(same.reportPath, '');
  const newer = computer.start(CODEX, failed(COMMIT_B, COMMIT_A));
  assert.ok(newer.reportPath, 'a newer release that fails too gets its own facts on file');
  assert.ok(newer.line.includes(path.basename(newer.reportPath)), 'and the session is sent to them');
  assert.equal(computer.opened.length, 1);

  // A report file somebody deleted is written again, so the session line never names a missing file.
  fs.rmSync(newer.reportPath);
  const rewritten = computer.start(CLAUDE, failed(COMMIT_A, COMMIT_A));
  assert.ok(fs.existsSync(rewritten.reportPath));
  assert.equal(computer.opened.length, 1);
});

test('what a start refreshed is reported while a problem is still open, without opening it again', () => {
  const computer = new Computer();
  computer.start(CODEX, codexCopy('stale'));
  const refreshed = { ...codexCopy('stale'), installCheck: { status: 'passed', actions: [],
    checks: [{ id: 'antigravity-skills', label: 'Antigravity skills', status: 'passed', summary: 'refreshed 2 copies', updated: true }] } };
  const second = computer.start(CODEX, refreshed);
  assert.match(second.text, /Antigravity skills: refreshed 2 copies/);
  assert.match(second.line, /2 session starts in a row/);
  assert.equal(computer.opened.length, 1);
  assert.equal(computer.start(CODEX, codexCopy('stale')).reportPath, '', 'nothing new to say');
});

test('a new problem opens, leads its report, and a solved one that comes back opens again', () => {
  const computer = new Computer();
  computer.start(CLAUDE, checked(failingCheck('update-record')));
  const two = installCheck(['update-record', 'env']);
  const second = computer.start(CLAUDE, checked(two));
  assert.equal(computer.opened.length, 2);
  assert.match(field(topOf(second.text), 'What happened'), /saved keys need a look\. There is more than one problem/, 'never the same top twice');
  assert.match(computer.start(CLAUDE, checked(two)).line, /saved keys need a look/);
  assert.equal(computer.opened.length, 2);

  const solved = computer.start(CLAUDE, checked(passing));
  assert.equal(solved.stateChanged, true);
  assert.equal(computer.state.open_action_report, null);
  computer.start(CLAUDE, checked(failingCheck('env')));
  assert.equal(computer.opened.length, 3);
});

// Named failure: a check that only reached its time limit on a busy computer was reported as a check that did
// not pass, in a window, with the owner told to act, although the next start runs it again by itself.
const LATE = `${RAW} check ran out of time after 30 seconds (ETIMEDOUT)`;
const lateUpdate = (to = COMMIT_B) => repoFailure('validation-out-of-time', LATE, { toCommit: to });
const lateInstall = checked({ status: 'action-required', outOfTime: true, checks: [], actions: [LATE] });
const LATE_CHECKS = [
  ['the update checks', CLAUDE, lateUpdate(), repoFailure('validation-failed', `${RAW} check`, { toCommit: COMMIT_B }), /checks on its own files ran out of time/, /checks on its own files keep running out of time/, /checks on its own files did not pass/],
  ['the install check', CLAUDE, lateInstall, checked({ status: 'action-required', checks: [], actions: [`${RAW} no result`] }), /check of its own installation ran out of time/, /check of its own installation keeps running out of time/, /could not check its own installation/],
  ['the Codex copy update', CODEX, { ...codexCopy('refresh-out-of-time'), nativePluginCache: { status: 'refresh-out-of-time', errors: [LATE] } }, codexCopy('refresh-failed'), /ran out of time while it updated its copy in Codex/, /keeps running out of time while it updates its copy in Codex/, /could not update its copy in Codex/],
  // PR 2216 G2 L3 (#1005): the hub sync and the git steps only ran out of time, but were told as failures, opened a
  // window and asked the owner to act at once (a slow fetch blamed the internet connection). Red before: each.
  ['the hub sync', CLAUDE, repoFailure('sync-out-of-time', LATE, { toCommit: COMMIT_B }), repoFailure('sync-delegation-failed', `${RAW} last step`, { toCommit: COMMIT_B }), /last step of its update ran out of time/, /last step of its update keeps running out of time/, /last step of its update did not finish/],
  ['a git step of the update', CLAUDE, repoFailure('git-out-of-time', LATE), skipped(REPO_ERRORS.FETCH_FAILED), /update ran out of time/, /update keeps running out of time/, /could not check for updates/],
];

for (const [name, app, late, failed, happened, keeps, didFail] of LATE_CHECKS) {
  test(`${name} out of time: it says so, opens nothing and asks for nobody until the retries keep failing`, () => {
    const computer = new Computer({ codex_plugin_auto_refresh_enabled: true });
    const first = computer.start(app, late);
    const top = topOf(first.text);
    assert.match(field(top, 'What happened'), happened);
    assert.doesNotMatch(top, /did not pass|could not/);
    assert.equal(field(top, 'What to do'), 'Nothing now. Toolkit tries again at the next start.');
    assert.doesNotMatch(top, /paste/i);
    assert.match(first.text.slice(top.length), /ETIMEDOUT/, 'the details keep the code');
    assert.ok(first.line.startsWith(`Toolkit: no action needed yet (this session start): ${field(top, 'What happened').replace(/\.$/, '')}`), first.line);
    assert.ok(first.line.endsWith(`Update report: ${path.basename(first.reportPath)} in the Toolkit update-report folder.`), first.line);

    // Many starts in one busy spell, and one much later start, still ask for nobody.
    for (let i = 0; i < 4; i += 1) assert.match(computer.start(app, late).line, /no action needed yet \(\d session starts in a row since 2026-12-16\)/);
    const twoStarts = new Computer({ codex_plugin_auto_refresh_enabled: true });
    twoStarts.start(app, late);
    assert.match(twoStarts.start(app, late, { after: 600 }).line, /no action needed yet/);
    assert.deepEqual([...computer.opened, ...twoStarts.opened], []);

    // An hour on it still runs out of time: now a person hears, once.
    const spent = computer.start(app, late, { after: 60 });
    assert.deepEqual(computer.opened, [spent.reportPath]);
    assert.match(field(topOf(spent.text), 'What happened'), keeps);
    // A git step may also wait on the network.
    assert.match(field(topOf(spent.text), 'What to do'), /^(?:Check your internet connection\. )?Close the programs you are not using, then start a new session\.$/);
    assert.match(topOf(spent.text), /^If that does not help, paste this line to your AI agent:$/m);
    assert.match(spent.line, /action needed \(6 session starts in a row since 2026-12-16\).* Tell the owner before other work\.$/);
    assert.match(computer.start(app, late).line, /action needed \(7 session starts/);
    assert.equal(computer.opened.length, 1);

    // A retry that passes closes it, whichever it was by then.
    const fine = { repo: { status: 'up-to-date' }, nativePluginCache: { status: 'fresh' }, installCheck: installCheck([], { looked: ['install-check', ...CHECKS] }) };
    assert.equal(computer.start(app, fine).line, '');
    assert.equal(computer.state.open_action_report, null);
    assert.match(computer.start(app, late).line, /no action needed yet \(this session start\)/);
    computer.start(app, fine);
    assert.equal(computer.state.open_action_report, null);
  });

  test(`${name} failing is still a failure: it opens, and a later start that runs out of time does not hide it`, () => {
    const computer = new Computer({ codex_plugin_auto_refresh_enabled: true });
    computer.start(app, late);
    const broken = computer.start(app, failed);
    assert.match(field(topOf(broken.text), 'What happened'), didFail);
    assert.match(broken.line, /action needed \(this session start\).* Tell the owner before other work\.$/);
    assert.equal(computer.opened.length, 1);
    const again = computer.start(app, late);
    assert.match(again.line, /action needed \(2 session starts in a row/);
    assert.match(again.line, didFail);
    assert.ok(again.line.includes(path.basename(broken.reportPath)), 'the line names the report that holds the failure');
    assert.equal(computer.opened.length, 1);
  });
}

// PR 2216 G2 M1: a check out of time looks at nothing, so a failure another check found earlier is still open, and
// "no action needed yet" hid it. Each case: the failure, then the app's own late checks. Red before: every line said so.
const HELD = [
  ['an unsafe setup, then the install check late', CLAUDE, checked(failingCheck('plugin')), lateInstall, /not set up correctly in Claude Code, so its safety checks may be off/],
  ['an unsafe setup, then the update checks late', CLAUDE, checked(failingCheck('plugin')), lateUpdate(), /not set up correctly in Claude Code, so its safety checks may be off/],
  ['a check with no words of its own, then the update checks late', CLAUDE, checked(failingCheck('some-later-check')), lateUpdate(), /Toolkit needs a look/],
  ['a problem both apps share, then the update checks late in the other app', CLAUDE, checked(failingCheck('antigravity-skills')), lateUpdate(), /could not refresh its skills in Antigravity/, CODEX],
  ['a failed hub sync, then the update checks late', CLAUDE, STEPS_AT_END(), lateUpdate(), /the last step of its update did not finish/],
  ['an error at an unknown step, then the update checks late', CLAUDE, skipped('read current branch failed: fatal: the index file is damaged'), lateUpdate(), /update did not finish/],
  // A git step out of time may be any of them, so it proves none passed: an earlier one's failure stays open.
  ['a changed folder, then a git step late', CLAUDE, skipped(REPO_ERRORS.DIRTY), repoFailure('git-out-of-time', LATE), /files in its own folder were changed/],
  ['a fetch that failed, then a git step late', CLAUDE, skipped(REPO_ERRORS.FETCH_FAILED), repoFailure('git-out-of-time', LATE), /could not check for updates/],
];
for (const [name, app, failure, late, happened, other = app] of HELD) {
  test(`a failure this start did not look at again is still named: ${name}`, () => {
    const computer = new Computer({ codex_plugin_auto_refresh_enabled: true });
    const first = computer.start(app, failure);
    const second = computer.start(other, late);
    assert.match(second.line, /^Toolkit: action needed \(2 session starts in a row since 2026-12-16\): /);
    assert.match(second.line, happened);
    assert.match(second.line, /This start ran out of time before it could check that again\. Update report: .* Tell the owner before other work\.$/);
    assert.ok(second.line.includes(path.basename(first.reportPath)), 'the line names the report that holds the failure');
    // The late check's own report leads with the failure too and says where its details are.
    const top = topOf(second.text);
    assert.match(field(top, 'What happened'), happened);
    assert.doesNotMatch(top, /Nothing now/);
    assert.ok(second.text.slice(top.length).includes(`Its details were written to ${path.basename(first.reportPath)}, in this folder`));
    assert.match(second.text.slice(top.length), /ran? out of time/);
    assert.equal(computer.opened.length, 1, 'no second window');
    // Nothing new: no third report, and still named.
    const third = computer.start(other, late);
    assert.equal(third.reportPath, '');
    assert.match(third.line, happened);

    // The late check is still counted, so one that never finishes is told as well, once, and does not take the failure's place.
    const spent = computer.start(other, late, { after: 60 });
    assert.equal(computer.opened.length, 2);
    assert.match(field(topOf(spent.text), 'What happened'), /keeps? running out of time/);
    assert.match(spent.line, happened);
    assert.match(spent.line, /keeps? running out of time|This start ran out of time before it could check that again\. There is more; see the newest reports too\./);
    computer.start(other, late);
    assert.equal(computer.opened.length, 2);

    // Once a start looks and finds it fixed, it is gone; checks that were late in the other app are gone once they
    // finish there.
    computer.start(app, checked(passingWith(failure)));
    if (other !== app) computer.start(other, checked(passing));
    assert.equal(computer.state.open_action_report, null);
  });
}
// The whole install check passing, with the check that failed among those that looked.
function passingWith(failure) { return installCheck([], { looked: ['install-check', ...CHECKS, ...(failure.installCheck?.looked || [])] }); }
function STEPS_AT_END() { return repoFailure('sync-delegation-failed', `${RAW} last step`, { toCommit: COMMIT_B }); }

test('a git step out of time is closed by a start that got past every git step, and by no earlier stop', () => {
  const late = repoFailure('git-out-of-time', LATE);
  const open = (computer) => Object.keys(computer.state.open_action_report || {});
  for (const [past, closes] of [[skipped(REPO_ERRORS.FETCH_FAILED), false], [skipped(REPO_ERRORS.MERGE_FAILED), false], [lateUpdate(), true], [STEPS_AT_END(), true]]) {
    const computer = new Computer();
    computer.start(CLAUDE, late);
    computer.start(CLAUDE, past);
    assert.equal(open(computer).includes('update:git-out-of-time'), !closes, `${past.repo.status} ${past.repo.error}`);
  }
});

// PR 2216 G2 L4 (#1005): a late start wrote a new report for a failure whose report had been deleted by hand, and
// moved the record to it, though that report says only where the details were; a later start that found the same
// failure then never wrote its details again. Red before: the record pointed at the new report.
test('a failure a late start did not look at keeps its own report, so a deleted one is written again', () => {
  const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'toolkit-deleted-report-'));
  let made = 0;
  // A new file for every report, as reports written a second or more apart get.
  const nextReportPath = () => path.join(folder, `toolkit-update-${++made}.md`);
  for (const late of [lateUpdate(), lateInstall, repoFailure('sync-out-of-time', LATE), repoFailure('git-out-of-time', LATE)]) {
    const computer = new Computer();
    const first = computer.start(CLAUDE, checked(failingCheck('plugin')), { nextReportPath });
    const record = () => computer.state.open_action_report['claude-plugin:check:plugin'].path;
    fs.rmSync(first.reportPath);
    const second = computer.start(CLAUDE, late, { nextReportPath });
    assert.match(second.line, /safety checks may be off/);
    assert.equal(record(), first.reportPath, 'the record still names the report that held the details');
    // PR 2231 G2 L1: the line and the new report named the deleted file. Red before: both did.
    for (const start of [second, computer.start(CLAUDE, late, { nextReportPath })]) {
      assert.ok(start.line.includes(`Update report: ${path.basename(start.reportPath)} in`), `the line names the report this start wrote: ${start.line}`);
      assert.ok(!start.text.includes(`written to ${path.basename(first.reportPath)}`), 'the report never sends the reader to the deleted file');
      assert.ok(start.text.includes(`Its details were in ${path.basename(first.reportPath)}, which is gone`), 'it says the details are gone');
    }
    assert.equal(record(), first.reportPath, 'a second late start keeps the record too');
    const third = computer.start(CLAUDE, checked(failingCheck('plugin')), { nextReportPath });
    assert.ok(third.reportPath, 'the start that looks again writes a report');
    assert.ok(third.text.includes(`${RAW} action for plugin`), 'with the details');
    assert.equal(record(), third.reportPath);
    assert.equal(computer.opened.length, 1, 'no second window');
  }
});

// #1546 rows 221 and 222. Red before: each failure of one step added its sentence, 942 bytes here, so a Codex
// start could pass the app's limit and lose the governed rules after it.
test('the session line says each problem once and stays within its limit, however many ways a step failed', () => {
  const { UPDATE_LINE_LIMIT } = require('../scripts/toolkit-local-bridge.cjs');
  const computer = new Computer({ codex_plugin_auto_refresh_enabled: true });
  computer.start(CODEX, codexCopy('refresh-failed'));
  const unknown = ['the index file is damaged', 'the disk is full', 'the lock is held', 'access is denied', 'the object is missing'];
  for (const words of unknown) computer.start(CODEX, skipped(`read current branch failed: fatal: ${words}`));
  const { line } = computer.start(CODEX, repoFailure('git-out-of-time', LATE));
  assert.ok(Buffer.byteLength(line, 'utf8') <= UPDATE_LINE_LIMIT, `${Buffer.byteLength(line, 'utf8')} bytes: ${line}`);
  assert.equal(line.split("Toolkit's update did not finish.").length, 2, line);
  assert.ok(line.includes('Toolkit could not update its copy in Codex.'), `another problem that fits is still named: ${line}`);

  // More problems than fit: the first reason stays whole, then the line says where the rest is.
  const full = new Computer({ codex_plugin_auto_refresh_enabled: true });
  full.start(CODEX, codexCopy('refresh-failed'));
  full.start(CODEX, checked(failingCheck('antigravity-skills')));
  full.start(CODEX, STEPS_AT_END());
  const many = full.start(CODEX, lateUpdate());
  assert.match(many.line, /: Toolkit's own folder is up to date, but the last step of its update did not finish\. This start ran out of time before it could check that again\. There is more; see the newest reports too\. Update report: \S+\.md in the Toolkit update-report folder\. Tell the owner before other work\.$/);
  for (const words of ['could not refresh its skills in Antigravity', 'could not update its copy in Codex']) assert.ok(many.text.includes(words), `the newest report lists: ${words}`);
  assert.ok(Buffer.byteLength(many.line, 'utf8') <= UPDATE_LINE_LIMIT, many.line);
});

// PR 2312 G2 L3. Red before: the next step did not fit and nothing said it was left out.
test('a next step that does not fit the session line is pointed to, also when no other problem is open', () => {
  let dropped = 0;
  for (const status of ['git-out-of-time', 'validation-out-of-time', 'sync-out-of-time']) {
    const computer = new Computer();
    for (let count = 0; count < 4; count += 1) computer.start(CLAUDE, repoFailure(status, LATE), { after: 60 });
    const { line } = computer.start(CLAUDE, { ...lateInstall, repo: { status: 'skipped', error: REPO_ERRORS.READERS_BUSY } });
    assert.match(line, /keeps? running out of time.*This start ran out of time before it could check that again\./, status);
    const step = line.includes('Close the programs you are not using');
    assert.equal(line.includes('There is more; see the newest reports too.'), !step, line);
    if (!step) dropped += 1;
  }
  assert.ok(dropped, 'at least one step does not fit');
});

test('a late check in one app still says nothing about the other app\'s own failure', () => {
  const computer = new Computer();
  computer.start(CLAUDE, checked(failingCheck('plugin')));
  const { line } = computer.start(CODEX, lateUpdate());
  assert.match(line, /no action needed yet \(this session start\)/);
  assert.doesNotMatch(line, /Claude Code/);
  assert.match(computer.start(CLAUDE, lateUpdate()).line, /not set up correctly in Claude Code/);
});

test('a check out of time beside another problem: what needs a person leads, and one that retries by itself opens nothing', () => {
  const both = { ...lateUpdate(), nativePluginCache: { status: 'stale', errors: ['x'] } };
  const retried = new Computer({ codex_plugin_auto_refresh_enabled: true });
  const { text, line } = retried.start(CODEX, both);
  assert.match(field(topOf(text), 'What happened'), /ran out of time.* There is more than one problem/);
  assert.match(line, /no action needed yet/);
  assert.deepEqual(retried.opened, []);
  const asks = new Computer();
  const told = asks.start(CODEX, both);
  assert.match(field(topOf(told.text), 'What happened'), /Codex still uses an older Toolkit copy/);
  assert.match(told.line, /action needed .* Tell the owner before other work\.$/);
  assert.equal(asks.opened.length, 1);
});

test('an update whose checks ran out of time closes the steps before them and not the hub sync after them', () => {
  for (const [at, met] of STEPS.entries()) {
    const closes = at < STEPS.length - 2;
    assert.equal(openings(met, lateUpdate()), closes ? 2 : 1, met.repo.status === 'skipped' ? met.repo.error : met.repo.status);
  }
});

test('cleanup keeps the report of every open problem', () => {
  const computer = new Computer();
  const claude = computer.start(CLAUDE, checked(failingCheck('depth'))).reportPath;
  const codex = computer.start(CODEX, codexCopy('refresh-failed')).reportPath;
  const { openReportPaths } = require('../scripts/toolkit-local-bridge.cjs');
  assert.deepEqual(openReportPaths(computer.state).sort(), [claude, codex].sort());
  cleanupUpdateReports({ retentionDays: 1, nowMs: Date.now() + 30 * 24 * 60 * 60 * 1000, keepPaths: openReportPaths(computer.state) });
  assert.ok(fs.existsSync(claude) && fs.existsSync(codex));
});

// #1546 row 94: the update that finished in one app closed the failure only the other app has, so each turn of the
// other one opened its report again (1, 1, 1). Red before: every per-app case.
const inTurn = (app, failure, turns = 3) => {
  const computer = new Computer();
  const other = app === CLAUDE ? CODEX : CLAUDE;
  const fine = { repo: { status: 'up-to-date' }, nativePluginCache: {}, installCheck: null };
  const opened = [];
  for (let turn = 0; turn < turns; turn += 1) {
    const before = computer.opened.length;
    computer.start(app, failure);
    opened.push(computer.opened.length - before);
    assert.equal(computer.start(other, fine).line, '', 'the app without the failure says nothing');
  }
  return { computer, other, fine, opened };
};
const NO_GIT = skipped('Command not found on PATH: git');
const MERGE_STOPPED = (words) => repoFailure('skipped', REPO_ERRORS.MERGE_FAILED, { toCommit: COMMIT_B, reason: words });
for (const [name, failure] of [['no network', skipped(REPO_ERRORS.FETCH_FAILED)], ['no Git', NO_GIT], ['no right to write the folder', MERGE_STOPPED("fatal: Unable to create 'C:/work/toolkit/.git/index.lock': Permission denied")],
  ['a check that fails only there', repoFailure('validation-failed', 'a check', { toCommit: COMMIT_B, kind: 'files' })]]) {
  test(`an update failure only one app has opens once while the apps take turns: ${name}`, () => {
    for (const app of [CLAUDE, CODEX]) {
      const { computer, other, fine, opened } = inTurn(app, failure);
      assert.deepEqual(opened, [1, 0, 0]);
      // The app that passed meets it later: new for that app, and the first one still has it.
      computer.start(other, failure);
      assert.equal(computer.opened.length, 2);
      computer.start(app, failure);
      assert.equal(computer.opened.length, 2);
      // Each app closes its own; then it is new again.
      computer.start(other, fine);
      computer.start(app, fine);
      assert.equal(computer.state.open_action_report, null);
      computer.start(app, failure);
      assert.equal(computer.opened.length, 3);
    }
  });
}

test('a problem of the folder itself is closed by either app', () => {
  for (const error of [REPO_ERRORS.PATH_MISSING, REPO_ERRORS.NOT_GIT, REPO_ERRORS.REMOTE_MISSING, REPO_ERRORS.REMOTE_MISMATCH, REPO_ERRORS.DIRTY, REPO_ERRORS.NOT_FAST_FORWARD]) {
    const computer = new Computer();
    computer.start(CODEX, skipped(error));
    computer.start(CLAUDE, checked(null));
    assert.equal(computer.state.open_action_report, null, error);
    computer.start(CODEX, skipped(error));
    assert.equal(computer.opened.length, 2, error);
  }
});

test('one app is not told about an update failure only the other has when its own checks run out of time', () => {
  const computer = new Computer();
  computer.start(CODEX, skipped(REPO_ERRORS.FETCH_FAILED));
  const { line } = computer.start(CLAUDE, repoFailure('git-out-of-time', LATE));
  assert.match(line, /no action needed yet/);
  assert.doesNotMatch(line, /could not check for updates/);
});

// #1546 row 97: these pairs shared one key, so the second failure opened no window. Red before: every pair.
const held = (kind, summary) => checked(new InstallChecks().add('global-rules', { id: 'global-rules', label: 'Global rules', status: 'action-required', summary, action: summary, kind }).result());
const LOCKED = (words) => `fatal: Unable to create 'C:/work/toolkit/.git/index.lock': ${words}`;
const copyFailed = (kind) => ({ repo: { status: 'up-to-date' }, nativePluginCache: { status: 'refresh-failed', errors: [RAW], kind }, installCheck: null });
const ownCheck = (kind) => repoFailure('validation-failed', 'a check', { toCommit: COMMIT_B, kind });
for (const [name, first, second] of [
  ["the first check of Toolkit's own files, then the second", ownCheck('files'), ownCheck('tests')],
  ['the Codex copy in use, then its helper missing', copyFailed('helper-failed'), copyFailed('helper-missing')],
  ['a locked index, then no right to write it, in a merge', MERGE_STOPPED(LOCKED('File exists.')), MERGE_STOPPED(LOCKED('Permission denied'))],
  ['a locked index, then no right to write it, at an unnamed step', skipped(`read current branch failed: ${LOCKED('File exists.')}`), skipped(`read current branch failed: ${LOCKED('Permission denied')}`)],
  ['damaged rules markers, then a file that is not UTF-8', held('codex-broken', 'markers'), held('codex-not-utf8', 'encoding')],
]) {
  test(`two different failures open two windows: ${name}`, () => {
    const computer = new Computer();
    for (const context of [first, second, first, second]) computer.start(CODEX, context);
    assert.equal(computer.opened.length, 2, 'each once, also when they take turns');
    computer.start(CODEX, { ...checked(passing), nativePluginCache: { status: 'fresh' } });
    assert.equal(computer.state.open_action_report, null, 'and a start that passes the step closes both');
  });
}

test('a check held for two reasons at once stays one problem while one of them is left, and a new reason opens', () => {
  const computer = new Computer();
  for (const kind of ['codex-broken+limit-invalid', 'limit-invalid', 'codex-broken']) computer.start(CODEX, held(kind, kind));
  assert.equal(computer.opened.length, 1);
  computer.start(CODEX, held('codex-not-utf8', 'encoding'));
  assert.equal(computer.opened.length, 2);
});

test('one reason with another path, number or hint is one problem, and the report gives git\'s own words', () => {
  const computer = new Computer();
  const first = computer.start(CLAUDE, MERGE_STOPPED(LOCKED('File exists.\n\nAnother git process seems to be running')));
  computer.start(CLAUDE, MERGE_STOPPED("Updating a1b2c3d..b1b2c3d\nfatal: Unable to create 'D:/other/.git/index.lock': File exists."));
  assert.equal(computer.opened.length, 1);
  assert.match(first.text, /- Git said: `fatal: Unable to create 'C:\/work\/toolkit\/\.git\/index\.lock': File exists\./);
});

// #1546 row 96: with reports off nothing closed an open update problem, so every Claude Code start ran the whole update.
test('with update reports turned off, a start still closes what it solved, and writes and opens nothing', () => {
  const computer = new Computer();
  computer.start(CLAUDE, skipped(REPO_ERRORS.DIRTY));
  computer.state.update_report_enabled = false;
  const late = computer.start(CLAUDE, skipped(REPO_ERRORS.FETCH_FAILED));
  assert.deepEqual([late.reportPath, late.line, late.stateChanged], ['', '', true], 'the fetch comes after the folder check');
  computer.state.open_action_report = { 'update:diverged': { path: 'C:\\old.md', facts: '', since: '', sessions: 1 } };
  const finished = computer.start(CLAUDE, checked(passing));
  assert.equal(finished.stateChanged, true);
  assert.equal(computer.state.open_action_report, null);
  assert.equal(computer.opened.length, 1);
});

// #1546 row 87: the report opened before its record was saved, so a record that fails at every start opened it every
// time; and a report folder that could not be written hid the problem behind its own error.
test('a record that cannot be saved opens no window, and the start still names the problem before the save error', () => {
  const computer = new Computer();
  const order = [];
  const args = { hook: true, repoUpdateNow: false, openUpdateReport: false, suppressUpdateReport: false, syncSource: CLAUDE };
  const start = (save) => maybeWriteUpdateReport({ args, hubPath: 'unused', state: JSON.parse(JSON.stringify(computer.state)), checksum: 'x',
    context: skipped(REPO_ERRORS.DIRTY), save, openReport: () => order.push('open') });
  const refused = new Error('EPERM: operation not permitted');
  for (let turn = 0; turn < 3; turn += 1) {
    const result = start(() => { order.push('save'); throw refused; });
    assert.equal(result.failure, refused);
    assert.match(result.actionRequired.cause, /files in its own folder were changed/);
  }
  assert.deepEqual(order, ['save', 'save', 'save'], 'red before: a window at every start');
  assert.equal(start(() => order.push('save')).failure, undefined);
  assert.deepEqual(order.slice(3), ['save', 'open'], 'saved first, then opened');
});

test('a report that cannot be written is said beside the problem, and the start that can write it opens it', () => {
  const computer = new Computer();
  const args = { hook: true, repoUpdateNow: false, openUpdateReport: false, suppressUpdateReport: false, syncSource: CLAUDE };
  const failure = new Error('ENOTDIR: not a directory');
  const lines = [];
  for (let turn = 0; turn < 2; turn += 1) {
    const result = maybeWriteUpdateReport({ args, hubPath: 'unused', state: computer.state, checksum: 'x', context: skipped(REPO_ERRORS.DIRTY),
      writeReport() { throw failure; }, openReport: () => assert.fail('nothing to open') });
    assert.equal(result.failure, failure);
    assert.equal(result.state.open_action_report, null, 'a problem nobody was shown is not on record');
    const log = console.log;
    console.log = (line) => lines.push(line);
    try { printUpdateReportLine({ hook: true }, result); } finally { console.log = log; }
  }
  for (const line of lines) assert.equal(line, 'Toolkit: action needed (this session start): Toolkit did not update, because files in its own folder were changed. Its update report could not be written. Tell the owner before other work.');
  assert.equal(computer.start(CLAUDE, skipped(REPO_ERRORS.DIRTY)).line.includes('Update report: toolkit-update-'), true);
  assert.equal(computer.opened.length, 1);
});

test('a stored record in another shape is no open problem', () => {
  for (const stored of [null, 'x', [], { path: 'C:\\old.md', cause: 'old', since: '', sessions: 3, signature: 'x' }, { 'update:fetch-failed': { path: '' } }]) {
    const computer = new Computer({ open_action_report: stored });
    const { line } = computer.start(CLAUDE, skipped('fetch failed'));
    assert.match(line, /\(this session start\)/, JSON.stringify(stored));
    assert.equal(computer.opened.length, 1);
  }
});

// The real bridge process, both apps on one hub and one real checkout.
test('both apps meeting one dirty folder are sent to one report', () => {
  const fixture = createRepoAutoUpdateFixture();
  const hub = path.join(fixture.root, 'hub', 'current');
  const env = isolatedHomeEnv(fixture.root, { PATH: process.env.PATH });
  let result = run(['--hub', hub, '--repo-path', fixture.repo, '--repo-remote', fixture.origin, '--enable-auto-sync', '--enable-codex-plugin-auto-refresh', '--write'], { env });
  assert.equal(result.status, 0, result.stderr);
  writeFile(path.join(fixture.repo, 'DIRTY.txt'), 'dirty\n');
  const reports = new Set();
  for (const [index, app] of ['repo', CODEX, 'repo', CODEX].entries()) {
    result = run(['--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', app], { env });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Toolkit: action needed \(.+\): Toolkit did not update, because files in its own folder were changed\..* Tell the owner before other work\.$/m);
    if (index) assert.match(result.stdout, new RegExp(`\\(${index + 1} session starts in a row`));
    reports.add(/Update report: (\S+) in/.exec(result.stdout)[1]);
  }
  assert.equal(reports.size, 1, 'every start names the one report');
});

// The real bridge process and a check that really hangs, as one does on a computer at full load. Only the
// check's limit is shortened, by a module loaded before the bridge; a check that does not hang keeps its own.
const SHORT_LIMIT = `'use strict';
const children = require('node:child_process');
const { spawnSync } = children;
children.spawnSync = (program, args, options) => {
  const check = Array.isArray(args) && args.some((arg) => /validate-toolkit\\.cjs$/.test(arg));
  return spawnSync(program, args, check && process.env.TEST_CHECK_LIMIT ? { ...options, timeout: Number(process.env.TEST_CHECK_LIMIT) } : options);
};
`;
const HANGING_CHECK = `'use strict';
if (process.env.TEST_CHECK_OUTPUT) console.log(process.env.TEST_CHECK_OUTPUT);
if (process.env.TEST_CHECK_ERROR) console.error(process.env.TEST_CHECK_ERROR);
if (process.env.TEST_CHECK_LIMIT) setInterval(() => {}, 1000);
`;

test('a check that hangs on a busy computer is told as out of time, at a session start and by hand, and the next start closes it', () => {
  for (const manual of [false, true]) {
    const fixture = createRepoAutoUpdateFixture();
    const hub = path.join(fixture.root, 'hub', 'current');
    const preload = path.join(fixture.root, 'short-limit.cjs');
    writeFile(preload, SHORT_LIMIT);
    writeFile(path.join(fixture.upstream, 'repo', 'scripts', 'validate-toolkit.cjs'), HANGING_CHECK);
    const publish = () => { commitAll(fixture.upstream, 'update'); git(fixture.upstream, ['push', 'origin', 'main']); };
    publish();
    const setup = run(['--hub', hub, '--repo-path', fixture.repo, '--repo-remote', fixture.origin, '--enable-auto-sync', '--write'], { env: isolatedHomeEnv(fixture.root, { PATH: process.env.PATH }) });
    assert.equal(setup.status, 0, setup.stderr);
    const bridge = (args, extra = {}) => {
      const result = spawnSync(process.execPath, ['--require', preload, script, '--hub', hub, ...args, '--write'], { cwd: repoRoot, encoding: 'utf8', timeout: 300000,
        env: { ...process.env, TEST_CHECK_LIMIT: '', ...isolatedHomeEnv(fixture.root, { PATH: process.env.PATH }), ...extra } });
      assert.equal(result.error, undefined);
      return { ...result, state: readJson(path.join(hub, 'state.json')) };
    };
    const start = ['--hook', '--sync-enabled'];
    const late = bridge(manual ? ['--repo-update-now'] : start, { TEST_CHECK_LIMIT: '500' });
    assert.equal(late.state.last_repo_update_status, 'validation-out-of-time', late.stdout + late.stderr);
    assert.equal(late.state.last_repo_update_error, 'node repo/scripts/validate-toolkit.cjs ran out of time after 120 seconds (ETIMEDOUT)');
    const report = fs.readFileSync(late.state.last_update_report_path, 'utf8');
    assert.match(report, /^What happened: Toolkit's checks on its own files ran out of time/m);
    assert.match(report, /^What to do: Nothing now\. Toolkit tries again at the next start\.$/m);
    assert.match(report, /hook-light validation: `out of time/);
    assert.doesNotMatch(report, /did not pass|validation failed|paste this line/);
    assert.doesNotMatch(late.stdout + late.stderr, /did not pass|Tell the owner/);
    if (!manual) assert.match(late.stdout, /^Toolkit: no action needed yet \(this session start\): .*ran out of time/m);

    // An update by hand is tried again by hand, a session start by the next one.
    const retry = bridge(manual ? ['--repo-update-now'] : start);
    assert.equal(retry.status, 0, retry.stderr);
    assert.equal(retry.state.last_repo_update_status, 'up-to-date', retry.stdout + retry.stderr);
    assert.equal(retry.state.open_action_report, null);
    assert.doesNotMatch(retry.stdout, /action needed/);

    // A check that printed a failure before the limit came did fail: a test runner's line with its colour codes (PR 2216
    // G2 L1; not seen before), or the validator's own line, which goes to the error output. (The next update, as an unchanged folder is not checked again.)
    writeFile(path.join(fixture.upstream, 'VERSION.txt'), 'next\n');
    publish();
    const failed = bridge(start, { TEST_CHECK_LIMIT: '15000', ...(manual ? { TEST_CHECK_ERROR: 'FAIL: a real failure' } : { TEST_CHECK_OUTPUT: '\u001b[31m\u2716 a test \u001b[90m(0.4ms)\u001b[39m\u001b[39m' }) });
    assert.equal(failed.state.last_repo_update_status, 'validation-failed', failed.stdout + failed.stderr);
    assert.match(failed.stdout, /action needed .*did not pass.* Tell the owner before other work\.$/m);
  }
});

// PR 2216 G2 L3 (#1005): a hub sync stopped at its limit was told as a failure, with a window and "Tell the owner".
// The real bridge and a real sync stopped by a limit of a few milliseconds, set by a module loaded before the bridge.
// Red before: the run was recorded as sync-delegation-failed.
const SHORT_SYNC_LIMIT = `'use strict';
const children = require('node:child_process');
const { spawnSync } = children;
children.spawnSync = (program, args, options) => {
  const sync = Array.isArray(args) && args.includes('--skip-repo-auto-update');
  return spawnSync(program, args, sync && process.env.TEST_SYNC_LIMIT ? { ...options, timeout: Number(process.env.TEST_SYNC_LIMIT) } : options);
};
`;
test('a hub sync that runs out of time is told as out of time, and the next start runs it again and closes it', () => {
  const fixture = createRepoAutoUpdateFixture();
  const hub = path.join(fixture.root, 'hub', 'current');
  const preload = path.join(fixture.root, 'short-sync-limit.cjs');
  writeFile(preload, SHORT_SYNC_LIMIT);
  writeFile(path.join(fixture.upstream, 'repo', 'scripts', 'validate-toolkit.cjs'), HANGING_CHECK);
  commitAll(fixture.upstream, 'update');
  git(fixture.upstream, ['push', 'origin', 'main']);
  const setup = run(['--hub', hub, '--repo-path', fixture.repo, '--repo-remote', fixture.origin, '--enable-auto-sync', '--write'], { env: isolatedHomeEnv(fixture.root, { PATH: process.env.PATH }) });
  assert.equal(setup.status, 0, setup.stderr);
  const start = (extra = {}) => {
    const result = spawnSync(process.execPath, ['--require', preload, script, '--hub', hub, '--hook', '--sync-enabled', '--write'], { cwd: repoRoot, encoding: 'utf8', timeout: 300000,
      env: { ...process.env, TEST_SYNC_LIMIT: '', TEST_CHECK_LIMIT: '', ...isolatedHomeEnv(fixture.root, { PATH: process.env.PATH }), ...extra } });
    assert.equal(result.error, undefined);
    return { ...result, state: readJson(path.join(hub, 'state.json')) };
  };
  const late = start({ TEST_SYNC_LIMIT: '5' });
  assert.equal(late.state.last_repo_update_status, 'sync-out-of-time', late.stdout + late.stderr);
  assert.equal(late.state.last_repo_update_error, 'delegated repo sync ran out of time after 120 seconds (ETIMEDOUT)');
  const report = fs.readFileSync(late.state.last_update_report_path, 'utf8');
  assert.match(report, /^What happened: Toolkit's own folder is up to date, but the last step of its update ran out of time/m);
  assert.match(report, /^What to do: Nothing now\. Toolkit tries again at the next start\.$/m);
  assert.doesNotMatch(report, /did not finish|paste this line/);
  assert.match(late.stdout, /^Toolkit: no action needed yet \(this session start\): .*ran out of time/m);
  assert.doesNotMatch(late.stdout + late.stderr, /Tell the owner/);

  const retry = start();
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(retry.state.last_repo_update_status, 'up-to-date', retry.stdout + retry.stderr);
  assert.equal(retry.state.open_action_report, null);
  assert.doesNotMatch(retry.stdout, /action needed/);
});

test('only a check with no exit code and no printed failure ran out of time', () => {
  // Real runs with a shortened limit. The first check finishes with exit code 1, but a process it left running keeps
  // its output open, so Node still reports ETIMEDOUT beside the code (PR 2216 G2 L1; read as out of time before).
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'toolkit-late-check-'));
  const load = (name) => loadWithCommands('toolkit-local-bridge.cjs', [name], (program, args, options) => spawnSync(program, args, { ...options, timeout: 15000 }), root)[name];
  writeFile(path.join(root, 'repo', 'scripts', 'validate-toolkit.cjs'), `'use strict';
require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { cwd: require('node:path').dirname(process.execPath), detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }).unref();
process.exitCode = 1;
`);
  let status = '';
  try { load('runRepoValidation')(root); } catch (error) { status = error.repoUpdateStatus; }
  assert.equal(status, 'validation-failed');

  const printedFailure = load('printedFailure');
  for (const stdout of ['ok 1 - a\nnot ok 2 - b\n', '    not ok 1 - nested\n', '\u2714 a (1ms)\n\u2716 b (1ms)\n']) assert.equal(printedFailure({ stdout, stderr: '' }), true, stdout);
  for (const stdout of ['', 'ok 1 - not ok is a word here\n', '\u2714 FAIL: is a word here (1ms)\n']) assert.equal(printedFailure({ stdout, stderr: 'a warning\n' }), false, stdout);
});
