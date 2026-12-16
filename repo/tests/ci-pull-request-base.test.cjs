'use strict';

// The base CI compares a pull request with: the main commit its merge was built on.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const vm = require('node:vm');
const { gitCopy, withParser } = require('./support/version-lane.cjs');
const { TOOLKIT_VERSION } = require('../scripts/toolkit-version.cjs');
const { nextVersion, versionProblems } = require('../scripts/toolkit-version-at-merge.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const FRAGMENT = 'repo/docs/changelog.d/lane.md';
const NOTES = 'Title: lane work\n\n### Lane\n\n- **A change:** what it does.\n';

// What validate.yml gives its checks as DIFF_BASE for an event. The expression reads the same in
// JavaScript, so the test runs the workflow's own text.
function workflowBase(github) {
  const text = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'validate.yml'), 'utf8');
  const found = [...text.matchAll(/^ *DIFF_BASE: \$\{\{ (.+) \}\}\r?$/gm)];
  assert.equal(found.length, 1, 'one line of the workflow finds the base');
  return vm.runInNewContext(found[0][1], { github });
}

// A pull request run checks GitHub's merge of the head with today's main, while the event can still name
// the main commit from before a release. Comparing with that one read main's own release as the pull
// request's and failed it: "version X is set but the fragment is not folded".
test('CI compares a pull request with the main commit its merge was built on, after main moves by one release', (t) => {
  const lane = gitCopy(t);
  const opened = lane.run('rev-parse', 'main');
  lane.write(FRAGMENT, NOTES);
  lane.commit('lane work');
  // Main moves by one release after the pull request opened.
  lane.run('checkout', '-q', 'main');
  lane.write('repo/docs/changelog.d/other.md', '### Other\n\n- **Another change:** landed first.\n');
  lane.commit('other work');
  assert.equal(lane.bump('--next', 'patch', '--base', 'base').status, 0);
  lane.commit('release');
  const released = lane.run('rev-parse', 'main');
  const shipped = nextVersion(TOOLKIT_VERSION, 'patch');
  const base = workflowBase({ event_name: 'pull_request', event: { action: 'synchronize', pull_request: { base: { sha: opened } } } });
  const merged = (branch, parent = 'main') => {
    lane.run('checkout', '-q', '--detach', parent);
    lane.run('merge', '-q', '--no-ff', '-m', 'pull request merge', branch);
  };
  // The version check the validator runs, against the base the workflow gives.
  const problems = () => versionProblems({ workspace: lane.copy, base: lane.run('rev-parse', `${base}^{commit}`) }).join('\n');

  merged('lane');
  const waiting = spawnSync(process.execPath, [path.join(lane.copy, 'repo', 'scripts', 'validate-toolkit.cjs')], {
    cwd: lane.copy, encoding: 'utf8', env: withParser({ ...process.env, DIFF_BASE: base }),
  });
  assert.equal(waiting.status, 0, `${waiting.stdout}${waiting.stderr}`);
  assert.equal(lane.run('rev-parse', `${base}^{commit}`), released, 'the base is the main commit the merge was built on');

  // A real version mistake still fails: a version main did not ask for, and a next one with its notes unfolded.
  for (const [version, problem] of [[nextVersion(nextVersion(shipped, 'patch'), 'patch'), /is not the next version after the base's/], [nextVersion(shipped, 'patch'), /lane\.md is not folded into the CHANGELOG/]]) {
    lane.run('checkout', '-q', '-B', 'mistake', 'lane');
    lane.run('merge', '-q', '--no-edit', 'main');
    assert.equal(lane.bump(version).status, 0);
    lane.commit('mistake');
    merged('mistake');
    assert.match(problems(), problem, version);
  }

  // A pull request that sets its own next version passes.
  lane.run('checkout', '-q', 'lane');
  lane.run('merge', '-q', '--no-edit', 'main');
  assert.equal(lane.bump('--next', 'patch', '--base', 'main').status, 0);
  lane.commit('own bump');
  merged('lane');
  assert.equal(problems(), '', 'its own bump');

  // A push to main still compares with the tip before the push, however many commits it brought.
  assert.equal(workflowBase({ event_name: 'push', event: { before: opened } }), opened);
});
