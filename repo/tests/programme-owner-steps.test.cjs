'use strict';

// The owner steps the turn-end check reminds about (programme-owner-steps.cjs): one entry per task
// waiting on the owner, the Toolkit version a test needs read at the head it is owed at.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { carryReader, ownerSteps, versionReader, VERSION_PATH } = require('../../skills/github-program-reconciler/scripts/programme-owner-steps.cjs');

const MERGE = '3'.repeat(40);
const OTHER = '4'.repeat(40);
const PR_HEAD = 'c'.repeat(40);

function world(changes, attention = []) {
  const outcomes = Object.keys(changes).map((issue, i) => ({ issue: Number(issue), class: 'COMMITTED', parent: 421, order: i + 1 }));
  const parent = { ...state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes }), attention };
  const docs = new Map(outcomes.map(outcome => {
    const child = { ...state.newChild({ repository: 'acme/app', outcome }), lifecycle: 'ACTIVE' };
    changes[outcome.issue](child);
    return [outcome.issue, child];
  }));
  return { parent, docs };
}

const agent = (child, stateName, head = MERGE) => { child.private = { ...child.private, agent_uat: { state: stateName, at_head: head, evidence: 'agent run' } }; };
const owed = (child, pr, head = MERGE) => { Object.assign(child.pr, { number: pr, state: 'MERGED', head: PR_HEAD }); Object.assign(child.uat, { state: 'PENDING', at_head: head }); };

// A fake GitHub that serves version.json at given heads and counts the reads.
function versions(byHead) {
  const reads = [];
  const transport = { request(method, path) {
    reads.push(path);
    const match = /^repos\/acme\/app\/contents\/(.+)\?ref=([0-9a-f]{40})$/.exec(path);
    if (method !== 'GET' || !match || match[1] !== VERSION_PATH) return { status: 400, json: null };
    const value = byHead[match[2]];
    if (value === undefined) return { status: 404, json: { message: 'Not Found' } };
    if (value instanceof Error) throw value;
    if (typeof value === 'number') return { status: value, json: null };
    return { status: 200, json: { content: Buffer.from(JSON.stringify({ version: value })).toString('base64'), encoding: 'base64' } };
  } };
  return { transport, reads };
}

test('1.1 #1456 shape: agent UAT PASSED, the owner\'s UAT owed at a merge whose version.json says 3.213.3', () => {
  const { parent, docs } = world({ 1456: child => { owed(child, 1590); agent(child, 'PASSED'); } });
  const { transport } = versions({ [MERGE]: '3.213.3' });
  assert.deepEqual(ownerSteps({ parent, docs, versionAt: versionReader({ transport, repository: 'acme/app' }) }),
    [{ issue: 1456, kind: 'uat', pr: 1590, at_head: MERGE, needs: '3.213.3' }]);
});

test('1.2 a decision, a close OK, an agent-owed UAT, a UAT after a gate at work and a finished task', () => {
  const closeFinding = { id: 'a'.repeat(12), code: 'OWNER_OK_CLOSE', issue: 702, state: 'acknowledged', head: MERGE, first_seen: '2026-11-29T00:00:00Z', changed_at: '2026-11-29T00:00:00Z' };
  const { parent, docs } = world({
    701: child => { Object.assign(child.gate, { role: 'G2', state: 'WAITING_OWNER', assignment: { id: 'a-701', role: 'G2' } }); Object.assign(child.pr, { number: 801, state: 'OPEN', head: PR_HEAD }); },
    702: child => { owed(child, 802); agent(child, 'PASSED'); },
    703: child => { owed(child, 803); },
    704: child => { owed(child, 804); agent(child, 'FAILED'); },
    705: child => { owed(child, 805); agent(child, 'PASSED'); Object.assign(child.gate, { role: 'G1', state: 'ACTIVE', assignment: { id: 'a-705', role: 'G1' } }); },
    706: child => { owed(child, 806); agent(child, 'PASSED'); child.lifecycle = 'DONE'; },
    707: child => { owed(child, 807); agent(child, 'OWNER_ONLY'); },
  }, [closeFinding]);
  const { transport, reads } = versions({ [MERGE]: '3.213.3' });
  assert.deepEqual(ownerSteps({ parent, docs, owed: new Map(), versionAt: versionReader({ transport, repository: 'acme/app' }) }), [
    { issue: 701, kind: 'decision', pr: 801, at_head: PR_HEAD, needs: null },
    { issue: 702, kind: 'close_ok', pr: 802, at_head: MERGE, needs: null },
    { issue: 707, kind: 'uat', pr: 807, at_head: MERGE, needs: '3.213.3' },
  ]);
  assert.equal(reads.length, 1, 'one read for the one UAT head');
  // A disposed (closed) OWNER_OK_CLOSE no longer makes it a close OK.
  parent.attention = [{ ...closeFinding, state: 'disposed' }];
  assert.equal(ownerSteps({ parent, docs, owed: new Map(), versionAt: () => '3.213.3' }).find(entry => entry.issue === 702).kind, 'uat');
});

