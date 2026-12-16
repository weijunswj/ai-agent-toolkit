'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { gatedChild } = require('./toolkit-programme-fake-github.cjs');

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const writer = { session: 'controller-1', prefix: 'INT-TK421-' };
const green = name => ({ __typename: 'CheckRun', databaseId: 1, name, status: 'COMPLETED', conclusion: 'SUCCESS', isRequired: false, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } } });

const CATALOGUE = [
  { issue: 423, label: 'C2', class: 'COMMITTED', parent: 421, order: 1, lane: 'integration' },
  { issue: 467, label: 'Shared H', class: 'COMMITTED', parent: 421, order: 2, lane: 'integration' },
  { issue: 469, label: 'H1 Codex', class: 'COMMITTED', parent: 467, order: 3, lane: 'codex', owner_prefix: 'CDX-TK469-' },
  { issue: 470, label: 'H2 Claude', class: 'COMMITTED', parent: 467, order: 4, lane: 'claude' },
  { issue: 459, label: 'S1-A', class: 'COMPLETED', parent: 421, order: 3 },
  { issue: 422, label: 'C1 predecessor', class: 'RETIRED', parent: 421, order: 4 },
  { issue: 425, label: 'Q', class: 'OPTIONAL', parent: null, order: 0 },
  { issue: 499, label: 'R1', class: 'COMMITTED', parent: null, order: 5 },
];

function setup({ repository = 'acme/app', parentIssue = 421, outcomes = CATALOGUE, issues = null, version = '3.9.1', controller = writer, initialiseParent = true } = {}) {
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = {
    schema: state.SCHEMA.binding, repository, parent_issue: parentIssue, record_prefix: 'INT-TK421-', writer_prefix: 'INT-TK421-',
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  };
  github.addIssue(parentIssue, { body: '## CURRENT\nHand-written controller prose.\n' });
  (issues || (() => {
    for (const outcome of outcomes) github.addIssue(outcome.issue, { body: `Body of ${outcome.issue}\n\n## DONE WHEN\n\n- [ ] The task is done.\n`, state: ['COMPLETED', 'RETIRED'].includes(outcome.class) ? 'closed' : 'open' });
    github.addIssue(424, { body: 'not catalogued' });
    github.link(parentIssue, 424);
    github.link(parentIssue, 470);
    github.link(parentIssue, 425);
    github.issues.get(499).blockedBy = [423];
  }))(github);
  let clock = 0;
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => `T${clock += 1}`, toolkitVersion: version });
  const parent = state.claimDocument(state.newParent({ repository, parentIssue, outcomes }), controller, {});
  if (initialiseParent) store.write('parent', parentIssue, parent, { sha: null, previous: null });
  const reconciler = (who = controller) => new state.Reconciler({
    store, reader: new state.ProgrammeGraphReader({ transport: github, repository }),
    mutator: new state.GitHubMutator({ transport: github, repository }), binding, writer: who, toolkitVersion: version,
  });
  return { github, store, binding, reconciler, repository, parentIssue };
}

// Posts a comment and returns it as the REST list shows it.
const comment = (github, issue, body, options = {}) => { const id = github.addComment(issue, { body, ...options }); return github.commentsOf(issue).find(entry => entry.id === id); };
const codes = report => report.findings.map(finding => `${finding.code} #${finding.issue}`);
const kinds = report => report.effects.map(effect => `${effect.kind} #${effect.target.issue}`);
const patchCount = (github, number) => github.calls.filter(call => call.method === 'PATCH' && call.path.endsWith(`/issues/${number}`)).length;

