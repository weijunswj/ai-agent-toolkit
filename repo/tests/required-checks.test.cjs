'use strict';

// One strict "are the required checks green" reader on every Toolkit merge path (required-checks.cjs).
// The closure matrix C1 to C21 runs as one table through each reader's real entry point: the shared
// module, the programme's pull request read (GraphQL rollup and its REST fallback) with evaluateChecks,
// the merge-train finder's `find` (its ready list and main's CI), the refresh landing's decision, train
// `land`, the merge card check and the landed check. Who may do what, per required name at one head:
//   its own workflow file        GitHub Actions (app 15368) runs from the one workflow file the default
//                                branch places for the name (P3) alone can make the check pass;
//   another Actions workflow     a producer of its own: its newest run must pass too, but its pass
//                                alone never counts;
//   any other app                can only fail it, hold it or make it unknown;
//   a commit status              the same, never a pass on its own;
//   a second event               a producer of its own: its newest run must pass too.
// Each reader takes the name's own workflow file from the default branch's tree: the programme from the
// workflows folder its GitHub read folds in, the local tools from git at the commit the merged binding
// was read from. C1 to C19 run with `validate` placed at .github/workflows/validate.yml. C20: P3 cannot
// place the name, which reads as before (a limit P3 reports). C21: the default branch's workflows cannot
// be read, which never reads GREEN. Red on the parent of the own-file rule: every reader read C17 (only
// another workflow file's run passed) and C21 as GREEN.
// Red on the parent: the programme read C2, C5, C6, C7 and C9 GREEN; the finder boarded C3, C4, C6 and
// C7; the refresh landing landed C2 to C7, C11 and C12; land never read the train's own checks. Red at the
// first review head: C15b read main's CI as done, skipped and neutral jobs were named failing, and a
// refused workflow-runs read stopped with no word of the permission it needs. Red before the follow-ups:
// the merge card check read only the newest validate.yml run, the finder boarded with no required check
// listed, a rate-limited runs read was called the missing permission, and the finder, `land` and the
// refresh landing held on a refused runs read without naming it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const facts = require('./support/check-facts.cjs');
const governanceProtection = require('../scripts/toolkit-governance-protection.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const { RefreshLanding } = require('../scripts/toolkit-cloud-workflows-land.cjs');
const { ProgrammeGraphReader, evaluateChecks } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { fixture, built, MEMBER_BODY } = require('./support/merge-train-fixture.cjs');
const refreshFixture = require('./support/refresh-proof-fixture.cjs');
const { BRANCH: REFRESH_BRANCH } = require('../scripts/toolkit-cloud-workflows-refresh.cjs');

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const OTHER_WORKFLOW = '.github/workflows/validate-extra.yml';

// [case, what, runs, statuses, expected state, the check's result, running, options]
// result: passed, failed, pending (something runs), missing (no GitHub Actions run), unknown.
const CASES = [
  ['C1', 'one Actions producer passes', [{ id: 1 }], [], 'GREEN', 'passed', false],
  ['C2', 'no Actions run; another app passes', [{ id: 1, app: 99 }], [], 'PENDING', 'missing', false],
  ['C3', 'Actions passes; an older run from another app fails', [{ id: 1, app: 99, conclusion: 'failure', minute: 3 }, { id: 2, minute: 5 }], [], 'RED', 'failed', false],
  ['C3b', 'Actions passes; another app fails later and newer', [{ id: 1, minute: 3 }, { id: 2, app: 99, conclusion: 'failure', minute: 5 }], [], 'RED', 'failed', false],
  ['C4', 'Actions passes; a same-named status fails', [{ id: 1 }], [facts.status('failure')], 'RED', 'failed', false],
  ['C4b', 'Actions passes; a same-named status is pending', [{ id: 1 }], [facts.status('pending')], 'PENDING', 'pending', true],
  ['C5', 'only a same-named status passes', [], [facts.status('success')], 'PENDING', 'missing', false],
  ['C6', 'two workflow files: the older-run one fails', [{ id: 1, workflow: OTHER_WORKFLOW, conclusion: 'failure', minute: 2 }, { id: 2, minute: 5 }], [], 'RED', 'failed', false],
  ['C7', 'pull_request run fails, the newer push run passes', [{ id: 1, conclusion: 'failure', minute: 2 }, { id: 2, event: 'push', minute: 5 }], [], 'RED', 'failed', false],
  ['C8', 'same producer: older fails, newer passes (a re-run)', [{ id: 1, conclusion: 'failure', minute: 2 }, { id: 2, minute: 5 }], [], 'GREEN', 'passed', false],
  ['C8b', 'a re-run of the failed job keeps its check suite and passes', [{ id: 1, conclusion: 'failure', minute: 2 }, { id: 2, suite: 1, minute: 5 }], [], 'GREEN', 'passed', false],
  ['C9', 'same producer: an older pass completes after a newer failure', [{ id: 1, minute: 9 }, { id: 2, conclusion: 'failure', minute: 5 }], [], 'RED', 'failed', false],
  ['C10', 'same producer: the newer run is still running', [{ id: 1, minute: 2 }, { id: 2, status: 'in_progress', conclusion: null }], [], 'PENDING', 'pending', true],
  ['C11', 'the deciding run was skipped', [{ id: 1, conclusion: 'skipped' }], [], 'RED', 'failed', false],
  ['C12', 'the deciding run is neutral', [{ id: 1, conclusion: 'neutral' }], [], 'RED', 'failed', false],
  ['C13', 'the deciding run was cancelled, nothing newer', [{ id: 1, conclusion: 'cancelled' }], [], 'RED', 'failed', false],
  ['C13b', 'an older cancelled run beside a newer pass is set aside', [{ id: 1, conclusion: 'cancelled', minute: 2 }, { id: 2, minute: 5 }], [], 'GREEN', 'passed', false],
  ['C14', 'only a matrix leg runs, under another name', [{ id: 1, name: 'validate (x)' }], [], 'PENDING', 'missing', false],
  // C15 and C15b keep a placed run beside the unplaced one: with none placed, every reader stops instead
  // (the hidden workflow runs, its own test).
  ['C15', 'an Actions run whose workflow run cannot be read', [{ id: 1, joined: false }, { id: 2, workflow: OTHER_WORKFLOW }], [], 'UNKNOWN', 'unknown', false],
  ['C15b', 'a running Actions run whose workflow run cannot be read', [{ id: 1, status: 'in_progress', conclusion: null, joined: false }, { id: 2, workflow: OTHER_WORKFLOW }], [], 'UNKNOWN', 'unknown', true],
  ['C17', 'only another Actions workflow file passes; its own file has no run', [{ id: 1, workflow: OTHER_WORKFLOW }], [], 'PENDING', 'missing', false],
  ['C18', 'its own file passes; another workflow file\'s same-named run fails', [{ id: 1 }, { id: 2, workflow: OTHER_WORKFLOW, conclusion: 'failure' }], [], 'RED', 'failed', false],
  ['C19', 'its own file passes; another workflow file\'s same-named run passes', [{ id: 1 }, { id: 2, workflow: OTHER_WORKFLOW }], [], 'GREEN', 'passed', false],
  // Red on the parent: another repository's required workflow at validate.yml's own path read as this one's file.
  ['C22', 'only another repository\'s required workflow, at the same path, passes', [{ id: 1, rules: 'example/rules' }], [], 'PENDING', 'missing', false],
  ['C22b', 'its own file passes; another repository\'s required workflow at the same path fails', [{ id: 1, minute: 5 }, { id: 2, rules: 'example/rules', conclusion: 'failure', minute: 2 }], [], 'RED', 'failed', false],
  ['C22c', 'its own file fails; a newer pass is another repository\'s required workflow at the same path', [{ id: 1, conclusion: 'failure' }, { id: 2, rules: 'example/rules' }], [], 'RED', 'failed', false],
  // A builder's save: its message asks GitHub for no run, so only what other apps report is at the head, all of it passed.
  ['C23', 'a head saved with no checks asked for; other apps\' checks and statuses passed', [{ id: 1, app: 99 }, { id: 2, name: 'scan', app: 99 }], [facts.status('success')], 'PENDING', 'missing', false],
];

// C16: a read that is not at the exact head, or is cut short, is never GREEN.
const C16 = [
  ['C16', 'the rollup is not at the head', { rollupOid: OTHER }],
  ['C16b', 'the rollup has another page', { complete: false }],
];

// The default branch's workflow files for each producer case, and the map they give: C1 to C19 place
// `validate` at validate.yml. C20: two workflow files have a `validate` job, so P3 places none and any
// Actions run passes as before (only another file's run here). C21: the workflows cannot be read.
const PRODUCERS = new Map([['validate', '.github/workflows/validate.yml']]);
const PRODUCER_CASES = [
  ['C20', 'P3 cannot place the name; only another workflow file\'s run passes', facts.UNPLACED, new Map(), [{ id: 1, workflow: OTHER_WORKFLOW }], 'GREEN'],
  ['C21', 'the default branch\'s workflows cannot be read; its own file passes', null, null, [{ id: 1 }], 'UNKNOWN'],
];

test('the shared module reads C1 to C21 alike from GraphQL and REST', () => {
  const checks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
  const both = (runs, statuses) => {
    const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
    return [['rollup', facts.rollup(runs, statuses).map(checks.fromRollup)], ['rest', checks.fromRest({ checkRuns, workflowRuns, statuses })]];
  };
  for (const [id, what, runs, statuses, state, result, running] of CASES) {
    for (const [source, contexts] of both(runs, statuses)) {
      const read = checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts, required: ['validate'], producers: PRODUCERS });
      assert.equal(read.state, state, `${id} ${what} (${source})`);
      const check = checks.checkResult(contexts.filter(context => context.name === 'validate'), PRODUCERS.get('validate'));
      assert.deepEqual({ result: check.result, running: check.running }, { result, running }, `${id} ${what} (${source})`);
      // Only C11 and C12 fail through skipped or neutral runs alone.
      assert.equal(check.skipped, ['C11', 'C12'].includes(id), `${id} ${what} (${source}): skipped`);
    }
  }
  for (const [id, what, , producers, runs, state] of PRODUCER_CASES) {
    for (const [source, contexts] of both(runs, [])) {
      const read = checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts, required: ['validate'], producers });
      assert.deepEqual([read.state, read.reason], [state, state === 'UNKNOWN' ? 'PRODUCERS_UNREADABLE' : null], `${id} ${what} (${source})`);
    }
  }
  // Without a producer map a pass never reads passed, but a failure or a running run still reads as it is
  // (the failing and running lists need no map).
  const [[, passing]] = both([{ id: 1 }], []);
  assert.equal(checks.checkResults(passing, ['validate']).get('validate').result, 'unknown');
  const [[, failing]] = both([{ id: 1, conclusion: 'failure' }], []);
  assert.equal(checks.checkResults(failing, ['validate']).get('validate').result, 'failed');
  const [[, running]] = both([{ id: 1, status: 'in_progress', conclusion: null }], []);
  assert.deepEqual(checks.checkResults(running, ['validate']).get('validate'), { result: 'pending', running: true, skipped: false });
  for (const [id, what, extra] of C16) {
    const read = checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts: facts.rollup([{ id: 1 }]).map(checks.fromRollup), required: ['validate'], producers: PRODUCERS, ...extra });
    assert.equal(read.state, 'UNKNOWN', `${id} ${what}`);
  }
  // A run whose id or app cannot be read is unknown too, and so is an unknown status state.
  for (const [what, contexts] of [
    ['no id', [{ kind: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', id: null, app: 15368, workflow: 'w.yml', event: 'push' }]],
    ['no app', [{ kind: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', id: 1, app: null, workflow: null, event: null }]],
    ['a completed run with no conclusion', [{ kind: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: null, id: 1, app: 15368, workflow: 'w.yml', event: 'push' }]],
    ['a status state it does not know', [{ kind: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', id: 1, app: 15368, workflow: 'w.yml', event: 'push' }, { kind: 'StatusContext', name: 'validate', state: 'MAYBE' }]],
  ]) {
    const unread = checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts, required: ['validate'], producers: PRODUCERS });
    assert.deepEqual([unread.state, unread.reason], ['UNKNOWN', null], what);
  }
  // Several required checks: one red among green ones makes the head RED; failed outranks the rest.
  // The three placed as this repository's default branch places them (the live shape).
  const own = new Map([...PRODUCERS, ['plain-text', '.github/workflows/plain-text.yml'], ['personal-data', '.github/workflows/personal-data-guard.yml']]);
  const three = [{ id: 1 }, { id: 2, name: 'plain-text', workflow: '.github/workflows/plain-text.yml' }, { id: 3, name: 'personal-data', workflow: '.github/workflows/personal-data-guard.yml', conclusion: 'failure' }, { id: 4, name: 'personal-data', workflow: '.github/workflows/personal-data-guard.yml', event: 'push', status: 'in_progress', conclusion: null }];
  const read = checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts: facts.rollup(three).map(checks.fromRollup), required: ['validate', 'plain-text', 'personal-data'], producers: own });
  assert.deepEqual([read.state, read.required_total, read.required_passed, read.failing], ['RED', 3, 2, ['personal-data']]);
  // GitHub's own isRequired flags add to the binding's list.
  const flagged = checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts: facts.rollup([{ id: 1 }, { id: 2, name: 'lint', workflow: '.github/workflows/lint.yml', conclusion: 'failure' }], [], { required: true }).map(checks.fromRollup), required: [], producers: PRODUCERS });
  assert.deepEqual([flagged.state, flagged.failing], ['RED', ['lint']]);
  assert.equal(checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts: [], required: [] }).reason, 'NO_REQUIRED_CHECKS');
});

