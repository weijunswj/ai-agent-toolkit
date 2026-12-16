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
const { InstallChecks, REPO_ERRORS } = require('../scripts/toolkit-update-report-causes.cjs');
const {
  createRepoAutoUpdateFixture, isolatedHomeEnv, repoRoot, run, writeFile
} = require('./support/toolkit-local-bridge-fixture.cjs');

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

  start(app, context, { checksum = `${app}-files`, open = false } = {}) {
    this.#minute += 1;
    const result = maybeWriteUpdateReport({
      args: { hook: true, repoUpdateNow: false, openUpdateReport: open, suppressUpdateReport: false, syncSource: app },
      hubPath: 'unused', state: this.state, checksum,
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
    [CLAUDE, { repo: { status: 'up-to-date', branch: 'main', branchSwitchedFrom: 'feature' } }, 'Toolkit put its own folder back on the version it follows.'],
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

test('cleanup keeps the report of every open problem', () => {
  const computer = new Computer();
  const claude = computer.start(CLAUDE, checked(failingCheck('depth'))).reportPath;
  const codex = computer.start(CODEX, codexCopy('refresh-failed')).reportPath;
  const { openReportPaths } = require('../scripts/toolkit-local-bridge.cjs');
  assert.deepEqual(openReportPaths(computer.state).sort(), [claude, codex].sort());
  cleanupUpdateReports({ retentionDays: 1, nowMs: Date.now() + 30 * 24 * 60 * 60 * 1000, keepPaths: openReportPaths(computer.state) });
  assert.ok(fs.existsSync(claude) && fs.existsSync(codex));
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
