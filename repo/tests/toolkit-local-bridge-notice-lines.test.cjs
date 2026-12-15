'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The one-time setup lines of the update notice (#1546, PR 2036 review rows L4, L5 and L6): an app
// whose setup recorded no rows while the other app's did is told on its own, and a line is marked said
// under the lock, with the same-source downgrade check, before the notice prints it. Kept apart from
// toolkit-local-bridge-setup-rows.test.cjs for its per-file time budget. Every case uses a temporary
// home, hub and git remote.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { UNRECORDED_SETTINGS } = require('../scripts/toolkit-update-notice.cjs');
const { BRIDGE_VERSION } = require('../scripts/toolkit-local-bridge.cjs');
const {
  repoRoot, script, NOTICE, tmpRoot, readJson, git, env, installToolkit, staleManagedCheckout, recordCheckout, hook,
} = require('./support/toolkit-auto-update-fixture.cjs');

// The setup rows each app's setup asks, as the registry lists them.
const REGISTRY = JSON.parse(fs.readFileSync(path.join(repoRoot, 'repo', 'contracts', 'toolkit-switches.json'), 'utf8'));
const CLAUDE_ROWS = [...new Set(REGISTRY.switches.filter((entry) => typeof entry.asked?.setup_bank === 'string' && entry.setup_apps.includes('claude-code'))
  .map((entry) => entry.asked.setup_bank))].sort();

// A bridge's hook path run in a child process with test hooks (support/toolkit-bridge-hooks-driver.cjs),
// so a test can act as another session start in a window between two of the bridge's steps.
const driver = (root, hub, managed, mode) => spawnSync(process.execPath, [path.join(__dirname, 'support', 'toolkit-bridge-hooks-driver.cjs'),
  path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), mode, '--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', 'claude-plugin'], {
  cwd: root, encoding: 'utf8', timeout: 300000, env: env(root, { CLAUDE_PLUGIN_ROOT: managed, CLAUDE_PROJECT_DIR: root }),
});
const appLine = (name) => `Toolkit settings may have been added since ${name}'s last setup on this computer: tell the user once to say setup toolkit in ${name} to see them.`;

// PR 2036 G2d L5: the owed line is taken from owed to said under the lock before the notice prints, so
// when another session start's notice took it first, this one does not say it again. Red on the old
// order (owed read before the print, said marked after it), with this test's hook at the same point.
test('a move whose owed line another start took first does not say it again', (t) => {
  const root = tmpRoot(t);
  const { origin, managed } = staleManagedCheckout(root);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin);
  const result = driver(root, hub, managed, 'said-before-mark');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, NOTICE);
  assert.equal(result.stdout.split(UNRECORDED_SETTINGS).length - 1, 0, 'the other start said it');
  assert.equal(readJson(path.join(hub, 'state.json')).setup_rows_unrecorded, 'said');
});

// PR 2036 G2d L6: marking the line said is a hub write like any other, so it runs the same-source
// downgrade check: a newer bridge of the same source that recorded its version first keeps it, and the
// line stays owed for that bridge's next notice. Red on the parent: the older version was stamped back
// and the line marked said.
test('a newer same-source start recorded before the mark keeps its version, and the line stays owed', (t) => {
  const root = tmpRoot(t);
  const { origin, managed } = staleManagedCheckout(root);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin, { update_report_enabled: false });
  const result = driver(root, hub, managed, 'newer-same-source-after-report');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, NOTICE);
  const state = readJson(path.join(hub, 'state.json'));
  assert.equal(state.bridge_versions_by_source['claude-plugin'], '99.0.0', 'the newer version stays recorded');
  assert.equal(state.setup_rows_unrecorded, 'owed', 'still owed');
  assert.equal(result.stdout.split(UNRECORDED_SETTINGS).length - 1, 0, 'not said, since it was not marked');
});

