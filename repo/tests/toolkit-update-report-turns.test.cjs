'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; a report open gets an inert stand-in, so no window opens

// Update reports open only when there is something new, and say what is true, through real session starts of
// both apps on one computer. Only Windows opens a window, so these tests read the record and the reports: a
// problem that was closed or shown again in between would start again at one session, with a new report.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { env, git, installToolkit, readJson, recordCheckout, staleManagedCheckout, tmpRoot, validations } = require('./support/toolkit-auto-update-fixture.cjs');

const CLAUDE = 'claude-plugin';
const CODEX = 'codex-plugin';

// One computer with a managed checkout behind its origin by one commit, and session starts of either app.
// `met` is how many starts in a row met the one open problem whose key begins with `step`.
function computer(t, state = {}) {
  const root = tmpRoot(t);
  const checkout = staleManagedCheckout(root);
  const { managed, origin } = checkout;
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin, state);
  const bridge = path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs');
  const log = path.join(root, 'validations.log');
  const start = (app, extra = {}) => {
    const running = app === CLAUDE ? { CLAUDE_PLUGIN_ROOT: managed, CLAUDE_PROJECT_DIR: root } : { PLUGIN_ROOT: managed };
    const result = spawnSync(process.execPath, [bridge, '--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', app],
      { cwd: root, encoding: 'utf8', timeout: 300000, env: env(root, { TOOLKIT_TEST_VALIDATION_LOG: log, ...running, ...extra }) });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const record = () => readJson(path.join(hub, 'state.json')).open_action_report || {};
  const problem = (step) => {
    const found = Object.keys(record()).filter((key) => key.startsWith(step));
    assert.ok(found.length < 2, found.join(', '));
    return record()[found[0]];
  };
  const nothing = path.join(root, 'nothing');
  fs.mkdirSync(nothing);
  return { ...checkout, root, start, problem, met: (step) => problem(step)?.sessions || 0,
    noGit: { PATH: nothing, Path: nothing }, checks: () => validations(log) };
}
const NO_NETWORK = { GIT_ALLOW_PROTOCOL: 'https' }; // the origin is a folder, so this fetch fails as it does offline

test('an update failure only one app has opens once while both apps take turns, and either app closes a folder problem', (t) => {
  const { root, start, met, problem, managed, noGit } = computer(t);
  const remoteCheck = path.join(root, '.ai-agent-toolkit', 'remote-check.json');
  for (const [app, other, failure, step] of [[CODEX, CLAUDE, NO_NETWORK, 'update:fetch-failed'], [CLAUDE, CODEX, noGit, 'update:repo-other']]) {
    assert.match(start(app, failure), /action needed \(this session start\)/);
    const { path: report } = problem(step);
    start(other);
    assert.match(start(app, failure), /action needed \(2 session starts in a row/, `${step} in ${app}`);
    assert.equal(problem(step).path, report, 'the same report');
    start(app);
    assert.equal(met(step), 0, 'the app that had it closes it');
    fs.rmSync(remoteCheck, { force: true }); // as ten minutes later: the next start asks the remote again
  }
  const changed = path.join(managed, 'CHANGED.txt');
  const folderProblem = () => {
    fs.writeFileSync(changed, 'x\n');
    start(CODEX);
    assert.equal(met('update:dirty'), 1);
  };
  folderProblem();
  fs.rmSync(changed);
  start(CLAUDE);
  assert.equal(met('update:dirty'), 0, 'the other app closes a problem of the folder');
  folderProblem();
  start(CLAUDE);
  assert.equal(met('update:dirty'), 2, 'one problem for both apps');
  fs.rmSync(changed);
  start(CODEX);
  assert.equal(met('update:dirty'), 0);
});

test('every failed fetch is one problem, whose report gives git\'s own reason, and a changed reason writes a new one', (t) => {
  const { start, met, problem, origin } = computer(t);
  start(CODEX, NO_NETWORK);
  const first = problem('update:fetch-failed').path;
  assert.match(fs.readFileSync(first, 'utf8'), /- Git said: `fatal: transport 'file' not allowed`/);
  start(CODEX, NO_NETWORK);
  assert.equal(problem('update:fetch-failed').path, first, 'the same reason writes nothing new');
  fs.renameSync(origin, `${origin}-away`);
  assert.match(start(CODEX), /action needed \(3 session starts in a row/, 'still the one problem, so it does not open again');
  const second = problem('update:fetch-failed').path;
  assert.notEqual(second, first);
  assert.match(fs.readFileSync(second, 'utf8'), /- Git said: `fatal: .*does not appear to be a git repository/);
  fs.renameSync(`${origin}-away`, origin);
  start(CODEX);
  assert.equal(met('update:fetch-failed'), 0);
});

test('with update reports turned off, an update that finished closes its problem and the next start skips the update', (t) => {
  const { start, met, checks, upstream, managed } = computer(t, { update_report_enabled: false,
    open_action_report: { 'update:fetch-failed': { facts: 'x', path: 'C:\\old.md', since: '2026-01-01T00:00:00.000Z', sessions: 4, apps: [CLAUDE], passed: [] } } });
  start(CLAUDE);
  assert.equal(git(managed, ['rev-parse', 'HEAD']), upstream);
  assert.equal(met('update:'), 0);
  const ran = checks();
  assert.equal(start(CLAUDE).trim(), '');
  assert.equal(checks(), ran, 'red before: the whole update again at every start');
});
