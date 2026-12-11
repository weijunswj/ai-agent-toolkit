'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Setup rows after a Toolkit move, on the computer's own hook path (#1546 rows 10 and 14): a release
// that changes a row this computer's setup showed brings no new question, and a computer whose setup
// ran before Toolkit recorded the rows it showed is told once that settings may have been added. Kept
// apart from toolkit-local-bridge-auto-update.test.cjs, which is near its per-file time limit. Every
// case uses a temporary home, hub and git remote.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { UNRECORDED_SETTINGS } = require('../scripts/toolkit-update-notice.cjs');
const {
  repoRoot, script, NOTICE, tmpRoot, writeJson, readJson, git, installToolkit, staleManagedCheckout, recordCheckout, hook,
} = require('./support/toolkit-auto-update-fixture.cjs');

// The setup rows each app's setup asks, as the registry lists them.
const REGISTRY = JSON.parse(fs.readFileSync(path.join(repoRoot, 'repo', 'contracts', 'toolkit-switches.json'), 'utf8'));
const SETUP_ROWS = Object.fromEntries(Object.keys(REGISTRY.setup_app_names).map((app) => [app, [...new Set(REGISTRY.switches
  .filter((entry) => typeof entry.asked?.setup_bank === 'string' && entry.setup_apps.includes(app)).map((entry) => entry.asked.setup_bank))].sort()]));
const unsetLine = (name) => new RegExp(`^1 new ${name} Toolkit setting has no value yet: tell the user once to say refresh toolkit in ${name}\\.$`, 'm');

// Row 14 (#1546): a computer whose setup ran before Toolkit recorded the rows it showed has no rows to
// count against, so a move says once that settings may have been added and setup toolkit shows them.
// It is said on that one move only, read from files with no git or network call of the bridge's own,
// and any app's setup run that records its rows ends it. Red on the parent: nothing was said.
test('a move on a computer with no setup rows recorded says once that settings may have been added, until a setup records rows', (t) => {
  const root = tmpRoot(t);
  const { origin, seed, managed } = staleManagedCheckout(root);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin);
  const run = () => hook(root, hub, managed, { bridge: path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs') });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, NOTICE);
  assert.equal(first.stdout.split(UNRECORDED_SETTINGS).length - 1, 1, 'said once, on the move that found nothing recorded');
  assert.match(UNRECORDED_SETTINGS, /say setup toolkit/);
  assert.equal(readJson(path.join(hub, 'state.json')).setup_rows_unrecorded, 'said', 'marked said once the notice printed it');
  // A later move with still nothing recorded says nothing more.
  fs.writeFileSync(path.join(seed, 'NEWS.txt'), 'two\n');
  git(seed, ['commit', '-am', 'two']);
  git(seed, ['push', 'origin', 'main']);
  const second = run();
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, NOTICE, 'the second start moved the checkout too');
  assert.doesNotMatch(second.stdout, /may have been added since/, 'said once only');
  // A setup run that records its app's rows ends it.
  const setup = spawnSync(process.execPath, [script, '--hub', hub, '--setup-rows-seen', 'claude-code', '--write'], { cwd: root, encoding: 'utf8', timeout: 120000, env: { ...process.env, HOME: root, USERPROFILE: root } });
  assert.equal(setup.status, 0, setup.stderr);
  const state = readJson(path.join(hub, 'state.json'));
  assert.equal(state.setup_rows_unrecorded, '');
  assert.ok(state.setup_rows_seen['claude-code'].length > 0);
});

// PR 2036 G2 L1: a move whose hand-over to the moved checkout's bridge fails prints no notice, so the
// line is still owed: the next move that prints a notice says it, once. Red on fd8fc60: the failed move
// had already marked it said, so no later move ever said it.
test('a move that fails its hand-over prints no line and keeps it owed for the next notice', (t) => {
  const root = tmpRoot(t);
  const { origin, seed, managed } = staleManagedCheckout(root);
  const seedBridge = path.join(seed, 'repo', 'scripts', 'toolkit-local-bridge.cjs');
  const good = fs.readFileSync(seedBridge);
  fs.writeFileSync(seedBridge, "'use strict';\nprocess.exit(3);\n");
  git(seed, ['commit', '-am', 'a release whose bridge fails when run']);
  git(seed, ['push', 'origin', 'main']);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin);
  const said = (out) => out.split(UNRECORDED_SETTINGS).length - 1;
  const first = hook(root, hub, managed, { bridge: script });
  assert.equal(readJson(path.join(hub, 'state.json')).last_repo_update_status, 'sync-delegation-failed', first.stdout + first.stderr);
  assert.equal(said(first.stdout), 0, 'no notice, so no line');
  assert.equal(readJson(path.join(hub, 'state.json')).setup_rows_unrecorded, 'owed', 'still owed');
  fs.writeFileSync(seedBridge, good);
  git(seed, ['commit', '-am', 'a fixed release']);
  git(seed, ['push', 'origin', 'main']);
  const second = hook(root, hub, managed, { bridge: script });
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, NOTICE);
  assert.equal(said(second.stdout), 1, 'the next notice says the owed line');
  assert.equal(readJson(path.join(hub, 'state.json')).setup_rows_unrecorded, 'said');
  fs.writeFileSync(path.join(seed, 'NEWS.txt'), 'three\n');
  git(seed, ['commit', '-am', 'three']);
  git(seed, ['push', 'origin', 'main']);
  const third = hook(root, hub, managed, { bridge: script });
  assert.match(third.stdout, NOTICE);
  assert.equal(said(third.stdout), 0, 'said once only');
});

// Row 10 (#1546, INT-TK421-1505): a release that changes a setup row's entry (its words, default or
// values, same id) brings no new question to a computer whose setup showed that row; only a row id the
// last setup did not show counts. Main passes: a guard of the contract, red on a mutant that counts an
// entry whose content changed.
test('a release that changes a setup row this computer was shown counts nothing; only a new row id counts', (t) => {
  const root = tmpRoot(t);
  const { origin, seed, managed } = staleManagedCheckout(root);
  installToolkit(root, managed);
  const registryFile = path.join(seed, 'repo', 'contracts', 'toolkit-switches.json');
  const registry = readJson(registryFile);
  const changed = registry.switches.find((item) => item.asked?.setup_bank === 'update-reports');
  Object.assign(changed, { what: 'Update reports after each Toolkit move, now with a new format', default: 'a changed default', values: { 'bank:update-reports': ['on', 'off', 'summary-only'] } });
  registry.switches.push({ ...changed, id: 'a-new-setting', keys: ['bank:a-new-setting'], asked: { setup_bank: 'a-new-setting' }, setup_apps: ['claude-code'] });
  writeJson(registryFile, registry);
  git(seed, ['commit', '-am', 'a release that changes one setup row and adds one']);
  git(seed, ['push', 'origin', 'main']);
  const hub = recordCheckout(root, managed, origin, { setup_rows_seen: { codex: SETUP_ROWS.codex, 'claude-code': SETUP_ROWS['claude-code'] } });
  const result = hook(root, hub, managed, { bridge: path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs') });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, NOTICE);
  assert.deepEqual(readJson(path.join(hub, 'state.json')).setup_rows_unset, { 'claude-code': 1 }, 'the changed row is not counted; the new id is, for its app only');
  assert.match(result.stdout, unsetLine('Claude Code'));
  assert.doesNotMatch(result.stdout, /may have been added since/);
});