test('1.3 W3 and W4: present, missing and failed reads, and heads already read are not read again', () => {
  const { transport, reads } = versions({ [MERGE]: '3.213.3', [PR_HEAD]: 500, ['5'.repeat(40)]: new Error('network down'), ['6'.repeat(40)]: 'not-a-version' });
  const read = versionReader({ transport, repository: 'acme/app' });
  assert.equal(read(MERGE), '3.213.3');
  assert.equal(read(OTHER), null, 'no version.json at that head: a repository that is not the Toolkit');
  assert.equal(read(PR_HEAD), 'unknown', 'a refused read is unknown, never a guess');
  assert.equal(read('5'.repeat(40)), 'unknown', 'a thrown read is unknown');
  assert.equal(read('6'.repeat(40)), 'unknown', 'a file without a version is unknown');
  assert.equal(read(MERGE), '3.213.3');
  assert.equal(reads.length, 5, 'each head read once in one run');
  const again = versions({});
  const cached = versionReader({ transport: again.transport, repository: 'acme/app', previous: [
    { issue: 1, kind: 'uat', pr: 2, at_head: MERGE, needs: '3.213.3' },
    { issue: 3, kind: 'uat', pr: 4, at_head: OTHER, needs: null },
    { issue: 5, kind: 'uat', pr: 6, at_head: PR_HEAD, needs: 'unknown' },
  ] });
  assert.equal(cached(MERGE), '3.213.3');
  assert.equal(cached(OTHER), null);
  assert.equal(cached(PR_HEAD), null, 'an unknown earlier read is read again (404 now)');
  assert.deepEqual(again.reads, [`repos/acme/app/contents/${VERSION_PATH}?ref=${PR_HEAD}`]);
});

test('a train merge head reads the train\'s bumped version, not the PR head\'s', () => {
  const { parent, docs } = world({ 1456: child => { owed(child, 1590, MERGE); agent(child, 'PASSED'); } });
  const { transport } = versions({ [PR_HEAD]: '3.213.2', [MERGE]: '3.213.3' });
  assert.equal(ownerSteps({ parent, docs, versionAt: versionReader({ transport, repository: 'acme/app' }) })[0].needs, '3.213.3');
});

// F1: a test or close OK names the PR that merged at the owed head, never the next slice's PR the task
// tracks once it opens (refresh moves the tracked PR to the newest one).
const nextSlice = (child, history) => { child.prs = history; Object.assign(child.pr, { number: 1613, state: 'OPEN', head: PR_HEAD }); };

test('1.8a the owed head is an earlier slice\'s merge: that slice\'s PR, not the open next slice', () => {
  const closeFinding = { id: 'b'.repeat(12), code: 'OWNER_OK_CLOSE', issue: 902, state: 'acknowledged', head: MERGE, first_seen: '2026-11-29T00:00:00Z', changed_at: '2026-11-29T00:00:00Z' };
  const history = [{ number: 1613, state: 'OPEN', merge_sha: null }, { number: 1612, state: 'MERGED', merge_sha: MERGE }, { number: 1500, state: 'MERGED', merge_sha: OTHER }];
  const { parent, docs } = world({
    901: child => { owed(child, 1612); agent(child, 'PASSED'); nextSlice(child, history); },
    902: child => { owed(child, 1612); agent(child, 'PASSED'); nextSlice(child, history); },
  }, [closeFinding]);
  assert.deepEqual(ownerSteps({ parent, docs, owed: new Map(), versionAt: () => '3.213.3' }).map(entry => [entry.issue, entry.kind, entry.pr]),
    [[901, 'uat', 1612], [902, 'close_ok', 1612]]);
});

