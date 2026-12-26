'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; a report open gets an inert stand-in, so no window opens

// A start that stopped early, or whose check was busy or threw, never closes a problem it did not reach,
// so an unsolved problem does not open its report again. Each test runs the real bridge process.
//
// A report opens when its problem is new in the stored record. Only Windows opens a window, so these
// tests read the record: a problem closed in between would start again at one session.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { GLOBAL_RULES_LINE_LIMIT, UPDATE_LINE_LIMIT, acquireLock, releaseLock, updateReportDir } = require('../scripts/toolkit-local-bridge.cjs');
const {
  commitAll, createMinimalToolkitSource, createRepoAutoUpdateFixture, git, isolatedHomeEnv, readJson, run, tmpRoot, writeFile
} = require('./support/toolkit-local-bridge-fixture.cjs');

const CODEX = 'codex-plugin';

// One computer: its hub, and session starts of one app. `met` is how many starts in a row met a problem.
function computer(root, repo, { origin = '', app = 'repo', settings = [], flags = [], extra = {} } = {}) {
  const hub = path.join(root, 'hub', 'current');
  const env = isolatedHomeEnv(root, { PATH: process.env.PATH, CODEX_HOME: path.join(root, '.codex'), ...extra });
  const setup = run(['--hub', hub, '--repo-path', repo, ...(origin ? ['--repo-remote', origin] : []), '--enable-auto-sync', ...settings, '--write'], { env });
  assert.equal(setup.status, 0, setup.stderr);
  const record = () => readJson(path.join(hub, 'state.json')).open_action_report || {};
  const start = (changed = {}) => {
    const result = run(['--hub', hub, '--hook', '--sync-enabled', '--write', ...flags, '--sync-source', app], { env: { ...env, ...changed } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  return { hub, env, start, record, met: (key) => record()[key]?.sessions || 0 };
}

function offline(origin, during) {
  fs.renameSync(origin, `${origin}-away`);
  try { return during(); } finally { fs.renameSync(`${origin}-away`, origin); }
}

test('a folder that does not match the published version stays one problem through an offline and a changed-files start', () => {
  const fixture = createRepoAutoUpdateFixture();
  writeFile(path.join(fixture.repo, 'LOCAL.txt'), 'local commit\n');
  commitAll(fixture.repo, 'a local commit');
  writeFile(path.join(fixture.upstream, 'VERSION.txt'), 'next\n');
  commitAll(fixture.upstream, 'next release');
  git(fixture.upstream, ['push', 'origin', 'main']);
  const { hub, start, record, met } = computer(fixture.root, fixture.repo, { origin: fixture.origin });
  start();
  assert.equal(met('update:diverged'), 1);
  const [own, published] = [fixture.repo, fixture.upstream].map((folder) => git(folder, ['rev-parse', 'HEAD']));
  const report = fs.readFileSync(record()['update:diverged'].path, 'utf8');
  assert.ok(report.includes(`- Toolkit's own folder is on commit: \`${own}\`; this start did not move it to a newer one`), report);
  assert.ok(report.includes(`- Published commit, not applied: \`${published}\``), report);
  assert.doesNotMatch(report, /updated to commit/);
  assert.match(offline(fixture.origin, start), /could not check for updates/);
  start();
  assert.equal(met('update:diverged'), 2, 'the offline start never compared the versions');
  assert.equal(met('update:fetch-failed'), 0, 'the later step proves the fetch worked');
  writeFile(path.join(fixture.repo, 'DIRTY.txt'), 'dirty\n');
  assert.match(start(), /files in its own folder were changed/);
  fs.rmSync(path.join(fixture.repo, 'DIRTY.txt'));
  start();
  assert.equal(met('update:diverged'), 3);
  const stillOpen = record();
  // Solved for real: the update goes all the way through, and the same problem is new when it returns.
  git(fixture.repo, ['reset', '--hard', 'HEAD~1']);
  start();
  assert.equal(met('update:diverged'), 0);

  // An update that finished but could not write its last report leaves the problem on record. The next
  // start has nothing to fetch, and still looks instead of leaving it open.
  const stateFile = path.join(hub, 'state.json');
  fs.writeFileSync(stateFile, `${JSON.stringify({ ...readJson(stateFile), open_action_report: stillOpen }, null, 2)}\n`);
  start();
  assert.equal(met('update:diverged'), 0);
});

// One session start whose record cannot be saved, in the way `mode` names (toolkit-bridge-hooks-driver.cjs).
function driven(mode, { hub, env, flags = [], app = 'repo', hook = ['--hook', '--sync-enabled'] }) {
  const [driver, bridge] = [['support', 'toolkit-bridge-hooks-driver.cjs'], ['..', 'scripts', 'toolkit-local-bridge.cjs']].map((parts) => path.join(__dirname, ...parts));
  return spawnSync(process.execPath, [driver, bridge, mode, '--hub', hub, ...hook, '--write', ...flags, '--sync-source', app],
    { env: { ...process.env, ...env }, encoding: 'utf8' });
}

test('the session line names the problem when its report cannot be written or its record cannot be saved', () => {
  const fixture = createRepoAutoUpdateFixture();
  const { hub, env, start, met } = computer(fixture.root, fixture.repo, { origin: fixture.origin });
  writeFile(path.join(fixture.repo, 'DIRTY.txt'), 'dirty\n');
  const PROBLEM = /action needed \(this session start\): Toolkit did not update, because files in its own folder were changed/;
  // A file where the report folder should be.
  const temp = path.join(fixture.root, 'full-temp');
  writeFile(path.join(temp, 'ai-agent-toolkit'), 'in the way\n');
  const unwritten = start({ TEMP: temp, TMP: temp, TMPDIR: temp });
  assert.match(unwritten, PROBLEM);
  assert.match(unwritten, /Its update report could not be written\. Tell the owner/);
  assert.match(unwritten, /hook skipped: /, 'and why');
  assert.equal(met('update:dirty'), 0, 'nobody was shown a report yet');
  for (const mode of ['open-problem-unsaved', 'open-problem-unsaved', 'nothing-saved', 'nothing-saved']) {
    const unsaved = driven(mode, { hub, env });
    assert.match(unsaved.stdout, PROBLEM, mode);
    assert.match(unsaved.stderr, /EPERM: the record is in use/, 'and why the record is not there');
    assert.equal(met('update:dirty'), 0);
  }
  assert.match(start(), PROBLEM);
  assert.equal(met('update:dirty'), 1);

  // The update's last step fails, and from then on nothing is saved.
  fs.rmSync(path.join(fixture.repo, 'DIRTY.txt'));
  writeFile(path.join(fixture.repo, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), "console.error('the sync broke'); process.exit(1);\n");
  commitAll(fixture.repo, 'a hub sync that fails');
  git(fixture.repo, ['push', 'origin', 'main']);
  const sync = driven('failed-sync-unsaved', { hub, env });
  assert.match(sync.stdout, /action needed \(this session start\): Toolkit's own folder is up to date, but the last step of its update did not finish/);
  assert.match(sync.stderr, /EPERM: the record is in use/);
  // A settings change by hand has no report, and still fails when it was not saved.
  const byHand = driven('nothing-saved', { hub, env, hook: [], flags: ['--enable-auto-sync'] });
  assert.notEqual(byHand.status, 0);
  assert.match(byHand.stderr, /EPERM: the record is in use/);
});

// #1546 row 219 (PR 2291 G2 L5). Red before: the report said this start did not move the folder, that no commit
// changed and that no check ran.
for (const [moves, onSide, newer] of [['updated it', false, true], ['switched its branch and updated it', true, true], ['switched its branch, with nothing newer', true, false]]) test(`a start that moved the folder and then cannot save its record says so in its report: it ${moves}`, () => {
  const fixture = createRepoAutoUpdateFixture();
  const { hub, env } = computer(fixture.root, fixture.repo, { origin: fixture.origin });
  const head = () => git(fixture.repo, ['rev-parse', 'HEAD']).trim();
  if (onSide) {
    git(fixture.repo, ['checkout', '-b', 'side']);
    git(fixture.repo, ['commit', '--allow-empty', '-m', 'on the branch']);
  }
  const before = head();
  if (newer) {
    writeFile(path.join(fixture.upstream, 'VERSION.txt'), 'next\n');
    commitAll(fixture.upstream, 'next release');
    git(fixture.upstream, ['push', 'origin', 'main']);
  }
  const { stdout } = driven('nothing-saved', { hub, env });
  const after = head();
  assert.notEqual(after, before, 'the start moved the folder');
  assert.match(stdout, /action needed \(this session start\): Toolkit's update did not finish\./);
  const name = /Update report: (\S+\.md) in/.exec(stdout)[1];
  const text = fs.readFileSync(path.join(updateReportDir(), name), 'utf8');
  assert.ok(text.includes(`this start moved it there from \`${before}\`, then stopped`), text);
  assert.equal(text.includes(`from \`side\` (commit \`${before}\`) to \`main\``), onSide, text);
  if (newer) assert.match(text, /VERSION\.txt/, 'the changed files');
  assert.match(text, /hook-light validation: `?passed/);
  assert.doesNotMatch(text, /did not move it|No repo commit change/);
});

// #1546 row 222. Red before: the error got a second line of its own, five lines long for git's words, which no
// check of Codex's start size counted.
test('a Codex start whose update stops while its rules are held prints two lines, each within its limit', () => {
  const fixture = createRepoAutoUpdateFixture();
  const { start, record } = computer(fixture.root, fixture.repo, { origin: fixture.origin, app: CODEX });
  writeFile(path.join(fixture.root, '.codex', 'AGENTS.md'), '<!-- AI-AGENT-TOOLKIT:repo/contracts/agent-rules/global-rules.md:BEGIN GLOBAL-RULES v2 toolkit=0.0.0 sha256=000000000000 -->\nrules\n');
  const lines = offline(fixture.origin, start).split('\n');
  assert.deepEqual([lines.length, lines[2]], [3, ''], lines.join('\n'));
  assert.match(lines[0], /^Toolkit global rules: Codex \(~\/\.codex\/AGENTS\.md\): held, the Toolkit markers are broken /);
  assert.match(lines[1], /^Toolkit: action needed \(this session start\): Toolkit could not check for updates\. .* Tell the owner before other work\.$/);
  assert.ok(Buffer.byteLength(lines[0], 'utf8') <= GLOBAL_RULES_LINE_LIMIT, lines[0]);
  assert.ok(Buffer.byteLength(lines[1], 'utf8') <= UPDATE_LINE_LIMIT, lines[1]);
  assert.match(fs.readFileSync(record()['update:fetch-failed'].path, 'utf8'), /Git said: `fatal: .* does not appear to be a git repository/, 'the error is in the report the line names');
});

function codexCopyThatCannotRefresh() {
  const fixture = createRepoAutoUpdateFixture();
  writeFile(path.join(fixture.repo, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'), "console.error('EPERM: the copy is in use'); process.exit(1);\n");
  commitAll(fixture.repo, 'a setup helper that fails');
  git(fixture.repo, ['push', 'origin', 'main']);
  const stale = path.join(fixture.root, 'codex-cache', 'ai-agent-toolkit');
  writeFile(path.join(stale, 'skills', 'alpha', 'SKILL.md'), 'old\n');
  return { fixture, ...computer(fixture.root, fixture.repo, { origin: fixture.origin, app: CODEX, settings: ['--enable-codex-plugin-auto-refresh'], extra: { PLUGIN_ROOT: stale } }) };
}
const REFRESH_FAILED = 'codex-plugin:copy:copy-refresh-failed:helper-failed';
const RETRIES = 'codex-plugin:copy:copy-stale-retry';

test('a Codex copy that cannot be refreshed stays one problem through offline and busy starts', () => {
  const { fixture, hub, start, met } = codexCopyThatCannotRefresh();
  assert.match(start(), /could not update its copy in Codex/);
  offline(fixture.origin, start);
  start();
  assert.equal(met(REFRESH_FAILED), 3, 'a start that only compared the copy meets the failure that is still there');

  // A new release, while another session start is still reading Toolkit's files for the whole wait.
  git(fixture.upstream, ['pull', 'origin', 'main']);
  writeFile(path.join(fixture.upstream, 'VERSION.txt'), 'next\n');
  commitAll(fixture.upstream, 'next release');
  git(fixture.upstream, ['push', 'origin', 'main']);
  const reader = path.join(path.dirname(hub), 'update.readers', `${process.pid}-test`);
  writeFile(reader, `${JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() })}\n`);
  const busy = start();
  fs.rmSync(reader);
  assert.match(busy, /could not update its copy in Codex\. Say "setup toolkit" in Codex/, 'never "nothing now" while a person has to act');
  assert.equal(met(RETRIES), 0, 'no milder second problem beside it');
  start();
  assert.equal(met(REFRESH_FAILED), 5);
});

// Codex starts that do no repository update: only the checks under test run.
function codexChecks({ settings = [] } = {}) {
  const root = tmpRoot();
  const source = createMinimalToolkitSource(root, { alpha: 'alpha v1\n' });
  writeFile(path.join(source, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'), '{"version":"1.0.0"}\n');
  writeFile(path.join(source, 'repo', 'contracts', 'third-party', 'n8n-io-skills', 'skills', 'n8n-one-official', 'SKILL.md'), 'n8n v1\n');
  commitAll(source, 'checkout files');
  return { root, source, ...computer(root, source, { app: CODEX, settings, flags: ['--skip-repo-auto-update'] }) };
}

// A problem of Codex's own checks: Antigravity copies whose refresh cannot write its stamp.
function antigravityThatCannotRefresh() {
  const { AntigravityGlobalSkills } = require('../scripts/toolkit-antigravity-project-skills.cjs');
  const codex = codexChecks();
  fs.mkdirSync(path.join(codex.root, '.gemini'));
  new AntigravityGlobalSkills({ toolkitRoot: codex.source, homeDir: codex.root }).install();
  const control = path.join(codex.root, '.ai-agent-toolkit');
  const folder = path.join(control, 'antigravity-refresh');
  const stamp = path.join(folder, 'source.json');
  writeFile(path.join(stamp, 'in-the-way.txt'), 'x\n');
  return { ...codex, folder, stamp, copies: path.join(control, 'antigravity-toolkit-skills.json') };
}

test('a problem of the app\'s own checks is named when no save works at all, and one with nothing wrong only says why it stopped', () => {
  const { hub, env, met } = antigravityThatCannotRefresh();
  const flags = ['--skip-repo-auto-update'];
  const unsaved = driven('nothing-saved', { hub, env, flags, app: CODEX });
  assert.match(unsaved.stdout, /action needed \(this session start\): Toolkit could not refresh its skills in Antigravity/);
  assert.match(unsaved.stderr, /EPERM: the record is in use/);
  assert.equal(met('check:antigravity-skills'), 0);
  const fine = driven('nothing-saved', { hub, env, flags }); // a start by hand has none of the app's own checks
  assert.doesNotMatch(fine.stdout, /action needed|sync complete/);
  assert.match(fine.stderr, /EPERM: the record is in use/, 'a record that was not saved is never silent');
});

test('Antigravity skills that cannot be refreshed stay one problem through a start that found the refresh busy', () => {
  const { folder, stamp, start, met } = antigravityThatCannotRefresh();
  const KEY = 'check:antigravity-skills';
  assert.match(start(), /could not refresh its skills in Antigravity/);
  assert.equal(met(KEY), 1);
  const lock = acquireLock(folder, { hook: true, syncSource: 'antigravity-refresh' });
  assert.equal(lock.acquired, true);
  try { start(); } finally { releaseLock(lock); }
  assert.equal(met(KEY), 1, 'the busy start found nothing out');
  start();
  assert.equal(met(KEY), 2);
  fs.rmSync(stamp, { recursive: true });
  start();
  assert.equal(met(KEY), 0, 'a refresh that worked closes it');
});

for (const [how, damage] of [
  ['cannot be read', (file) => { fs.rmSync(file); fs.mkdirSync(file); }],
  ['is damaged', (file) => { const bytes = fs.readFileSync(file); fs.writeFileSync(file, bytes.subarray(0, bytes.length >> 1)); }],
]) {
  test(`Antigravity skills that cannot be refreshed stay one problem through a start whose record of the copies ${how}`, () => {
    const { copies, stamp, start, met } = antigravityThatCannotRefresh();
    const KEY = 'check:antigravity-skills';
    start();
    const bytes = fs.readFileSync(copies);
    damage(copies);
    start();
    assert.equal(met(KEY), 1, 'the copies are unknown, not gone');
    fs.rmSync(copies, { recursive: true });
    fs.writeFileSync(copies, bytes);
    start();
    assert.equal(met(KEY), 2, 'no second window');
    fs.rmSync(copies);
    fs.rmSync(stamp, { recursive: true });
    start();
    assert.equal(met(KEY), 0, 'no record at all is an answer: Toolkit keeps no copies there');
  });
}

test('a damaged record of the copies is one problem, named at each start until the record reads again', () => {
  const { copies, stamp, start, met } = antigravityThatCannotRefresh();
  fs.rmSync(stamp, { recursive: true });
  const KEY = 'check:copy-records';
  start();
  assert.equal(met(KEY), 0);
  const bytes = fs.readFileSync(copies);
  fs.writeFileSync(copies, bytes.subarray(0, bytes.length >> 1));
  for (const starts of [1, 2, 3]) {
    assert.match(start(), /action needed \(.*\): Toolkit cannot read its record of the skills it copied\. Say "setup toolkit" in Codex/);
    assert.equal(met(KEY), starts);
  }
  fs.writeFileSync(copies, bytes);
  start();
  assert.equal(met(KEY), 0);
});

test('Codex rules Toolkit had to leave alone stay one problem through a start whose rules refresh stopped', () => {
  const { root, start, met } = codexChecks();
  const rules = path.join(root, '.codex', 'AGENTS.md');
  start();
  const good = fs.readFileSync(rules, 'utf8');
  const end = good.lastIndexOf('<!-- AI-AGENT-TOOLKIT:');
  assert.ok(end > 0);
  const damaged = good.slice(0, end);
  const KEY = 'codex-plugin:check:global-rules:codex-broken';
  writeFile(rules, damaged);
  start();
  assert.equal(met(KEY), 1);
  // A folder where the file should be: the refresh throws.
  fs.rmSync(rules);
  fs.mkdirSync(rules);
  assert.match(start(), /global rules could not be refreshed/);
  assert.equal(met(KEY), 1, 'the stopped refresh found nothing out');
  fs.rmdirSync(rules);
  writeFile(rules, damaged);
  start();
  assert.equal(met(KEY), 2);
  writeFile(rules, good);
  start();
  assert.equal(met(KEY), 0, 'rules that are fine again close it');
});

test('a Codex config problem stays one problem through a start that found no Python to read the config', () => {
  const { root, start, record } = codexChecks({ settings: ['--enable-codex-doc-limit'] });
  const config = path.join(root, '.codex', 'config.toml');
  const good = 'project_doc_max_bytes = 65536\n';
  const met = () => Object.entries(record()).find(([key]) => key.startsWith('codex-plugin:check:global-rules'))?.[1].sessions || 0;
  writeFile(config, good);
  start();
  assert.equal(met(), 0);
  writeFile(config, 'not = = toml\n');
  start();
  assert.equal(met(), 1);
  // Nothing on the path, so no Python: these starts update no repository and need no Git.
  const nothing = path.join(root, 'nothing');
  fs.mkdirSync(nothing);
  assert.doesNotMatch(start({ PATH: nothing, Path: nothing }), /rules for Codex need a look/);
  assert.equal(met(), 1, 'the config was not read, so nothing is known to be solved');
  start();
  assert.equal(met(), 2);
  writeFile(config, good);
  start();
  assert.equal(met(), 0, 'a config that reads well closes it');
});