// The binding states finished-task tidy-up is decided by (owner, INT-TK421-1511: it comes with
// governance, and the old keys retire). Each row is a merged binding as the reconciler receives it.
const TIDY_UP_BINDINGS = Object.freeze({
  // Governance on, no tidy-up keys (SQAG's programme file): tidy-up runs.
  'enabled, no keys': { permits: true, apply: binding => Object.assign(binding, { schema: state.SCHEMA.bindingV2, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }] }) },
  // Governance on, with the retired keys saying no: they are read by nothing, so tidy-up still runs.
  'enabled, old keys false': { permits: true, apply: binding => Object.assign(binding, { schema: state.SCHEMA.bindingV2, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    parent_lifecycle: { reopen_incomplete: false, complete_when_children_closed: false }, detach_finished_children: false }) },
  // Governance off, even with the retired keys saying yes: nothing.
  'disabled, old keys true': { permits: false, apply: binding => Object.assign(binding, { schema: state.SCHEMA.bindingV2, governance: 'disabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    parent_lifecycle: { reopen_incomplete: true, complete_when_children_closed: true }, detach_finished_children: true }) },
  // A version 1 binding has no governance switch: nothing.
  'version 1': { permits: false, apply: () => {} },
});

function lifecycleFixture({ state: parentState = 'open', childState = 'open', empty = false, nested = false, binding = 'enabled, no keys' } = {}) {
  const f = setup({ outcomes: [], issues: github => {
    if (!empty) github.addIssue(424, { state: childState, parent: 421 });
    if (nested) github.addIssue(425, { parent: 424 });
  } });
  TIDY_UP_BINDINGS[binding].apply(f.binding);
  Object.assign(f.github.issues.get(421), { state: parentState,
    events: [{ id: 10, event: 'closed', created_at: '2026-11-05T10:13:19Z', actor: { login: 'fixture-owner' }, commit_id: null }] });
  return f;
}
for (const row of [
  { name: 'closed parent with open uncatalogued child', state: 'closed', childState: 'open', want: 'open' },
  { name: 'open parent with all native children closed', state: 'open', childState: 'closed', want: 'closed' },
  { name: 'open parent with open child', state: 'open', childState: 'open', want: null },
  { name: 'closed parent with closed children', state: 'closed', childState: 'closed', want: null },
  { name: 'empty parent', empty: true, want: null },
  { name: 'governance off, old keys saying yes', state: 'closed', binding: 'disabled, old keys true', want: null },
  { name: 'version 1 binding', state: 'closed', binding: 'version 1', want: null },
  { name: 'old keys saying no are ignored: reopen', state: 'closed', binding: 'enabled, old keys false', want: 'open' },
  { name: 'old keys saying no are ignored: complete', state: 'open', childState: 'closed', binding: 'enabled, old keys false', want: 'closed' },
  { name: 'closed intermediary with open descendant', state: 'closed', childState: 'closed', nested: true, want: 'open' },
]) test(`parent lifecycle matrix: ${row.name}`, () => {
  const f = lifecycleFixture(row);
  const plan = f.reconciler().plan();
  assert.equal(plan.effects.find(effect => effect.kind === 'set_parent_state')?.target.state || null, row.want);
  const report = f.reconciler().run({ apply: true });
  assert.deepEqual(report.holds, []);
  assert.equal(f.github.issues.get(421).state, row.want || row.state || 'open');
  if (row.want === 'open') {
    const flags = f.github.commentsOf(421).filter(comment => comment.body.includes('toolkit-parent-repair'));
    assert.equal(flags.length, 1);
    assert.match(flags[0].body, /Closing source unavailable/);
    f.reconciler().run({ apply: true });
    assert.equal(f.github.commentsOf(421).filter(comment => comment.body.includes('toolkit-parent-repair')).length, 1);
  }
});
test('incomplete lifecycle reads hold, and child attachment/reopening before mutation refuses completion', () => {
  for (const change of ['unreadable', 'attach', 'reopen']) {
    const f = lifecycleFixture({ childState: 'closed' });
    const plan = f.reconciler().plan();
    if (change === 'unreadable') {
      const pass = f.reconciler();
      pass.reader.nativeChildState = () => { throw new Error('incomplete native tree'); };
      assert.ok(pass.plan().holds.some(hold => hold.code === 'PARENT_LIFECYCLE_UNKNOWN'));
      f.github.hooks.push(call => call.path.includes('/sub_issues?') ? { status: 403, json: {} } : null);
    } else if (change === 'attach') f.github.addIssue(426, { parent: 421 });
    else f.github.issues.get(424).state = 'open';
    const result = f.reconciler().apply(plan);
    assert.ok(result.holds.length);
    assert.equal(f.github.issues.get(421).state, 'open');
  }
});
test('stale lifecycle writer cannot mutate parent state', () => {
  const f = lifecycleFixture({ state: 'closed' });
  const pass = f.reconciler(); const plan = pass.plan();
  f.store.mutate('parent', 421, { writer, change: doc => state.claimDocument(doc, { session: 'successor', prefix: writer.prefix }, { takeover: true }) });
  assert.throws(() => pass.apply(plan), /writer|hold|session/i);
  assert.equal(f.github.issues.get(421).state, 'closed');
});
test('completion planning and final mutation walk every descendant despite zero summaries', () => {
  for (const grandchild of ['open', 'closed']) {
    const f = lifecycleFixture({ childState: 'closed', nested: true });
    f.github.issues.get(425).state = grandchild;
    const original = f.github.request.bind(f.github);
    f.github.request = (...args) => {
      const response = original(...args);
      if (args[0] === 'GET' && args[1].includes('/issues/421/sub_issues')) response.json.forEach(child => { child.sub_issues_summary = { total: 0 }; });
      return response;
    };
    const report = f.reconciler().run({ apply: true });
    assert.equal(f.github.issues.get(421).state, grandchild === 'closed' ? 'closed' : 'open');
    if (grandchild === 'open') assert.ok(report.holds.some(h => h.code === 'PARENT_LIFECYCLE_UNKNOWN'));
    else assert.deepEqual(report.holds, []);
  }
});

test('a failed full completion walk plans no close', () => {
  for (const failure of ['timeout', 'pagination']) {
    const f = lifecycleFixture({ childState: 'closed' });
    const original = f.github.request.bind(f.github);
    f.github.request = (...args) => {
      if (args[0] === 'GET' && args[1].includes('/issues/424/sub_issues')) {
        if (failure === 'timeout') throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
        return { status: 403 };
      }
      return original(...args);
    };
    const plan = f.reconciler().plan();
    assert.ok(plan.holds.some(h => h.code === 'PARENT_LIFECYCLE_UNKNOWN'));
    assert.ok(!plan.effects.some(e => e.kind === 'set_parent_state'));
    assert.equal(f.github.issues.get(421).state, 'open');
  }
});
test('successful reopen followed by timeout and interrupted notice recover without duplicate writes', () => {
  const f = lifecycleFixture({ state: 'closed' });
  const original = f.github.request.bind(f.github);
  let failed = false;
  f.github.request = (method, endpoint, body) => {
    const response = original(method, endpoint, body);
    if (method === 'PATCH' && body?.state === 'open' && !failed) { failed = true; throw new Error('timeout after write'); }
    return response;
  };
  assert.ok(f.reconciler().run({ apply: true }).holds.length);
  assert.equal(f.github.issues.get(421).state, 'open');
  assert.ok(f.store.read('parent', 421).doc.pending_effects.some(effect => effect.kind === 'post_parent_repair'));
  let noticeFailed = false;
  f.github.request = (method, endpoint, body) => {
    const response = original(method, endpoint, body);
    if (method === 'POST' && endpoint.endsWith('/comments') && !noticeFailed) { noticeFailed = true; throw new Error('timeout after notice'); }
    return response;
  };
  assert.ok(f.reconciler().run({ apply: true }).holds.length);
  const recovered = f.reconciler().run({ apply: true });
  assert.deepEqual(recovered.holds, []);
  assert.equal(f.github.calls.filter(call => call.method === 'PATCH' && call.body?.state === 'open').length, 1);
  assert.equal(f.github.commentsOf(421).filter(comment => comment.body.includes('toolkit-parent-repair')).length, 1);
  assert.deepEqual(f.store.read('parent', 421).doc.pending_effects, []);
});

function directoryFixture({ repository = 'example.test/programme', parentIssue = 71, topics = 122, proseSize = 41347, outcomes = [] } = {}) {
  const fixture = setup({ repository, parentIssue, outcomes, issues: github => {
    for (const outcome of outcomes) github.addIssue(outcome.issue);
  } });
  const prose = `## Owner notes\n${'Retained prose. '.repeat(Math.ceil(proseSize / 16))}`.slice(0, proseSize) + '\n';
  fixture.github.issues.get(parentIssue).body = prose;
  const decisions = [];
  for (let n = 0; n < topics; n += 1) {
    const topic = `Topic ${String(n).padStart(4, '0')} ${'x'.repeat(69)}`;
    for (let at = 0; at < 3; at += 1) decisions.push(comment(fixture.github, parentIssue, `${topic}\n---\nINT-TK421-${n * 3 + at + 1} Decision ${at + 1}${at === 2 ? ` SUPERSEDES=INT-TK421-${n * 3 + 1}` : ''}`));
  }
  return { ...fixture, prose, decisions };
}

test('prose alone over the threshold holds without posting indexes or writing the body', () => {
  const { github, reconciler, parentIssue, prose } = directoryFixture({ proseSize: 60001 });
  const report = reconciler().run({ apply: true });
  assert.ok(report.holds.some(hold => hold.code === 'BODY_TOO_LARGE'));
  assert.equal(github.issues.get(parentIssue).body, prose);
  assert.equal(patchCount(github, parentIssue), 0);
  assert.equal(github.commentsOf(parentIssue).some(comment => comment.body.includes('<!-- decision-trace-index -->')), false);
});

for (const change of ['prose grew', 'newer Toolkit', 'fence moved']) test(`directory preflight preserves guards when ${change}`, () => {
  const { github, store, reconciler, parentIssue } = directoryFixture();
  const pass = reconciler();
  const plan = pass.plan();
  if (change === 'prose grew') github.issues.get(parentIssue).body += 'x'.repeat(60000);
  if (change === 'newer Toolkit') github.issues.get(parentIssue).body += state.renderBlock('Newer content', '99.0.0');
  if (change === 'fence moved') store.mutate('parent', parentIssue, { writer, change: doc => state.claimDocument(doc, { session: 'new-holder', prefix: writer.prefix }, { takeover: true }) });
  if (change === 'fence moved') assert.throws(() => pass.apply(plan), { code: 'STALE_WRITER' });
  else assert.ok(pass.apply(plan).holds.some(hold => hold.code === (change === 'prose grew' ? 'BODY_TOO_LARGE' : 'BLOCK_NEWER_TOOLKIT')));
  assert.equal(patchCount(github, parentIssue), 0);
  assert.equal(github.commentsOf(parentIssue).some(comment => comment.body.includes('<!-- decision-trace-index -->')), false);
});

test('hand-moved decision indexes keep foreign references as prose and still allow a normal body write', () => {
  const { github, reconciler } = setup();
  reconciler().run({ apply: true });
  const local = comment(github, 423, 'Local scope\n---\nINT-TK421-900 Local decision');
  const index = comment(github, 423, `<!-- decision-trace-index -->\n## Decision index for #423 (moved from the issue body on 23 Oct 2026)\n- [Local decision](https://github.com/acme/app/issues/423#issuecomment-${local.id})\n- [Related task](https://github.com/acme/app/issues/461#issuecomment-6037517104)\n- [Older reference](#issuecomment-123456789)\n`);
  // A hand-maintained self-reference is content, not another traversal edge, as on the base.
  github.comments.get(index.id).body += `- [Index](#issuecomment-${index.id})\n`;
  const before = patchCount(github, 423);
  const plan = reconciler().run();
  assert.equal(plan.holds.some(hold => hold.target === '#423'), false);
  assert.equal(plan.findings.some(finding => finding.issue === 423 && ['TRACE_UNLINKED', 'TRACE_SUPERSEDED_UNMARKED'].includes(finding.code)), false);
  assert.ok(plan.effects.some(effect => effect.kind === 'replace_block' && effect.target.issue === 423));
  const report = reconciler().run({ apply: true });
  assert.deepEqual(report.holds, []);
  assert.equal(patchCount(github, 423), before + 1);
  assert.equal(reconciler().run().summary, 'No changes');
});

// Completed-task discovery fixtures use reserved fake repository identities and no live records.
function completedFixture(count = 1) {
  const outcomes = Array.from({ length: count }, (_, order) => ({ issue: 100 + order, class: 'COMPLETED', parent: 7, order }));
  return setup({ repository: 'example.test/widgets', parentIssue: 7, outcomes, issues: github => {
    for (const outcome of outcomes) github.addIssue(outcome.issue, { state: 'closed', parent: 7 });
  } });
}
const discoveryCalls = calls => calls.filter(call => /pulls\?state=closed/.test(call.path) || call.path === 'graphql' && /closedByPullRequestsReferences/.test(call.body.query));

test('completed discovery matches every reference verb, case and list without changing open-task parsing', () => {
  for (const body of ['Refs #100', 'Completes #100', 'Closes #100', 'Fixes #100', 'Resolves #100', 'rEfS: #99, #100 and #101']) {
    const { github, reconciler } = completedFixture();
    github.addPr(200, { head: SHA_A, merged: true, body });
    const plan = reconciler().plan();
    assert.equal(plan.observed.prs.get(100)?.number, 200, body);
    assert.equal(plan.effects.find(effect => effect.kind === 'create_state').backfill.selected, 200);
  }
});

test('closing and timeline sources union with body matches; a timeline PR that only mentions the task is not its PR; latest merge wins, then higher number', () => {
  const { github, reconciler } = completedFixture(3);
  for (const [number, mergedAt, body] of [
    [200, '2026-10-24T18:46:46Z', 'Implements the page. Refs #100'],
    [213, '2026-10-23T19:11:00Z', '- [x] Refs #100'],
    [214, '2026-10-30T00:00:00Z', 'Implements #100'],
    [204, '2026-10-31T08:03:58Z', 'Refs #101'],
    [205, '2026-10-31T08:03:58Z', 'Refs #101'],
    [206, '2026-10-22T00:00:00Z', 'No body reference'],
  ]) github.addPr(number, { head: SHA_A, merged: true, mergedAt, body });
  github.addPr(207, { head: SHA_A, state: 'CLOSED', body: 'Closes #100' });
  github.addPr(208, { head: SHA_A, body: 'Refs #100' });
  github.issuePrLinks.set(100, { timeline: [213, 214, 200, 200, 207, 208,
    { __typename: 'Issue', number: 999 },
    { __typename: 'PullRequest', number: 999, merged: true, mergedAt: '2026-11-01T00:00:00Z', repository: { nameWithOwner: 'elsewhere.test/foreign' } }] });
  github.issuePrLinks.set(101, { closing: [204] });
  github.issuePrLinks.set(102, { closing: [206] });
  const plan = reconciler().plan();
  assert.deepEqual([...plan.observed.prs].map(([issue, pr]) => [issue, pr.number]), [[100, 200], [101, 205], [102, 206]]);
  const effect = plan.effects.find(effect => effect.backfill?.selected === 200);
  assert.deepEqual(effect.backfill.candidates.map(pr => pr.number), [200, 213]);
  assert.match(effect.backfill.reason, /Greatest merge time.*higher PR number/);
  for (const candidate of plan.effects.filter(entry => entry.backfill).flatMap(entry => entry.backfill.candidates)) {
    assert.deepEqual(Object.keys(candidate).sort(), ['merged_at', 'number'], 'planned effects never copy PR bodies into their report');
  }
});

test('completed discovery never selects a merge train over its member, even on an exact merge-time tie', () => {
  const { github, reconciler } = completedFixture();
  const at = '2026-11-13T06:39:05Z';
  const train = ['## Merge train', '', '| Member | Reviewed head | Tier | Bump | Review |', '|---|---|---|---|---|',
    `| #200 | \`${SHA_A}\` | NORMAL | patch | PASS |`, '', 'UAT: NOT_REQUIRED (internal)', '', 'Refs #100'].join('\n');
  github.addPr(200, { head: SHA_A, merged: true, mergedAt: at, body: 'Closes #100' });
  github.addPr(219, { head: SHA_A, merged: true, mergedAt: at, body: train });
  github.issuePrLinks.set(100, { closing: [200], timeline: [219] });
  const plan = reconciler().plan();
  assert.equal(plan.observed.prs.get(100)?.number, 200);
  assert.deepEqual(plan.effects.find(effect => effect.backfill).backfill.candidates.map(pr => pr.number), [200]);
});

// Closure matrix: command x role x state. No acceptance or finality follows a discovered PR.
for (const row of [
  { name: 'dry run by an observer', apply: false, role: 'observer', state: 'completed', expected: null },
  { name: 'dry run by the holder', apply: false, role: 'holder', state: 'completed', expected: null },
  { name: 'holder apply', apply: true, role: 'holder', state: 'completed', expected: 200 },
  { name: 'non-holder apply', apply: true, role: 'observer', state: 'completed', refused: true },
  { name: 'retired catalogue', apply: true, role: 'holder', state: 'retired', expected: null },
  { name: 'retired child', apply: true, role: 'holder', state: 'retired-child', expected: null },
  { name: 'recorded PR', apply: true, role: 'holder', state: 'recorded', expected: 201 },
  { name: 'no match', apply: true, role: 'holder', state: 'no-match', expected: null, finding: 'COMPLETED_PR_MISSING' },
  { name: 'partial discovery', apply: true, role: 'holder', state: 'partial', expected: null, finding: 'PR_DISCOVERY_INCOMPLETE' },
]) test(`merged backfill invariant: ${row.name}`, () => {
  const { github, store, reconciler } = completedFixture();
  const run = reconciler(row.role === 'holder' ? writer : { session: 'observer', prefix: writer.prefix });
  if (row.state !== 'no-match') github.addPr(200, { head: SHA_A, merged: true, body: 'Refs #100' });
  if (row.state === 'retired') store.mutate('parent', 7, { writer, change: doc => { doc.outcomes[0].class = 'RETIRED'; return doc; } });
  const child = state.newChild({ repository: github.repository, outcome: store.read('parent', 7).doc.outcomes[0] });
  child.candidate.branch = 'retained-branch';
  if (row.state === 'retired-child') child.lifecycle = 'RETIRED';
  if (row.state === 'recorded') {
    github.addPr(201, { head: SHA_A, merged: true });
    child.pr.number = 201;
  }
  store.write('child', 100, child, { sha: null, previous: null });
  if (row.state === 'partial') github.issuePrLinks.set(100, { closingTruncated: true });
  const before = { commits: github.commits, writes: github.mutations() };
  if (row.refused) assert.throws(() => run.run({ apply: true }), { code: 'STALE_WRITER' });
  else {
    const report = run.run({ apply: row.apply });
    if (row.finding) assert.ok(report.findings.some(finding => finding.code === row.finding));
    if (row.state.startsWith('retired') || row.state === 'recorded') assert.equal(discoveryCalls(github.calls).length, 0);
    if (row.state.startsWith('retired')) assert.equal(report.findings.some(finding => /^(COMPLETED_PR_MISSING|PR_DISCOVERY_INCOMPLETE)$/.test(finding.code)), false);
  }
  if (!row.apply || row.refused) assert.deepEqual({ commits: github.commits, writes: github.mutations() }, before);
  const saved = store.read('child', 100).doc;
  assert.equal(saved.pr.number, row.expected ?? null);
  assert.deepEqual(saved.uat, child.uat);
  assert.deepEqual(saved.review, child.review);
  assert.deepEqual(saved.gate, child.gate);
  assert.equal(saved.lifecycle, child.lifecycle);
});

test('missing completed child is created with its merged PR and both projections settle in one pass', () => {
  const { github, store, reconciler } = completedFixture();
  github.addPr(200, { head: SHA_A, merged: true, body: 'Refs #100' });
  const dry = reconciler().run();
  assert.equal(store.read('child', 100).doc, null);
  assert.equal(dry.effects.find(effect => effect.kind === 'create_state').backfill.expected_pr, null);
  assert.deepEqual(reconciler().run({ apply: true }).holds, []);
  assert.match(github.issues.get(7).body, /^\|Issue 100\|#100\|COMPLETED\|/m);
  assert.match(github.issues.get(100).body, /PR.*#200/);
  const before = { commits: github.commits, mutations: github.mutations(), revision: store.read('child', 100).doc.revision, calls: github.calls.length };
  assert.equal(reconciler().run({ apply: true }).summary, 'No changes');
  assert.deepEqual({ commits: github.commits, mutations: github.mutations(), revision: store.read('child', 100).doc.revision }, { commits: before.commits, mutations: before.mutations, revision: before.revision });
  assert.equal(discoveryCalls(github.calls.slice(before.calls)).length, 0);
});

test('discovery budgets batch twenty aliases and cache shared and already tracked PR details', () => {
  const { github, store, reconciler } = completedFixture(21);
  github.addPr(200, { head: SHA_A, merged: true, body: `Refs ${Array.from({ length: 21 }, (_, i) => `#${100 + i}`).join(', ')}` });
  const child = state.newChild({ repository: github.repository, outcome: store.read('parent', 7).doc.outcomes[0] });
  child.pr.number = 200;
  store.write('child', 100, child, { sha: null, previous: null });
  const start = github.calls.length;
  const plan = reconciler().plan();
  assert.equal(plan.observed.prs.size, 21);
  const calls = github.calls.slice(start);
  assert.equal(discoveryCalls(calls).length, 2, 'one list page plus one batch for twenty eligible issues');
  assert.equal(calls.filter(call => call.path === 'graphql' && call.body.variables.number === 200).length, 1, 'tracked and discovered PRs share a detail cache');
  const batch = calls.find(call => call.body?.query?.includes('closedByPullRequestsReferences'));
  assert.equal([...batch.body.query.matchAll(/i\d+: issue/g)].length, 20);
  assert.match(batch.body.query, /includeClosedPrs: true/);
});

test('twenty-one eligible tasks use two alias batches and a shared winner is fetched once', () => {
  const { github, reconciler } = completedFixture(21);
  github.addPr(200, { head: SHA_A, merged: true, body: `Refs ${Array.from({ length: 21 }, (_, i) => `#${100 + i}`).join(', ')}` });
  const plan = reconciler().plan();
  assert.equal(plan.observed.prs.size, 21);
  assert.equal(discoveryCalls(github.calls).length, 3);
  assert.equal(github.calls.filter(call => call.body?.variables?.number === 200).length, 1);
  assert.deepEqual(discoveryCalls(github.calls).filter(call => call.path === 'graphql').map(call => [...call.body.query.matchAll(/i\d+: issue/g)].length), [20, 1]);
});

test('a failed issue batch holds only its tasks while unrelated reconciliation continues', () => {
  const { github, reconciler } = completedFixture(21);
  github.addPr(200, { head: SHA_A, merged: true, body: 'Refs #100, #120' });
  github.intercept(call => call.body?.query?.includes('i100: issue') ? { status: 503, json: {} } : undefined);
  const plan = reconciler().plan();
  assert.equal(plan.observed.prs.has(100), false);
  assert.equal(plan.observed.prs.get(120).number, 200);
  assert.equal(plan.findings.filter(finding => finding.code === 'PR_DISCOVERY_INCOMPLETE').length, 20);
  assert.equal(plan.findings.some(finding => finding.code === 'COMPLETED_PR_MISSING'), false);
});

test('closed PR paging counts unmerged entries and refuses a full tenth page', () => {
  for (const count of [105, 1000]) {
    const { github, reconciler } = completedFixture();
    for (let n = 0; n < count; n += 1) github.addPr(200 + n, { head: SHA_A, state: 'CLOSED', merged: n === 0, body: 'Refs #100' });
    const plan = reconciler().plan();
    assert.equal(discoveryCalls(github.calls).filter(call => call.method === 'GET').length, count === 105 ? 2 : 10);
    if (count === 105) assert.equal(plan.observed.prs.get(100).number, 200);
    else {
      assert.equal(plan.observed.prs.has(100), false);
      assert.ok(plan.findings.some(finding => finding.code === 'PR_DISCOVERY_INCOMPLETE'));
      assert.equal(plan.findings.some(finding => finding.code === 'COMPLETED_PR_MISSING'), false);
    }
  }
});

test('discovery never exceeds sixty additional requests and leaves budget-limited tasks untouched', () => {
  const { github, reconciler } = completedFixture(60);
  for (let n = 0; n < 60; n += 1) github.addPr(200 + n, { head: SHA_A, merged: true, body: `Refs #${100 + n}` });
  const start = github.calls.length;
  const plan = reconciler().plan();
  const calls = github.calls.slice(start);
  assert.equal(discoveryCalls(calls).length, 4, 'one history page and three batches');
  assert.equal(calls.filter(call => call.path === 'graphql' && call.body.variables.number).length, 56);
  assert.equal(plan.observed.prs.size, 56);
  assert.equal(plan.findings.filter(finding => finding.code === 'PR_DISCOVERY_INCOMPLETE').length, 4);
  assert.equal(plan.findings.some(finding => finding.code === 'COMPLETED_PR_MISSING'), false);
});

test('incomplete evidence never selects a partial match or reports no match; auth and lock failures stop', () => {
  for (const failure of ['closing', 'timeline', 'list', 'graphql', 'malformed', 'detail', 'unmerged-detail', 'auth', 'lock']) {
    const { github, reconciler } = completedFixture();
    github.addPr(200, { head: SHA_A, merged: true, body: 'Refs #100' });
    if (['closing', 'timeline'].includes(failure)) github.issuePrLinks.set(100, { [`${failure}Truncated`]: true });
    if (failure === 'malformed') github.issuePrLinks.set(100, { closing: [{ number: 201, merged: true, mergedAt: 'bad-time', repository: { nameWithOwner: github.repository } }] });
    github.intercept(call => {
      if (failure === 'list' && /pulls\?state=closed/.test(call.path)) return { status: 503, json: {} };
      if (failure === 'graphql' && call.body?.query?.includes('closedByPullRequestsReferences')) return { status: 200, json: { errors: [{ message: 'partial' }], data: { repository: {} } } };
      if (failure === 'detail' && call.body?.variables?.number === 200) return { status: 200, json: { data: { repository: { pullRequest: null } } } };
      if (failure === 'unmerged-detail' && call.body?.variables?.number === 200) github.prs.get(200).merged = false;
      if (failure === 'auth' && /pulls\?state=closed/.test(call.path)) throw new state.ProgrammeError('GH_AUTH', 'test authentication failure');
      if (failure === 'lock' && /pulls\?state=closed/.test(call.path)) throw new state.ProgrammeError('PASS_LOCK_LOST', 'test lost lock');
    });
    if (['auth', 'lock'].includes(failure)) assert.throws(() => reconciler().plan(), { code: failure === 'auth' ? 'GH_AUTH' : 'PASS_LOCK_LOST' });
    else {
      const plan = reconciler().plan();
      assert.equal(plan.observed.prs.has(100), false, failure);
      assert.ok(plan.findings.some(finding => finding.code === 'PR_DISCOVERY_INCOMPLETE'), failure);
      assert.equal(plan.findings.some(finding => finding.code === 'COMPLETED_PR_MISSING'), false, failure);
    }
  }
});

test('an incomplete pass retains a missing PR finding recorded after it planned', () => {
  const { github, store, reconciler } = completedFixture();
  const incomplete = reconciler();
  github.issuePrLinks.set(100, { timelineTruncated: true });
  const plan = incomplete.plan();
  assert.equal(plan.observed.discovery.get(100).complete, false);
  assert.equal(plan.parent.attention?.some(entry => entry.code === 'COMPLETED_PR_MISSING') || false, false);

  github.issuePrLinks.set(100, {});
  const complete = reconciler();
  complete.apply(complete.plan());
  const entry = code => store.read('parent', 7).doc.attention.find(item => item.code === code);
  const missing = entry('COMPLETED_PR_MISSING');
  assert.equal(missing.state, 'new');

  incomplete.apply(plan);
  assert.deepEqual(entry('COMPLETED_PR_MISSING'), missing, 'a partial read must retain a concurrently added finding');
  assert.equal(entry('PR_DISCOVERY_INCOMPLETE').state, 'new');

  github.addPr(200, { head: SHA_A, merged: true, body: 'Refs #100' });
  complete.apply(complete.plan());
  assert.equal(store.read('child', 100).doc.pr.number, 200);
  assert.equal(entry('COMPLETED_PR_MISSING').state, 'resolved');
  assert.equal(entry('PR_DISCOVERY_INCOMPLETE').state, 'resolved');
});

// Fresh-state closure matrix: create/update x pre-apply/CAS drift x loss of eligibility/recorded PR.
// The state phase publishes one commit, so a concurrent write races at the state branch update.
const stateCommit = call => call.method === 'PATCH' && /\/git\/refs\/heads\//.test(call.path);

// Missing children supply no completion proof; an existing child's reopening must also persist.
for (const childState of ['missing', 'existing']) for (const timing of ['before apply', 'CAS conflict']) {
  for (const change of ['COMMITTED', 'OPTIONAL', 'RETIRED', 'record PR']) test(`backfill refuses stale state: ${childState}, ${timing}, ${change}`, () => {
    const { github, store, reconciler } = completedFixture();
    github.addPr(200, { head: SHA_A, merged: true, body: 'Refs #100' });
    if (childState === 'existing') store.write('child', 100,
      state.newChild({ repository: github.repository, outcome: store.read('parent', 7).doc.outcomes[0] }), { sha: null, previous: null });
    const run = reconciler();
    const plan = run.plan();
    // Exercise the state-write boundary alone; projections have their own parent intents.
    plan.effects = plan.effects.filter(effect => effect.kind === 'create_state' || effect.kind === 'update_state');
    const kind = childState === 'missing' ? 'create_state' : 'update_state';
    assert.equal(plan.effects.find(effect => effect.kind === kind).backfill.selected, 200);
    let before = null;
    const drift = () => {
      const parent = store.read('parent', 7).doc;
      let child = store.read('child', 100).doc;
      if (change === 'record PR') {
        child ||= state.newChild({ repository: github.repository, outcome: parent.outcomes[0] });
        child.pr.number = 999;
      } else {
        parent.outcomes[0].class = change;
        github.putFile(store.docPath('parent', 7), parent);
        if (child && change !== 'RETIRED') child.lifecycle = 'ACTIVE';
      }
      if (child) github.putFile(store.docPath('child', 100), child);
      before = { commits: github.commits, files: new Map(github.files) };
    };
    if (timing === 'before apply') drift();
    else github.intercept(call => {
      if (before || !stateCommit(call)) return;
      drift();
      return { status: 409, json: { message: 'test retry' } };
    });
    const report = run.apply(plan);
    assert.ok(before, 'the concurrent change ran');
    assert.ok(report.holds.some(hold => hold.code === 'PR_BACKFILL_STALE'));
    assert.equal(report.results.find(result => result.kind === kind).outcome, 'HELD');
    assert.equal(github.commits, before.commits, 'the stale apply writes no state or intents');
    assert.deepEqual(github.files, before.files);
    const saved = store.read('child', 100).doc;
    assert.equal(saved?.pr.number ?? null, change === 'record PR' ? 999 : null);
    if (childState === 'missing' && change !== 'record PR') assert.equal(saved, null);
  });
}

// PR preservation matrix: create/update x discovery result x pre-apply/CAS drift x read lag.
// Only the CAS read is current; any separate guard-side read can return a 404 or older blob.
// The concurrent pass uses its own store, so cached observations cannot hide the new PR.
for (const childState of ['missing', 'existing']) for (const discovery of ['selected', 'no-match', 'incomplete']) {
  for (const timing of ['before apply', 'CAS conflict']) for (const lag of ['none', '404', 'older blob']) test(`stale plans preserve concurrent PRs: ${childState}, ${discovery}, ${timing}, ${lag}`, () => {
    const { github, store, binding, reconciler } = completedFixture();
    if (discovery !== 'no-match') github.addPr(200, { head: SHA_A, merged: true, body: 'Refs #100' });
    if (discovery === 'incomplete') github.issuePrLinks.set(100, { timelineTruncated: true });
    if (childState === 'existing') store.write('child', 100,
      state.newChild({ repository: github.repository, outcome: store.read('parent', 7).doc.outcomes[0] }), { sha: null, previous: null });
    const run = reconciler();
    const plan = run.plan();
    plan.effects = plan.effects.filter(effect => effect.kind === 'create_state' || effect.kind === 'update_state');
    const kind = childState === 'missing' ? 'create_state' : 'update_state';
    const effect = plan.effects.find(entry => entry.kind === kind);
    assert.ok(effect);
    assert.equal(effect.doc.pr.number, discovery === 'selected' ? 200 : null);
    assert.equal(Boolean(effect.backfill), discovery === 'selected');
    assert.equal(plan.observed.discovery.get(100).complete, discovery !== 'incomplete');

    const oldDoc = plan.children.get(100)?.doc || state.newChild({ repository: github.repository, outcome: plan.parent.outcomes[0] });
    const oldBlob = { status: 200, json: { encoding: 'base64', sha: '0'.repeat(40),
      content: Buffer.from(JSON.stringify(oldDoc)).toString('base64') } };
    const concurrent = new state.StateStore({ transport: github, store: binding.store });
    github.addPr(201, { head: SHA_A, merged: true });
    let before = null;
    let raced = false;
    const savePr = () => {
      concurrent.mutate('child', 100, { writer, parentDoc: concurrent.read('parent', 7).doc,
        create: () => state.newChild({ repository: github.repository, outcome: plan.parent.outcomes[0] }),
        change: doc => { doc.pr.number = 201; return doc; } });
      before = { commits: github.commits, mutations: github.mutations(), files: new Map(github.files) };
    };
    let childReads = 0;
    github.intercept(call => {
      if (!before || call.method !== 'GET' || call.path !== `${store.contentsPath('child', 100)}?ref=main`) return;
      childReads += 1;
      if (childReads === 2 && lag !== 'none') return lag === '404' ? { status: 404, json: {} } : oldBlob;
    });
    if (timing === 'before apply') savePr();
    else github.intercept(call => {
      if (raced || !stateCommit(call)) return;
      raced = true;
      savePr();
      return { status: 409, json: { message: 'test concurrent PR save' } };
    });

    const report = run.apply(plan);
    assert.ok(before, 'the independent store saved the PR');
    assert.ok(report.holds.some(hold => hold.code === 'PR_BACKFILL_STALE'));
    assert.equal(report.results.find(result => result.kind === kind).outcome, 'HELD');
    assert.equal(github.commits, before.commits, 'the stale apply writes no state or intents');
    assert.equal(github.mutations(), before.mutations, 'the stale apply changes no projections');
    assert.deepEqual(github.files, before.files);
    // Every compare-and-swap input comes from one commit-pinned snapshot, so no lagging branch read
    // of the child can reach the guard.
    assert.equal(childReads, 0, 'the guard uses the snapshot CAS input, with no separate child read');
    github.hooks = [];
    assert.equal(concurrent.read('child', 100).doc.pr.number, 201);

    assert.deepEqual(run.run({ apply: true }).holds, []);
    assert.match(github.issues.get(7).body, /^\|Issue 100\|#100\|COMPLETED\|/m);
    assert.match(github.issues.get(100).body, /PR.*#201/);
    const settled = { commits: github.commits, mutations: github.mutations(), files: new Map(github.files) };
    assert.equal(run.run({ apply: true }).summary, 'No changes');
    assert.deepEqual({ commits: github.commits, mutations: github.mutations(), files: github.files }, settled);
  });
}

for (const mode of ['create', 'update', 'disjoint retry']) test(`CAS change receives its input existence on every write: ${mode}`, () => {
  const { github, store } = completedFixture();
  const parent = store.read('parent', 7).doc;
  const create = () => state.newChild({ repository: github.repository, outcome: parent.outcomes[0] });
  if (mode !== 'create') store.write('child', 100, create(), { sha: null, previous: null });
  const inputs = [];
  let raced = false;
  github.intercept(call => {
    if (mode !== 'disjoint retry' || raced || call.method !== 'PUT') return;
    raced = true;
    const fresh = github.readFile(store.docPath('child', 100));
    fresh.next_action = 'Keep the concurrent note';
    github.putFile(store.docPath('child', 100), fresh);
  });
  const result = store.mutate('child', 100, { writer, parentDoc: parent, create,
    change: (doc, context) => {
      inputs.push({ doc: structuredClone(doc), context });
      doc.pr.number = 200;
      return doc;
    } });
  assert.equal(result.outcome, 'WRITTEN');
  assert.deepEqual(inputs.map(input => input.context.created), mode === 'disjoint retry' ? [false, false] : [mode === 'create']);
  assert.equal(inputs.at(-1).doc.next_action, result.doc.next_action, 'the successful write retains the guarded input');
  if (mode === 'disjoint retry') assert.equal(result.doc.next_action, 'Keep the concurrent note');
  assert.equal(result.doc.pr.number, 200);
});

for (const mode of ['creation', 'overlap', 'retry limit']) test(`CAS conflict classification cannot permit a refused write: ${mode}`, () => {
  const { github, store } = completedFixture();
  const parent = store.read('parent', 7).doc;
  const create = () => state.newChild({ repository: github.repository, outcome: parent.outcomes[0] });
  if (mode !== 'creation') store.write('child', 100, create(), { sha: null, previous: null });
  let attempts = 0;
  const conflicts = [];
  const commits = github.commits;
  const writes = store.writes;
  github.intercept(call => {
    if (call.method !== 'PUT') return;
    attempts += 1;
    const fresh = github.readFile(store.docPath('child', 100)) || create();
    if (mode === 'retry limit') fresh.next_action = `Concurrent note ${attempts}`;
    else fresh.pr.number = 201;
    github.putFile(store.docPath('child', 100), fresh);
    return { status: 409, json: { message: 'test conflict' } };
  });
  assert.throws(() => store.mutate('child', 100, { writer, parentDoc: parent, create,
    change: doc => { doc.pr.number = 200; return doc; },
    onConflict: (doc, context) => {
      conflicts.push({ doc: structuredClone(doc), context });
      doc.pr.number = 999; // A classifier receives a copy and cannot change the stored input.
      return doc;
    } }), { code: 'STATE_CONFLICT' });
  assert.equal(attempts, mode === 'retry limit' ? 3 : 1);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].context.created, false);
  assert.equal(conflicts[0].doc.pr.number, mode === 'retry limit' ? null : 201);
  assert.equal(github.readFile(store.docPath('child', 100)).pr.number, mode === 'retry limit' ? null : 201);
  assert.equal(store.writes, writes, 'classification never writes or weakens the retry limit');
  assert.equal(github.commits, commits + attempts, 'only the concurrent writer committed');
});

for (const change of ['pr', 'retire-parent', 'retire-child', 'reopen', 'takeover']) test(`backfill rechecks fresh eligibility before writing: ${change}`, () => {
  const { github, store, reconciler } = completedFixture();
  github.addPr(200, { head: SHA_A, merged: true, body: 'Refs #100' });
  const child = state.newChild({ repository: github.repository, outcome: store.read('parent', 7).doc.outcomes[0] });
  store.write('child', 100, child, { sha: null, previous: null });
  const run = reconciler();
  const plan = run.plan();
  if (change === 'pr' || change === 'retire-child' || change === 'reopen') store.mutate('child', 100, { writer, parentDoc: plan.parent, change: doc => {
    if (change === 'pr') doc.pr.number = 999;
    else doc.lifecycle = change === 'reopen' ? 'ACTIVE' : 'RETIRED';
    return doc;
  } });
  if (change === 'retire-parent' || change === 'reopen') store.mutate('parent', 7, { writer, change: doc => {
    doc.outcomes[0].class = change === 'reopen' ? 'COMMITTED' : 'RETIRED'; return doc;
  } });
  if (change === 'takeover') {
    const successor = { session: 'successor', prefix: writer.prefix };
    store.mutate('parent', 7, { writer: successor, authorise: false, change: doc => state.claimDocument(doc, successor, { takeover: true }) });
    const commits = github.commits;
    assert.throws(() => run.apply(plan), { code: 'STALE_WRITER' });
    assert.equal(github.commits, commits);
  } else assert.ok(run.apply(plan).holds.some(hold => hold.code === 'PR_BACKFILL_STALE'));
  assert.equal(store.read('child', 100).doc.pr.number, change === 'pr' ? 999 : null);
});

for (const change of ['overlap', 'disjoint', 'takeover']) test(`backfill preserves CAS and fence semantics on retry: ${change}`, () => {
  const { github, store, reconciler } = completedFixture();
  github.addPr(200, { head: SHA_A, merged: true, body: 'Refs #100' });
  store.write('child', 100, state.newChild({ repository: github.repository, outcome: store.read('parent', 7).doc.outcomes[0] }), { sha: null, previous: null });
  const run = reconciler();
  const plan = run.plan();
  let raced = false;
  github.intercept(call => {
    if (raced || !stateCommit(call)) return;
    raced = true;
    if (change === 'takeover') {
      const parent = store.read('parent', 7).doc;
      github.putFile(store.docPath('parent', 7), state.claimDocument(parent, { session: 'successor', prefix: writer.prefix }, { takeover: true }));
      return { status: 409, json: { message: 'test retry' } };
    }
    const current = store.read('child', 100).doc;
    if (change === 'overlap') current.pr.number = 999;
    else current.next_action = 'Keep the concurrent note';
    github.putFile(store.docPath('child', 100), current);
  });
  if (change === 'takeover') assert.throws(() => run.apply(plan), { code: 'STALE_WRITER' });
  else {
    const report = run.apply(plan);
    assert.equal(report.holds.some(hold => hold.code === 'PR_BACKFILL_STALE'), change === 'overlap');
  }
  const saved = store.read('child', 100).doc;
  assert.equal(saved.pr.number, change === 'disjoint' ? 200 : change === 'overlap' ? 999 : null);
  if (change === 'disjoint') assert.equal(saved.next_action, 'Keep the concurrent note');
});

test('backfill commit-pinned readback failure never reports success and interrupted projections recover', () => {
  for (const failure of ['readback', 'projection']) {
    const { github, store, reconciler } = completedFixture();
    github.addPr(200, { head: SHA_A, merged: true, body: 'Refs #100' });
    let failed = false;
    github.intercept(call => {
      if (failed) return;
      // The readback of the new state commit shows a different child than was written.
      if (failure === 'readback' && call.path === 'graphql' && call.body.query.includes('stateSnapshot') && call.body.variables.directory.startsWith(`${github.sweepHead}:`) && github.sweepCommits.has(github.sweepHead)) {
        failed = true;
        const answer = github.route(call.method, call.path, call.body);
        for (const entry of answer.json.data.repository.snapshot.entries) if (entry.name === 'issue-100.json') entry.object.text = entry.object.text.replace('"number": 200', '"number": 201');
        return answer;
      }
      if (failure === 'projection' && call.method === 'PATCH' && call.path.endsWith('/issues/100')) {
        failed = true;
        return { status: 502, json: {} };
      }
    });
    const report = reconciler().run({ apply: true });
    assert.equal(failed, true);
    assert.equal(store.read('child', 100).doc.pr.number, 200, 'the stored PR survives an interrupted projection');
    if (failure === 'readback') {
      assert.ok(report.holds.some(hold => hold.code === 'STATE_READBACK_MISMATCH'));
      assert.equal(report.results.some(result => result.kind === 'create_state' && result.outcome === 'DONE'), false);
    } else assert.ok(report.holds.length);
    assert.deepEqual(reconciler().run({ apply: true }).holds, []);
  assert.match(github.issues.get(7).body, /^\|Issue 100\|#100\|COMPLETED\|/m);
    assert.equal(reconciler().run({ apply: true }).summary, 'No changes');
  }
});

test('a dry run plans the native tree without writing; apply makes it agree and a second pass changes nothing', () => {
  const { github, reconciler } = setup();
  const commits = github.commits;
  const dry = reconciler().run();
  assert.equal(github.mutations(), 0, 'a dry run makes no GitHub writes');
  assert.equal(github.commits, commits, 'a dry run makes no store writes');
  assert.ok(codes(dry).includes('NATIVE_PARENT_MISSING #423'));
  assert.ok(codes(dry).includes('NATIVE_PARENT_WRONG #470'));
  assert.ok(codes(dry).includes('NATIVE_CHILD_UNKNOWN #424'));
  assert.ok(kinds(dry).includes('attach #469'));
  assert.ok(dry.effects.some(effect => effect.text === 'Move #470 from under #421 to under #467'));
  assert.ok(dry.effects.some(effect => effect.text === 'Attach #469 under #467'));
  assert.match(cli.formatReport(dry), /^Repository acme\/app, parent #421; state store acme\/state-store main state\/acme\/app\/ \(parent revision 1\)\nDry run: /);

  const applied = reconciler().run({ apply: true });
  assert.deepEqual(applied.results.filter(entry => !['DONE', 'NOOP'].includes(entry.outcome)), [], JSON.stringify(applied.holds));
  assert.deepEqual(applied.holds, []);
  // Native and canonical agree: every catalogued parent link, in catalogue order.
  // Closed COMPLETED (#459) and RETIRED (#422) tasks need no native parent, so none is attached.
  assert.deepEqual(github.issues.get(421).subs.filter(n => n !== 424 && n !== 425), [423, 467]);
  assert.deepEqual(github.issues.get(467).subs, [469, 470]);
  assert.equal(github.issues.get(470).parent, 467);
  assert.equal(github.issues.get(424).parent, 421, 'an uncatalogued sub-issue is reported, never detached');

  const before = { commits: github.commits, mutations: github.mutations() };
  for (const apply of [false, true]) {
    const again = reconciler().run({ apply });
    assert.equal(again.summary, 'No changes', JSON.stringify(again.effects));
    assert.deepEqual(again.writes, { state: 0, github: 0 });
  }
  assert.equal(github.commits, before.commits, 'the second pass makes no store commit');
  assert.equal(github.mutations(), before.mutations, 'the second pass makes no GitHub write');
});

test('closed COMPLETED and RETIRED tasks need no native parent: never attached, never reordered, and detaching them settles', () => {
  const { github, reconciler } = setup();
  const dry = reconciler().run();
  for (const closed of [459, 422]) {
    assert.ok(!codes(dry).includes(`NATIVE_PARENT_MISSING #${closed}`), `no missing-parent finding for closed #${closed}`);
    assert.ok(!kinds(dry).includes(`attach #${closed}`), `no attach for closed #${closed}`);
  }
  assert.ok(kinds(dry).includes('attach #423'), 'an open task still gets its native parent');
  assert.deepEqual(reconciler().run({ apply: true }).holds, []);
  assert.equal(github.issues.get(459).parent, null);
  assert.equal(github.issues.get(422).parent, null);
  assert.equal(reconciler().run({ apply: true }).summary, 'No changes');
  // A closed task still natively under the parent stays put; once the owner detaches it (to stay
  // under GitHub's sub-issue cap) nothing re-attaches it and the native order needs no move.
  github.link(421, 459);
  assert.equal(reconciler().run({ apply: true }).summary, 'No changes');
  github.issues.get(421).subs = github.issues.get(421).subs.filter(n => n !== 459);
  github.issues.get(459).parent = null;
  const after = reconciler().run();
  assert.ok(!codes(after).some(code => code.startsWith('NATIVE_') && (code.endsWith('#459') || code.endsWith('#421'))), JSON.stringify(after.findings));
  assert.equal(after.summary, 'No changes', JSON.stringify(after.effects));
  // A reopened task needs its native parent again.
  github.issues.get(459).state = 'open';
  assert.ok(kinds(reconciler().run()).includes('attach #459'));
});

// A closed task with open work under it keeps its native parent, and the parent closes only when
// every catalogued task is finished, native or not.
function completionFixture({ outcomes, issues }) {
  const f = setup({ outcomes, issues });
  TIDY_UP_BINDINGS['enabled, no keys'].apply(f.binding);
  return f;
}
test('a detached closed task with open work under it is attached again and the parent never closes', () => {
  for (const shape of ['native grandchild', 'catalogued grandchild']) {
    const f = completionFixture({
      outcomes: [
        { issue: 600, label: 'Closed with open work', class: 'COMPLETED', parent: 421, order: 1 },
        { issue: 601, label: 'Open grandchild', class: 'COMMITTED', parent: 600, order: 2 },
        { issue: 602, label: 'Closed', class: 'COMPLETED', parent: 421, order: 3 },
      ],
      issues: github => {
        github.addIssue(600, { state: 'closed' });
        github.addIssue(601, { state: 'open', parent: shape === 'native grandchild' ? 600 : null });
        github.addIssue(602, { state: 'closed', parent: 421 });
      },
    });
    const dry = f.reconciler().run();
    assert.ok(kinds(dry).includes('attach #600'), `${shape}: ${JSON.stringify(dry.effects.map(effect => effect.kind))}`);
    assert.ok(codes(dry).includes('NATIVE_PARENT_MISSING #600'), shape);
    assert.equal(dry.effects.some(effect => effect.kind === 'set_parent_state'), false, `${shape}: no close planned`);
    f.reconciler().run({ apply: true });
    assert.equal(f.github.issues.get(421).state, 'open', shape);
    assert.equal(f.github.issues.get(600).parent, 421, shape);
  }
});
test('an open catalogued task that cannot attach blocks parent completion', () => {
  const f = completionFixture({
    outcomes: [
      { issue: 610, label: 'Closed', class: 'COMPLETED', parent: 421, order: 1 },
      { issue: 611, label: 'Open, not attached', class: 'COMMITTED', parent: 421, order: 2 },
    ],
    issues: github => {
      github.addIssue(610, { state: 'closed', parent: 421 });
      github.addIssue(611, { state: 'open' });
    },
  });
  // GitHub's sub-issue cap refuses the attach.
  f.github.hooks.push(call => call.method === 'POST' && call.path.endsWith('/issues/421/sub_issues') ? { status: 422, json: { message: 'Sub-issue limit reached' } } : null);
  const dry = f.reconciler().run();
  assert.equal(dry.effects.some(effect => effect.kind === 'set_parent_state'), false, JSON.stringify(dry.effects.map(effect => effect.kind)));
  f.reconciler().run({ apply: true });
  assert.equal(f.github.issues.get(421).state, 'open');
  // Once that task is closed too, the parent completes as before.
  f.github.issues.get(611).state = 'closed';
  f.github.hooks = [];
  f.github.link(421, 611);
  f.store.mutate('parent', 421, { writer, change: doc => { doc.outcomes.find(outcome => outcome.issue === 611).class = 'COMPLETED'; return doc; } });
  assert.ok(f.reconciler().plan().effects.some(effect => effect.kind === 'set_parent_state' && effect.target.state === 'closed'));
});

// With the binding's standing permission, a finished task leaves its native parent: never one with
// open work or an open PR, never closed or deleted, and every detach stays on record.
function detachFixture({ binding = 'enabled, no keys' } = {}) {
  const f = setup({
    outcomes: [
      { issue: 620, label: 'Finished', class: 'COMPLETED', parent: 421, order: 1 },
      { issue: 621, label: 'Finished, open sub-issue', class: 'COMPLETED', parent: 421, order: 2 },
      { issue: 622, label: 'Finished, open PR', class: 'COMPLETED', parent: 421, order: 3 },
      { issue: 623, label: 'Open', class: 'COMMITTED', parent: 421, order: 4 },
      { issue: 624, label: 'Retired', class: 'RETIRED', parent: 421, order: 5 },
    ],
    issues: github => {
      github.addIssue(620, { state: 'closed', parent: 421 });
      github.addIssue(621, { state: 'closed', parent: 421 });
      github.addIssue(625, { state: 'open', parent: 621 });
      github.addIssue(622, { state: 'closed', parent: 421 });
      github.addPr(900, { head: 'a'.repeat(40), body: 'Refs #622' });
      github.addIssue(623, { state: 'open', parent: 421 });
      github.addIssue(624, { state: 'closed', parent: 421 });
    },
  });
  TIDY_UP_BINDINGS[binding].apply(f.binding);
  return f;
}
// Closure matrix: detach and the parent lifecycle write, by binding state. Governance on decides,
// whatever the retired keys say; off or version 1 plans nothing and the mutator refuses.
for (const [name, row] of Object.entries(TIDY_UP_BINDINGS)) test(`finished-task tidy-up by binding state: ${name}`, () => {
  const f = detachFixture({ binding: name });
  const detaches = kinds(f.reconciler().run()).filter(kind => kind.startsWith('detach')).sort();
  assert.deepEqual(detaches, row.permits ? ['detach #620', 'detach #624'] : []);
  const mutator = f.reconciler().mutator;
  if (row.permits) return;
  assert.throws(() => mutator.detach(421, f.github.issues.get(620).id, { binding: f.binding }), /DETACH_REFUSED|No bound permission/);
  for (const target of ['open', 'closed']) assert.throws(() => mutator.setIssueState(421, target, { binding: f.binding, expected: '', fence: () => {} }), /LIFECYCLE_REFUSED|No bound permission/);
  assert.equal(f.github.calls.filter(call => ['DELETE', 'PATCH'].includes(call.method) && /\/issues\/421(\/sub_issue)?$/.test(call.path)).length, 0, 'nothing written');
});
test('the parent lifecycle write refuses any state but open or closed, and another issue than the bound parent', () => {
  const f = detachFixture();
  const mutator = f.reconciler().mutator;
  const binding = f.binding;
  assert.throws(() => mutator.setIssueState(421, 'locked', { binding, expected: '', fence: () => {} }), { code: 'LIFECYCLE_REFUSED' });
  assert.throws(() => mutator.setIssueState(620, 'closed', { binding, expected: '', fence: () => {} }), { code: 'LIFECYCLE_REFUSED' });
});
test('a finished task with no open work or PR is detached, read back and recorded', () => {
  const f = detachFixture();
  const dry = f.reconciler().run();
  const detaches = kinds(dry).filter(kind => kind.startsWith('detach'));
  assert.deepEqual(detaches.sort(), ['detach #620', 'detach #624'], JSON.stringify(dry.effects.map(effect => effect.kind)));
  assert.ok(codes(dry).includes('NATIVE_DETACH_FINISHED #620'));
  assert.equal(f.github.issues.get(620).parent, 421, 'a dry run writes nothing');
  const applied = f.reconciler().run({ apply: true });
  assert.deepEqual(applied.holds, [], JSON.stringify(applied.holds));
  for (const number of [620, 624]) {
    assert.equal(f.github.issues.get(number).parent, null, `#${number} detached`);
    assert.equal(f.github.issues.get(number).state, 'closed', `#${number} never reopened or deleted`);
  }
  assert.equal(f.github.issues.get(621).parent, 421, 'open sub-issue keeps its parent');
  assert.equal(f.github.issues.get(622).parent, 421, 'open PR keeps its parent');
  assert.equal(f.github.issues.get(623).parent, 421, 'open task keeps its parent');
  const parent = f.store.read('parent', 421).doc;
  assert.deepEqual(parent.private.detached_children.map(entry => [entry.issue, entry.parent]).sort(), [[620, 421], [624, 421]]);
  assert.ok(parent.outcomes.some(outcome => outcome.issue === 620), 'the catalogue keeps the detached task');
  assert.deepEqual(parent.pending_effects, []);
  // Nothing re-attaches it, and the next pass has nothing to do for it.
  const next = f.reconciler().run();
  assert.ok(!kinds(next).some(kind => kind.endsWith('#620') || kind.endsWith('#624')), JSON.stringify(next.effects));
  // A reopened task gets its parent back.
  f.github.issues.get(620).state = 'open';
  assert.ok(kinds(f.reconciler().run()).includes('attach #620'));
});
test('a detach whose task reopened after planning is not written', () => {
  const f = detachFixture();
  const r = f.reconciler();
  f.github.hooks.push(call => {
    if (call.method === 'GET' && /\/issues\/620$/.test(call.path) && f.github.calls.some(c => c.method === 'PUT')) f.github.issues.get(620).state = 'open';
    return null;
  });
  r.run({ apply: true });
  assert.equal(f.github.issues.get(620).parent, 421);
  assert.equal(f.github.calls.filter(call => call.method === 'DELETE' && call.path.endsWith('/issues/421/sub_issue')).length, 1, 'only #624 was detached');
});

// An open task outside the catalogue keeps the parent open (open: true), so passes detach rather
// than complete the parent first.
function finishedTasks(count, extra = () => {}, { open = true } = {}) {
  const outcomes = [];
  for (let i = 0; i < count; i += 1) outcomes.push({ issue: 600 + i, label: `F${i}`, class: 'COMPLETED', parent: 421, order: i + 1 });
  const f = setup({ outcomes, issues: github => { for (const outcome of outcomes) github.addIssue(outcome.issue, { state: 'closed', parent: 421 }); if (open) github.addIssue(700, { state: 'open', parent: 421 }); extra(github); } });
  TIDY_UP_BINDINGS['enabled, no keys'].apply(f.binding);
  return f;
}
const detachCalls = f => f.github.calls.filter(call => call.method === 'DELETE' && /\/issues\/\d+\/sub_issue$/.test(call.path)).length;
// After the parent's intents are written (the first store PUT), run `act` once on the next read of #600.
const afterIntent = (f, act) => {
  let done = false;
  f.github.intercept(call => {
    if (!done && call.method === 'GET' && /\/issues\/600$/.test(call.path) && f.github.calls.some(entry => entry.method === 'PUT')) { done = true; return act() || null; }
    return null;
  });
};
test('a pass that completes the parent detaches nothing; the next passes detach from the closed parent', () => {
  // Before: the close and the detaches went in one pass, the detaches moved the tree, the close stayed
  // UNKNOWN for two passes, and once every task was detached the empty tree never completed.
  const f = finishedTasks(30, () => {}, { open: false });
  const first = f.reconciler().run({ apply: true });
  assert.deepEqual(first.holds, [], JSON.stringify(first.holds));
  assert.equal(detachCalls(f), 0);
  assert.equal(f.github.issues.get(421).state, 'closed');
  assert.deepEqual(f.store.read('parent', 421).doc.pending_effects, []);
  f.reconciler().run({ apply: true });
  f.reconciler().run({ apply: true });
  assert.equal(detachCalls(f), 30);
  assert.equal(f.github.issues.get(421).state, 'closed', 'an empty finished tree stays closed');
});
test('at most 25 detaches per pass; the rest follow on the next pass and each is recorded once', () => {
  const f = finishedTasks(30);
  f.reconciler().run({ apply: true });
  assert.equal(detachCalls(f), 25);
  assert.deepEqual(f.store.read('parent', 421).doc.pending_effects, []);
  f.reconciler().run({ apply: true });
  f.reconciler().run({ apply: true });
  assert.equal(detachCalls(f), 30);
  const list = f.store.read('parent', 421).doc.private.detached_children;
  assert.equal(list.length, 30);
  assert.equal(new Set(list.map(entry => entry.issue)).size, 30);
});
test('governance disabled plans no detach and the mutator refuses', () => {
  const f = finishedTasks(2);
  f.binding.governance = 'disabled';
  assert.equal(kinds(f.reconciler().run()).filter(kind => kind.startsWith('detach')).length, 0);
  assert.throws(() => f.reconciler().mutator.detach(421, 1, { binding: f.binding }), /No bound permission/);
});
test('an open PR that names the task after planning cancels the detach', () => {
  const f = finishedTasks(1);
  afterIntent(f, () => { f.github.addPr(901, { head: 'b'.repeat(40), body: 'Refs #600' }); });
  const report = f.reconciler().run({ apply: true });
  assert.equal(detachCalls(f), 0);
  assert.equal(f.github.issues.get(600).parent, 421);
  assert.ok(JSON.stringify(report.holds).includes('DETACH_MOVED'), JSON.stringify(report.holds));
  assert.equal(f.store.read('parent', 421).doc.private.detached_children, undefined);
});
test('a detach whose read-back failed is recovered as done and recorded once', () => {
  const f = finishedTasks(1);
  let sent = false, failed = false;
  f.github.intercept(call => {
    if (call.method === 'DELETE' && /sub_issue$/.test(call.path)) { sent = true; return null; }
    if (sent && !failed && call.method === 'GET' && /\/issues\/600$/.test(call.path)) { failed = true; return { status: 502, json: { message: 'bad gateway' } }; }
    return null;
  });
  f.reconciler().run({ apply: true });
  f.reconciler().run({ apply: true });
  const doc = f.store.read('parent', 421).doc;
  assert.equal(f.github.issues.get(600).parent, null);
  assert.equal(doc.private.detached_children.filter(entry => entry.issue === 600).length, 1);
  assert.deepEqual(doc.pending_effects, []);
});
test('a pending detach whose task someone moved to another parent is held, never recorded', () => {
  const f = finishedTasks(1, github => github.addIssue(500, { state: 'open', parent: 421 }));
  afterIntent(f, () => ({ status: 401, json: { message: 'Bad credentials' } }));
  try { f.reconciler().run({ apply: true }); } catch { /* the pass may stop on the refused read */ }
  assert.deepEqual(f.store.read('parent', 421).doc.pending_effects.map(effect => effect.kind), ['detach']);
  f.github.link(500, 600);
  const report = f.reconciler().run({ apply: true });
  assert.equal(detachCalls(f), 0);
  assert.equal(f.store.read('parent', 421).doc.private.detached_children, undefined);
  assert.ok(report.holds.some(hold => hold.code === 'EFFECT_UNKNOWN' && hold.target === '#600'), JSON.stringify(report.holds));
});

test('apply shows state writes from the same pass on the parent without a second edit', () => {
  const outcomes = [{ issue: 423, class: 'COMMITTED', parent: 421, order: 1 }];
  const { github, store, reconciler } = setup({ outcomes, issues: github => {
    github.addIssue(423, { body: 'Task details.' });
    github.link(421, 423);
  } });
  reconciler().run({ apply: true });
  let minute = 0;
  store.now = () => `2026-11-01T06:${String(minute += 1).padStart(2, '0')}:00Z`;
  store.mutate('child', 423, { writer, parentDoc: store.read('parent', 421).doc,
    change: doc => state.applyPatch('child', doc, { lifecycle: 'ACTIVE', candidate: { branch: 'feature' } }) });
  github.addPr(540, { branch: 'feature', head: SHA_A, contexts: [green('validate')] });
  comment(github, 423, 'Work is in progress.', { createdAt: '2026-11-01T06:00:00Z' });
  const before = patchCount(github, 421);
  const report = reconciler().run({ apply: true });
  assert.deepEqual(report.holds, []);
  assert.ok(report.results.some(entry => entry.kind === 'update_state' && entry.target.issue === 423 && entry.outcome === 'DONE'));
  assert.ok(report.results.some(entry => entry.kind === 'replace_pr_nav' && entry.outcome === 'DONE'));
  const doc = store.read('child', 423).doc;
  const expected = new Date(Date.parse(doc.private.worked_at) + 8 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const parent = github.issues.get(421).body;
  assert.ok(parent.includes(`|Issue 423|#423|WORKING · LANE HELD|Nobody on it|${expected}|`), 'the parent shows the task\'s last real work (its lifecycle and PR), whatever bookkeeping the pass wrote');
  assert.equal(patchCount(github, 421) - before, 1, 'the parent is edited once in this pass');
  const writes = { commits: github.commits, mutations: github.mutations() };
  assert.equal(reconciler().run({ apply: true }).summary, 'No changes');
  assert.equal(github.issues.get(421).body, parent);
  assert.deepEqual({ commits: github.commits, mutations: github.mutations() }, writes, 'no second edit is needed');

  // A PR link repair alone still writes the child state to settle its intent.
  github.prs.get(540).body = 'Updated pull request details.';
  const repaired = reconciler().run({ apply: true });
  assert.deepEqual(repaired.holds, []);
  assert.ok(repaired.results.some(entry => entry.kind === 'replace_pr_nav' && entry.outcome === 'DONE'));
  assert.equal(reconciler().run().summary, 'No changes', 'a PR link repair also updates the parent in the same pass');
});

test('a nested reorder keeps the NOW task time unchanged with parent-owned intents', () => {
  for (const plannedParent of [true, false]) {
    const outcomes = [
      { issue: 423, class: 'COMMITTED', parent: 421, order: 1 },
      { issue: 424, class: 'COMMITTED', parent: 423, order: 2 },
      { issue: 425, class: 'COMMITTED', parent: 423, order: 3 },
    ];
    const { github, store, reconciler } = setup({ outcomes, issues: github => {
      for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: outcome.parent });
    } });
    store.now = () => '2026-11-01T06:00:00Z';
    reconciler().run({ apply: true });
    store.mutate('child', 423, { writer, parentDoc: store.read('parent', 421).doc,
      change: doc => state.applyPatch('child', doc, { lifecycle: 'ACTIVE' }) });
    reconciler().run({ apply: true });
    assert.equal(reconciler().run().summary, 'No changes');
    assert.ok(github.issues.get(421).body.includes('|Issue 423|#423|WORKING · LANE HELD|Nobody on it|2026-11-01 14:00|'));

    github.issues.get(423).subs.reverse();
    store.now = () => '2026-11-01T07:00:00Z';
    const run = reconciler();
    const plan = run.plan();
    assert.ok(plan.effects.some(effect => effect.kind === 'reorder' && effect.target.parent === 423));
    assert.equal(plan.effects.some(effect => effect.kind === 'replace_block' && effect.target.issue === 421), false, 'parent-owned order intents do not change the task time');
    if (plannedParent) plan.effects.push({ kind: 'replace_block', target: { issue: 421 }, state: true });
    if (!plannedParent) plan.effects = plan.effects.filter(effect => effect.kind !== 'replace_block' || effect.target.issue !== 421);
    const before = patchCount(github, 421);
    const report = run.apply(plan);
    assert.deepEqual(report.holds, []);
    assert.deepEqual(github.issues.get(423).subs, [424, 425]);
    assert.equal(store.read('child', 423).doc.volatile.written_at, '2026-11-01T06:00:00Z');
    assert.ok(github.issues.get(421).body.includes('|Issue 423|#423|WORKING · LANE HELD|Nobody on it|2026-11-01 14:00|'), 'bookkeeping preserves the last task update time');
    assert.equal(patchCount(github, 421) - before, 0, 'an unchanged parent needs no edit');
    const writes = { commits: github.commits, mutations: github.mutations() };
    const again = reconciler().run({ apply: true });
    assert.equal(again.summary, 'No changes');
    assert.deepEqual(again.writes, { state: 0, github: 0 });
    assert.deepEqual({ commits: github.commits, mutations: github.mutations() }, writes);
  }
});

test('an issue-scoped pass keeps every NOW task comment time and skips queued task comments', () => {
  const outcomes = [423, 424, 425].map((issue, order) => ({ issue, name: `Task ${issue}`, class: 'COMMITTED', parent: 421, order }));
  const { github, store, reconciler } = setup({ outcomes, issues: github => {
    for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 421 });
  } });
  store.now = () => '2026-11-01T06:13:00Z';
  reconciler().run({ apply: true });
  for (const number of [423, 424]) store.mutate('child', number, { writer, parentDoc: store.read('parent', 421).doc,
    change: doc => state.applyPatch('child', doc, { lifecycle: 'ACTIVE' }) });
  comment(github, 423, 'First task update.', { createdAt: '2026-11-01T06:00:00Z' });
  comment(github, 424, 'Second task update.', { createdAt: '2026-11-01T10:00:00Z' });
  reconciler().run({ apply: true });
  const parent = github.issues.get(421).body;
  const sibling = '|Task 424|#424|WORKING · LANE HELD|Nobody on it|2026-11-01 18:00|';
  assert.ok(parent.includes(sibling));
  for (const apply of [false, true]) {
    const start = github.calls.length;
    const report = reconciler().run({ issue: 423, apply });
    assert.equal(report.summary, 'No changes');
    assert.deepEqual(report.writes, { state: 0, github: 0 });
    const reads = github.calls.slice(start).filter(call => call.method === 'GET' && /\/comments\?/.test(call.path));
    for (const number of [421, 423, 424]) assert.equal(reads.filter(call => call.path.includes(`/issues/${number}/comments?`)).length, 1, `#${number}'s comments are read once`);
    assert.equal(reads.some(call => call.path.includes('/issues/425/comments?')), false, 'queued siblings need no comment fetch');
  }
  assert.equal(github.issues.get(421).body, parent);

  comment(github, 423, 'A newer update.', { createdAt: '2026-11-01T11:00:00Z' });
  const plan = reconciler().plan({ issue: 423 });
  assert.ok(plan.effects.find(effect => effect.kind === 'replace_block' && effect.target.issue === 421).body.includes(sibling), 'the scoped plan keeps the sibling comment time');
  const before = patchCount(github, 421);
  assert.deepEqual(reconciler().run({ issue: 423, apply: true }).holds, []);
  assert.ok(github.issues.get(421).body.includes(sibling), 'the scoped apply keeps the sibling comment time');
  assert.equal(patchCount(github, 421) - before, 1);
  assert.equal(reconciler().run({ issue: 423, apply: true }).summary, 'No changes');
});

test('recovering a parent-owned PR link intent preserves the NOW task time', () => {
  const outcomes = [{ issue: 423, class: 'COMMITTED', parent: 421, order: 1 }];
  const { github, store, reconciler } = setup({ outcomes, issues: github => github.addIssue(423, { parent: 421 }) });
  let minute = 0;
  store.now = () => `2026-11-01T06:${String(minute += 1).padStart(2, '0')}:00Z`;
  reconciler().run({ apply: true });
  store.mutate('child', 423, { writer, parentDoc: store.read('parent', 421).doc,
    change: doc => state.applyPatch('child', doc, { lifecycle: 'ACTIVE', candidate: { branch: 'feature' } }) });
  github.addPr(540, { branch: 'feature', head: SHA_A, contexts: [green('validate')] });
  reconciler().run({ apply: true });
  assert.equal(reconciler().run().summary, 'No changes');

  github.prs.get(540).body = 'Updated pull request details.';
  const prPatches = patchCount(github, 540);
  let failReadback = true;
  github.intercept(call => {
    if (failReadback && call.method === 'GET' && call.path.endsWith('/issues/540') && patchCount(github, 540) > prPatches) {
      failReadback = false;
      return { status: 502, json: { message: 'Bad gateway' } };
    }
    return undefined;
  });
  const interrupted = reconciler().run({ apply: true });
  assert.ok(interrupted.holds.some(hold => hold.code === 'EFFECT_UNKNOWN' && hold.target === '#423'));
  assert.equal(store.read('parent', 421).doc.pending_effects[0].kind, 'replace_pr_nav');
  assert.deepEqual(store.read('child', 423).doc.pending_effects, []);

  const plan = reconciler().plan();
  assert.deepEqual(plan.resolutions.map(entry => entry.outcome), ['DONE']);
  assert.deepEqual(plan.effects, [], 'parent intent recovery does not change the task update time');
  const before = patchCount(github, 421);
  const recovered = reconciler().run({ apply: true });
  assert.deepEqual(recovered.holds, []);
  assert.deepEqual(recovered.recovered.map(entry => entry.outcome), ['DONE']);
  const doc = store.read('child', 423).doc;
  assert.deepEqual(doc.pending_effects, []);
  const expected = new Date(Date.parse(doc.private.worked_at) + 8 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const parent = github.issues.get(421).body;
  assert.ok(parent.includes(`|Issue 423|#423|WORKING · LANE HELD|Nobody on it|${expected}|`));
  assert.equal(patchCount(github, 421) - before, 0, 'recovery needs no unchanged parent edit');
  assert.deepEqual(store.read('parent', 421).doc.pending_effects, []);
  assert.equal(patchCount(github, 540), prPatches + 1, 'the landed PR link write is not replayed');
  const writes = { commits: github.commits, mutations: github.mutations() };
  assert.equal(reconciler().run({ apply: true }).summary, 'No changes');
  assert.equal(github.issues.get(421).body, parent);
  assert.deepEqual({ commits: github.commits, mutations: github.mutations() }, writes);
});

test('a full apply finishes and settles while every branch read lags one commit behind', () => {
  const { github, reconciler } = setup();
  github.branchLag = true;
  const applied = reconciler().run({ apply: true });
  assert.deepEqual(applied.holds, []);
  assert.deepEqual(applied.results.filter(entry => !['DONE', 'NOOP'].includes(entry.outcome)), [], JSON.stringify(applied.results));
  assert.equal(reconciler().run({ apply: true }).summary, 'No changes');
  github.branchLag = false;
  assert.equal(reconciler().run().summary, 'No changes');
});

test('dependencies are shown but never set or imply a parent', () => {
  const { github, reconciler } = setup();
  const report = reconciler().run({ apply: true });
  assert.ok(codes(report).includes('DEPENDENCY_IMPLIES_PARENT #499'));
  assert.ok(codes(report).includes('NATIVE_PARENT_UNEXPECTED #425'));
  assert.equal(github.issues.get(499).parent, null);
  assert.equal(github.issues.get(425).parent, 421, 'an unexpected parent is reported, not removed');
  assert.equal(report.effects.some(effect => effect.target.issue === 499 && ['attach', 'reparent'].includes(effect.kind)), false);
  assert.match(reconciler().run().next_action, /^Controller: decide on 4 finding\(s\) the reconciler does not change, starting with /, 'includes the completed task with no merged PR');
});

test('parent and child blocks are rendered from the same state revision', () => {
  const { github, store, reconciler } = setup();
  reconciler().run({ apply: true });
  const parentBlock = state.findStateBlock(github.issues.get(421).body).block;
  const childBlock = state.findStateBlock(github.issues.get(423).body).block;
  const doc = store.read('child', 423).doc;
  assert.match(parentBlock.body, new RegExp(`children=[^ ]*423:${doc.revision}\\b`));
  assert.match(childBlock.body, new RegExp(`child=423@${doc.revision} -->`));
  assert.ok(github.issues.get(421).body.includes('## CURRENT\nHand-written controller prose.\n'), 'hand-written text outside the blocks is kept');
  const rows = parentBlock.body.split('\n').map(line => /^\|[^|\n]*\|(#\d+)\|/.exec(line)?.[1]).filter(Boolean);
  assert.deepEqual(rows, ['#423', '#467', '#469', '#470', '#499', '#425', '#459'], 'active rows by class, priority order and child number, then the latest completed work by close time');
  assert.match(parentBlock.body, /\n\n\[Retired \(1\)\]\(https:\/\/github\.com\/acme\/app\/issues\/421#issuecomment-\d+\)$/, 'retired work sits behind one link under the table');
});

test('the graph replaces the hand-kept index once, sits right under the CURRENT summary ahead of hand-written notes, and then settles', () => {
  const { github, binding, reconciler } = setup();
  binding.projection = { after_section: 'CURRENT', replace_section: 'Programme index' };
  github.issues.get(421).body = '# Programme\n\n## CURRENT\n\nLive now.\n\n## Programme index\n\n| old | table |\n\n## Parent completion\n\nDone when.\n';
  github.issues.get(423).body = '# C2 title\n\nBody of 423';
  reconciler().run({ apply: true });
  const page = github.issues.get(421).body;
  assert.equal(page.includes('Programme index'), false, 'the hand-kept index is replaced');
  assert.match(page, /^# Programme\n+<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN CURRENT[^\n]*\n# CURRENT\n/, 'the renderer owns the CURRENT heading');
  assert.ok(page.includes('<!-- AI-AGENT-TOOLKIT:programme-state:END CURRENT -->\n\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE'), 'the graph follows the summary directly');
  assert.match(page, /<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN CONTEXT/);
  assert.ok(page.endsWith('<!-- AI-AGENT-TOOLKIT:programme-state:END CONTEXT -->\n\nLive now.\n\n## Parent completion\n\nDone when.\n'), 'hand-written notes come after agent context and close the page; there is no DECISIONS block');
  assert.match(github.issues.get(423).body, /^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN NAV [^\n]*\n# PATH\n<!-- programme-nav -->\n#421 > #423\n<!-- AI-AGENT-TOOLKIT:programme-state:END NAV -->\n\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE [^\n]*\n<!-- programme-state child=423@1 -->\n<!-- State revision 1 \(issue-423\.json\) -->\n<!-- Task status: [^\n]*-->\n# PR GRAPH\n[\s\S]*<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN TRACE [^\n]*\n# AGENT CONTEXT\n[\s\S]*<!-- AI-AGENT-TOOLKIT:programme-state:END TRACE -->\n\n# C2 title\n\nBody of 423\n$/, 'a task page with no TASK text opens with PATH, PR GRAPH, AGENT CONTEXT, then every hand-written word under its own headings');
  assert.equal(reconciler().run().summary, 'No changes');

  // A block someone moved back to the top is planned as a move, not a content change.
  const end = page.indexOf('-->', page.indexOf(':END STATE')) + 3;
  const block = page.slice(page.lastIndexOf('<!--', page.indexOf(':BEGIN STATE')), end);
  github.issues.get(421).body = `${block}\n\n${page.replace(`${block}\n\n`, '')}`;
  const dry = reconciler().run();
  assert.deepEqual(dry.effects.map(effect => effect.text), ["Move the state block in #421's body"]);
  assert.ok(dry.findings.some(finding => finding.detail === 'the block is not in its place on the page'));
  reconciler().run({ apply: true });
  assert.equal(github.issues.get(421).body, `\n\n${page}`, 'moving the block keeps the two hand-written leading newlines in place');
});

test('every body keeps one DECISIONS link to its newest tagged comment, never a comment trace', () => {
  const { github, reconciler } = setup();
  reconciler().run({ apply: true });
  comment(github, 423, '## INT-TK421-010 - First call\nDetails.');
  const tagged = comment(github, 423, 'Scope\n---\nINT-TK421-011 new call\nSUPERSEDES=INT-TK421-010');
  comment(github, 423, 'Scope\n---\nBot tag', { login: 'ci[bot]', type: 'Bot' });
  comment(github, 423, 'An untagged note after it');
  const dry = reconciler().run();
  assert.ok(dry.findings.some(finding => finding.code === 'TRACE_STALE' && finding.issue === 423));
  assert.deepEqual(dry.effects.map(effect => effect.text), ["Update the DECISIONS block in #423's body"]);
  assert.equal(dry.findings.some(finding => ['TRACE_UNLINKED', 'TRACE_SUPERSEDED_UNMARKED'].includes(finding.code)), false, 'body traces are no longer audited');
  reconciler().run({ apply: true });
  const block = state.findStateBlock(github.issues.get(423).body, state.TRACE_BLOCK_NAME).block.body;
  assert.deepEqual(block.split('\n'), [
    '# AGENT CONTEXT',
    '<!-- programme-trace issue=423 -->',
    `Handover: [handover file](${require('../../skills/github-program-reconciler/scripts/programme-handover.cjs').handoverUrl({ repository: 'acme/state-store', branch: 'main', path: 'state/acme/app/' }, 423)}) · Decisions: \`programme.cjs trace 423\` · Newest: [${tagged.id}](https://github.com/acme/app/issues/423#issuecomment-${tagged.id})`,
  ], 'the handover link, then one decision link, to the newest tagged person comment; untagged and bot comments are not it');
  assert.equal((block.match(/\]\(https:\/\/github\.com\/acme\/app\//g) || []).length, 1, 'exactly one decision link');
  assert.equal(github.commentsOf(423).some(entry => entry.body.includes('<!-- decision-trace-index -->')), false, 'no index comment is posted');
  assert.equal(reconciler().run().summary, 'No changes');
  comment(github, 423, 'Another untagged note');
  assert.equal(reconciler().run().summary, 'No changes', 'an untagged comment leaves the page alone');
  assert.match(state.findStateBlock(github.issues.get(467).body, state.TRACE_BLOCK_NAME).block.body, /None yet\.$/);
});

test('an old comment trace on a page is replaced by the DECISIONS block on the next pass', () => {
  const { github, reconciler } = setup();
  reconciler().run({ apply: true });
  const old = state.renderBlock(['# COMMENT TRACE', '<!-- programme-trace issue=423 -->', '**Comment trace** (generated from every comment on this issue).', '', '- **Issue 423:** [1](x) · [2](y)'].join('\n'), '3.9.1', state.TRACE_BLOCK_NAME);
  const body = github.issues.get(423).body;
  const found = state.findStateBlock(body, state.TRACE_BLOCK_NAME).block;
  github.issues.get(423).body = body.slice(0, found.start) + old + body.slice(found.end);
  const dry = reconciler().run();
  assert.deepEqual(dry.effects.map(effect => effect.text), ["Update the DECISIONS block in #423's body"]);
  reconciler().run({ apply: true });
  const after = github.issues.get(423).body;
  assert.equal(after.includes('COMMENT TRACE'), false);
  assert.match(after, /# AGENT CONTEXT\n<!-- programme-trace issue=423 -->\nHandover: \[handover file\]\([^)]+\) · Decisions: /);
  assert.equal(reconciler().run().summary, 'No changes');
});

test('task pages and their open PRs start with Parent > Child > PR links; merged PRs are left alone', () => {
  const { github, store, reconciler } = setup();
  reconciler().run({ apply: true });
  const parentDoc = store.read('parent', 421).doc;
  github.addPr(601, { head: SHA_A, branch: 'h1-codex', body: 'Codex host support.' });
  github.addPr(602, { head: SHA_B, state: 'MERGED', merged: true, branch: 'h2-claude', body: 'Claude host support.' });
  store.mutate('child', 469, { writer, parentDoc, change: doc => state.applyPatch('child', doc, { candidate: { branch: 'h1-codex' } }) });
  store.mutate('child', 470, { writer, parentDoc, change: doc => state.applyPatch('child', doc, { candidate: { branch: 'h2-claude' } }) });
  const report = reconciler().run({ apply: true });
  assert.deepEqual(report.holds, []);
  assert.ok(report.results.some(entry => entry.text === 'Write the PATH and STATUS blocks at the top of PR #601' && entry.outcome === 'DONE'));
  const path = body => /# PATH\n<!-- programme-nav -->\n([^\n]*)/.exec(body)[1];
  assert.equal(path(github.issues.get(469).body), '#421 > #467 > #469 > PR #601', 'a nested task shows every parent');
  assert.equal(path(github.issues.get(470).body), '#421 > #467 > #470 > PR #602');
  assert.match(github.prs.get(601).body, /^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN NAV [^\n]*\n# PATH\n<!-- programme-nav -->\n#421 > #467 > #469 > PR #601\n<!-- AI-AGENT-TOOLKIT:programme-state:END NAV -->\n\nCodex host support\.\n\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE [^\n]*\n<!-- programme-pr-status pr=601 -->\n# STATUS\n\n#469: Gate - · Review none yet · UAT - · Release -\n\n# AGENT CONTEXT\n\n[^\n]*`programme\.cjs trace 469`\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n$/, 'PATH on top, the description exactly as written, then STATUS and AGENT CONTEXT');
  assert.equal(github.prs.get(602).body, 'Claude host support.', 'a merged PR is not edited');
  assert.equal(reconciler().run().summary, 'No changes');
});

test('a plain reconcile (no refresh) reports an open PR that references an untracked outcome and records nothing', () => {
  const { github, store, reconciler } = setup();
  reconciler().run({ apply: true });
  github.addPr(601, { head: SHA_A, body: 'Work for the shared contract.\n\nRefs #421, #423 and #467' });
  github.addPr(602, { head: SHA_B, state: 'MERGED', merged: true, body: 'Closes #423' });
  github.addPr(603, { head: SHA_B, isDraft: true, state: 'DRAFT', body: 'Completes: #459' });
  const child = store.read('child', 423);
  const report = reconciler().run({ apply: true });
  assert.deepEqual(report.findings.filter(finding => finding.code === 'PR_UNTRACKED').map(finding => `#${finding.issue}: ${finding.detail}`), [
    '#423: open PR #601 references this outcome, but its state records no PR or branch; the next refresh records a single open claimant from a branch of this repository, else the controller records it with update --patch',
    '#467: open PR #601 references this outcome, but its state records no PR or branch; the next refresh records a single open claimant from a branch of this repository, else the controller records it with update --patch',
  ], 'merged PRs and finished outcomes are left out');
  assert.equal(store.read('child', 423).sha, child.sha, 'nothing is recorded on the task');
  assert.equal(store.read('child', 423).doc.pr.number, null);
  // The finding itself is kept for the controller on the parent, as attention.
  assert.deepEqual(store.read('parent', 421).doc.attention.filter(entry => entry.code === 'PR_UNTRACKED').map(entry => `${entry.state} #${entry.issue}`), ['new #423', 'new #467']);
});

test('reclassifying an outcome keeps its identity, document and native link', () => {
  const { github, store, reconciler } = setup();
  reconciler().run({ apply: true });
  const docBefore = store.read('child', 423).doc;
  store.mutate('parent', 421, { writer, change: doc => state.applyPatch('parent', doc, { outcomes: doc.outcomes.map(entry => (entry.issue === 423 ? { ...entry, class: 'OPTIONAL' } : entry)) }) });
  const report = reconciler().run({ apply: true });
  // The task page shows no class, so only the programme page is redrawn.
  assert.deepEqual(kinds(report).sort(), ['reorder #423', 'replace_block #421']);
  const docAfter = store.read('child', 423).doc;
  assert.equal(docAfter.revision, docBefore.revision);
  assert.deepEqual(docAfter.fence, docBefore.fence);
  assert.equal(github.issues.get(423).parent, 421);
  assert.match(state.findStateBlock(github.issues.get(423).body).block.body, /^<!-- Task status: QUEUED\b/m);
});

// A parent written by 3.12.0: `order` counted within each old class, so the old numbers tie across
// classes and child number breaks the ties until the migration renumbers them.
const LEGACY_OUTCOMES = Object.freeze([
  { issue: 12, class: 'CORE', parent: 7, order: 0 },
  { issue: 9, class: 'CORE', parent: 7, order: 1 },
  { issue: 8, class: 'HARDENING', parent: 7, order: 0 },
  { issue: 11, class: 'LATER', parent: 7, order: 0 },
  { issue: 10, class: 'COMPLETED', parent: 7, order: 0 },
]);
const legacySetup = (options = {}) => setup({
  repository: 'other/tool', parentIssue: 7, outcomes: LEGACY_OUTCOMES.map(outcome => ({ ...outcome })),
  issues: gh => { for (const outcome of LEGACY_OUTCOMES) gh.addIssue(outcome.issue, { parent: outcome.parent, state: outcome.class === 'COMPLETED' ? 'closed' : 'open' }); },
  ...options,
});

test('older classes are converted by the sweep itself, once, recorded, and a later pass writes nothing', () => {
  const { github, store, reconciler } = legacySetup();
  assert.deepEqual(github.issues.get(7).subs, [12, 9, 8, 11, 10]);
  const first = reconciler().run({ apply: true });
  assert.deepEqual(first.holds, []);
  assert.equal(codes(first).includes('CLASS_LEGACY #7'), false, 'nothing is left for the controller to save by hand');
  assert.equal(codes(first).some(code => code.startsWith('ORDER_TIE')), false, 'the renumbered order has no ties');
  const update = first.effects.find(effect => effect.kind === 'release_update');
  assert.equal(first.results.find(result => result.kind === 'release_update').outcome, 'DONE');
  assert.match(update.text, /^Run the release data update legacy-task-classes on #7's state document, once, and record it$/);
  const stored = store.read('parent', 7).doc;
  assert.deepEqual(stored.outcomes.map(entry => [entry.issue, entry.class, entry.order]),
    [[12, 'COMMITTED', 0], [9, 'COMMITTED', 1], [8, 'COMMITTED', 2], [11, 'COMMITTED', 3], [10, 'COMPLETED', 0]]);
  assert.deepEqual(Object.keys(stored.private.release_updates), ['legacy-task-classes']);
  assert.deepEqual({ ...stored.private.release_updates['legacy-task-classes'], first: 'set', last: 'set' }, { first: 'set', last: 'set', count: 1, toolkit: '3.9.1' });

  // The native order follows the converted queue on the next pass: the old CORE, HARDENING, LATER
  // sequence becomes the priority.
  reconciler().run({ apply: true });
  assert.deepEqual(github.issues.get(7).subs, [12, 9, 8, 11, 10]);
  const revision = store.read('parent', 7).doc.revision;
  const later = reconciler().run({ apply: true });
  assert.equal(later.effects.some(effect => effect.kind === 'release_update' || effect.kind === 'reorder'), false, 'a later pass runs no update and moves nothing');
  assert.equal(store.read('parent', 7).doc.revision, revision, 'and writes nothing');
  assert.equal(store.read('parent', 7).doc.private.release_updates['legacy-task-classes'].count, 1);

  // A write never adds an older class, even to an entry that had another one.
  assert.throws(() => store.mutate('parent', 7, { writer, change: doc => state.applyPatch('parent', doc, { outcomes: doc.outcomes.map(entry => (entry.issue === 11 ? { ...entry, class: 'HARDENING' } : entry)) }) }), /PATCH_REFUSED|older class names/);
  assert.throws(() => state.refuseNewLegacy(null, state.newParent({ repository: 'other/tool', parentIssue: 7, outcomes: [{ issue: 8, class: 'CORE', parent: 7, order: 0 }] })), /older class names/, 'init-parent refuses them too');
});

test('a dry run, a task-scoped pass and a parent file run no release update; the dry run still plans it', () => {
  const { store, reconciler } = legacySetup();
  const before = store.read('parent', 7).doc;
  const dry = reconciler().run({ apply: false });
  assert.deepEqual(dry.effects.filter(effect => effect.kind === 'release_update').map(effect => effect.text), ["Run the release data update legacy-task-classes on #7's state document, once, and record it"]);
  const scoped = reconciler().run({ issue: 12, apply: true });
  assert.equal(scoped.effects.some(effect => effect.kind === 'release_update'), false);
  assert.match(codes(scoped).join(' '), /CLASS_LEGACY #7/, 'a scoped pass still reports the old classes');
  const override = reconciler().run({ apply: false, parentOverride: before });
  assert.equal(override.effects.some(effect => effect.kind === 'release_update'), false);
  assert.ok(override.findings.find(entry => entry.code === 'CLASS_LEGACY').patch, 'a parent file still gets the hand patch');
  assert.deepEqual(store.read('parent', 7).doc.outcomes.map(entry => entry.class), before.outcomes.map(entry => entry.class));
});

test('a release update that fails is one RELEASE_UPDATE_FAILED finding while the other updates run', () => {
  const failing = Object.freeze({ id: 'always-fails', scope: 'parent', per_pass: 1, needed: () => true, apply: () => { throw new Error('broken on purpose'); } });
  const { store, binding, reconciler } = legacySetup();
  const run = (readersAt) => {
    binding.min_toolkit = readersAt;
    const built = reconciler();
    built.releaseUpdates = Object.freeze([failing, ...state.RELEASE_UPDATES]);
    return built.run({ apply: true });
  };
  const older = run('3.0.0');
  assert.equal(codes(older).includes('RELEASE_UPDATE_FAILED #7'), false, 'not written while an older copy may still read the parent');
  assert.deepEqual(store.read('parent', 7).doc.outcomes.map(entry => entry.class), ['COMMITTED', 'COMMITTED', 'COMMITTED', 'COMMITTED', 'COMPLETED'], 'the other update ran');
  const ready = run(require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').NEW_READERS_SINCE);
  const failed = ready.findings.filter(entry => entry.code === 'RELEASE_UPDATE_FAILED');
  assert.equal(failed.length, 1);
  assert.match(failed[0].detail, /always-fails failed on the programme's state document: broken on purpose/);
  assert.deepEqual(Object.keys(store.read('parent', 7).doc.private.release_updates), ['legacy-task-classes'], 'a failed update is not recorded as run');
});

test('a moved PR head marks evidence STALE_HEAD and updates both projections together', () => {
  const { github, store, reconciler } = setup();
  github.addPr(540, { head: SHA_A, contexts: [green('validate')], branch: 'feature' });
  reconciler().run({ apply: true });
  store.mutate('child', 423, { writer, parentDoc: store.read('parent', 421).doc, change: doc => state.applyPatch('child', doc, {
    candidate: { branch: 'feature', head: SHA_A }, uat: { state: 'PASSED', at_head: SHA_A }, private: { agent_uat: { state: 'PASSED', at_head: SHA_A, evidence: 'evidence/agent-uat/REPORT.md' } }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA_A, verdict: 'PASSED' }] }, next_action: 'Owner merge decision',
  }, { writer, parentDoc: store.read('parent', 421).doc }) });
  const settled = reconciler().run({ apply: true });
  assert.ok(codes(settled).includes('CHECKS_GREEN_AT_HEAD #423'));
  assert.equal(store.read('child', 423).doc.pr.checks.state, 'GREEN');

  github.prs.get(540).head = SHA_B;
  github.prs.get(540).rollupOid = SHA_B;
  github.prs.get(540).contexts = [{ ...green('validate'), status: 'IN_PROGRESS', conclusion: null }];
  const moved = reconciler().run({ apply: true });
  assert.ok(codes(moved).includes('PR_HEAD_MOVED #423'));
  assert.ok(codes(moved).includes('CHECKS_PENDING #423'));
  assert.deepEqual(moved.holds, []);
  const doc = store.read('child', 423).doc;
  assert.equal(doc.pr.head, SHA_B);
  assert.equal(doc.pr.checks.state, 'PENDING');
  const childBlock = state.findStateBlock(github.issues.get(423).body).block.body;
  const parentBlock = state.findStateBlock(github.issues.get(421).body).block.body;
  assert.match(childBlock, / · UAT: PASSED \(STALE_HEAD, was aaaaaaa\) -->/);
  assert.match(parentBlock, new RegExp(`423:${doc.revision}\\b`));
  assert.match(childBlock, new RegExp(`child=423@${doc.revision} -->`));
  assert.match(childBlock, /^\|[^|]*\|#540\|OPEN\b[^|]*\|-\|$/m, 'the open PR leads the PR GRAPH; GitHub shows its head');
  assert.match(parentBlock, /^\|Issue 423\|#423\|WORKING · LANE HELD\|Progress: 0\/1, Nobody on it\|-\|\d+\|$/m, 'an open PR with no live gate session is started work that waits');
});

test('a body edited between read and write is held, then completed on the next pass with the edit kept', () => {
  const { github, reconciler } = setup();
  let armed = true;
  github.intercept(call => {
    if (armed && call.method === 'PUT' && call.path.includes('parent-421.json') && JSON.parse(Buffer.from(call.body.content, 'base64').toString()).pending_effects.some(effect => effect.kind === 'replace_block' && effect.target.issue === 423)) {
      armed = false;
      github.issues.get(423).body += '\nA person added this line.';
      github.issues.get(423).updated_at = github.tick();
    }
    return undefined;
  });
  const first = reconciler().run({ apply: true });
  assert.ok(first.holds.some(hold => hold.code === 'BODY_MOVED' && hold.target === '#423'));
  assert.equal(patchCount(github, 423), 0, 'nothing was written over the person\'s edit');
  const second = reconciler().run({ apply: true });
  assert.deepEqual(second.holds, []);
  assert.equal(patchCount(github, 423), 1);
  assert.ok(github.issues.get(423).body.includes('A person added this line.'));
});

test('a failed body write is not replayed blindly; an interrupted pass is resolved by readback without a duplicate write', () => {
  const { github, store, reconciler } = setup();
  let failBody = true;
  github.intercept(call => {
    if (failBody && call.method === 'PATCH' && call.path.endsWith('/issues/423')) { failBody = false; return { status: 502, json: { message: 'Bad gateway' } }; }
    return undefined;
  });
  const first = reconciler().run({ apply: true });
  assert.ok(first.holds.some(hold => hold.code === 'EFFECT_NOT_DONE' && hold.target === '#423'));
  assert.deepEqual(store.read('child', 423).doc.pending_effects, [], 'a known failure leaves no intent behind');
  const second = reconciler().run({ apply: true });
  assert.deepEqual(second.holds, []);
  assert.ok(state.findStateBlock(github.issues.get(423).body).block);

  // Interrupt after the mutation and before the resolution write: the intent stays IN_FLIGHT.
  store.mutate('parent', 421, { writer, change: doc => state.applyPatch('parent', doc, { outcomes: doc.outcomes.map(entry => (entry.issue === 469 ? { ...entry, label: 'H1 Codex lane' } : entry)) }) });
  let crash = true;
  const startPatches = patchCount(github, 421);
  github.intercept(call => {
    if (crash && call.method === 'PUT' && call.path.includes('parent-421.json') && patchCount(github, 421) > startPatches) {
      const doc = JSON.parse(Buffer.from(call.body.content, 'base64').toString());
      if (!doc.pending_effects.length) { crash = false; return { status: 500, json: { message: 'connection reset' } }; }
    }
    return undefined;
  });
  assert.throws(() => reconciler().run({ apply: true }), /connection reset/);
  assert.equal(store.read('parent', 421).doc.pending_effects[0].state, 'IN_FLIGHT');
  const patchesBefore = patchCount(github, 421);
  const recovered = reconciler().run({ apply: true });
  assert.deepEqual(recovered.recovered.map(entry => entry.outcome), ['DONE']);
  assert.equal(patchCount(github, 421), patchesBefore, 'the landed write is not repeated');
  assert.deepEqual(store.read('parent', 421).doc.pending_effects, []);
  assert.equal(reconciler().run().summary, 'No changes');
});

test('completed and retired history is accurate and contradictions are reported, not hidden', () => {
  const { github, store, reconciler } = setup();
  const report = reconciler().run({ apply: true });
  assert.equal(store.read('child', 459).doc.lifecycle, 'DONE');
  assert.equal(store.read('child', 422).doc.lifecycle, 'RETIRED');
  assert.equal(codes(report).some(code => code.startsWith('CHILD_STATE_CONFLICT')), false);
  github.issues.get(459).state = 'open';
  assert.ok(codes(reconciler().run()).includes('CHILD_STATE_CONFLICT #459'));
  github.issues.get(423).state = 'closed';
  assert.ok(codes(reconciler().run()).includes('CHILD_STATE_CONFLICT #423'));
});

test('continuation makes no duplicate child, no new gate and no false finality', () => {
  const { github, store, reconciler } = setup();
  reconciler().run({ apply: true });
  const files = github.files.size;
  const parentDoc = store.read('parent', 421).doc;
  const assign = () => store.mutate('child', 470, { writer, parentDoc, change: doc => state.assignGate(doc, { assignment: 'g1-a1', role: 'G1' }) });
  assert.equal(assign().outcome, 'WRITTEN');
  assert.equal(assign().outcome, 'NOOP', 'issuing the same assignment again starts no new gate');
  github.addPr(600, { head: SHA_A, merged: true, state: 'MERGED', contexts: [green('validate')], branch: 'h2-allow-list' });
  store.mutate('child', 470, { writer, parentDoc, change: doc => state.applyPatch('child', doc, { candidate: { branch: 'h2-allow-list' } }) });
  // Every row done: with a row still open the merged PR would be one slice of more, not a conflict (#1467).
  github.issues.get(470).body = github.issues.get(470).body.replace('- [ ] The task is done.', '- [x] The task is done.');
  const report = reconciler().run({ apply: true });
  assert.ok(codes(report).includes('CHILD_STATE_CONFLICT #470'), 'a merged PR without an accepted return is not completion');
  assert.equal(store.read('child', 470).doc.lifecycle, 'ACTIVE');
  assert.equal(github.files.size, files, 'no duplicate state document');
});

test('only the parent holder may apply, and a takeover refuses the old writer', () => {
  const { github, store, reconciler } = setup();
  assert.throws(() => reconciler({ session: 'intruder', prefix: 'INT-TK421-' }).run({ apply: true }), { code: 'STALE_WRITER' });
  assert.equal(github.mutations(), 0);
  const successor = { session: 'controller-2', prefix: 'INT-TK421-' };
  const taken = store.mutate('parent', 421, { writer: successor, authorise: false, change: doc => state.claimDocument(doc, successor, { takeover: true }) });
  assert.equal(taken.doc.fence.epoch, 2);
  assert.throws(() => reconciler(writer).run({ apply: true }), { code: 'STALE_WRITER' });
  assert.deepEqual(reconciler(successor).run({ apply: true }).holds, []);
});

test('a body that would reach the trace threshold is refused', () => {
  const { github, reconciler } = setup();
  github.issues.get(421).body = 'x'.repeat(59950);
  const report = reconciler().run({ apply: true });
  assert.ok(report.holds.some(hold => hold.code === 'BODY_TOO_LARGE' && hold.target === '#421'));
  assert.equal(patchCount(github, 421), 0);
  assert.equal(github.issues.get(421).body.length, 59950);
});

test('a second repository orders native sub-issues like the Programme Graph, including nested children', () => {
  const outcomes = [
    { issue: 8, class: 'COMMITTED', parent: 7, order: 2 },
    { issue: 9, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 10, class: 'RETIRED', parent: 7, order: 0 },
    { issue: 11, class: 'COMPLETED', parent: 7, order: 0 },
    { issue: 12, class: 'OPTIONAL', parent: 7, order: 0 },
    { issue: 13, class: 'COMMITTED', parent: 7, order: 0 },
    { issue: 15, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 14, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 16, class: 'OPTIONAL', parent: 8, order: 0 },
    { issue: 17, class: 'COMMITTED', parent: 8, order: 99 },
  ];
  const { github, reconciler } = setup({
    repository: 'other/tool', parentIssue: 7, outcomes,
    issues: gh => { for (const outcome of outcomes) gh.addIssue(outcome.issue, { parent: outcome.parent, body: '## DONE WHEN\n\n- [ ] The task is done.\n' }); },
  });
  const dry = reconciler().run();
  assert.ok(codes(dry).includes('NATIVE_ORDER_DRIFT #7'));
  assert.ok(codes(dry).includes('NATIVE_ORDER_DRIFT #8'));
  assert.equal(github.mutations(), 0);
  const report = reconciler().run({ apply: true });
  assert.deepEqual(report.holds, []);
  assert.deepEqual(github.issues.get(7).subs, [13, 9, 14, 15, 8, 12, 11, 10], 'the queue by order and then child number, optional tasks last, then COMPLETED, then RETIRED');
  assert.deepEqual(github.issues.get(8).subs, [17, 16]);
  const settled = reconciler().run();
  assert.equal(settled.summary, 'No changes');
  assert.match(settled.next_action, /^Controller: decide on 4 finding\(s\) the reconciler does not change/, 'both priority ties and the completed task with no merged PR wait on the controller');
  assert.deepEqual(settled.findings.filter(finding => finding.code === 'ORDER_TIE').map(finding => finding.detail.split(' share')[0]), ['#9, #14, #15', '#12, #16'], 'ties in queue order: other work, then the last step');
});

test('native sub-issues follow the status bands: a task in progress moves ahead of a queued task of higher priority', () => {
  const outcomes = [{ issue: 8, class: 'COMMITTED', parent: 7, order: 0 }, { issue: 9, class: 'COMMITTED', parent: 7, order: 1 }];
  const { github, store, reconciler } = setup({ repository: 'other/tool', parentIssue: 7, outcomes,
    issues: gh => { for (const outcome of outcomes) gh.addIssue(outcome.issue, { parent: 7 }); } });
  reconciler().run({ apply: true });
  assert.deepEqual(github.issues.get(7).subs, [8, 9], 'two queued tasks by order');
  const parentDoc = store.read('parent', 7).doc;
  store.mutate('child', 8, { writer, parentDoc, change: doc => ({ ...doc, lifecycle: 'ACTIVE', blockers: ['waits for #9'] }) });
  store.mutate('child', 9, { writer, parentDoc, change: doc => state.assignGate(doc, { assignment: 'g1-9', role: 'G1' }) });
  const dry = reconciler().run();
  assert.deepEqual(dry.findings.filter(finding => finding.code === 'NATIVE_ORDER_DRIFT').map(finding => finding.issue), [7]);
  reconciler().run({ apply: true });
  assert.deepEqual(github.issues.get(7).subs, [9, 8], 'WORKING · IN PROGRESS (its G1 just launched), then the started task with only a note (WORKING · LANE HELD)');
});

test('merged PRs with green checks list open issues for the controller without closing them', () => {
  for (const accepted of [false, true]) {
    const outcomes = [{ issue: 8, class: 'COMMITTED', parent: 7, order: 0 }];
    const { github, store, reconciler } = setup({ parentIssue: 7, outcomes, issues: gh => gh.addIssue(8, { parent: 7 }) });
    const doc = gatedChild(state, state.newChild({ repository: 'acme/app', outcome: outcomes[0] }), { role: 'G1', returnId: 'r1',
      verdict: accepted ? 'ACCEPT' : null, writer, parentDoc: store.read('parent', 7).doc, head: SHA_A });
    doc.candidate.branch = 'feature';
    store.write('child', 8, doc, { sha: null, previous: null });
    github.addPr(540, { head: SHA_A, merged: true, contexts: [green('validate')], branch: 'feature' });

    const dry = reconciler().run();
    const finding = dry.findings.find(entry => entry.code === 'READY_TO_CLOSE');
    assert.equal(finding.issue, 8);
    assert.match(finding.detail, /PR #540 merged, checks GREEN at aaaaaaa/);
    assert.ok(finding.detail.endsWith(accepted ? 'G1 acceptance recorded' : 'G1 not accepted'));
    assert.deepEqual(dry.close_list, [{ issue: 8, pr: 540, head: SHA_A, gate: 'G1', gate_accepted: accepted, accepted, closable: false, uat: null, review: accepted ? 'PASSED' : null }]);
    assert.equal(codes(dry).includes('CHILD_STATE_CONFLICT #8'), !accepted, 'a missing accepted return still conflicts');
    assert.equal(github.mutations(), 0);
    const formatted = cli.formatReport(dry);
    assert.ok(formatted.includes('Ready to close (the controller closes each closable one as completed unless a criterion is still open; the reconciler never closes)'));
    assert.ok(formatted.includes(`- #8: PR #540, head aaaaaaa; ${accepted ? 'G1 acceptance recorded' : 'G1 not accepted'}`));
    assert.ok(formatted.includes(`; UAT: not recorded; review: ${accepted ? 'PASSED' : 'not recorded'}`));

    const applied = reconciler().run({ apply: true });
    assert.deepEqual(applied.holds, []);
    assert.deepEqual(applied.close_list, dry.close_list);
    assert.equal(github.issues.get(8).state, 'open');
    const patches = github.calls.filter(call => call.method === 'PATCH' && /\/issues\/\d+$/.test(call.path));
    assert.ok(patches.length > 0, 'the pass writes managed bodies');
    assert.ok(patches.every(call => !Object.hasOwn(call.body, 'state')), 'no issue PATCH may change state');
    const settled = reconciler().run();
    assert.match(settled.next_action, /^Controller: decide on .*starting with READY_TO_CLOSE on #8/);
    assert.deepEqual(settled.close_list, dry.close_list);
  }
});

test('G0 acceptance cannot stand in for the current G1 gate acceptance on a merged PR', () => {
  const outcomes = [{ issue: 8, class: 'COMMITTED', parent: 7, order: 0 }];
  const { github, store, reconciler } = setup({ parentIssue: 7, outcomes, issues: gh => gh.addIssue(8, { parent: 7 }) });
  const parentDoc = store.read('parent', 7).doc;
  let doc = gatedChild(state, state.newChild({ repository: 'acme/app', outcome: outcomes[0] }), { role: 'G0', returnId: 'g0-r1', verdict: 'ACCEPT', writer, parentDoc });
  doc = state.assignGate(doc, { assignment: 'g1-a1', role: 'G1' });
  doc.candidate.branch = 'feature';
  doc.uat.state = 'PENDING';
  doc.review.state = 'IN_REVIEW';
  store.write('child', 8, doc, { sha: null, previous: null });
  github.addPr(540, { head: SHA_A, merged: true, contexts: [green('validate')], branch: 'feature' });

  const check = (accepted, review = 'IN_REVIEW') => {
    const report = reconciler().run();
    assert.deepEqual(report.close_list, [{ issue: 8, pr: 540, head: SHA_A, gate: 'G1', gate_accepted: accepted, accepted, closable: false, uat: 'PENDING', review }]);
    assert.equal(codes(report).includes('CHILD_STATE_CONFLICT #8'), !accepted);
    assert.match(cli.formatReport(report), new RegExp(`UAT: PENDING; review: ${review}`));
  };
  check(false);
  store.mutate('child', 8, { writer, parentDoc, change: child => state.recordReturn(child, { returnId: 'g1-r1', assignment: 'g1-a1' }) });
  check(false);
  assert.throws(() => store.mutate('child', 8, { writer, parentDoc, change: child => state.consumeReturn(child, { returnId: 'g1-r1', verdict: 'ACCEPT', writer, parentDoc, liveHead: SHA_A }) }), { code: 'EVIDENCE_STALE' });
  store.mutate('child', 8, { writer, parentDoc, change: child => state.applyPatch('child', child, { review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA_A, verdict: 'PASSED' }] } }, { writer, parentDoc }) });
  store.mutate('child', 8, { writer, parentDoc, change: child => state.consumeReturn(child, { returnId: 'g1-r1', verdict: 'ACCEPT', writer, parentDoc, liveHead: SHA_A }) });
  check(true, 'PASSED');
  assert.equal(github.issues.get(8).state, 'open');
});

// The setup create (init-parent --apply --setup) held by the reserved name, and the controller create (P1 to P3, P9, C2).
const SETUP_OUTCOMES = [{ issue: 423, class: 'COMMITTED', parent: 421, order: 1 }];
const SETUP_FENCE = { epoch: 1, holder_prefix: 'INT-TK421-', holder_session: 'toolkit-setup' };
const setupParentFixture = () => setup({ initialiseParent: false, outcomes: SETUP_OUTCOMES, issues: gh => gh.addIssue(423, { body: 'Task' }) });

test('P1 to P3 and P9: the setup create writes once, refuses an existing, launched or cloud run, and the controller create is unchanged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-setup-'));
  try {
    const catalogue = path.join(dir, 'catalogue.json');
    fs.writeFileSync(catalogue, JSON.stringify({ outcomes: SETUP_OUTCOMES }));
    const setupArgs = ['init-parent', '--catalogue', catalogue, '--apply', '--setup', '--json'];
    const depsFor = (github, binding, output, extra = {}) => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: __dirname,
      toolkitVersion: '3.9.1', environment: {}, stdout: { write: text => output.push(text) }, ...extra });

    // P1: no parent state, so the setup writes epoch 1 held by toolkit-setup, and reads it back.
    const first = setupParentFixture();
    const firstOutput = [];
    assert.equal(cli.main(setupArgs, depsFor(first.github, first.binding, firstOutput)), 0);
    const written = JSON.parse(firstOutput.join(''));
    assert.deepEqual([written.outcome, written.epoch, written.acting], ['WRITTEN', 1, { prefix: 'INT-TK421-', session: 'toolkit-setup' }]);
    assert.deepEqual(first.store.read('parent', 421).doc.fence, SETUP_FENCE);
    assert.equal(first.github.commits, 1, 'one write, read back');

    // P2: the document exists, so setup refuses and writes nothing.
    const before = first.store.read('parent', 421).doc;
    const commits = first.github.commits;
    assert.throws(() => cli.main(setupArgs, depsFor(first.github, first.binding, [])), { code: 'STATE_EXISTS' });
    assert.equal(first.github.commits, commits, 'P2: nothing written');
    assert.deepEqual(first.store.read('parent', 421).doc, before);

    // P3: a Toolkit-launched executor, and the cloud sweep, write nothing.
    for (const [environment, code] of [[{ TOOLKIT_GATE_ROLE: 'G1' }, 'USAGE'], [{ GITHUB_ACTIONS: 'true', TOOLKIT_PROGRAMME_CLOUD_SWEEP: '1' }, 'ROLE_REFUSED']]) {
      const run = setupParentFixture();
      assert.throws(() => cli.main(setupArgs, depsFor(run.github, run.binding, [], { environment })), { code }, JSON.stringify(environment));
      assert.equal(run.github.commits, 0, 'P3: nothing written');
      assert.equal(run.store.read('parent', 421).doc, null, 'P3: no document');
    }

    // Setup takes no controller or session, and only goes with --apply.
    const refused = setupParentFixture();
    assert.throws(() => cli.main([...setupArgs, '--controller', '--session', 'ctrl'], depsFor(refused.github, refused.binding, [])), { code: 'USAGE' });
    assert.throws(() => cli.main(['init-parent', '--catalogue', catalogue, '--setup'], depsFor(refused.github, refused.binding, [])), { code: 'USAGE' });

    // P9: the controller's own create is unchanged: held by the writer that ran it.
    const controllerRun = setupParentFixture();
    const controllerOutput = [];
    cli.main(['init-parent', '--catalogue', catalogue, '--apply', '--controller', '--session', 'ctrl', '--json'], depsFor(controllerRun.github, controllerRun.binding, controllerOutput));
    assert.deepEqual(controllerRun.store.read('parent', 421).doc.fence, { epoch: 1, holder_prefix: 'INT-TK421-', holder_session: 'ctrl' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('C2 two setup creates race on a missing parent: one document at epoch 1, and the other fails as STATE_CONFLICT', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-setup-race-'));
  try {
    const catalogue = path.join(dir, 'catalogue.json');
    fs.writeFileSync(catalogue, JSON.stringify({ outcomes: SETUP_OUTCOMES }));
    const { github, store, binding } = setupParentFixture();
    const run = output => cli.main(['init-parent', '--catalogue', catalogue, '--apply', '--setup', '--json'],
      { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: __dirname, toolkitVersion: '3.9.1', environment: {}, stdout: { write: text => output.push(text) } });
    // The other setup's create lands between this one's read and its write.
    let raced = false;
    const rival = [];
    github.intercept(call => {
      if (!raced && call.method === 'PUT' && call.path.endsWith('/parent-421.json')) { raced = true; run(rival); }
      return undefined;
    });
    assert.throws(() => run([]), { code: 'STATE_CONFLICT' });
    assert.equal(JSON.parse(rival.join('')).outcome, 'WRITTEN', 'the first create landed');
    assert.deepEqual(store.read('parent', 421).doc.fence, SETUP_FENCE, 'one document, at epoch 1, held by toolkit-setup');
    assert.equal(github.calls.filter(call => call.method === 'PUT' && call.path.endsWith('/parent-421.json')).length, 2, 'two creates were sent, one written');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the CLI bootstraps with the controller, which records gates and acceptance; executors only dry-run', () => {
  const ctrl = { session: 'ctrl', prefix: writer.prefix };
  const outcomes = [{ issue: 8, class: 'COMMITTED', parent: 7, order: 0 }];
  const { github, store, binding } = setup({ parentIssue: 7, outcomes, controller: ctrl, initialiseParent: false, issues: gh => gh.addIssue(8, { parent: 7 }) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-handover-'));
  const output = [];
  const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: __dirname,
    toolkitVersion: '3.9.1', environment: {}, stdout: { write: text => output.push(text) } };
  const run = (args, session = 'ctrl') => {
    output.length = 0;
    assert.equal(cli.main([...args, '--session', session, '--controller', '--json'], deps), 0);
    return JSON.parse(output.join(''));
  };
  const dryRun = () => { output.length = 0; cli.main(['reconcile', '--json'], deps); return JSON.parse(output.join('')); };
  try {
    assert.equal(cli.main(['reconcile', '--session', 'g1'], deps), 1);
    assert.match(output.join(''), /Controller: resolve PARENT_STATE_MISSING on #7/);
    assert.ok(output.join('').includes('No parent state document for #7 yet: run toolkit governance in the repository to finish setup, which writes it once for the first controller takeover.'));
    assert.throws(() => cli.main(['assign', '--issue', '8', '--role', 'G1', '--assignment', 'g1-a1', '--session', 'g1'], deps), { code: 'USAGE' });
    assert.equal(github.commits, 0);
    const catalogue = path.join(dir, 'catalogue.json');
    fs.writeFileSync(catalogue, JSON.stringify({ outcomes }));
    assert.equal(run(['init-parent', '--catalogue', catalogue, '--apply']).outcome, 'WRITTEN');
    assert.equal(store.read('parent', 7).doc.fence.holder_session, 'ctrl');
    run(['assign', '--issue', '8', '--role', 'G0', '--assignment', 'g0-a1']);
    run(['return', '--issue', '8', '--record', 'g0-r1', '--assignment', 'g0-a1']);
    run(['return', '--issue', '8', '--consume', 'g0-r1', '--verdict', 'ACCEPT']);
    const handover = run(['assign', '--issue', '8', '--role', 'G1', '--assignment', 'g1-a1']);
    assert.deepEqual(handover.acting, { prefix: writer.prefix, session: 'ctrl' }, 'write results name the acting session');
    const patch = path.join(dir, 'candidate.json');
    fs.writeFileSync(patch, JSON.stringify({ candidate: { branch: 'feature' } }));
    run(['update', '--issue', '8', '--patch', patch]);
    run(['return', '--issue', '8', '--record', 'g1-r1', '--assignment', 'g1-a1']);
    github.addPr(540, { head: SHA_A, merged: true, contexts: [green('validate')], branch: 'feature' });
    const pending = dryRun();
    assert.deepEqual(pending.close_list, [{ issue: 8, pr: 540, head: SHA_A, gate: 'G1', gate_accepted: false, accepted: false, closable: false, uat: null, review: null }]);
    assert.match(cli.formatReport(pending), /G1 not accepted/);
    for (const session of ['g0', 'g1', 'g2', 'helper']) {
      assert.throws(() => cli.main(['return', '--issue', '8', '--consume', 'g1-r1', '--verdict', 'ACCEPT', '--session', session], deps), { code: 'USAGE' });
      assert.throws(() => cli.main(['return', '--issue', '8', '--consume', 'g1-r1', '--verdict', 'ACCEPT', '--session', session, '--controller'], deps), { code: 'STALE_WRITER' });
    }
    const review = path.join(dir, 'review.json');
    fs.writeFileSync(review, JSON.stringify({ review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA_A, verdict: 'PASSED' }] } }));
    run(['update', '--issue', '8', '--patch', review]);
    run(['return', '--issue', '8', '--consume', 'g1-r1', '--verdict', 'ACCEPT']);
    const accepted = dryRun();
    assert.deepEqual(accepted.close_list, [{ issue: 8, pr: 540, head: SHA_A, gate: 'G1', gate_accepted: true, accepted: true, closable: false, uat: null, review: 'PASSED' }]);
    assert.match(cli.formatReport(accepted), /G1 acceptance recorded/);
    assert.equal(codes(accepted).includes('CHILD_STATE_CONFLICT #8'), false);
    assert.equal(store.read('child', 8).doc.fence.holder_session, null, 'the controller writes children through the parent fence');
    assert.equal(github.issues.get(8).state, 'open');
    assert.equal(github.mutations(), 0, 'the walk writes private state only, never public issue state');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The controller closes closable entries without asking, so every way the governed issue rule keeps a
// child open must leave `closable` false: unrecorded or outstanding UAT, any unpassed review verdict at
// the head, a staged (non-default) base and an open sub-issue.
test('closable needs settled UAT, passed head reviews, a default-branch merge and no open sub-issue', () => {
  const passedAtHead = { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA_A, verdict: 'PASSED' }] };
  const cases = [
    { name: 'UAT not required', uat: { state: 'NOT_REQUIRED', at_head: null }, closable: true },
    { name: 'UAT passed at the head', uat: { state: 'PASSED', at_head: SHA_A }, closable: true },
    { name: 'UAT retained at the head', uat: { state: 'UAT_RETAINED', at_head: SHA_A }, closable: true },
    { name: 'G2 accepted with no review record', role: 'G2', uat: { state: 'NOT_REQUIRED', at_head: null }, review: { state: null, verdicts: [] }, closable: true },
    { name: 'closed sub-issue', uat: { state: 'NOT_REQUIRED', at_head: null }, sub: 'closed', closable: true },
    { name: 'UAT not recorded', uat: { state: null, at_head: null }, closable: false },
    { name: 'UAT pending', uat: { state: 'PENDING', at_head: null }, closable: false },
    { name: 'partial UAT required', uat: { state: 'UAT_PARTIAL_REQUIRED', at_head: SHA_A }, closable: false },
    { name: 'full UAT required', uat: { state: 'UAT_FULL_REQUIRED', at_head: null }, closable: false },
    { name: 'review passed but another head verdict failed', uat: { state: 'NOT_REQUIRED', at_head: null },
      review: { state: 'PASSED', verdicts: [...passedAtHead.verdicts, { reviewer: 'g2b', head: SHA_A, verdict: 'NOT_PASSED' }] }, closable: false },
    { name: 'no review state but a failed head verdict', role: 'G2', uat: { state: 'NOT_REQUIRED', at_head: null },
      review: { state: null, verdicts: [{ reviewer: 'g2', head: SHA_A, verdict: 'NOT_PASSED' }] }, closable: false },
    { name: 'staged base branch', uat: { state: 'NOT_REQUIRED', at_head: null }, base: 'deployment/staging', closable: false },
    { name: 'open sub-issue', uat: { state: 'NOT_REQUIRED', at_head: null }, sub: 'open', closable: false },
  ];
  for (const entry of cases) {
    const outcomes = [{ issue: 8, class: 'COMMITTED', parent: 7, order: 0 }];
    const { github, store, reconciler } = setup({ parentIssue: 7, outcomes, issues: gh => {
      gh.addIssue(8, { parent: 7 });
      if (entry.sub) gh.addIssue(9, { parent: 8, state: entry.sub });
    } });
    const doc = gatedChild(state, state.newChild({ repository: 'acme/app', outcome: outcomes[0] }), { role: entry.role || 'G1', returnId: 'r1', verdict: 'ACCEPT', writer, parentDoc: store.read('parent', 7).doc, head: SHA_A });
    doc.candidate.branch = 'feature';
    doc.uat = entry.uat;
    if (entry.review) doc.review = entry.review;
    store.write('child', 8, doc, { sha: null, previous: null });
    github.addPr(540, { head: SHA_A, merged: true, contexts: [green('validate')], branch: 'feature', base: entry.base || 'main' });
    const [listed] = reconciler().run().close_list;
    assert.equal(listed.closable, entry.closable, entry.name);
    assert.equal(cli.formatReport(reconciler().run()).includes('; closable'), entry.closable, entry.name);
    assert.equal(github.issues.get(8).state, 'open', `${entry.name}: the reconciler never closes`);
  }
});

test('G0-only acceptance is named but cannot count as merged implementation completion', () => {
  for (const gate of ['G0', 'G1', 'G2']) {
    const outcomes = [{ issue: 8, class: 'COMMITTED', parent: 7, order: 0 }];
    const { github, store, reconciler } = setup({ parentIssue: 7, outcomes, issues: gh => gh.addIssue(8, { parent: 7 }) });
    const doc = gatedChild(state, state.newChild({ repository: 'acme/app', outcome: outcomes[0] }), { role: gate, returnId: 'r1', verdict: 'ACCEPT', writer, parentDoc: store.read('parent', 7).doc, head: SHA_A });
    doc.candidate.branch = 'feature';
    store.write('child', 8, doc, { sha: null, previous: null });
    github.addPr(540, { head: SHA_A, merged: true, contexts: [green('validate')], branch: 'feature' });
    const report = reconciler().run();
    const accepted = gate !== 'G0';
    // A G1 acceptance needs a recorded G2 PASS, and a G2 acceptance records its PASS in the same write.
    assert.deepEqual(report.close_list, [{ issue: 8, pr: 540, head: SHA_A, gate, gate_accepted: true, accepted, closable: false, uat: null, review: gate === 'G0' ? null : 'PASSED' }]);
    const finding = report.findings.find(entry => entry.code === 'READY_TO_CLOSE');
    assert.equal(finding.gate, gate);
    assert.equal(finding.accepted, accepted);
    assert.match(finding.detail, new RegExp(`${gate} acceptance recorded$`));
    const line = cli.formatReport(report).split('\n').find(text => text.startsWith('- #8: PR #540'));
    assert.ok(line.includes(`${gate} acceptance recorded`));
    assert.equal(line.endsWith('; completion not accepted'), !accepted);
    assert.equal(codes(report).includes('CHILD_STATE_CONFLICT #8'), !accepted);
    assert.equal(github.issues.get(8).state, 'open');
  }
});

// A required check may come from any workflow (the copied guard and plain-text workflows produce theirs),
// but from exactly one job; one in a workflow that runs tests always waits for every test job there.
test('binding checks name one workflow job each, and one beside test jobs always waits for every test job', () => {
  const root = path.resolve(__dirname, '..', '..');
  const binding = JSON.parse(fs.readFileSync(path.join(root, '.github/toolkit-programme.json'), 'utf8'));
  // Only the job keys and their text are needed; no YAML dependency or expression evaluation.
  const jobsOf = file => {
    const jobText = fs.readFileSync(path.join(root, '.github/workflows', file), 'utf8').split(/^jobs:\s*$/m)[1] || '';
    return new Map([...jobText.matchAll(/^  ([\w-]+):\r?\n([\s\S]*?)(?=^  [\w-]+:|(?![\s\S]))/gm)].map(match => [match[1], match[2]]));
  };
  const workflows = fs.readdirSync(path.join(root, '.github/workflows')).filter(file => /\.ya?ml$/.test(file)).map(file => ({ file, jobs: jobsOf(file) }));
  const testsOf = jobs => [...jobs].filter(([, body]) => /(?:^|\n)\s+(?:run:\s*)?(?:node\s+[^\n]*run-tests\.cjs(?![^\n]*--verify-ci)|node\s+--test\b|npm\s+(?:run\s+)?test\b)/.test(body)).map(([name]) => name);
  assert.ok(testsOf(workflows.find(entry => entry.file === 'validate.yml').jobs).length > 0, 'validate must contain test jobs');
  assert.ok(binding.required_checks.includes('validate'), 'the binding requires validate, which waits for every test job');
  assert.ok(binding.required_checks.length > 0, 'the binding must require a check');
  for (const name of binding.required_checks) {
    const owners = workflows.filter(entry => entry.jobs.has(name));
    assert.equal(owners.length, 1, `required check ${name} must be a job in exactly one workflow (${owners.map(entry => entry.file).join(', ') || 'none'})`);
  }
  const needsOf = (body) => /^    needs:\s*\[([^\]]*)\]/m.exec(body)?.[1].split(',').map(value => value.trim().replace(/^['"]|['"]$/g, ''))
    || [...(body.match(/^    needs:\s*\r?\n((?:      - [\w-]+\r?\n)+)/m)?.[1] || '').matchAll(/- ([\w-]+)/g)].map(match => match[1]);
  // The required check always runs: GitHub counts a skipped one as passed, also in a cancelled run. It
  // may wait for a test job through another job that still runs after a failed test.
  const runsAfterFailure = body => /^    if: \$\{\{\s*(?:always\(\)|!cancelled\(\))\s*\}\}\s*$/m.test(body);
  for (const name of binding.required_checks) {
    const { jobs } = workflows.find(entry => entry.jobs.has(name));
    const tests = testsOf(jobs);
    if (!tests.length) continue;
    const body = jobs.get(name);
    assert.match(body, /^    if: \$\{\{ always\(\) \}\}\s*$/m, `${name} must run whatever happened to the tests or the run`);
    const waited = new Set();
    const queue = [...needsOf(body)];
    while (queue.length) {
      const job = queue.shift();
      if (waited.has(job)) continue;
      waited.add(job);
      const jobBody = jobs.get(job);
      assert.ok(jobBody, `${name} needs ${job}, which must be a workflow job`);
      const further = needsOf(jobBody);
      // A job a failed test skips says nothing about that test, so a wait through it does not count: the
      // required check must reach every test job another way.
      if (runsAfterFailure(jobBody)) queue.push(...further);
    }
    for (const testJob of tests.filter(job => job !== name)) assert.ok(waited.has(testJob), `${name} must need ${testJob}`);
  }
});

test('the close list excludes red, missing, pending or off-head checks, unmerged PRs and closed issues', () => {
  const cases = [
    { name: 'red', contexts: [{ ...green('validate'), conclusion: 'FAILURE' }] },
    { name: 'missing', contexts: [green('other')] },
    { name: 'pending', contexts: [{ ...green('validate'), status: 'IN_PROGRESS', conclusion: null }] },
    { name: 'off-head', rollupOid: SHA_B },
    { name: 'incomplete', hasNextPage: true },
    { name: 'no required checks', requiredChecks: [] },
    { name: 'open PR', merged: false },
    { name: 'closed issue', issueState: 'closed' },
  ];
  for (const variant of cases) {
    const outcomes = [{ issue: 8, class: 'COMMITTED', parent: 7, order: 0 }];
    const { github, store, binding, reconciler } = setup({ parentIssue: 7, outcomes, issues: gh => gh.addIssue(8, { parent: 7, state: variant.issueState || 'open' }) });
    const doc = state.newChild({ repository: 'acme/app', outcome: outcomes[0] });
    doc.candidate.branch = 'feature';
    store.write('child', 8, doc, { sha: null, previous: null });
    if (variant.requiredChecks) binding.required_checks = variant.requiredChecks;
    github.addPr(540, { head: SHA_A, merged: true, contexts: [green('validate')], branch: 'feature', ...variant });
    for (const apply of [false, true]) {
      const report = reconciler().run({ apply });
      assert.deepEqual(report.holds, [], variant.name);
      assert.equal(codes(report).includes('READY_TO_CLOSE #8'), false, variant.name);
      assert.deepEqual(report.close_list, [], variant.name);
      assert.equal(cli.formatReport(report).includes('Ready to close ('), false, variant.name);
    }
    assert.equal(github.issues.get(8).state, variant.issueState || 'open');
    assert.ok(github.calls.filter(call => call.method === 'PATCH' && /\/issues\/\d+$/.test(call.path)).every(call => !Object.hasOwn(call.body, 'state')));
  }
});

test('the command line binds identity, refuses writes without the controller flag or session and prints a readable plan', () => {
  const { github, binding } = setup();
  const output = [];
  const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: os.tmpdir(), toolkitVersion: '3.9.1', environment: {}, stdout: { write: text => output.push(text) } };
  assert.equal(cli.main(['reconcile'], deps), 0);
  assert.match(output.join(''), /Planned effects\n1\. /);
  assert.match(output.join(''), /Next action: Controller: run reconcile --apply --controller for this plan; other sessions report it/);
  assert.throws(() => cli.main(['reconcile', '--apply'], deps), { code: 'USAGE' });
  assert.throws(() => cli.main(['reconcile', '--apply', '--controller'], deps), { code: 'WRITER_UNKNOWN' });
  assert.throws(() => cli.main(['reconcile', '--apply', '--controller', '--parent-file', 'x.json', '--session', writer.session], deps), { code: 'USAGE' });
  assert.throws(() => cli.main(['reconcile'], { ...deps, originUrl: 'https://github.com/acme/other.git' }), { code: 'GH_FAILED' });
  assert.throws(() => cli.parseArgs(['reconcile', '--issue', 'abc']), { code: 'USAGE' });
  assert.throws(() => cli.parseArgs(['merge']), { code: 'USAGE' });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-cli-'));
  try {
    const patch = path.join(dir, 'patch.json');
    fs.writeFileSync(patch, JSON.stringify({ next_action: 'Run the sandbox drill' }));
    const asController = args => cli.main([...args, '--session', writer.session, '--controller'], deps);
    output.length = 0;
    assert.equal(asController(['assign', '--issue', '423', '--role', 'G1', '--assignment', 'g1-a1', '--json']), 0);
    assert.equal(JSON.parse(output.join('')).epoch, 0, 'assigning a gate does not move the fence');
    asController(['return', '--issue', '423', '--record', 'r1', '--assignment', 'g1-a1']);
    asController(['return', '--issue', '423', '--consume', 'r1', '--verdict', 'REOPEN']);
    asController(['update', '--issue', '423', '--patch', patch]);
    output.length = 0;
    cli.main(['show', '--issue', '423'], deps);
    const shown = JSON.parse(output.join(''));
    assert.equal(shown.document.next_action, 'Run the sandbox drill');
    assert.equal(shown.document.gate.state, 'ACTIVE');
    assert.deepEqual(shown.document.gate.assignment, { id: 'g1-a1', role: 'G1' });
    assert.equal(shown.document.gate.returns.at(-1).verdict, 'REOPEN');
    assert.throws(() => cli.main(['update', '--issue', '423', '--patch', patch, '--session', 'someone-else'], deps), { code: 'USAGE' });
    assert.throws(() => cli.main(['update', '--issue', '423', '--patch', patch, '--session', 'someone-else', '--controller'], deps), { code: 'STALE_WRITER' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a page written by a newer Toolkit is held, not rewritten, so two versions never flip a page', () => {
  const { github, store, binding, reconciler, repository } = setup();
  reconciler().run({ apply: true });
  // A new decision index comment changes the page's AGENT CONTEXT line.
  comment(github, 421, '<!-- decision-trace-index -->\n## Decision index\n');
  const before = github.issues.get(421).body;
  const older = new state.Reconciler({
    store, reader: new state.ProgrammeGraphReader({ transport: github, repository }),
    mutator: new state.GitHubMutator({ transport: github, repository }), binding, writer, toolkitVersion: '3.9.0',
  });
  const report = older.run({ apply: true });
  const held = report.holds.find(entry => entry.code === 'BLOCK_NEWER_TOOLKIT' && entry.target === '#421');
  assert.ok(held, 'the older copy holds the page');
  assert.match(held.detail, /Toolkit 3\.9\.1, newer than this copy \(3\.9\.0\)/);
  assert.equal(github.issues.get(421).body, before, 'the page is left as the newer copy wrote it');
  reconciler().run({ apply: true });
  assert.notEqual(github.issues.get(421).body, before, 'the same version still writes it');
});

test('a stale body with no planned index pages reads the issue and its comments no more than before paging', () => {
  const { github, reconciler } = setup();
  reconciler().run({ apply: true });
  comment(github, 421, '<!-- decision-trace-index -->\n## Decision index\n');
  const before = github.calls.length;
  assert.deepEqual(reconciler().run({ apply: true }).holds, []);
  const calls = github.calls.slice(before);
  assert.equal(calls.filter(call => call.method === 'GET' && /\/issues\/421$/.test(call.path)).length, 4);
  assert.equal(calls.filter(call => call.method === 'GET' && /\/issues\/421\/comments/.test(call.path)).length, 2);
});

test('a programming error while projecting a page is thrown, not held without a code', () => {
  const { reconciler } = setup();
  const pass = reconciler();
  pass.projectBody = () => { throw new TypeError('boom'); };
  assert.throws(() => pass.run(), /boom/);
});

// Governance setup's fix tasks under a parent a controller holds (#1592 DELTA-2 rows C3 and C4). The
// failure this prevents: setup in a second chat filed a CI weakness task under the parent; the sweep
// added it to the catalogue with CHILD_ADDED, which is not a stale-work net code, so the working
// controller was never called out to place it, and a task a held setting waits on sat at the end of
// the queue. Bodies are as toolkit-governance-weakness.cjs writes them, its markers on their own lines.
const WEAKNESS = '<!-- toolkit-weakness:0123456789ab -->';
const WAITS = '<!-- toolkit-weakness-waits:default-branch-protection -->';
const weaknessBody = (...marks) => ['Toolkit\'s governance refresh found this weakness in the repository\'s own CI or files.', '', '## DONE WHEN', '', '- [ ] The fix is merged in a pull request.', '', ...marks, ''].join('\n');
function refreshFixture() {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'] };
  const outcomes = [{ issue: 2, label: 'Task 2', class: 'COMMITTED', parent: 1, order: 1 }];
  github.addIssue(1); github.addIssue(2, { parent: 1, body: '## DONE WHEN\n\n- [ ] Done.\n' });
  let now = Date.parse('2026-11-29T10:00:00Z');
  const clock = () => new Date(now).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), { session: 'controller-c', prefix: 'TEST-' }, {}), { sha: null, previous: null });
  const run = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.55.1', now: clock }).run({ apply: true });
  const open = code => (store.read('parent', 1).doc.attention || []).filter(entry => entry.code === code && ['new', 'acknowledged'].includes(entry.state));
  return { github, store, run, open, now: () => now, later: ms => { now += ms; } };
}

test('a task governance setup files under a held parent is a net finding called out at once, not a quiet CHILD_ADDED', () => {
  const f = refreshFixture();
  f.github.addIssue(3, { parent: 1, title: 'CI: Required check "build" has no job', body: weaknessBody(WEAKNESS) });
  f.github.addIssue(4, { parent: 1, title: 'An ordinary task someone filed by hand' });
  const report = f.run();
  assert.deepEqual(report.holds, []);
  assert.ok(f.store.read('parent', 1).doc.outcomes.some(outcome => outcome.issue === 3), 'the sweep still adds it to the catalogue');
  assert.deepEqual(f.open('SETUP_TASK_FILED').map(entry => entry.issue), [3]);
  assert.deepEqual(f.open('CHILD_ADDED').map(entry => entry.issue), [4], 'an unmarked task keeps CHILD_ADDED');
  // Called out to the controller the same turn: the net callout lists it with no four-hour wait.
  const callout = state.netCallout(f.store.read('parent', 1).doc.attention, f.now());
  assert.deepEqual(callout.entries.filter(entry => entry.code === 'SETUP_TASK_FILED').map(entry => [entry.ref, entry.hours]), [['#3', 0]]);
  const text = state.findingText(f.open('SETUP_TASK_FILED')[0]);
  assert.match(text, /^SETUP_TASK_FILED #3: Controller: governance setup filed this task and the sweep added it to the catalogue; confirm its place in the queue/);
  assert.doesNotMatch(text, /first in the queue/, 'nothing waits on it, so it is not put first');
  // Still open on the next pass, which no longer sees the add, until the controller answers it.
  f.later(60 * 1000); assert.deepEqual(f.run().holds, []);
  assert.deepEqual(f.open('SETUP_TASK_FILED').map(entry => [entry.issue, entry.state]), [[3, 'new']]);
});

test('a filed task that a held setting waits on says first in the queue', () => {
  const f = refreshFixture();
  f.github.addIssue(3, { parent: 1, title: 'CI: Required check "build" has no job', body: weaknessBody(WEAKNESS, WAITS) });
  assert.deepEqual(f.run().holds, []);
  const [entry] = f.open('SETUP_TASK_FILED');
  assert.equal(entry.issue, 3);
  assert.deepEqual(entry.diagnostics, { waits: 'default-branch-protection' });
  assert.match(state.findingText(entry), /^SETUP_TASK_FILED #3: Controller: governance setup filed this task, and default-branch-protection waits on it: put it first in the queue \(priority P0\)/);
});

test('only an exact weakness marker line makes a setup task; look-alikes stay CHILD_ADDED', () => {
  for (const body of [
    'Mentions <!-- toolkit-weakness:0123456789ab --> inside a sentence.',
    '<!-- toolkit-weakness:0123456789 -->',
    '<!-- toolkit-weakness:0123456789AB -->',
    ` ${WEAKNESS}`,
    WAITS,
  ]) {
    const f = refreshFixture();
    f.github.addIssue(3, { parent: 1, body });
    assert.deepEqual(f.run().holds, []);
    assert.deepEqual(f.open('SETUP_TASK_FILED'), [], body);
    assert.deepEqual(f.open('CHILD_ADDED').map(entry => entry.issue), [3], body);
  }
  // A waits marker that is not one setting key is ignored; the task is still a setup task.
  const f = refreshFixture();
  f.github.addIssue(3, { parent: 1, body: weaknessBody(WEAKNESS, '<!-- toolkit-weakness-waits:Default Branch! -->') });
  assert.deepEqual(f.run().holds, []);
  assert.equal(f.open('SETUP_TASK_FILED')[0].diagnostics, undefined);
  // A body saved from GitHub's web editor has CRLF line ends; the markers still read.
  const web = refreshFixture();
  web.github.addIssue(3, { parent: 1, body: weaknessBody(WEAKNESS, WAITS).replace(/\n/g, '\r\n') });
  assert.deepEqual(web.run().holds, []);
  assert.deepEqual(web.open('SETUP_TASK_FILED').map(entry => entry.diagnostics), [{ waits: 'default-branch-protection' }]);
});