test('1.8b no history entry merged at the owed head: the tracked PR when it is merged', () => {
  const { parent, docs } = world({ 903: child => { owed(child, 1590); agent(child, 'PASSED'); child.prs = [{ number: 1500, state: 'MERGED', merge_sha: OTHER }]; } });
  assert.equal(ownerSteps({ parent, docs, versionAt: () => '3.213.3' })[0].pr, 1590);
});

test('1.8c no history entry merged at the owed head and the tracked PR not merged: no PR named', () => {
  const { parent, docs } = world({ 904: child => { owed(child, 1612); agent(child, 'PASSED'); nextSlice(child, [{ number: 1613, state: 'OPEN', merge_sha: null }]); } });
  assert.deepEqual(ownerSteps({ parent, docs, versionAt: () => '3.213.3' }).map(entry => [entry.kind, entry.pr, entry.at_head]), [['uat', null, MERGE]]);
});

// Added row 1: a merge held for the owner's OK (the task waits on the owner, its tracked PR is open and
// passed review at its head) is its own step, `merge: true`, never folded into a test owed on the same task.
const NEXT_HEAD = 'd'.repeat(40);
const heldMerge = (child, { head = NEXT_HEAD, verdict = 'PASSED', state = 'OPEN' } = {}) => {
  child.lifecycle = 'WAITING_OWNER';
  child.prs = [{ number: 1612, state: 'MERGED', merge_sha: MERGE }];
  Object.assign(child.pr, { number: 1613, state, head: NEXT_HEAD });
  child.review = { state: verdict, verdicts: [{ reviewer: 'g2', head, verdict }] };
};
const MERGE_STEP = Object.freeze({ issue: 1602, kind: 'decision', merge: true, pr: 1613, at_head: NEXT_HEAD, needs: null });

test('1.9a a held merge and a test owed on the same task are two steps: the merge OK first, the test as before', () => {
  const { parent, docs } = world({ 1602: child => { owed(child, 1612); agent(child, 'PASSED'); heldMerge(child); } });
  assert.deepEqual(ownerSteps({ parent, docs, versionAt: () => '3.213.9' }), [MERGE_STEP,
    { issue: 1602, kind: 'uat', pr: 1612, at_head: MERGE, needs: '3.213.9' }]);
});

test('1.9b a held merge with no test owed is the merge OK, not a plain decision; with the agent still testing it still shows', () => {
  const alone = world({ 1602: child => { heldMerge(child); } });
  assert.deepEqual(ownerSteps({ ...alone, versionAt: () => '3.213.9' }), [MERGE_STEP]);
  const testing = world({ 1602: child => { owed(child, 1612); heldMerge(child); } });
  assert.deepEqual(ownerSteps({ ...testing, versionAt: () => '3.213.9' }), [MERGE_STEP], 'the agent owes the test, the owner owes the merge OK');
});

test('1.9c not a held merge: review not passed or at an older head, a draft, a gate question, or the owner\'s test at the PR head', () => {
  const plain = { issue: 1602, kind: 'decision', pr: 1613, at_head: NEXT_HEAD, needs: null };
  for (const shape of [{ verdict: 'NOT_PASSED' }, { head: PR_HEAD }]) {
    const { parent, docs } = world({ 1602: child => { heldMerge(child, shape); } });
    assert.deepEqual(ownerSteps({ parent, docs, versionAt: () => null }), [plain], JSON.stringify(shape));
  }
  const draft = world({ 1602: child => { heldMerge(child, { state: 'DRAFT' }); } });
  assert.deepEqual(ownerSteps({ ...draft, versionAt: () => null }), [plain]);
  const question = world({ 1602: child => { heldMerge(child); Object.assign(child.gate, { role: 'G2', state: 'WAITING_OWNER', assignment: { id: 'g2-x', role: 'G2' } }); } });
  assert.deepEqual(ownerSteps({ ...question, versionAt: () => null }), [plain], 'a gate waiting on the owner asked a question');
  const preMerge = world({ 1602: child => { heldMerge(child); Object.assign(child.uat, { state: 'PENDING', at_head: NEXT_HEAD }); agent(child, 'OWNER_ONLY', NEXT_HEAD); } });
  assert.deepEqual(ownerSteps({ ...preMerge, versionAt: () => '3.213.9' }), [{ issue: 1602, kind: 'uat', pr: null, at_head: NEXT_HEAD, needs: '3.213.9' }],
    'a test owed at the open PR head comes before its merge: the test is the step');
});

