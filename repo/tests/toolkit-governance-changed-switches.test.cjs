'use strict';

// Changed switches apply by themselves (INT-TK421-1505, #1546 row 10): in a governed repository whose
// switches are on, a release that changes what an entry does or which values it takes, under the same
// id, asks the owner nothing new and opens no programme file update. Releases grew these entries with
// keys an older programme file lacks (task_prs.merge_train, dependency_updates.github_actions and
// dependency_updates.hold), and a missing key reads as its default. The computer side (setup rows) is
// toolkit-local-bridge-setup-rows.test.cjs. Main passes: a guard of the contract, red on a mutant
// that writes a changed entry's new key into the programme file or raises min_toolkit for a release
// that flags nothing.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { RUNNING, NEEDED, fixture, run } = require('./support/governance-summary-fixture.cjs');

const scripts = path.join(__dirname, '..', 'scripts');
const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
const registry = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contracts', 'toolkit-switches.json'), 'utf8'));

// A later release than this one, with no newer release older copies must update to.
const later = version => version.replace(/^(\d+)\.(\d+)\.(\d+)$/, (whole, major, minor) => `${major}.${Number(minor) + 1}.0`);

test('a switch already on asks nothing and opens no update when a release changes its entry under the same id', async t => {
  // The entries the fixture's keys belong to, as the registry names them, so the test follows the ids.
  const owners = Object.fromEntries(['binding:task_prs.auto_merge', 'binding:task_prs.merge_train', 'binding:dependency_updates.auto_merge', 'binding:dependency_updates.hold']
    .map(key => [key, registry.switches.find(entry => entry.keys.includes(key))?.id]));
  assert.equal(owners['binding:task_prs.merge_train'], owners['binding:task_prs.auto_merge'], 'merge trains joined the auto-merge entry');
  assert.ok(Object.values(owners).every(Boolean), JSON.stringify(owners));

  const ctx = fixture(t, { quiet: true, minToolkit: NEEDED, taskPrs: { auto_merge: 'after-gates' }, dependencyUpdates: { auto_merge: 'patch-minor' } });
  const { code, out } = await run(ctx, ['setup']);
  assert.equal(code, 0, out);
  // This run reads no GitHub settings, so the rows that need them say so; no step is the owner's.
  assert.equal(out.split('\n')[0], '**Governance: on, but not every part could be read just now.**', out);
  assert.doesNotMatch(out, /Question:|\*\*Programme file:\*\*/, 'nothing is asked and no programme file step is offered');
  assert.ok(out.includes('| Auto-merge | PRs, merge trains, dependabot | NOT READ - chosen ON; '), out);

  const binding = JSON.parse(fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8'));
  for (const running of [RUNNING, later(RUNNING)]) {
    assert.equal(summary.programmeUpdate({ binding, running, branchChecks: ['validate'], ownChecks: [] }), null, `${running}: no update for a release that flags nothing`);
  }
});
