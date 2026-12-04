'use strict';

// Row 31 (owner, 4 December 2026, INT-TK421-1542): a governed repository's min_toolkit moves only to a
// release whose changelog says older Toolkit copies cannot read something it adds (a "### Readers
// first" section, written in the change's fragment). The turn-end check, refresh governance and
// programme-update all take the update from toolkit-governance-summary.cjs programmeUpdate, so a release
// with no such section opens no programme file pull request anywhere. CI fails a pull request that
// adds a programme record field or a finding code without the section. Red on main: min_toolkit moved
// to every release, and nothing read the section.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const readers = require(path.join(scripts, 'toolkit-readers-first.cjs'));
const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));

const entry = (version, sections) => `## ${version}\n\n${sections.map(([name, bullet]) => `### ${name}\n\n- ${bullet}`).join('\n\n')}\n`;
const changelog = (...entries) => `# Changelog\n\nIntro text.\n\n${entries.join('\n')}`;
const FLAGGED = changelog(
  entry('3.300.4', [['Fixed', 'a wording fix']]),
  entry('3.300.3', [['Changed', 'a faster sweep']]),
  entry('3.300.2', [['Added', 'the finding code EXAMPLE_CODE'], ['Readers first', 'the finding code EXAMPLE_CODE, which older copies refuse']]),
  entry('3.300.1', [['Fixed', 'another fix']]),
  entry('3.250.0', [['Readers first', 'an older flagged release']]),
);
const binding = min => ({ schema: 'toolkit.programme-binding.v2', repository: 'acme/app', governance: 'enabled', min_toolkit: min, required_checks: ['validate'],
  task_prs: { auto_merge: 'off', merge_train: 'off' }, dependency_updates: { auto_merge: 'off', github_actions: 'owner' } });

test('the release a governed repository needs is the newest one whose changelog says older copies cannot read it', () => {
  assert.equal(readers.readersFirstRelease(FLAGGED), '3.300.2');
  assert.equal(readers.readersFirstRelease(changelog(entry('3.300.1', [['Fixed', 'x']]))), null, 'no section, no release');
  assert.equal(readers.readersFirstRelease(changelog(entry('3.300.1', [['Fixed', 'it says ### Readers first inside a bullet']]))), null, 'only a section heading counts');
  // Never past the release that runs, and never below the last release before the section existed:
  // releases before it carried no section, so each one counted as needing the raise.
  assert.equal(readers.neededRelease('3.300.4', { changelogText: FLAGGED }), '3.300.2');
  assert.equal(readers.neededRelease('3.300.1', { changelogText: FLAGGED }), '3.300.1', 'capped at the running release');
  const plain = changelog(entry('3.300.1', [['Fixed', 'x']]));
  assert.equal(readers.neededRelease('3.300.1', { changelogText: plain }), readers.BASELINE, 'no section since the baseline');
  assert.equal(readers.neededRelease('3.100.0', { changelogText: plain }), '3.100.0', 'a copy older than the baseline asks for its own release');
  // A changelog that cannot be read is never a reason to skip a raise: the running release, as before.
  assert.equal(readers.neededRelease('3.300.4', { changelogText: null }), '3.300.4');
  assert.equal(readers.neededRelease('3.300.4', { changelogFile: path.join(os.tmpdir(), 'no-such-toolkit-changelog.md') }), '3.300.4');
  // This copy's own changelog by default.
  const own = readers.readersFirstRelease(fs.readFileSync(path.join(__dirname, '..', 'docs', 'CHANGELOG.md'), 'utf8'));
  assert.equal(readers.neededRelease('999.0.0'), own && require(path.join(scripts, 'toolkit-version.cjs')).compareVersions(own, readers.BASELINE) === 1 ? own : readers.BASELINE);
});

test('one flagged release opens one programme file update, and the unflagged releases after it open none', () => {
  const update = (min, running) => summary.programmeUpdate({ binding: binding(min), running, needed: readers.neededRelease(running, { changelogText: FLAGGED }) });
  assert.deepEqual(update('3.300.1', '3.300.4')?.min_toolkit, { from: '3.300.1', to: '3.300.2' }, 'behind the flagged release: one update, to it');
  for (const running of ['3.300.2', '3.300.3', '3.300.4']) assert.equal(update('3.300.2', running), null, `at the flagged release, running ${running}: none`);
  assert.equal(update('3.300.3', '3.300.4'), null, 'past it already: none, and never lowered');
  // With no `needed` given, programmeUpdate reads this copy's own changelog: a running release far past
  // it still asks only for what the changelog flags (red on main: it asked for 999.0.0).
  const own = summary.programmeUpdate({ binding: binding('1.0.0'), running: '999.0.0' });
  assert.equal(own.min_toolkit.to, readers.neededRelease('999.0.0'));
});