test('1.9d a finished task is never a held merge, whatever its document still says', () => {
  for (const finished of ['COMPLETED', 'RETIRED']) {
    const { parent, docs } = world({ 1602: child => { heldMerge(child); } });
    parent.outcomes[0].class = finished;
    assert.deepEqual(ownerSteps({ parent, docs, versionAt: () => null, carries: () => true }), [], finished);
  }
});

// #1467 row 30 (owner, 4 Dec 2026: "then dont tell me need me until its ready for me"): an owner test that
// waits for a deploy was listed as the owner's. A test, an OK to close or a merge OK on a task with a blocker
// waits on that blocker, not the owner, so it is no owner step until the blocker is removed; this list feeds
// the turn-end check (Claude Code) and `programme.cjs attention` (every host).
test('red-first (#1467 row 30): a step that waits on a blocker is not the owner\'s until the blocker goes', () => {
  const deploy = 'waits for the next release copy to be deployed';
  const shapes = {
    1701: child => { owed(child, 1801); agent(child, 'OWNER_ONLY'); },
    1702: child => { owed(child, 1802); agent(child, 'PASSED'); },
    1602: child => { heldMerge(child); },
  };
  const closeOk = { id: 'b'.repeat(12), code: 'OWNER_OK_CLOSE', issue: 1702, state: 'acknowledged', head: MERGE, first_seen: '2026-12-04T00:00:00Z', changed_at: '2026-12-04T00:00:00Z' };
  const ready = [MERGE_STEP, { issue: 1701, kind: 'uat', pr: 1801, at_head: MERGE, needs: '3.245.0' }, { issue: 1702, kind: 'close_ok', pr: 1802, at_head: MERGE, needs: null }];
  const byIssue = steps => steps.slice().sort((a, b) => a.issue - b.issue);
  for (const blocker of [deploy, 'pr #1900: the fix this test needs', 'task #1650: the release it ships in', 'toolkit 3.246.0: the version it tests']) {
    const { parent, docs } = world(Object.fromEntries(Object.entries(shapes).map(([issue, shape]) => [issue, child => { shape(child); child.blockers = [blocker]; }])), [closeOk]);
    assert.deepEqual(ownerSteps({ parent, docs, versionAt: () => '3.245.0' }), [], blocker);
    // The wait cleared and the controller removed the blocker: the same steps are the owner's now.
    for (const child of docs.values()) child.blockers = [];
    assert.deepEqual(byIssue(ownerSteps({ parent, docs, owed: new Map(), versionAt: () => '3.245.0' })), byIssue(ready), `${blocker}: cleared`);
  }
  // A blocker that waits on the owner's own record is theirs to clear, and a question is answered now.
  const own = world({ 1701: child => { owed(child, 1801); agent(child, 'OWNER_ONLY'); child.blockers = ['owner #1701 after 2026-12-01: the owner picks the copy'] } });
  assert.deepEqual(ownerSteps({ ...own, versionAt: () => null }), [{ issue: 1701, kind: 'uat', pr: 1801, at_head: MERGE, needs: null }]);
  const question = world({ 1703: child => { Object.assign(child.gate, { role: 'G2', state: 'WAITING_OWNER', assignment: { id: 'g2-1703', role: 'G2' } }); Object.assign(child.pr, { number: 1803, state: 'OPEN', head: PR_HEAD }); child.blockers = [deploy]; } });
  assert.deepEqual(ownerSteps({ ...question, versionAt: () => null }), [{ issue: 1703, kind: 'decision', pr: 1803, at_head: PR_HEAD, needs: null }]);
});

