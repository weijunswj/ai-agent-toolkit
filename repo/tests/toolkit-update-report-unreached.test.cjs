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
const test = require('node:test');
const { acquireLock, releaseLock } = require('../scripts/toolkit-local-bridge.cjs');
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
  const start = () => {
    const result = run(['--hub', hub, '--hook', '--sync-enabled', '--write', ...flags, '--sync-source', app], { env });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  return { hub, start, record, met: (key) => record()[key]?.sessions || 0 };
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

function codexCopyThatCannotRefresh() {
  const fixture = createRepoAutoUpdateFixture();
  writeFile(path.join(fixture.repo, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'), "console.error('EPERM: the copy is in use'); process.exit(1);\n");
  commitAll(fixture.repo, 'a setup helper that fails');
  git(fixture.repo, ['push', 'origin', 'main']);
  const stale = path.join(fixture.root, 'codex-cache', 'ai-agent-toolkit');
  writeFile(path.join(stale, 'skills', 'alpha', 'SKILL.md'), 'old\n');
  return { fixture, ...computer(fixture.root, fixture.repo, { origin: fixture.origin, app: CODEX, settings: ['--enable-codex-plugin-auto-refresh'], extra: { PLUGIN_ROOT: stale } }) };
}
const REFRESH_FAILED = 'codex-plugin:copy:copy-refresh-failed';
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
function codexChecks() {
  const root = tmpRoot();
  const source = createMinimalToolkitSource(root, { alpha: 'alpha v1\n' });
  writeFile(path.join(source, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'), '{"version":"1.0.0"}\n');
  writeFile(path.join(source, 'repo', 'contracts', 'third-party', 'n8n-io-skills', 'skills', 'n8n-one-official', 'SKILL.md'), 'n8n v1\n');
  commitAll(source, 'checkout files');
  return { root, source, ...computer(root, source, { app: CODEX, flags: ['--skip-repo-auto-update'] }) };
}

test('Antigravity skills that cannot be refreshed stay one problem through a start that found the refresh busy', () => {
  const { AntigravityGlobalSkills } = require('../scripts/toolkit-antigravity-project-skills.cjs');
  const { root, source, start, met } = codexChecks();
  fs.mkdirSync(path.join(root, '.gemini'));
  new AntigravityGlobalSkills({ toolkitRoot: source, homeDir: root }).install();
  // The refresh cannot write its stamp while a folder is in the way.
  const folder = path.join(root, '.ai-agent-toolkit', 'antigravity-refresh');
  const stamp = path.join(folder, 'source.json');
  writeFile(path.join(stamp, 'in-the-way.txt'), 'x\n');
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

test('Codex rules Toolkit had to leave alone stay one problem through a start whose rules refresh stopped', () => {
  const { root, start, met } = codexChecks();
  const rules = path.join(root, '.codex', 'AGENTS.md');
  start();
  const good = fs.readFileSync(rules, 'utf8');
  const end = good.lastIndexOf('<!-- AI-AGENT-TOOLKIT:');
  assert.ok(end > 0);
  const damaged = good.slice(0, end);
  const KEY = 'codex-plugin:check:global-rules';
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
