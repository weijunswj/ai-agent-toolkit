'use strict';

// The programme file update (toolkit-governance-summary.cjs programmeUpdate and programmeUpdateText): which
// required checks and which min_toolkit an update to an enabled programme file holds, and the file layout
// it keeps. The setup summary, programme-update and the turn-end check all use it; their end-to-end tests
// are in toolkit-governance-summary.test.cjs and toolkit-owed-check-hook.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
const { QUIET, fixture, run } = require('./support/governance-summary-fixture.cjs');
const RUNNING = require(path.join(scripts, 'toolkit-version.cjs')).readToolkitVersion();
const SLUG = 'toolkit-test-fixture/card';

test('the update keeps the repository\'s own checks, moves min_toolkit up to the needed release (the running one with no flagged release) whenever it is behind, and keeps the file\'s own layout', () => {
  const binding = { schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled', required_checks: ['own-z', 'own-a'], min_toolkit: '3.137.0' };
  const update = summary.programmeUpdate({ binding, running: '3.202.0', branchChecks: ['own-a', 'branch'], ownChecks: ['plain-text'] });
  assert.deepEqual(update, { min_toolkit: { from: '3.137.0', to: '3.202.0' }, required_checks: ['own-z', 'own-a', 'branch', 'plain-text'], added: ['branch', 'plain-text'], branchUnread: false });
  assert.equal(summary.programmeUpdate({ binding: { ...binding, min_toolkit: '3.202.0', required_checks: ['branch', 'plain-text'] }, running: '3.202.0', branchChecks: ['branch'], ownChecks: ['plain-text'] }), null, 'in step: nothing offered');
  assert.deepEqual(summary.programmeUpdate({ binding: { ...binding, min_toolkit: '3.199.0' }, running: '3.202.0', branchChecks: null, ownChecks: [] })?.min_toolkit, { from: '3.199.0', to: '3.202.0' }, 'at the hold already but behind: moved up to this release');
  assert.equal(summary.programmeUpdate({ binding: { ...binding, min_toolkit: '3.203.0' }, running: '3.202.0', branchChecks: null, ownChecks: [] }), null, 'newer than this release: never moved down');
  const unread = summary.programmeUpdate({ binding: { ...binding, min_toolkit: undefined }, running: '3.202.0', branchChecks: null, ownChecks: ['plain-text'], keyReadable: false });
  assert.deepEqual(unread, { min_toolkit: null, required_checks: ['own-z', 'own-a', 'plain-text'], added: ['plain-text'], branchUnread: true }, 'no min_toolkit added while pinned sweep copies might not read it');
  assert.equal(summary.programmeUpdate({ binding: { ...binding, governance: 'disabled' }, running: '3.202.0' }), null);
  // Layout: CRLF line ends and four-space indent stay; only the two values change.
  const text = JSON.stringify(binding, null, 4).replace(/\n/g, '\r\n') + '\r\n';
  const written = summary.programmeUpdateText(text, binding, update);
  assert.deepEqual(JSON.parse(written), { ...binding, min_toolkit: '3.202.0', required_checks: ['own-z', 'own-a', 'branch', 'plain-text'] });
  assert.equal(written.replace('"3.202.0"', '"3.137.0"').replace(/"required_checks": \[[^\]]*\]/, 'X'), text.replace(/"required_checks": \[[^\]]*\]/, 'X'));
  // Default-branch checks: rulesets and classic protection; none on a plan without protection; unknown otherwise.
  assert.deepEqual(summary.branchRequiredChecks({ ok: true, rules: [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'b' }] } }, { type: 'pull_request' }], classic: { checks: [{ context: 'a' }, { context: 'b' }] } }), ['a', 'b']);
  assert.deepEqual(summary.branchRequiredChecks({ ok: false, reason: 'plan-has-no-protection' }), []);
  assert.equal(summary.branchRequiredChecks({ ok: false, reason: 'forbidden' }), null);
  assert.equal(summary.branchRequiredChecks(null), null);
});