// The landing moves the head after the PASSED verdict: the merging agent merges main and bumps, then asks
// for the owner's OK (the PR 1607 shape: verdict at the reviewed head, merge summary at the bump).
const REVIEWED = 'e'.repeat(40);
test('1.9e a held merge whose head moved after the PASSED verdict counts when the review carries to that head', () => {
  const calls = [];
  const carries = value => (from, to) => { calls.push([from, to]); return value; };
  const earlierTest = world({ 1602: child => { owed(child, 1612); agent(child, 'PASSED'); heldMerge(child, { head: REVIEWED }); } });
  assert.deepEqual(ownerSteps({ ...earlierTest, versionAt: () => '999.0.0', carries: carries(true) }), [MERGE_STEP,
    { issue: 1602, kind: 'uat', pr: 1612, at_head: MERGE, needs: '999.0.0' }], 'the merge OK shows beside the test still waiting for its version');
  assert.deepEqual(calls, [[REVIEWED, NEXT_HEAD]]);
  const alone = world({ 1602: child => { heldMerge(child, { head: REVIEWED }); } });
  assert.deepEqual(ownerSteps({ ...alone, versionAt: () => null, carries: carries(true) }), [MERGE_STEP], 'merge OK owed, not a plain decision');
  assert.deepEqual(ownerSteps({ ...alone, versionAt: () => null, carries: carries('unknown') }), [MERGE_STEP], 'an unreadable carry still reminds');
  const plain = { issue: 1602, kind: 'decision', pr: 1613, at_head: NEXT_HEAD, needs: null };
  assert.deepEqual(ownerSteps({ ...alone, versionAt: () => null, carries: carries(false) }), [plain], 'a fix pushed after the review is not the reviewed change');
  assert.deepEqual(ownerSteps({ ...alone, versionAt: () => null }), [plain], 'without a carry reader only a verdict at the PR head counts');
  calls.length = 0;
  const failedLast = world({ 1602: child => { heldMerge(child, { head: REVIEWED }); child.review.verdicts.push({ reviewer: 'g2', head: OTHER, verdict: 'NOT_PASSED' }); } });
  assert.deepEqual(ownerSteps({ ...failedLast, versionAt: () => null, carries: carries(true) }), [plain], 'the newest verdict failed');
  assert.deepEqual(calls, [], 'no read when the newest verdict did not pass');
  const preMerge = world({ 1602: child => { heldMerge(child, { head: REVIEWED }); Object.assign(child.uat, { state: 'PENDING', at_head: REVIEWED }); agent(child, 'OWNER_ONLY', REVIEWED); } });
  assert.deepEqual(ownerSteps({ ...preMerge, versionAt: () => '3.213.9', carries: carries(true) }), [{ issue: 1602, kind: 'uat', pr: null, at_head: REVIEWED, needs: '3.213.9' }],
    'a test owed at the reviewed head comes before the merge');
});