// The CI check, on a scratch repository: base and head copies of the programme state module (only its
// SHAPES and FINDING_CODES blocks matter) and the changelog fragments the head adds.
test('CI fails a pull request that adds a programme record field or finding code without a Readers first section', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-readers-first-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = args => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const STATE = 'skills/github-program-reconciler/scripts/programme-state.cjs';
  const module = ({ codes = ['ISSUE_MISSING', 'CHECKS_RED'], finding = "'id', 'code', 'state'" } = {}) => [
    "'use strict';",
    'const SHAPES = {',
    "  child: { all: ['schema', 'issue'] },",
    `  finding: { all: [${finding}], optional: [] },`,
    '};',
    'const FINDING_CODES = Object.freeze({',
    ...codes.map(code => `  ${code}: { source: 'reconcile', next_action: 'Controller: act' },`),
    '});',
    '',
  ].join('\n');
  const write = files => {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      if (text === null) fs.rmSync(path.join(root, file), { force: true });
      else fs.writeFileSync(path.join(root, file), text);
    }
  };
  const commit = files => {
    write(files);
    assert.equal(run(['add', '-A']).status, 0);
    assert.equal(run(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'change']).status, 0);
    return run(['rev-parse', 'HEAD']).stdout.trim();
  };
  assert.equal(run(['init', '-q', '-b', 'main']).status, 0);
  const base = commit({ [STATE]: module(), 'repo/docs/CHANGELOG.md': changelog(entry('3.300.0', [['Fixed', 'x']])) });
  const FRAGMENT = 'repo/docs/changelog.d/feature.md';
  const problems = files => { run(['checkout', '-q', '--detach', base]); write(files); return readers.readersFirstProblems({ workspace: root, base }); };

  assert.deepEqual(problems({}), [], 'nothing added');
  const code = problems({ [STATE]: module({ codes: ['ISSUE_MISSING', 'CHECKS_RED', 'NEW_CODE'] }), [FRAGMENT]: '### Added\n\n- a new finding\n' });
  assert.equal(code.length, 1);
  assert.match(code[0], /adds the finding code NEW_CODE/);
  assert.match(code[0], /### Readers first/);
  const field = problems({ [STATE]: module({ finding: "'id', 'code', 'state', 'seen_at'" }), [FRAGMENT]: '### Added\n\n- a new key\n' });
  assert.match(field[0], /adds the programme record field finding\.seen_at/);
  // The section in any fragment the branch adds, or under the new version heading once bumped.
  assert.deepEqual(problems({ [STATE]: module({ codes: ['ISSUE_MISSING', 'CHECKS_RED', 'NEW_CODE'] }), [FRAGMENT]: '### Added\n\n- a new finding\n\n### Readers first\n\n- the finding code NEW_CODE\n' }), []);
  assert.deepEqual(problems({ [STATE]: module({ codes: ['ISSUE_MISSING', 'CHECKS_RED', 'NEW_CODE'] }), [FRAGMENT]: null,
    'repo/docs/CHANGELOG.md': changelog(entry('3.300.1', [['Added', 'a new finding'], ['Readers first', 'the finding code NEW_CODE']]), entry('3.300.0', [['Fixed', 'x']])) }), [], 'bumped');
  // An empty section names nothing, so it does not count.
  assert.equal(problems({ [STATE]: module({ codes: ['ISSUE_MISSING', 'CHECKS_RED', 'NEW_CODE'] }), [FRAGMENT]: '### Added\n\n- a new finding\n\n### Readers first\n' }).length, 1);
  // Removing a code or a field needs nothing (older copies still read what is left).
  assert.deepEqual(problems({ [STATE]: module({ codes: ['ISSUE_MISSING'], finding: "'id', 'code'" }) }), []);
  // A base whose module cannot be read is a problem, never a skip.
  assert.match(readers.readersFirstProblems({ workspace: root, base: 'f'.repeat(40) })[0], /cannot be read/);
});

// The section reaches the release: the fold keeps it under the new version heading, where the
// release is read from.
test('a fragment\'s Readers first section is folded under its release and names that release', () => {
  const { foldFragments, parseFragment } = require(path.join(scripts, 'toolkit-version-at-merge.cjs'));
  const folded = foldFragments(changelog(entry('3.300.0', [['Fixed', 'x']])), '3.300.1', [parseFragment('### Added\n\n- NEW_CODE\n\n### Readers first\n\n- the finding code NEW_CODE\n')]);
  assert.equal(readers.readersFirstRelease(folded), '3.300.1');
});