// The programme's pull request read: GraphQL first, and its REST fallback. `tree` is the default branch's
// workflows folder as GitHub's GraphQL answers it (NO_FIELD: the field is left out of the answer).
const NO_FIELD = Symbol('no field');
function programmeRead(runs, statuses, { rollupOid = HEAD, complete = true, tree = facts.workflowTree() } = {}) {
  const folder = tree === NO_FIELD ? {} : { defaultWorkflows: tree };
  const nodes = facts.rollup(runs, statuses);
  const graphql = new ProgrammeGraphReader({ repository: 'owner/a', transport: { request: facts.answering(sha => (sha === HEAD ? nodes : null), () => ({ status: 404, json: null }), 'owner/a'), graphql: query => {
    assert.match(query, /defaultWorkflows: object\(expression: "HEAD:\.github\/workflows"\)/, 'the read asks for the default branch\'s workflows');
    return { repository: { defaultBranchRef: { name: 'main' }, ...folder, pullRequest: {
      number: 7, title: 't', body: '', state: 'OPEN', isDraft: false, merged: false, headRefOid: HEAD, baseRefName: 'main', mergeable: 'MERGEABLE',
      commits: { nodes: [{ commit: { oid: rollupOid, statusCheckRollup: { state: 'SUCCESS', contexts: { pageInfo: { hasNextPage: !complete }, nodes: facts.rolled(nodes) } } } }] },
    } } };
  } } }).pullRequest(7);
  const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
  const answers = {
    'repos/owner/a/pulls/7': { number: 7, title: 't', body: '', state: 'open', draft: false, merged: false, head: { sha: HEAD }, base: { ref: 'main', repo: { default_branch: 'main' } } },
    [`repos/owner/a/commits/${HEAD}/check-runs?per_page=100`]: { total_count: checkRuns.length + (complete ? 0 : 100), check_runs: checkRuns },
    [`repos/owner/a/actions/runs?head_sha=${HEAD}&per_page=100`]: { total_count: workflowRuns.length, workflow_runs: workflowRuns },
    [`repos/owner/a/commits/${HEAD}/status`]: { total_count: statuses.length, statuses },
  };
  // The REST fallback's own read has no workflows field: it asks GraphQL for the folder alone.
  const request = (method, endpoint, body) => {
    if (method === 'POST' && endpoint === 'graphql') {
      assert.match(body.query, /^query\(\$owner:String!,\$name:String!\)\{repository\(owner:\$owner,name:\$name\)\{defaultWorkflows: object\(expression: "HEAD:\.github\/workflows"\)/);
      return { status: 200, json: { data: { repository: folder } } };
    }
    return Object.hasOwn(answers, endpoint) ? { status: 200, json: answers[endpoint] } : { status: 404, json: null };
  };
  const rest = new ProgrammeGraphReader({ repository: 'owner/a', transport: { request } }).restPullRequest(7);
  return [['graphql', graphql], ['rest', rest]];
}

const programmeChecks = pr => evaluateChecks({ head: pr.head, rollupOid: pr.rollupOid, contexts: pr.contexts, complete: pr.complete, workflows: pr.workflows, configured: ['validate'] });

test('a commit message that asks GitHub for no checks is known in each of its forms, and only then', () => {
  const { skipsChecks } = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
  for (const message of ['Save my work [skip ci]', '[ci skip] save', 'Save\n\nMore words [no ci]', 'x [SKIP ACTIONS]', '[actions skip]', 'Save\n\nskip-checks: true', 'Save\n\nskip-checks:true\n']) assert.equal(skipsChecks(message), true, message);
  for (const message of ['Skip ci runs for docs', 'Fix skip ci', 'Save [skip-ci]', 'Save\n\nskip-checks: false', 'It says skip-checks: true here', '', null, undefined, 7]) assert.equal(skipsChecks(message), false, String(message));
});

test('the programme reads C1 to C21 the strict way, from its GraphQL read and its REST fallback', () => {
  for (const [id, what, runs, statuses, state] of CASES) {
    for (const [source, pr] of programmeRead(runs, statuses)) assert.equal(programmeChecks(pr).state, state, `${id} ${what} (${source})`);
  }
  // C21 three ways: GitHub's answer leaves the folder out, or answers something that is not a folder.
  for (const [id, what, files, , runs, state] of PRODUCER_CASES) {
    const trees = files ? [['files', facts.workflowTree(files)]] : [['no field', NO_FIELD], ['a file, not a folder', { __typename: 'Blob' }], ['a nested path', { __typename: 'Tree', entries: [{ name: 'a/validate.yml', type: 'blob', mode: 0o100644, object: {} }] }]];
    for (const [how, tree] of trees) {
      for (const [source, pr] of programmeRead(runs, [], { tree })) {
        const read = programmeChecks(pr);
        assert.deepEqual([read.state, read.reason], [state, state === 'UNKNOWN' ? 'PRODUCERS_UNREADABLE' : null], `${id} ${what}, ${how} (${source})`);
      }
    }
  }
  // A default branch with no workflows folder (GitHub answers null) places nothing: P3 reports it, and
  // the check reads as before.
  for (const [source, pr] of programmeRead([{ id: 1, workflow: OTHER_WORKFLOW }], [], { tree: null })) assert.equal(programmeChecks(pr).state, 'GREEN', `no workflows folder (${source})`);
  // A workflow file too large, binary or cut short is read as unreadable, never as a producer.
  const big = facts.workflowTree();
  big.entries[0].object.isTruncated = true;
  for (const [source, pr] of programmeRead([{ id: 1 }], [], { tree: big })) assert.deepEqual([...governanceProtection.requiredCheckProducers(['validate'], pr.workflows)], [], `cut short (${source})`);
  const [[, offHead]] = programmeRead([{ id: 1 }], [], { rollupOid: OTHER });
  assert.equal(programmeChecks(offHead).state, 'UNKNOWN', 'C16 off the head');
  for (const [source, pr] of programmeRead([{ id: 1 }], [], { complete: false })) {
    assert.equal(programmeChecks(pr).state, 'UNKNOWN', `C16b cut short (${source})`);
  }
});

// The programme reads the default branch's workflows once a reader, in the first read that asks; the
// next pull request read asks for nothing more.
test('the programme folds the default branch\'s workflows into its first pull request read, once a reader', () => {
  const queries = [];
  const pull = { number: 7, title: 't', body: '', state: 'OPEN', isDraft: false, merged: false, headRefOid: HEAD, headRefName: 'pr-7', baseRefName: 'main', mergeable: 'MERGEABLE',
    files: { pageInfo: { hasNextPage: false }, nodes: [] }, comments: { nodes: [] },
    commits: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: facts.rollup([{ id: 1 }]) } } } }] } };
  const request = facts.answering(sha => facts.rollup(sha === HEAD ? [{ id: 1 }] : []), (method, endpoint, body) => {
    queries.push(body.query);
    return { status: 200, json: { data: { repository: { defaultBranchRef: { name: 'main', target: { oid: OTHER, committedDate: '2026-12-01T00:00:00Z', statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [] } } } },
      ...(/defaultWorkflows/.test(body.query) ? { defaultWorkflows: facts.workflowTree() } : {}), p7: pull } } } };
  }, 'owner/a');
  const reader = new ProgrammeGraphReader({ repository: 'owner/a', transport: { request } });
  const boarding = reader.boardingFacts([7]);
  const again = reader.pullRequests([7]).get(7);
  assert.deepEqual(queries.map(query => /defaultWorkflows/.test(query)), [true, false]);
  assert.equal(evaluateChecks({ head: HEAD, rollupOid: HEAD, contexts: boarding.pulls.get(7).contexts, workflows: boarding.pulls.get(7).workflows, configured: ['validate'] }).state, 'GREEN');
  assert.equal(programmeChecks(again).state, 'GREEN');
});