// A fake GitHub for the carry reader, in the shapes GitHub's compare and commit reads return.
const sha = label => require('node:crypto').createHash('sha1').update(label).digest('hex');
const OLD_MAIN = sha('old-main'); const MAIN_COMMIT = sha('main-commit'); const MAIN_TIP = sha('main-tip');
const MERGE_COMMIT = sha('main-merge'); const BUMP = sha('bump');
const commit = (id, ...parents) => ({ sha: id, parents: parents.map(parent => ({ sha: parent })) });
const PR_FILES = [{ filename: 'src/owner.js', status: 'modified', patch: '@@ -1,3 +1,3 @@\n a\n-const merge = false;\n+const merge = true;\n b' }];
const MAIN_FILES = [
  { filename: 'src/owner.js', status: 'modified', patch: '@@ -40,3 +40,3 @@\n x\n-const limit = 1;\n+const limit = 2;\n y' },
  { filename: 'src/other.js', status: 'added', patch: '@@ -0,0 +1 @@\n+module.exports = 1;' },
];
const MERGED_FILES = [{ filename: 'src/owner.js', status: 'modified', patch: '@@ -8,3 +8,3 @@\n c\n-const merge = false;\n+const merge = true;\n d' }];
const BUMP_FILES = [
  { filename: 'repo/contracts/toolkit-local-bridge/version.json', status: 'modified', patch: '@@ -1,5 +1,5 @@\n {\n   "version_policy": "semver",\n   "version_notes": "x",\n-  "version": "3.213.11"\n+  "version": "3.213.12"\n }' },
  { filename: 'repo/docs/CHANGELOG.md', status: 'modified', patch: '@@ -1,2 +1,6 @@\n # Toolkit Changelog\n \n+## 3.213.12\n+\n+- A note.\n+' },
  { filename: 'repo/docs/changelog.d/claude-owner-merge.md', status: 'removed', patch: '@@ -1 +0,0 @@\n-- A note.' },
];
function landing(overrides = {}) {
  const routes = {
    [`compare/${REVIEWED}...${BUMP}`]: { status: 'ahead', total_commits: 4, commits: [commit(MAIN_COMMIT, OLD_MAIN), commit(MAIN_TIP, MAIN_COMMIT), commit(MERGE_COMMIT, REVIEWED, MAIN_TIP), commit(BUMP, MERGE_COMMIT)] },
    '': { default_branch: 'main' },
    [`compare/${MAIN_TIP}...main?per_page=1`]: { status: 'identical' },
    [`compare/${REVIEWED}...${MAIN_TIP}`]: { status: 'diverged', files: MAIN_FILES },
    // The merge against its first parent, the reviewed head: main's changes, in GitHub's own hunks.
    [`compare/${REVIEWED}...${MERGE_COMMIT}`]: { status: 'ahead', files: [{ ...MAIN_FILES[0], patch: '@@ -40,3 +40,3 @@\n x\n-const limit = 1;\n+const limit = 2;\n y' }, MAIN_FILES[1]] },
    [`compare/${MAIN_TIP}...${REVIEWED}`]: { status: 'diverged', files: PR_FILES },
    [`compare/${MAIN_TIP}...${MERGE_COMMIT}`]: { status: 'ahead', files: MERGED_FILES },
    [`commits/${BUMP}`]: { sha: BUMP, files: BUMP_FILES },
    ...overrides,
  };
  const reads = [];
  const transport = { request(method, path) {
    reads.push(path);
    const key = path.replace(/^repos\/acme\/app\/?/, '');
    const value = routes[key];
    if (method !== 'GET' || value === undefined) return { status: 404, json: { message: 'Not Found' } };
    if (typeof value === 'number') return { status: value, json: null };
    return { status: 200, json: value };
  } };
  return { carries: carryReader({ transport, repository: 'acme/app' }), reads };
}