// PR 2036 G2 L4: once one app's setup recorded its rows, an app whose plugin ran here but whose setup
// recorded none is told once on its own, and its setup run recording its rows ends it. Red on the
// parent: that app was never counted or told.
test('an app whose setup recorded no rows, while the other app\'s did, is told once on its own', (t) => {
  const root = tmpRoot(t);
  const { origin, seed, managed } = staleManagedCheckout(root);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin, {
    setup_rows_seen: { 'claude-code': CLAUDE_ROWS },
    bridge_versions_by_source: { 'claude-plugin': BRIDGE_VERSION, 'codex-plugin': BRIDGE_VERSION },
  });
  const run = () => hook(root, hub, managed, { bridge: path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs') });
  const said = (out, name) => out.split(appLine(name)).length - 1;
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, NOTICE);
  assert.equal(said(first.stdout, 'Codex'), 1, 'Codex is told once');
  assert.equal(said(first.stdout, 'Claude Code'), 0, 'Claude Code recorded its rows');
  assert.equal(first.stdout.split(UNRECORDED_SETTINGS).length - 1, 0, 'not the line for a computer with nothing recorded');
  assert.deepEqual(readJson(path.join(hub, 'state.json')).setup_rows_unrecorded_apps, { codex: 'said' });
  fs.writeFileSync(path.join(seed, 'NEWS.txt'), 'two\n');
  git(seed, ['commit', '-am', 'two']);
  git(seed, ['push', 'origin', 'main']);
  const second = run();
  assert.match(second.stdout, NOTICE, 'the second start moved the checkout too');
  assert.equal(said(second.stdout, 'Codex'), 0, 'said once only');
  const setup = spawnSync(process.execPath, [script, '--hub', hub, '--setup-rows-seen', 'codex', '--write'], { cwd: root, encoding: 'utf8', timeout: 120000, env: { ...process.env, HOME: root, USERPROFILE: root } });
  assert.equal(setup.status, 0, setup.stderr);
  const state = readJson(path.join(hub, 'state.json'));
  assert.deepEqual(state.setup_rows_unrecorded_apps, {}, 'Codex setup recording its rows ends it');
  assert.ok(state.setup_rows_seen.codex.length > 0);
});

// Red on the bridge's git runner with git's default 1 MiB output limit: `git show` of a CHANGELOG over
// 1 MiB failed, so the notice left out what changed once main's CHANGELOG passed the limit.
test('the notice names what changed from a CHANGELOG over 1 MiB', (t) => {
  const root = tmpRoot(t);
  const { origin, seed, managed } = staleManagedCheckout(root);
  // The checkout moves from an older release up to the running bridge's, whose CHANGELOG is the long one.
  const versionFile = path.join(seed, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json');
  const version = readJson(versionFile);
  fs.writeFileSync(versionFile, `${JSON.stringify({ ...version, version: '1.0.0' }, null, 2)}\n`);
  git(seed, ['commit', '-am', 'an older release']);
  git(seed, ['push', 'origin', 'main']);
  git(managed, ['pull', '-q', '--ff-only']);
  fs.writeFileSync(versionFile, `${JSON.stringify(version, null, 2)}\n`);
  const older = Array.from({ length: 12000 }, (_, at) => `- **Older note ${at}:** ${'kept as it was in that release. '.repeat(3)}`).join('\n');
  const changelog = path.join(seed, 'repo', 'docs', 'CHANGELOG.md');
  fs.mkdirSync(path.dirname(changelog), { recursive: true });
  fs.writeFileSync(changelog, `# Toolkit Changelog\n\n## ${BRIDGE_VERSION}\n\n### Fixed\n\n- **A change past the limit:** its notes.\n\n## 1.0.0\n\n${older}\n`);
  assert.ok(fs.statSync(changelog).size > 1.25 * 1024 * 1024, 'the CHANGELOG is over 1.25 MiB');
  git(seed, ['add', '.']);
  git(seed, ['commit', '-m', 'a release with a long CHANGELOG']);
  git(seed, ['push', 'origin', 'main']);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin);
  const result = hook(root, hub, managed);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, NOTICE);
  assert.ok(result.stdout.includes('What changed (repo/docs/CHANGELOG.md):\n- A change past the limit\n'), result.stdout);
});