// Main's CI at a new head (inside issue-closure.cjs mainCheckMayStart) runs until each required check has
// a run from its own workflow file there, in every reader of main's CI: the programme's boarding read, the
// finder's `find` and train `land`. Expected running: the check runs (the table's running column) or reads
// missing. C20 places nothing, so any Actions pass counts; C21 cannot read the workflows, so a pass reads
// unknown, as before. Red on the parent (PR 1925 G2 L1): these reads passed no producer map, so C17 (only
// another workflow file's pass) read unknown, main read done, and a landing could start before main's own
// workflow run began.
test('main\'s CI at a new head runs until each required check has a run from its own workflow file (C17 at main)', t => {
  const { boardingOf } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const now = Date.now();
  const fresh = new Date(now - 60 * 1000).toISOString();
  const boarding = (runs, statuses, tree) => {
    const nodes = facts.rollup(runs, statuses);
    const request = facts.answering(() => nodes, (method, endpoint, body) => ({ status: 200, json: { data: { repository: {
      defaultBranchRef: { name: 'main', target: { oid: OTHER, committedDate: fresh, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: facts.rolled(nodes) } } } },
      ...(/defaultWorkflows/.test(body.query) && tree !== NO_FIELD ? { defaultWorkflows: tree } : {}) } } } }), 'owner/a');
    const read = new ProgrammeGraphReader({ repository: 'owner/a', transport: { request } }).boardingFacts([]);
    // No open pull request here, so whose account reads them does not matter.
    const { OwnAccount } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');
    return boardingOf(read, [], ['validate'], new Date(now).toISOString(), { account: OwnAccount.of('owner') }).inflight;
  };
  const table = [
    ...CASES.map(([id, what, runs, statuses, , result, running]) => [id, what, runs, statuses, facts.WORKFLOWS, running || result === 'missing']),
    ...PRODUCER_CASES.map(([id, what, files, , runs]) => [id, what, runs, [], files, false]),
  ];
  for (const [id, what, runs, statuses, files, running] of table) {
    assert.equal(boarding(runs, statuses, files ? facts.workflowTree(files) : NO_FIELD), running ? 'main\'s required checks' : null, `${id} ${what}: programme boarding`);
  }
  // The finder and train land read main with the workflows git holds at the merged binding's commit.
  const f = fixture(t);
  const head = f.branch('pr-7', { 'b.txt': 'b\n' });
  bindWorkflows(f.repo, f.opts.registryOptions);
  const atMain = (file, runs) => {
    const facts_ = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...facts_, ...facts.live(null, runs), main_committed_at: fresh }));
    return file;
  };
  for (const [id, runs, running] of [['C1', [{ id: 1 }], false], ['C17', [{ id: 1, workflow: OTHER_WORKFLOW }], true], ['C19', [{ id: 1 }, { id: 2, workflow: OTHER_WORKFLOW }], false]]) {
    const found = train.run(['find', '--out', path.join(f.root, `found-main-${id}.json`), '--live', atMain(findFacts(f, 7, head, [{ id: 1 }], []), runs)], f.repo, f.opts);
    assert.equal(found.main_ci, running ? 'running' : 'done', `${id}: find's main CI`);
  }
  const one = f.branch('pr-1', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one)]);
  const trainHead = first.result.head;
  const land = runs => {
    const file = path.join(f.root, `land-main-${Math.random().toString(16).slice(2)}.json`);
    fs.writeFileSync(file, JSON.stringify({ default_branch: 'main', merge_states: { 50: 'clean' }, 50: { state: 'OPEN', base: 'main', head: trainHead, body: '' }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY },
      ...facts.live(null, runs), main_committed_at: fresh, ...facts.live(trainHead, [{ id: 1 }]) }));
    return train.run(['land', '--manifest', first.out, '--pr', '50', '--head', trainHead, '--main', 'main', '--live', file], f.repo, f.opts).problems.filter(problem => /^main's/.test(problem));
  };
  assert.deepEqual(land([{ id: 1, workflow: OTHER_WORKFLOW }]), [`main's required checks are still running at ${first.result.main.slice(0, 12)}: the train takes joiners until they finish (find, then join), then lands`], 'C17: land');
  assert.deepEqual(land([{ id: 1, event: 'push' }]), [], 'C1: land');
});