test('1.9f the carry reader: a clean main merge and a version-only bump carry the review; anything else does not', () => {
  const ok = landing();
  assert.equal(ok.carries(REVIEWED, BUMP), true);
  const count = ok.reads.length;
  assert.equal(ok.carries(REVIEWED, BUMP), true);
  assert.equal(ok.reads.length, count, 'each pair is read once');
  const fix = [...BUMP_FILES, { filename: 'src/owner.js', status: 'modified', patch: '@@ -1,1 +1,1 @@\n-const merge = true;\n+const merge = 1;' }];
  assert.equal(landing({ [`commits/${BUMP}`]: { sha: BUMP, files: fix } }).carries(REVIEWED, BUMP), false, 'a code change after the review');
  const resolved = [{ ...MERGED_FILES[0], patch: '@@ -8,3 +8,3 @@\n c\n-const merge = false;\n+const merge = maybe;\n d' }];
  assert.equal(landing({ [`compare/${MAIN_TIP}...${MERGE_COMMIT}`]: { status: 'ahead', files: resolved } }).carries(REVIEWED, BUMP), false, 'a conflict resolved by hand');
  assert.equal(landing({ [`compare/${MAIN_TIP}...main?per_page=1`]: { status: 'diverged' } }).carries(REVIEWED, BUMP), false, 'a merge of a branch that is not main');
  assert.equal(landing({ [`compare/${REVIEWED}...${BUMP}`]: { status: 'diverged', total_commits: 0, commits: [] } }).carries(REVIEWED, BUMP), false, 'the reviewed head is not behind the PR head');
  const twoParentsOfThree = { status: 'ahead', total_commits: 2, commits: [commit(MERGE_COMMIT, REVIEWED, MAIN_TIP, OLD_MAIN), commit(BUMP, MERGE_COMMIT)] };
  assert.equal(landing({ [`compare/${REVIEWED}...${BUMP}`]: twoParentsOfThree }).carries(REVIEWED, BUMP), false, 'an octopus merge');
  assert.equal(landing({ [`compare/${REVIEWED}...${BUMP}`]: 500 }).carries(REVIEWED, BUMP), 'unknown', 'a failed read');
  assert.equal(landing({ [`compare/${REVIEWED}...${BUMP}`]: { status: 'ahead', total_commits: 300, commits: [] } }).carries(REVIEWED, BUMP), 'unknown', 'a list cut short');
  const noPatch = [{ filename: 'src/owner.js', status: 'modified' }];
  assert.equal(landing({ [`compare/${MAIN_TIP}...${MERGE_COMMIT}`]: { status: 'ahead', files: noPatch } }).carries(REVIEWED, BUMP), 'unknown', 'a diff GitHub does not show');
  assert.equal(landing().carries('not-a-sha', BUMP), false);

  const { parent, docs } = world({ 1602: child => { owed(child, 1612); agent(child, 'PASSED'); heldMerge(child, { head: REVIEWED }); child.pr.head = BUMP; } });
  assert.deepEqual(ownerSteps({ parent, docs, versionAt: () => '999.0.0', carries: landing().carries }), [{ ...MERGE_STEP, at_head: BUMP },
    { issue: 1602, kind: 'uat', pr: 1612, at_head: MERGE, needs: '999.0.0' }], 'the PR 1607 shape gives the merge OK');
});

// G2 delta L4: a conflict resolved by hand is never carried on its patches alone, even when the resolution
// keeps the branch's changed lines as they were (the reviewer's two probe shapes): since INT-TK421-1647 its
// file texts decide (both sides' changes in place carries, toolkit-merge-resolution.test.cjs), and this fake
// GitHub serves none, so such a merge reads 'unknown', never true. Each shape gives the branch's side,
// main's side (each against their merge base) and the merge against main.
test('1.9g a main merge whose two sides meet in a file is judged by its texts, never its patches alone: unread, it is never carried', () => {
  const file = patch => [{ filename: 'src/owner.js', status: 'modified', patch }];
  // `merged` is the merge against main; against the branch it gives main's changes unless `againstBranch` says.
  const shape = (branch, main, merged, againstBranch = main) => landing({
    [`compare/${MAIN_TIP}...${REVIEWED}`]: { status: 'diverged', files: branch },
    [`compare/${REVIEWED}...${MAIN_TIP}`]: { status: 'diverged', files: main },
    [`compare/${MAIN_TIP}...${MERGE_COMMIT}`]: { status: 'ahead', files: merged },
    [`compare/${REVIEWED}...${MERGE_COMMIT}`]: { status: 'ahead', files: againstBranch },
  }).carries(REVIEWED, BUMP);
  // Keep both: the branch and main each insert a line at the same place; the merge keeps both.
  assert.equal(shape(file('@@ -1,2 +1,3 @@\n a\n+const merge = true;\n b'), file('@@ -1,2 +1,3 @@\n a\n+const audit = true;\n b'),
    file('@@ -1,3 +1,4 @@\n a\n const audit = true;\n+const merge = true;\n b')), 'unknown', 'keep both sides of a conflict');
  // The reviewed guard moved after its action: the branch adds the guard before doThing(), main changes
  // doThing(); the merge puts the guard after it. The same line is added, in another place.
  assert.equal(shape(file('@@ -3,3 +3,4 @@\n function run() {\n+  if (!allowed) return deny();\n   doThing();\n }'),
    file('@@ -3,3 +3,3 @@\n function run() {\n-  doThing();\n+  doThing(context);\n }'),
    file('@@ -3,3 +3,4 @@\n function run() {\n   doThing(context);\n+  if (!allowed) return deny();\n }')), 'unknown', 'a reviewed guard moved after its action');
  // Changes on touching lines conflict in git too: the branch changes line 2, main line 3.
  const branchLine2 = file('@@ -1,3 +1,3 @@\n a\n-const merge = false;\n+const merge = true;\n b');
  assert.equal(shape(branchLine2, file('@@ -2,3 +2,3 @@\n const merge = false;\n-b\n+B\n c'), file('@@ -1,3 +1,3 @@\n a\n-const merge = false;\n+const merge = true;\n B')), 'unknown', 'touching lines');
  // One line apart is no conflict: git merges it alone, and the merge keeps the branch's change as it was.
  assert.equal(shape(branchLine2, file('@@ -3,3 +3,3 @@\n b\n-c\n+C\n d'), file('@@ -1,3 +1,3 @@\n a\n-const merge = false;\n+const merge = true;\n b')), true, 'a line apart');
  // A file both sides added, or renamed on one side and changed on the other.
  const added = [{ filename: 'src/new.js', status: 'added', patch: '@@ -0,0 +1 @@\n+module.exports = 1;' }];
  assert.equal(shape(added, [{ ...added[0], patch: '@@ -0,0 +1 @@\n+module.exports = 2;' }], added), false, 'a file both sides added');
  assert.equal(shape(PR_FILES, [{ filename: 'src/owner-renamed.js', previous_filename: 'src/owner.js', status: 'renamed', patch: '' }], MERGED_FILES), false, 'a file renamed on main');
  // A file both sides changed whose patch GitHub leaves out cannot be checked.
  assert.equal(shape(PR_FILES, [{ filename: 'src/owner.js', status: 'modified' }], MERGED_FILES), 'unknown', 'a patch left out');
  // A merge that changes more than the branch did is not clean, whatever main's side says.
  assert.equal(shape(PR_FILES, [{ filename: 'src/owner.js', status: 'modified' }], file('@@ -8,3 +8,3 @@\n c\n-const merge = false;\n+const merge = maybe;\n d')), false, 'a merge edited beyond git');
});

