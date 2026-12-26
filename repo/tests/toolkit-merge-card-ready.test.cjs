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
// Each required check's own workflow file on the default branch (protection defaultBranchProducers).
const PRODUCERS = new Map([['validate', '.github/workflows/validate.yml']]);
const ROUTES = [`repos/owner/name/commits/${HEAD}/check-runs?per_page=100&page=1`, `repos/owner/name/actions/runs?head_sha=${HEAD}&per_page=100&page=1`, `repos/owner/name/commits/${HEAD}/status`];

function call(argv, { pr = {}, runs = [{ id: 1 }], binding = { repository: 'owner/name', required: ['validate'], producers: PRODUCERS }, scope = { eligible: true, reasons: [] }, fail = '' } = {}) {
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
    binding: () => { if (binding instanceof Error) throw binding; return binding; } });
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
  assert.match(call(ARGS, { runs: [] }).out, /validate has no GitHub Actions run from its own workflow file on this head yet/);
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
  const noBinding = call(ARGS, { binding: new Error('merged binding unknown') });
  assert.equal(noBinding.code, 2);
  assert.match(noBinding.err, /the merged programme binding could not be read here/);
  const none = call(ARGS, { binding: { repository: 'owner/name', required: [] } });
  assert.equal(none.code, 1);
  assert.match(none.out, /the merged programme binding lists no required check, so nothing shows this head passes CI: set the required checks \(refresh governance\)/);
});

// Red on the parent: outside a governed repository the check said "not ready" and sent the agent to
// "refresh governance" (it never applies there), and run from a clone of another repository it judged
// --repo by that clone's required checks, so a green validate, plain-text and personal-data beside
// --repo's own red build read ready.
test('outside a governed repository, or from a clone of another repository, the check does not apply and reads nothing', t => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  // The real binding read, in a git folder with no origin: not governed.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'card-ungoverned-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '-q', folder], { windowsHide: true }).status, 0);
  const err = [], routes = [];
  const code = main(ARGS, { stdout: { write: () => {} }, stderr: { write: text => err.push(text) }, cwd: folder, scope: () => ({ eligible: true, reasons: [] }),
    github: route => { routes.push(route); throw new Error(`unexpected read ${route}`); } });
  assert.equal(code, 2);
  assert.match(err.join(''), /^Merge card check does not apply here: this folder's repository is not governed, so it has no required-check list to judge owner\/name#12 by\. Outside a governed repository, read `gh pr checks 12` and ask the merge question once the checks pass\./);
  assert.doesNotMatch(err.join(''), /refresh governance/);
  assert.deepEqual(routes, [], 'nothing is read from GitHub');
  // A clone of another repository: its binding cannot judge --repo.
  const other = call(ARGS, { binding: { repository: 'owner/toolkit', required: ['validate', 'plain-text', 'personal-data'] } });
  assert.equal(other.code, 2);
  assert.match(other.err, /^Merge card check does not apply here: --repo names owner\/name, but this folder is a clone of owner\/toolkit, and only its own binding lists its required checks\. Run the check from a clone of owner\/name\./);
  assert.deepEqual(other.routes, []);
  assert.equal(call(ARGS, { binding: { repository: 'Owner/Name', required: ['validate'], producers: PRODUCERS } }).code, 0, 'GitHub names are case-insensitive');
});

test('under an always-ask list the card says why it is asked, by path and by word; with none its text is as before', () => {
  const { AskList } = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'owner-ask.cjs'));
  const ask = (rule, hits = []) => ({ scope: { eligible: true, reasons: [], ask: { list: rule, hits } } });
  const list = AskList.of([{ words: 'Who can sign in', paths: ['auth/**'] }]);
  const hits = list.covering('auth/login.ts').map(entry => ({ entry, path: 'auth/login.ts' }));
  assert.equal(hits.length, 1);
  assert.match(call(ARGS, ask(list, hits)).out, /^Why you are asked: it touches "Who can sign in" on the always-ask list \(auth\/login\.ts\)\.$/m);
  assert.match(call(ARGS, { ...ask(list), pr: { body: `${GOOD_BODY}Always ask: Who can sign in\n` } }).out, /^Why you are asked: .*marks it "Always ask: Who can sign in"/m);
  assert.match(call(ARGS, ask(AskList.unread('it is not JSON'))).out, /^Why you are asked: .*could not be read: it is not JSON/m);
  for (const quiet of [ask(list), {}]) assert.doesNotMatch(call(ARGS, quiet).out, /Why you are asked/);
  assert.equal(Object.hasOwn(JSON.parse(call([...ARGS, '--json']).out), 'asked'), false);
});