// A token without Actions (read) on a private repository: GitHub refuses the workflow runs (REST 403, or a
// GraphQL FORBIDDEN error on `checkSuite.workflowRun` with partial data). Every programme read stops and
// names the permission; none reads the checks as passed or done.
test('a refused workflow-runs read stops every programme check read, naming the Actions (read) permission', () => {
  const checks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
  const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const refusal = { code: 'CHECKS_NEED_ACTIONS_READ', message: /needs the Actions \(read\) permission/ };
  const { check_runs: checkRuns } = facts.rest([{ id: 1 }]);
  const restAnswers = {
    'repos/owner/a/pulls/7': { number: 7, title: 't', body: '', state: 'open', draft: false, merged: false, head: { sha: HEAD }, base: { ref: 'main', repo: { default_branch: 'main' } } },
    [`repos/owner/a/commits/${HEAD}/check-runs?per_page=100`]: { total_count: checkRuns.length, check_runs: checkRuns },
    [`repos/owner/a/commits/${HEAD}/status`]: { total_count: 0, statuses: [] },
  };
  const restRefused = (method, endpoint) => (endpoint.startsWith('repos/owner/a/actions/runs')
    ? { status: 403, json: { message: 'Resource not accessible by integration' } } : { status: 200, json: restAnswers[endpoint] });
  assert.throws(() => new ProgrammeGraphReader({ repository: 'owner/a', transport: { request: restRefused } }).restPullRequest(7), refusal, 'REST fallback');
  // GraphQL: the rollup's workflow run is refused and comes back null beside the error.
  const forbidden = prefix => ({ type: 'FORBIDDEN', path: [...prefix, 'checkSuite', 'workflowRun'], message: 'Resource not accessible by integration' });
  const node = { ...facts.rollup([{ id: 1 }])[0], checkSuite: { app: { databaseId: checks.ACTIONS_APP }, workflowRun: null } };
  const commit = { oid: HEAD, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [node] } } };
  const pull = { number: 7, title: 't', body: '', state: 'OPEN', isDraft: false, merged: false, headRefOid: HEAD, headRefName: 'pr-7', baseRefName: 'main', mergeable: 'MERGEABLE',
    files: { pageInfo: { hasNextPage: false }, nodes: [] }, comments: { nodes: [] }, commits: { nodes: [{ commit }] } };
  const graphqlRefused = path => () => ({ status: 200, json: { data: { repository: { defaultBranchRef: { name: 'main', target: { oid: OTHER, committedDate: '2026-12-01T00:00:00Z', ...commit } }, p7: pull, pullRequest: pull } }, errors: [forbidden(path)] } });
  const reader = request => new ProgrammeGraphReader({ repository: 'owner/a', transport: { request, graphql: (query, variables) => GitHubTransport.prototype.graphql.call({ request }, query, variables) } });
  const rollupPath = ['repository', 'p7', 'commits', 'nodes', 0, 'commit', 'statusCheckRollup', 'contexts', 'nodes', 0];
  assert.throws(() => reader(graphqlRefused(rollupPath)).pullRequests([7]), refusal, 'batched pull requests');
  assert.throws(() => reader(graphqlRefused(rollupPath)).boardingFacts([7]), refusal, 'boarding');
  assert.throws(() => reader(graphqlRefused(['repository', 'pullRequest', ...rollupPath.slice(2)])).pullRequest(7), refusal, 'one pull request');
  // The cloud sweep's request counter and the installation's token router answer GraphQL the same way.
  const { SweepRequests } = require('../../skills/github-program-reconciler/scripts/programme-sweep.cjs');
  const { InstallationTransport } = require('../../skills/github-program-reconciler/scripts/programme-installation.cjs');
  for (const [what, graphql] of [['sweep', SweepRequests.prototype.graphql], ['installation', InstallationTransport.prototype.graphql]]) {
    const request = graphqlRefused(['repository', 'pullRequest', ...rollupPath.slice(2)]);
    assert.throws(() => graphql.call({ request }, 'query', {}), refusal, what);
  }
  // Another GraphQL error is not called a missing permission.
  const other = () => ({ status: 200, json: { data: null, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: 'Could not resolve' }] } });
  assert.throws(() => reader(other).boardingFacts([7]), { code: 'BOARDING_UNREAD' });
  assert.equal(checks.runsRefused([{ type: 'FORBIDDEN', path: ['repository', 'p7', 'files'] }]), false, 'a refusal elsewhere is not the runs read');
});

// A token GitHub hides the workflow runs from without refusing them: REST answers the runs list with
// none (the endpoint documents only 200 and 304), or GraphQL leaves `checkSuite.workflowRun` null with no
// error (the schema lets it be null, and GitHub's documentation does not say how GraphQL answers a field
// an App may not read). GitHub Actions check runs with not one workflow run beside them read as that
// refusal, never as "no runs". No Actions check run at all, or one unplaced run beside a placed one
// (C15), reads as before. Red on the parent: every read returned the checks, and the required check read
// unknown without naming the permission.
test('an empty workflow-runs answer beside GitHub Actions check runs stops every read, naming the Actions (read) permission', () => {
  const checks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
  const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const refusal = { code: 'CHECKS_NEED_ACTIONS_READ', message: /needs the Actions \(read\) permission/ };
  const hidden = [{ id: 1, joined: false }, { id: 2, name: 'lint', status: 'in_progress', conclusion: null, joined: false }, { id: 3, app: 99 }];
  const placed = [{ id: 1, joined: false }, { id: 2, workflow: OTHER_WORKFLOW }];
  const kept = [['no check run at all', []], ['only another app\'s run', [{ id: 1, app: 99 }]], ['C15: one unplaced run beside a placed one', placed], ['C1', [{ id: 1 }]]];
  // The shared REST read (the merge card check and the refresh landing).
  // `stray`: one more workflow run, from a check suite no check run is in.
  const restGet = (runs, stray = false) => endpoint => {
    const { check_runs: checkRuns, workflow_runs: listed } = facts.rest(runs);
    const workflowRuns = stray ? [...listed, { id: 47559999999, check_suite_id: 1, event: 'push', path: OTHER_WORKFLOW, status: 'completed', conclusion: 'success' }] : listed;
    if (endpoint.includes('/check-runs')) return { total_count: checkRuns.length, check_runs: checkRuns };
    if (endpoint.includes('/actions/runs')) return { total_count: workflowRuns.length, workflow_runs: workflowRuns };
    return { total_count: 0, statuses: [] };
  };
  assert.throws(() => checks.readRest(restGet(hidden), 'owner/a', HEAD), refusal, 'shared REST read');
  for (const [what, runs] of kept) assert.equal(checks.readRest(restGet(runs), 'owner/a', HEAD).contexts.length, runs.length, `shared REST read: ${what}`);
  // A runs list that places none of the check runs is not a hidden one: the checks read unknown, as before.
  const stray = checks.readRest(restGet(hidden, true), 'owner/a', HEAD).contexts;
  assert.equal(checks.checkResults(stray, ['validate'], new Map([['validate', '.github/workflows/validate.yml']])).get('validate').result, 'unknown', 'a runs list that places none');
  // The programme's REST fallback.
  const restPull = (runs, stray = false) => {
    const get = restGet(runs, stray);
    const request = (method, endpoint) => ({ status: 200, json: endpoint === 'repos/owner/a/pulls/7'
      ? { number: 7, title: 't', body: '', state: 'open', draft: false, merged: false, head: { sha: HEAD }, base: { ref: 'main', repo: { default_branch: 'main' } } } : get(endpoint) });
    return new ProgrammeGraphReader({ repository: 'owner/a', transport: { request } }).restPullRequest(7);
  };
  assert.throws(() => restPull(hidden), refusal, 'REST fallback');
  for (const [what, runs] of kept) assert.equal(restPull(runs).contexts.length, runs.length, `REST fallback: ${what}`);
  assert.equal(restPull(hidden, true).contexts.length, hidden.length, 'REST fallback: a runs list that places none');
  // The programme's GraphQL reads: every workflow run comes back null, with no error.
  const commit = runs => ({ oid: HEAD, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: facts.rollup(runs) } } });
  const pull = runs => ({ number: 7, title: 't', body: '', state: 'OPEN', isDraft: false, merged: false, headRefOid: HEAD, headRefName: 'pr-7', baseRefName: 'main', mergeable: 'MERGEABLE',
    files: { pageInfo: { hasNextPage: false }, nodes: [] }, comments: { nodes: [] }, commits: { nodes: [{ commit: commit(runs) }] } });
  const answered = (prRuns, mainRuns = [{ id: 1 }]) => {
    const request = facts.answering(sha => facts.rollup(sha === HEAD ? prRuns : mainRuns), () => ({ status: 200, json: { data: { repository: { defaultBranchRef: { name: 'main', target: { committedDate: '2026-12-01T00:00:00Z', ...commit(mainRuns), oid: OTHER } }, p7: pull(prRuns), pullRequest: pull(prRuns) } } } }), 'owner/a');
    return new ProgrammeGraphReader({ repository: 'owner/a', transport: { request, graphql: (query, variables) => GitHubTransport.prototype.graphql.call({ request }, query, variables) } });
  };
  assert.throws(() => answered(hidden).pullRequests([7]), refusal, 'batched pull requests');
  assert.throws(() => answered(hidden).boardingFacts([7]), refusal, 'boarding: the pull request');
  assert.throws(() => answered([{ id: 1 }], hidden).boardingFacts([7]), refusal, 'boarding: main');
  assert.throws(() => answered(hidden).pullRequest(7), refusal, 'one pull request');
  for (const [what, runs] of kept) {
    assert.equal(answered(runs).pullRequests([7]).get(7).contexts.length, runs.length, `batched pull requests: ${what}`);
    assert.equal(answered(runs).pullRequest(7).contexts.length, runs.length, `one pull request: ${what}`);
    assert.equal(answered([{ id: 1 }], runs).boardingFacts([7]).main.contexts.length, runs.length, `boarding: main: ${what}`);
  }
  // The merge-train finder's gh reads (train `land` reads through them) and its --live facts.
  const ghRuns = runs => args => {
    const endpoint = args.find(arg => arg.startsWith('repos/')) || '';
    const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
    const lines = list => ({ stdout: list.map(item => JSON.stringify(item)).join('\n') });
    if (endpoint.includes('/check-runs')) return lines(checkRuns);
    if (endpoint.includes('/actions/runs')) return lines(workflowRuns);
    return lines([]);
  };
  const finderFile = path.resolve(__dirname, '..', 'scripts', 'toolkit-merge-train-finder.cjs');
  const finderRead = runs => withGh(finderFile, ghRuns(runs)).readCommitChecks('owner/a', HEAD);
  const { liveChecks } = require(finderFile);
  assert.throws(() => finderRead(hidden), refusal, 'finder');
  assert.throws(() => liveChecks(facts.live(HEAD, hidden), HEAD), refusal, 'finder --live');
  for (const [what, runs] of kept) {
    assert.equal(finderRead(runs).length, runs.length, `finder: ${what}`);
    assert.equal(liveChecks(facts.live(HEAD, runs), HEAD).length, runs.length, `finder --live: ${what}`);
  }
});