// PR 1994 G2 L4. Red on a02809d: a compare GitHub did not answer left `behind: null`, which read as level, so
// programme-update named the update ready with its merge command and the setup summary said it lands.
test('an open update whose compare could not be read is said to be unchecked, never named ready', async t => {
  const url = `https://github.com/${SLUG}/pull/40`;
  const shown = async (behind, args) => {
    const ctx = fixture(t, { quiet: true, minToolkit: '3.137.0', taskPrs: { auto_merge: 'after-gates' }, dependencyUpdates: { auto_merge: 'patch-minor', github_actions: 'owner' } });
    const merged = JSON.parse(fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8'));
    const text = `${JSON.stringify({ ...merged, min_toolkit: RUNNING }, null, 2)}\n`;
    const never = () => { throw new Error('nothing is written'); };
    ctx.cli = {
      ...QUIET,
      protectionReader: () => ({ ok: true, default_branch: 'main', repository: {}, rules: [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'validate', integration_id: 15368 }] } }], classic: null, toolkit_ruleset: null }),
      switchTransport: {
        openProgrammeUpdate: () => ({ number: 40, url, ref: `toolkit/programme-update-${'e'.repeat(32)}`, head: 'e'.repeat(40), text, base: 'main', behind }),
        openRefresh: () => null, updateProgrammeUpdate: never, publishProgrammeUpdate: never, publishSwitch: never,
      },
    };
    const result = await run(ctx, args);
    assert.equal(result.code, 0, result.err);
    return result.out;
  };
  assert.match(await shown(0, ['programme-update']), /gh pr merge 40 --merge/, 'control: level with main');
  const unread = await shown(null, ['programme-update']);
  assert.match(unread, /Nothing else was prepared\. Whether it is behind main was not checked, because GitHub's compare could not be read, so it is not named ready: run this again\./);
  assert.doesNotMatch(unread, /gh pr merge 40|lands once its checks pass/);
  assert.match(await shown(0, ['setup']), /on your controller lands it once its checks pass/, 'control: level with main');
  assert.match(await shown(null, ['setup']), /on your controller first checks again whether it is behind main \(GitHub's compare could not be read just now\), then lands it once its checks pass/);
});

// #1546 row 32 (owner decisions INT-TK421-1542, 1549; G0 plan g0-1546-mintoolkit matrix R1 to R12):
// min_toolkit moves only up to the newest release whose CHANGELOG entry says older copies must update,
// never past the running release and never down; a release without that section opens no update. F is
// the flagged release, the two after it are plain. Red on the base: every row behind the running
// release moved to it (R2, R12 and R7 wanted the running release).
test('the update raises min_toolkit only to the newest release older copies must update to (R1 to R12)', () => {
  const readers = require(path.join(scripts, 'toolkit-readers-first.cjs'));
  const entry = (version, flagged) => `## ${version}\n\n### Fixed\n\n- **Fix ${version}:** words.\n${flagged ? '\n### Older copies must update\n\n- **Governed repositories raise min_toolkit to this release:** it adds the finding code `X_CODE`.\n' : ''}\n`;
  const CHANGELOG = `# Changelog\n\n${entry('3.250.2', false)}${entry('3.250.1', false)}${entry('3.250.0', true)}${entry('3.249.0', false)}`;
  const PLAIN = `# Changelog\n\n${entry('3.250.2', false)}${entry('3.250.1', false)}`;
  const binding = { schema: 'toolkit.programme-binding.v2', governance: 'enabled', required_checks: ['validate'], task_prs: { auto_merge: 'off' }, dependency_updates: { auto_merge: 'off', github_actions: 'owner' } };
  const raise = (minToolkit, running, { changelogText = CHANGELOG, keyReadable = true, branchChecks = null } = {}) => summary.programmeUpdate({
    binding: { ...binding, ...(minToolkit === undefined ? {} : { min_toolkit: minToolkit }) }, running, branchChecks, ownChecks: [], keyReadable,
    needed: readers.neededRelease(running, { changelogText }),
  });
  const ROWS = [
    // [row, min_toolkit, running, options, expected min_toolkit change (null: no update at all)]
    ['R1 below the flagged release', '3.249.0', '3.250.2', {}, { from: '3.249.0', to: '3.250.0' }],
    ['R2 at the flagged release, plain releases since', '3.250.0', '3.250.2', {}, null],
    ['R2 between the flagged and the running release', '3.250.1', '3.250.2', {}, null],
    ['R3 at the running release', '3.250.2', '3.250.2', {}, null],
    ['R4 above the running release', '3.251.0', '3.250.2', {}, null],
    ['R5 no release flagged: the running release, as before', '3.249.0', '3.250.2', { changelogText: PLAIN }, { from: '3.249.0', to: '3.250.2' }],
    ['R6 the CHANGELOG cannot be read: the running release, as before', '3.249.0', '3.250.2', { changelogText: null }, { from: '3.249.0', to: '3.250.2' }],
    ['R7 no min_toolkit, the key readable: set to the flagged release', undefined, '3.250.2', {}, { from: null, to: '3.250.0' }],
    ['R8 no min_toolkit, the key not readable: nothing', undefined, '3.250.2', { keyReadable: false }, null],
    ['R12 at the flagged release, run from it', '3.250.0', '3.250.0', {}, null],
    ['R12 at the flagged release, one plain release on', '3.250.0', '3.250.1', {}, null],
    ['R12 a flagged release newer than the running one is never the target', '3.248.0', '3.249.0', {}, { from: '3.248.0', to: '3.249.0' }],
  ];
  for (const [row, minToolkit, running, options, expected] of ROWS) {
    const update = raise(minToolkit, running, options);
    assert.deepEqual(expected === null ? update : update?.min_toolkit, expected, row);
  }
  // R11: in step on min_toolkit, behind on a required check: the update holds the check alone.
  assert.deepEqual(raise('3.250.0', '3.250.2', { branchChecks: ['validate', 'build'] }), { min_toolkit: null, required_checks: ['validate', 'build'], added: ['build'], branchUnread: false }, 'R11');
  // A target the caller read that is not a release at or below the running one gives the running release.
  for (const needed of ['3.251.0', 'not-a-version', null]) {
    assert.deepEqual(summary.programmeUpdate({ binding: { ...binding, min_toolkit: '3.249.0' }, running: '3.250.2', needed })?.min_toolkit, { from: '3.249.0', to: '3.250.2' }, String(needed));
  }
  // Read from this copy's own CHANGELOG when no target is given: a file at the newest flagged release is in
  // step, one below it moves to it (never to the running release while a plain release came after it).
  const realNeeded = readers.neededRelease(RUNNING);
  assert.equal(summary.programmeUpdate({ binding: { ...binding, min_toolkit: realNeeded }, running: RUNNING }), null, `at ${realNeeded} under ${RUNNING}`);
  assert.deepEqual(summary.programmeUpdate({ binding: { ...binding, min_toolkit: '3.208.0' }, running: RUNNING })?.min_toolkit, { from: '3.208.0', to: realNeeded });
});
