'use strict';

// The owner steps the turn-end check reminds about (programme-owner-steps.cjs): one entry per task
// waiting on the owner, the Toolkit version a test needs read at the head it is owed at.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { ownerSteps, versionReader, VERSION_PATH } = require('../../skills/github-program-reconciler/scripts/programme-owner-steps.cjs');

const MERGE = '3'.repeat(40);
const OTHER = '4'.repeat(40);
const PR_HEAD = 'c'.repeat(40);

function world(changes, attention = []) {
  const outcomes = Object.keys(changes).map((issue, order) => ({ issue: Number(issue), class: 'COMMITTED', parent: 421, order }));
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
  assert.deepEqual(ownerSteps({ parent, docs, versionAt: versionReader({ transport, repository: 'acme/app' }) }), [
    { issue: 701, kind: 'decision', pr: 801, at_head: PR_HEAD, needs: null },
    { issue: 702, kind: 'close_ok', pr: 802, at_head: MERGE, needs: null },
    { issue: 707, kind: 'uat', pr: 807, at_head: MERGE, needs: '3.213.3' },
  ]);
  assert.equal(reads.length, 1, 'one read for the one UAT head');
  // A disposed (closed) OWNER_OK_CLOSE no longer makes it a close OK.
  parent.attention = [{ ...closeFinding, state: 'disposed' }];
  assert.equal(ownerSteps({ parent, docs, versionAt: () => '3.213.3' }).find(entry => entry.issue === 702).kind, 'uat');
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
  assert.deepEqual(ownerSteps({ parent, docs, versionAt: () => '3.213.3' }).map(entry => [entry.issue, entry.kind, entry.pr]),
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