// GitHub answers a spent rate limit with 403 too (primary: a "rate limit exceeded" message and
// x-ratelimit-remaining 0; secondary: its own message, often with retry-after), or with 429. That is a
// rate limit, not the missing permission: the read still stops (GH_FAILED), but never names Actions (read).
// Red on the parent: every 403 or 404 on the workflow runs was called the missing permission.
const RATE_LIMITED = [
  ['the primary rate limit', { status: 403, json: { message: 'API rate limit exceeded for installation ID 12345.' }, headers: { 'x-ratelimit-remaining': '0' } }],
  ['the secondary rate limit', { status: 403, json: { message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' }, headers: { 'retry-after': '60' } }],
  ['a spent limit shown only by its headers', { status: 403, json: { message: 'Forbidden' }, headers: { 'x-ratelimit-remaining': '0' } }],
  ['a 429', { status: 429, json: { message: 'Too many requests' } }],
];
const REFUSED = [
  ['an App token without Actions (read)', { status: 403, json: { message: 'Resource not accessible by integration' }, headers: { 'x-ratelimit-remaining': '4000' } }],
  ['a fine-grained token without it', { status: 403, json: { message: 'Resource not accessible by personal access token' } }],
  ['a private repository it cannot see', { status: 404, json: { message: 'Not Found' } }],
];

test('a rate-limited workflow-runs read is named as GitHub\'s rate limit, never as the missing Actions (read) permission', () => {
  const { check_runs: checkRuns } = facts.rest([{ id: 1 }]);
  const answers = {
    'repos/owner/a/pulls/7': { number: 7, title: 't', body: '', state: 'open', draft: false, merged: false, head: { sha: HEAD }, base: { ref: 'main', repo: { default_branch: 'main' } } },
    [`repos/owner/a/commits/${HEAD}/check-runs?per_page=100`]: { total_count: checkRuns.length, check_runs: checkRuns },
    [`repos/owner/a/commits/${HEAD}/status`]: { total_count: 0, statuses: [] },
  };
  // GitHubTransport.parse keeps the headers beside the answer, not in it.
  const answer = ({ status, json, headers = {} }) => Object.defineProperty({ status, json }, 'headers', { value: headers, enumerable: false });
  const read = runs => new ProgrammeGraphReader({ repository: 'owner/a', transport: { request: (method, endpoint) => (endpoint.startsWith('repos/owner/a/actions/runs')
    ? answer(runs) : { status: 200, json: answers[endpoint] }) } }).restPullRequest(7);
  for (const [what, runs] of RATE_LIMITED) {
    assert.throws(() => read(runs), error => error.code === 'GH_FAILED' && !/Actions \(read\)/.test(error.message), what);
  }
  for (const [what, runs] of REFUSED) assert.throws(() => read(runs), { code: 'CHECKS_NEED_ACTIONS_READ', message: /needs the Actions \(read\) permission/ }, what);
});

// The person's own `gh` sign-in reads the checks for the merge-train finder and `land` (gh api
// --paginate), the refresh landing and the merge card check (gh api): gh prints GitHub's message and
// status on stderr, which each wrapper keeps on the error it throws as `answer`. A refused workflow-runs
// read stops naming the permission; a rate limit or any other failure stays the error it was. Each
// wrapper runs for real here against a stand-in `gh` that answers as GitHub's CLI does.
const GH_REFUSED = ['gh: Resource not accessible by integration (HTTP 403)', 'gh: Not Found (HTTP 404)'];
const GH_NOT_REFUSED = ['gh: API rate limit exceeded for user ID 1. (HTTP 403)', 'gh: You have exceeded a secondary rate limit. (HTTP 403)', 'gh: Server Error (HTTP 502)', 'error connecting to api.github.com'];

// Loads `file` afresh with every `gh` it starts answered by `answer(args)` ({ status, stdout, stderr });
// git and every other program run for real. `swaps` replaces modules the file requires by relative name.
function withGh(file, answer, swaps = {}) {
  const Module = require('node:module');
  const vm = require('node:vm');
  const real = require('node:child_process');
  const spawnSync = (command, args, options) => (/^gh(\.exe)?$/i.test(path.basename(String(command)))
    ? { status: 0, stdout: '', stderr: '', ...answer(args) } : real.spawnSync(command, args, options));
  const dir = path.dirname(file);
  const local = name => {
    if (name === 'node:child_process') return { ...real, spawnSync };
    if (Object.hasOwn(swaps, name)) return swaps[name];
    return require(name.startsWith('.') ? path.resolve(dir, name) : name);
  };
  local.main = null;
  const loaded = { exports: {} };
  vm.runInThisContext(Module.wrap(fs.readFileSync(file, 'utf8').replace(/^#!.*/, '')), { filename: file })(loaded.exports, local, loaded, file, dir);
  return loaded.exports;
}

// GitHub as gh shows it: the pull request and empty check lists, and the workflow runs answered by
// `runs` (gh's stderr on a failed read). --paginate --jq prints one value a line, so an empty list is
// no output.
const ghAnswer = (runs, pulls = {}) => args => {
  const endpoint = args.find(arg => arg.startsWith('repos/')) || '';
  if (endpoint.includes('/actions/runs')) return { status: 1, stderr: runs };
  const pull = /\/pulls\/(\d+)$/.exec(endpoint);
  if (pull) return { stdout: JSON.stringify(pulls[pull[1]]) };
  if (args.includes('--paginate')) return { stdout: '' };
  if (endpoint.includes('/check-runs')) return { stdout: JSON.stringify({ total_count: 0, check_runs: [] }) };
  if (endpoint.includes('/status')) return { stdout: JSON.stringify({ total_count: 0, statuses: [] }) };
  return { status: 1, stderr: `gh: unexpected read ${endpoint} (HTTP 418)` };
};
const SCRIPTS = path.resolve(__dirname, '..', 'scripts');

test('a refused workflow-runs read through each gh wrapper names the Actions (read) permission; a rate limit or other failure does not', () => {
  const checks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
  const named = /needs the Actions \(read\) permission/;
  // The merge-train finder (and land): gh api --paginate.
  for (const stderr of GH_REFUSED) {
    const finder = withGh(path.join(SCRIPTS, 'toolkit-merge-train-finder.cjs'), ghAnswer(stderr));
    assert.throws(() => finder.readCommitChecks('owner/a', HEAD), error => error.code === checks.RUNS_REFUSED_CODE && named.test(error.message), `finder: ${stderr}`);
  }
  for (const stderr of GH_NOT_REFUSED) {
    const finder = withGh(path.join(SCRIPTS, 'toolkit-merge-train-finder.cjs'), ghAnswer(stderr));
    assert.throws(() => finder.readCommitChecks('owner/a', HEAD), error => error.code === undefined && !named.test(error.message) && error.message.includes(stderr), `finder: ${stderr}`);
  }
  // The refresh landing: gh api through its full path, read page by page.
  const refresh = stderr => withGh(path.join(SCRIPTS, 'toolkit-cloud-workflows-refresh.cjs'), ghAnswer(stderr), { './claude-process-launch.cjs': { resolvePathExecutable: name => name } });
  for (const stderr of GH_REFUSED) {
    assert.throws(() => checks.readRest(refresh(stderr).ghApi, 'owner/a', HEAD), error => error.code === checks.RUNS_REFUSED_CODE && named.test(error.message), `refresh: ${stderr}`);
  }
  for (const stderr of GH_NOT_REFUSED) {
    assert.throws(() => checks.readRest(refresh(stderr).ghApi, 'owner/a', HEAD), error => error.name === 'RefreshError' && !named.test(error.message), `refresh: ${stderr}`);
  }
  // The merge card check: gh api, exit 2 either way, naming the permission only on a refusal.
  const card = stderr => {
    const err = [];
    const pulls = { 7: { state: 'open', merged: false, head: { sha: HEAD }, base: { sha: OTHER }, body: 'UAT: NOT_REQUIRED (internal)\n' } };
    const code = withGh(path.join(SCRIPTS, 'toolkit-merge-card-ready.cjs'), ghAnswer(stderr, pulls)).main(['--repo', 'owner/a', '--pr', '7', '--head', HEAD],
      { stdout: { write: () => {} }, stderr: { write: text => err.push(text) }, scope: () => ({ eligible: true, reasons: [] }), binding: () => ({ repository: 'owner/a', required: ['validate'] }) });
    return { code, err: err.join('') };
  };
  for (const stderr of GH_REFUSED) {
    const result = card(stderr);
    assert.deepEqual([result.code, named.test(result.err)], [2, true], `card: ${stderr}: ${result.err}`);
  }
  for (const stderr of GH_NOT_REFUSED) {
    const result = card(stderr);
    assert.equal(result.code, 2, `card: ${stderr}`);
    assert.match(result.err, /^Merge card check could not finish: GitHub could not be read for repos\/owner\/a\/actions\/runs\. /, `card: ${stderr}`);
    assert.doesNotMatch(result.err, named, `card: ${stderr}`);
  }
});

// Train `land` reads main's checks and the train pull request's own through the finder's gh reads. Red
// before the follow-ups: a refused workflow-runs read said only "read them again".
test('train land names the Actions (read) permission when GitHub refuses the workflow runs, and not on a rate limit', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const first = built(f, [f.member(1, one)]);
  const trainHead = first.result.head;
  const land = stderr => {
    const answer = ghAnswer(stderr, { 50: { state: 'open', merged: false, head: { sha: trainHead }, body: '' }, 1: { state: 'open', merged: false, head: { sha: one }, body: MEMBER_BODY } });
    const finder = withGh(path.join(SCRIPTS, 'toolkit-merge-train-finder.cjs'), answer);
    const loaded = withGh(path.join(SCRIPTS, 'toolkit-merge-train.cjs'), answer, { './toolkit-merge-train-finder.cjs': finder });
    return loaded.run(['land', '--manifest', first.out, '--pr', '50', '--head', trainHead, '--main', 'main'], f.repo, f.opts);
  };
  const lines = result => result.problems.filter(problem => /checks at [0-9a-f]{12} could not be read/.test(problem));
  const refused = land(GH_REFUSED[0]);
  assert.equal(refused.ok, false);
  const permission = 'GitHub refused the workflow runs at the head, or gave none beside its GitHub Actions check runs; they say which workflow made each check run, and the token needs the Actions (read) permission. No check reads as passed or done without them';
  assert.deepEqual(lines(refused), [
    `main's checks at ${first.result.main.slice(0, 12)} could not be read: ${permission}, then land`,
    `the train pull request's checks at ${trainHead.slice(0, 12)} could not be read: ${permission}, then land`,
  ], refused.problems.join('\n'));
  const limited = land(GH_NOT_REFUSED[0]);
  assert.equal(limited.ok, false);
  assert.deepEqual(lines(limited), [
    `main's checks at ${first.result.main.slice(0, 12)} could not be read: read them again, then land`,
    `the train pull request's checks at ${trainHead.slice(0, 12)} could not be read: read them again, then land`,
  ], limited.problems.join('\n'));
});

// find's --live facts: one ready pull request (#7) with a PASS at its head, the given checks there, and
// the same checks at main's head (committed long ago, so a check with no run there is not running).
function findFacts(f, number, head, runs, statuses) {
  const G1 = 'Route: host-verified opus-5.6/high pin=owner-claude/BUILDER';
  const G2 = 'Route: host-verified opus-5.6/xhigh pin=owner-claude/opus';
  const file = path.join(f.root, `facts-${number}-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({
    default_branch: 'main', viewer: 'example-builder',
    pulls: [{ number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: head }, body: `Change.\n\n${G1}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #1` }],
    comments: { [number]: [{ body: `Toolkit-G2: PASS ${head} tier=NORMAL\n${G2}\nLows: 0\nMediums: 0`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-12-06T08:00:00Z' }] },
    files: { [number]: ['b.txt'] },
    ...facts.live(head, runs, statuses), ...facts.live(null, runs, statuses), main_committed_at: '2026-12-01T00:00:00Z',
  }));
  return file;
}

// Points the fixture's merged binding at a default-branch commit holding `files` (null: a commit git
// cannot read here), for the local merge paths, which read the workflows with git at that commit.
function bindWorkflows(repo, registryOptions, files = facts.WORKFLOWS) {
  facts.bindAt(repo, registryOptions, files ? facts.workflowsCommit(repo, files) : 'e'.repeat(40));
}

test('the merge-train finder boards only C1, C8, C8b, C19 and C20, and main\'s CI runs only while a deciding run, a status or an unplaced run does', t => {
  const f = fixture(t);
  const head = f.branch('pr-7', { 'b.txt': 'b\n' });
  bindWorkflows(f.repo, f.opts.registryOptions);
  const find = (id, runs, statuses) => train.run(['find', '--out', path.join(f.root, `found-${id}.json`), '--live', findFacts(f, 7, head, runs, statuses)], f.repo, f.opts);
  for (const [id, what, runs, statuses, , result, running] of CASES) {
    const found = find(id, runs, statuses);
    const boards = result === 'passed';
    // One ready pull request with main free merges alone; any other is skipped with its reason.
    assert.equal(found.skipped.some(line => /^#7: required checks not green: validate$/.test(line)), !boards, `${id} ${what}: ${JSON.stringify(found.skipped)}`);
    assert.equal(found.main_ci, running ? 'running' : 'done', `${id} ${what}: main's CI`);
  }
  for (const [id, what, files, , runs, state] of PRODUCER_CASES) {
    bindWorkflows(f.repo, f.opts.registryOptions, files);
    const found = find(id, runs, []);
    assert.equal(found.ready.includes('#7'), state === 'GREEN', `${id} ${what}: ${JSON.stringify(found)}`);
    if (state === 'UNKNOWN') assert.deepEqual(found.skipped, ['#7: the default branch\'s workflow files could not be read here (git at the commit the merged binding was read from), so no required check reads passed: run refresh governance, then find again'], id);
  }
});

// Train `land` refuses a train while the merged binding lists no required check; the finder boards
// nothing then either, naming why. Red on the parent: the finder read an empty list as every check green.
test('the merge-train finder boards nothing while the merged binding lists no required check, as land refuses', t => {
  const f = fixture(t);
  const head = f.branch('pr-7', { 'b.txt': 'b\n' });
  f.governed(null, { required_checks: [] });
  const found = train.run(['find', '--out', path.join(f.root, 'found-empty.json'), '--live', findFacts(f, 7, head, [{ id: 1 }], [])], f.repo, f.opts);
  assert.deepEqual(found.ready, []);
  assert.equal(found.written, false);
  assert.deepEqual(found.skipped, ['#7: the merged binding lists no required check, so nothing shows it passes CI: set the required checks (refresh governance)']);
});

// The refresh landing's decision for refresh pull request #7 at HEAD with these checks. `runsError`: the
// error the person's gh sign-in throws for the workflow-runs read instead.
function refreshDecide(ctx, runs, statuses, { cut = false, runsError = null } = {}) {
  const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
  const github = endpoint => {
    const slug = refreshFixture.SLUG;
    if (endpoint.startsWith(`repos/${slug}/pulls?state=open`)) return [{ number: 7, head: { ref: REFRESH_BRANCH, sha: HEAD, repo: { full_name: slug, owner: { type: 'User' } } }, base: { ref: 'main' } }];
    if (endpoint === `repos/${slug}/actions/variables/TOOLKIT_REF`) return null;
    if (endpoint === `repos/${slug}/commits/${HEAD}/check-runs?per_page=100&page=1`) return { total_count: checkRuns.length + (cut ? 1 : 0), check_runs: checkRuns };
    if (endpoint === `repos/${slug}/actions/runs?head_sha=${HEAD}&per_page=100&page=1`) {
      if (runsError) throw runsError;
      return { total_count: workflowRuns.length, workflow_runs: workflowRuns };
    }
    if (endpoint === `repos/${slug}/commits/${HEAD}/status`) return { total_count: statuses.length, statuses };
    throw new Error(`unexpected read ${endpoint}`);
  };
  return new RefreshLanding({ root: ctx.repo, registryOptions: ctx.registryOptions, github, fetch: () => true,
    proof: () => ({ prove: () => ({ proved: true, commit: 'c'.repeat(40), files: ['.github/workflows/plain-text.yml'] }) }) }).decide();
}

test('the refresh landing lands C1, C8, C8b, C19 and C20 only; a failed or missing check needs attention, a running one waits, an unreadable one holds', t => {
  const ctx = refreshFixture.context(t);
  bindWorkflows(ctx.repo, ctx.registryOptions);
  const routes = { passed: 'land', failed: 'attention', missing: 'attention', pending: 'wait', unknown: 'hold' };
  const decide = (runs, statuses, options) => refreshDecide(ctx, runs, statuses, options);
  for (const [id, what, runs, statuses, , result] of CASES) {
    const landing = decide(runs, statuses);
    assert.equal(landing.route, routes[result], `${id} ${what}: ${landing.line}`);
    if (result === 'missing') assert.match(landing.line, /validate has no GitHub Actions run from its own workflow file/, id);
  }
  for (const [id, what, files, , runs, state] of PRODUCER_CASES) {
    bindWorkflows(ctx.repo, ctx.registryOptions, files);
    const landing = decide(runs, []);
    assert.equal(landing.route, state === 'GREEN' ? 'land' : 'hold', `${id} ${what}: ${landing.line}`);
    if (state === 'UNKNOWN') assert.match(landing.line, /default branch's workflow files could not be read here/, id);
  }
  bindWorkflows(ctx.repo, ctx.registryOptions);
  const cut = decide([{ id: 1 }], [], { cut: true });
  assert.deepEqual([cut.route, /could not be read in full/.test(cut.line)], ['hold', true], `C16b cut short: ${cut.line}`);
});

// Red on the parent: a refused workflow-runs read held with "the pull request's checks could not be read"
// and no word of the permission.
test('the refresh landing holds on a refused workflow-runs read naming the Actions (read) permission, and on a rate limit without it', t => {
  const ctx = refreshFixture.context(t);
  // As toolkit-cloud-workflows-refresh.cjs ghApi throws it: its own line, and GitHub's answer from gh's stderr.
  const refused = (status, stderr) => Object.defineProperty(new Error(`GitHub refused GET repos/x/actions/runs (HTTP ${status}).`), 'answer', { value: { status, message: stderr } });
  for (const [status, stderr] of [[403, 'gh: Resource not accessible by integration (HTTP 403)'], [404, 'gh: Not Found (HTTP 404)']]) {
    const landing = refreshDecide(ctx, [{ id: 1 }], [], { runsError: refused(status, stderr) });
    assert.equal(landing.route, 'hold', stderr);
    assert.match(landing.line, /needs the Actions \(read\) permission/, stderr);
  }
  const limited = refreshDecide(ctx, [{ id: 1 }], [], { runsError: refused(403, 'gh: API rate limit exceeded for user ID 1. (HTTP 403)') });
  assert.equal(limited.route, 'hold');
  assert.doesNotMatch(limited.line, /Actions \(read\)/);
  assert.match(limited.line, /could not be read; try again at a later turn/);
});

// The merge card check (toolkit-merge-card-ready.cjs) posts the owner's card only when the pull request's
// required checks read GREEN at its head, through the same reader. Red on the parent: it read only the
// newest validate.yml run, so another app's failure (C3, C3b), a failing status (C4, C4b), a failing
// second workflow or pull request run (C6, C7), a skipped or neutral run (C11, C12) and a red second
// required check all read ready.
test('the merge card check is ready only when every required check reads GREEN at the head (C1 to C21)', () => {
  const card = require('../scripts/toolkit-merge-card-ready.cjs');
  const BODY = 'Change.\n\nUAT: NOT_REQUIRED (internal)\n';
  const check = (runs, statuses = [], { required = ['validate'], cut = false, runsError = null, producers = PRODUCERS } = {}) => {
    const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
    const github = route => {
      if (route === 'repos/owner/a/pulls/7') return { state: 'open', merged: false, head: { sha: HEAD }, base: { sha: OTHER }, body: BODY };
      if (route === `repos/owner/a/commits/${HEAD}/check-runs?per_page=100&page=1`) return { total_count: checkRuns.length + (cut ? 1 : 0), check_runs: checkRuns };
      if (route === `repos/owner/a/actions/runs?head_sha=${HEAD}&per_page=100&page=1`) {
        if (runsError) throw runsError;
        return { total_count: workflowRuns.length, workflow_runs: workflowRuns };
      }
      if (route === `repos/owner/a/commits/${HEAD}/status`) return { total_count: statuses.length, statuses };
      // The parent's one read: validate.yml's runs on the head, as GitHub lists them.
      if (route.startsWith(`repos/owner/a/actions/workflows/validate.yml/runs?head_sha=${HEAD}`)) {
        return { workflow_runs: workflowRuns.filter(run => run.path === '.github/workflows/validate.yml')
          .map(run => ({ ...run, head_sha: HEAD, created_at: new Date(Date.UTC(2026, 11, 6, 8, run.id % 1000)).toISOString() })) };
      }
      throw new Error(`unexpected read ${route}`);
    };
    return card.check({ repository: 'owner/a', number: 7, head: HEAD }, { github, scope: () => ({ eligible: true, reasons: [] }), binding: () => ({ repository: 'owner/a', required, producers }) });
  };
  const results = [...CASES.map(([id, what, runs, statuses, state]) => [id, what, state, check(runs, statuses)]),
    ...PRODUCER_CASES.map(([id, what, , producers, runs, state]) => [id, what, state, check(runs, [], { producers })])];
  for (const [id, what, state, result] of results) assert.equal(result.ready, state === 'GREEN', `${id} ${what}: ${result.reasons.join(' | ')}`);
  for (const [id, what, state, result] of results) assert.equal(result.checks.state, state, `${id} ${what}`);
  assert.ok(results.find(([id]) => id === 'C17')[3].reasons.includes('validate has no GitHub Actions run from its own workflow file on this head yet: wait for it to start and go green'), 'C17 names its reason');
  assert.ok(results.find(([id]) => id === 'C21')[3].reasons.some(reason => /^the default branch's workflow files could not be read here/.test(reason)), 'C21 names its reason');
  assert.equal(check([{ id: 1 }], [], { cut: true }).ready, false, 'C16b cut short');
  // Several required checks: a red plain-text beside a green validate holds the card, naming it.
  const two = check([{ id: 1 }, { id: 2, name: 'plain-text', workflow: '.github/workflows/plain-text.yml', conclusion: 'failure' }], [], { required: ['validate', 'plain-text'] });
  assert.equal(two.ready, false);
  assert.ok(two.reasons.some(reason => /^plain-text failed at this head/.test(reason)), two.reasons.join(' | '));
  // A body edit after the last green run starts a new run: still running, so the card waits.
  const edited = check([{ id: 1 }, { id: 2, status: 'in_progress', conclusion: null }]);
  assert.ok(edited.reasons.some(reason => /^validate is still running at this head: a body, title or branch change starts a new run; wait for it to go green/.test(reason)), edited.reasons.join(' | '));
  // With no required check listed, nothing shows the head passes CI.
  const none = check([{ id: 1 }], [], { required: [] });
  assert.equal(none.ready, false);
  assert.ok(none.reasons.some(reason => /lists no required check/.test(reason)), none.reasons.join(' | '));
  // A refused workflow-runs read cannot finish the check, and says which permission it needs.
  const refused = Object.defineProperty(new card.ReadError('GitHub could not be read for repos/owner/a/actions/runs'), 'answer', { value: { status: 403, message: 'gh: Resource not accessible by integration (HTTP 403)' } });
  assert.throws(() => check([{ id: 1 }], [], { runsError: refused }), error => error instanceof card.ReadError && /needs the Actions \(read\) permission/.test(error.message));
});

test('train land refuses unless the train pull request\'s own required checks are GREEN at --head', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const first = built(f, [f.member(1, one)]);
  const trainHead = first.result.head;
  const land = (runs, statuses = []) => {
    const file = path.join(f.root, `land-${Math.random().toString(16).slice(2)}.json`);
    // main is done (its head committed long ago with validate green there).
    fs.writeFileSync(file, JSON.stringify({ default_branch: 'main', merge_states: { 50: 'clean' }, 50: { state: 'OPEN', base: 'main', head: trainHead, body: '' }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY },
      ...facts.live(null, [{ id: 1, event: 'push' }]), main_committed_at: '2026-12-01T00:00:00Z', ...facts.live(trainHead, runs, statuses) }));
    return train.run(['land', '--manifest', first.out, '--pr', '50', '--head', trainHead, '--main', 'main', '--live', file], f.repo, f.opts);
  };
  bindWorkflows(f.repo, f.opts.registryOptions);
  const trainProblem = result => result.problems.filter(problem => /train pull request's (required )?checks|lists no required check|workflow files could not be read/.test(problem));
  const red = land([{ id: 1, conclusion: 'failure' }]);
  assert.equal(red.ok, false);
  assert.deepEqual(trainProblem(red), [`the train pull request's required checks are not green at ${trainHead.slice(0, 12)} (validate failed): land once they are green`]);
  // One row per outcome (each land re-runs verify, so the whole table would outrun the file's time budget;
  // the module and the other readers run every row).
  for (const [id, what, runs, statuses, state] of CASES.filter(([id]) => ['C2', 'C10', 'C15'].includes(id))) {
    const result = land(runs, statuses);
    assert.equal(trainProblem(result).length === 0, state === 'GREEN', `${id} ${what}: ${result.problems.join(' | ')}`);
  }
  assert.deepEqual(trainProblem(land([{ id: 1, workflow: OTHER_WORKFLOW }])), [`the train pull request's required checks are not green at ${trainHead.slice(0, 12)} (validate with no GitHub Actions run from its own workflow file): land once they are green`], 'C17');
  bindWorkflows(f.repo, f.opts.registryOptions, null);
  assert.deepEqual(trainProblem(land([{ id: 1 }])), [`the default branch's workflow files could not be read here (git at the commit the merged binding was read from), so no required check reads green at ${trainHead.slice(0, 12)}: run refresh governance, then land`], 'C21');
  bindWorkflows(f.repo, f.opts.registryOptions);
  const green = land([{ id: 1 }]);
  assert.deepEqual(green.problems, [], green.problems.join('\n'));
  assert.equal(green.ok, true);
  // With no required check listed, nothing shows the train passes CI.
  f.governed(null, { required_checks: [] });
  assert.match(trainProblem(land([{ id: 1 }]))[0] || '', /lists no required check/);
});

// The landed check (main's push checks at a landed commit) passes a required check only from its own
// workflow file too: C17 reads no run there, C21 cannot read green; C19 and C20 read green.
test('the landed check reads main green only from each required check\'s own workflow file (C17 to C21)', async t => {
  const landed = require('../scripts/toolkit-landed-check.cjs');
  const f = fixture(t);
  const merge = 'c'.repeat(40);
  const check = async runs => {
    const file = path.join(f.root, `landed-${Math.random().toString(16).slice(2)}.json`);
    fs.writeFileSync(file, JSON.stringify({ 12: { state: 'MERGED', merge_commit_sha: merge }, committed_at: { [merge]: '2026-12-01T00:00:00Z' },
      ...facts.live(merge, runs.map(run => ({ event: 'push', ...run }))) }));
    return landed.run(['--pr', '12', '--wait', '0', '--live', file], f.repo, { registryOptions: f.opts.registryOptions });
  };
  bindWorkflows(f.repo, f.opts.registryOptions);
  for (const [id, what, runs, , state] of CASES.filter(([id]) => ['C1', 'C17', 'C18', 'C19'].includes(id))) {
    const result = await check(runs);
    assert.equal(result.state, { GREEN: 'green', RED: 'red', PENDING: 'none' }[state], `${id} ${what}: ${result.summary}`);
  }
  for (const [id, what, files, , runs, state] of PRODUCER_CASES) {
    bindWorkflows(f.repo, f.opts.registryOptions, files);
    const result = await check(runs);
    assert.equal(result.state, state === 'GREEN' ? 'green' : 'unread', `${id} ${what}: ${result.summary}`);
    if (state === 'UNKNOWN') assert.match(result.summary, /the default branch's workflow files could not be read here/, id);
  }
});

// One run family per head. A required check's workflow runs on pull requests and on pushes to main only:
// a push to any other branch or a tag lands on a pull request's head (or main's) as a second producer of
// the same name, which GitHub calls ambiguous and the reader above must then read twice. Branch and tag
// pushes are scanned by the push scan workflow, under its own job name that no rule requires.
// Red on the parent: plain-text and personal-data also ran on push to every branch, and personal-data on
// every tag.
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const TEMPLATES = path.join(REPO_ROOT, 'skills', 'secure-ci-cd', 'templates', 'github-actions');
// The `on:` block of a workflow as { event: { filter: [values] } }; a line it cannot place throws, so a
// trigger written another way is read, not passed.
function triggersOf(text) {
  const block = /^on:[ \t]*\n((?:[ \t]+[^\n]*\n|\n)*)/m.exec(text.replace(/\r\n/g, '\n'));
  assert.ok(block, 'the workflow has an on: block');
  const values = raw => raw.replace(/^\[|\]$/g, '').split(',').map(value => value.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  const out = {};
  let event = null, filter = null;
  for (const line of block[1].split('\n')) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    let match;
    if ((match = /^ {2}([\w-]+):[ \t]*$/.exec(line))) { event = match[1]; filter = null; out[event] = {}; }
    else if (event && (match = /^ {4}([\w-]+):[ \t]*(.*)$/.exec(line))) { filter = match[1]; out[event][filter] = values(match[2]); }
    else if (filter && (match = /^ {6}- (.+)$/.exec(line))) out[event][filter].push(...values(match[1]));
    else assert.fail(`unread trigger line: ${line}`);
  }
  return out;
}
const jobNames = text => [...(text.replace(/\r\n/g, '\n').split(/^jobs:[ \t]*$/m)[1] || '').matchAll(/^ {2}([\w-]+):[ \t]*$/gm)].map(match => match[1]);
const ONCE_PER_HEAD = event => {
  const { pull_request: pullRequest, push, ...other } = event;
  assert.deepEqual(Object.keys(other), [], 'no trigger but pull_request and push to main');
  assert.ok(pullRequest, 'runs on pull requests');
  assert.deepEqual(Object.keys(pullRequest).filter(filter => filter !== 'types'), [], 'every pull request, any branch');
  assert.deepEqual(push, { branches: ['main'] }, 'push to main only: no other branch, no tag');
};

test('each required check runs once per head: on pull requests and on pushes to main only', () => {
  const binding = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.github', 'toolkit-programme.json'), 'utf8'));
  const dir = path.join(REPO_ROOT, '.github', 'workflows');
  const workflows = fs.readdirSync(dir).filter(file => /\.ya?ml$/.test(file)).map(file => ({ file, text: fs.readFileSync(path.join(dir, file), 'utf8') }));
  assert.deepEqual([...binding.required_checks].sort(), ['personal-data', 'plain-text', 'tests', 'validate']);
  for (const name of binding.required_checks) {
    const owners = workflows.filter(entry => jobNames(entry.text).includes(name));
    assert.equal(owners.length, 1, `${name} is a job in one workflow`);
    ONCE_PER_HEAD(triggersOf(owners[0].text));
  }
  // The shipped templates every governed repository copies carry the same triggers.
  for (const file of ['plain-text.yml', 'personal-data-guard.yml']) ONCE_PER_HEAD(triggersOf(fs.readFileSync(path.join(TEMPLATES, file), 'utf8')));
});

test('the push scan workflow scans other branches and every tag under a name no rule requires', () => {
  const binding = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.github', 'toolkit-programme.json'), 'utf8'));
  const text = fs.readFileSync(path.join(TEMPLATES, 'personal-data-push.yml'), 'utf8').replace(/\r\n/g, '\n');
  assert.deepEqual(triggersOf(text), { push: { 'branches-ignore': ['main'], tags: ['**'] } });
  assert.deepEqual(jobNames(text), ['personal-data-push']);
  for (const name of binding.required_checks) assert.ok(!jobNames(text).includes(name), `${name} is not a job here`);
  assert.match(text, /^permissions:\n {2}contents: read\n/m);
  assert.match(text, /run: node \.github\/scripts\/personal-data-guard\.cjs ci\n$/);
  // The guard template and this one run the same steps with the same pins; only the triggers and the
  // job's name differ.
  const steps = body => body.replace(/\r\n/g, '\n').split(/^ {4}steps:$/m)[1];
  assert.equal(steps(text), steps(fs.readFileSync(path.join(TEMPLATES, 'personal-data-guard.yml'), 'utf8')));
  // This repository carries it as a managed copy, as any governed repository does.
  const installer = require('../../skills/secure-ci-cd/scripts/install-personal-data-guard.cjs');
  assert.equal(installer.workflowState(fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'personal-data-push.yml'), 'utf8'), 'personal-data-push').state, 'current');
  assert.ok(installer.WORKFLOWS.includes('personal-data-push'));
});
