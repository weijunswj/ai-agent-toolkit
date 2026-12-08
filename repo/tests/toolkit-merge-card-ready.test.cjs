'use strict';

// The merge card readiness check (repo/scripts/toolkit-merge-card-ready.cjs): the card waits for a
// mergeable UAT line and every required check green at the exact head, and after the tap a changed body
// makes the merge wait, so no tap is spent on a refused merge. How each check reads (the strict reader
// every merge path shares) is in required-checks.test.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const facts = require('./support/check-facts.cjs');
const { bodySha, main, ReadError } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-merge-card-ready.cjs'));

const HEAD = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const GOOD_BODY = 'Summary\n\nUAT: NOT_REQUIRED (scripts and docs only)\n';
const ROUTES = [`repos/owner/name/commits/${HEAD}/check-runs?per_page=100&page=1`, `repos/owner/name/actions/runs?head_sha=${HEAD}&per_page=100&page=1`, `repos/owner/name/commits/${HEAD}/status`];

function call(argv, { pr = {}, runs = [{ id: 1 }], required = ['validate'], scope = { eligible: true, reasons: [] }, fail = '' } = {}) {
  const out = [], err = [], routes = [];
  const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
  const github = route => {
    routes.push(route);
    if (fail && route.includes(fail)) throw new ReadError('down');
    if (/\/pulls\/\d+$/.test(route)) return { state: 'open', merged: false, head: { sha: HEAD }, base: { sha: BASE }, body: GOOD_BODY, ...pr };
    if (route === ROUTES[0]) return { total_count: checkRuns.length, check_runs: checkRuns };
    if (route === ROUTES[1]) return { total_count: workflowRuns.length, workflow_runs: workflowRuns };
    if (route === ROUTES[2]) return { total_count: 0, statuses: [] };
    throw new Error(`unexpected route ${route}`);
  };
  const code = main(argv, { stdout: { write: text => out.push(text) }, stderr: { write: text => err.push(text) }, github, scope: () => scope,
    required: () => { if (required instanceof Error) throw required; return required; } });
  return { code, out: out.join(''), err: err.join(''), routes };
}
const ARGS = ['--repo', 'owner/name', '--pr', '12', '--head', HEAD];

test('ready: a mergeable UAT line and every required check green on the head; the card text and body sha are printed', () => {
  const result = call(ARGS);
  assert.equal(result.code, 0, result.out + result.err);
  assert.match(result.out, new RegExp(`^Ready for the merge card: Merge owner/name#12 at ${HEAD}\\? Every required check \\(validate\\) is green and the UAT line is NOT_REQUIRED\\.`));
  assert.match(result.out, new RegExp(`Body sha256 ${bodySha(GOOD_BODY)}\\. From the card until it lands, edit nothing on this pull request`));
  assert.deepEqual(result.routes, ['repos/owner/name/pulls/12', ...ROUTES]);
  const rules = call([...ARGS, '--json'], { scope: { eligible: false, reasons: [{ path: 'repo/CONTROLLER.md', why: 'the controller rules' }] } });
  assert.equal(rules.code, 0, 'a merge-rule scope is what the card is for, not a reason to wait');
  assert.equal(JSON.parse(rules.out).merge_rules, true);
  assert.deepEqual(JSON.parse(rules.out).checks, { state: 'GREEN', required: ['validate'], failing: [], pending: [], missing: [], unknown: [] });
});

test('#1006: a body or title edit after the last green run (a newer run still going) holds the card', () => {
  const result = call(ARGS, { runs: [{ id: 1, minute: 0 }, { id: 2, status: 'in_progress', conclusion: null }] });
  assert.equal(result.code, 1);
  assert.match(result.out, /validate is still running at this head: a body, title or branch change starts a new run; wait for it to go green/);
  assert.equal(call(ARGS, { runs: [{ id: 2, conclusion: 'failure', minute: 5 }, { id: 1, minute: 0 }] }).code, 1, 'the newest run decides, whatever the order GitHub lists');
  assert.match(call(ARGS, { runs: [] }).out, /validate has no GitHub Actions run on this head yet/);
});

test('#1006: a UAT line that cannot merge is fixed before the card, never after the tap', () => {
  for (const body of ['No verdict here.\n', 'UAT: maybe (x)\n']) {
    const result = call(ARGS, { pr: { body } });
    assert.equal(result.code, 1);
    assert.match(result.out, /the body's UAT line does not let it merge .+fix the line now, before any card, then wait for the new Validate run to go green/);
  }
  assert.equal(call(ARGS, { pr: { body: 'UAT: OWNER_TEST_NEEDED (try the new card check)\n' } }).code, 0, 'an owner test after the merge still merges');
});

test('#1006: after the tap, a changed body makes the merge wait; an unchanged one is ready', () => {
  const same = call([...ARGS, '--body-sha', bodySha(GOOD_BODY)]);
  assert.equal(same.code, 0, same.out);
  assert.match(same.out, /^Ready to merge on the tap: head .+ and the body are unchanged since the card, and every required check \(validate\) is green\./);
  const changed = call([...ARGS, '--body-sha', bodySha(GOOD_BODY)], { pr: { body: `${GOOD_BODY}\nEdited after the tap.\n` } });
  assert.equal(changed.code, 1);
  assert.match(changed.out, /the body changed since the card was posted: the tap is stale; withdraw that card/);
});

test('a moved head, a closed pull request, bad arguments, an unreadable GitHub, git or binding, or no required check never read as ready', () => {
  assert.match(call(ARGS, { pr: { head: { sha: 'd'.repeat(40) } } }).out, /the head moved to dddddddddddd/);
  assert.match(call(ARGS, { pr: { state: 'closed', merged: true } }).out, /the pull request is merged, not open/);
  for (const argv of [[], ['--repo', 'owner/name', '--pr', '12', '--head', 'abc'], [...ARGS, '--body-sha', 'short'], ['--repo', 'bad repo', '--pr', '1', '--head', HEAD]]) {
    assert.equal(call(argv).code, 2, JSON.stringify(argv));
  }
  const down = call(ARGS, { fail: 'actions/runs' });
  assert.equal(down.code, 2);
  assert.match(down.err, /^Merge card check could not finish: down\. Nothing is ready until it does\./);
  const noGit = call(ARGS, { scope: null });
  assert.equal(noGit.code, 2);
  assert.match(noGit.err, /fetch the pull request head and its base/);
  const noBinding = call(ARGS, { required: new Error('merged binding unknown') });
  assert.equal(noBinding.code, 2);
  assert.match(noBinding.err, /the merged programme binding could not be read here/);
  const none = call(ARGS, { required: [] });
  assert.equal(none.code, 1);
  assert.match(none.out, /the merged programme binding lists no required check \(or the repository is not governed\)/);
});