// G2 delta L9: a merge git made with no conflict, then edited by hand only to move the reviewed lines,
// adds the same lines against main, so the merge is also read against its first parent, where the move
// shows beside main's changes.
test('1.9h a clean merge edited after to move the reviewed guard is not carried; the same merge as git made it is', () => {
  const file = (name, patch) => ({ filename: name, status: 'modified', patch });
  const branch = [file('src/owner.js', '@@ -3,3 +3,4 @@\n function run() {\n+  if (!allowed) return deny();\n   doThing();\n }')];
  const main = [file('src/owner.js', '@@ -40,3 +40,3 @@\n x\n-const limit = 1;\n+const limit = 2;\n y')];
  const routes = (merged, againstBranch) => landing({
    [`compare/${MAIN_TIP}...${REVIEWED}`]: { status: 'diverged', files: branch },
    [`compare/${REVIEWED}...${MAIN_TIP}`]: { status: 'diverged', files: main },
    [`compare/${MAIN_TIP}...${MERGE_COMMIT}`]: { status: 'ahead', files: merged },
    [`compare/${REVIEWED}...${MERGE_COMMIT}`]: { status: 'ahead', files: againstBranch },
  }).carries(REVIEWED, BUMP);
  // As git made it: against main the guard before doThing(); against the branch main's change only.
  assert.equal(routes(branch, main), true, 'the clean merge carries');
  // Edited after: the guard moved after doThing(). Against main the same line is added, now lower down;
  // against the branch the move shows as the guard removed and added again.
  const moved = [file('src/owner.js', '@@ -3,3 +3,4 @@\n function run() {\n   doThing();\n+  if (!allowed) return deny();\n }')];
  const movedAgainstBranch = [file('src/owner.js', '@@ -3,4 +3,4 @@\n function run() {\n-  if (!allowed) return deny();\n   doThing();\n+  if (!allowed) return deny();\n }\n@@ -41,3 +41,3 @@\n x\n-const limit = 1;\n+const limit = 2;\n y')];
  assert.equal(routes(moved, movedAgainstBranch), false, 'the reordered merge is not carried');
  // A first-parent diff GitHub leaves out cannot be checked.
  assert.equal(routes(branch, [{ filename: 'src/owner.js', status: 'modified' }]), 'unknown', 'a patch left out');
});
