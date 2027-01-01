'use strict';

// A merge waiting for the owner's merge card holds nothing (owner decision INT-TK421-1445, #1430 row 6):
// while a ready pull request waits only for the owner, a free lane takes the next unblocked queued task
// and a task that waits on that pull request's task starts stacked on its branch. The sweep's
// MERGE_WAIT_IDLE names each task left idle on the stacked side, on a refresh pass, with no lane count
// (INT-TK421-1526): the live lanes are kept only on the controller's computer, so the free-lane half is
// the controller's turn-end check (toolkit-owed-check-hook.test.cjs), from the lanes in use and the pick
// computed here (programme-state.cjs lanesInUse, freeLanePick). Red on the parent (67b33a5): no check
// compared live gates with the lane count, and a task waiting on a pending owner merge was never flagged
// (TASK_IDLE needs no moving PR).

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { queueOf } = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { placed } = require('./support/queue-numbers.cjs');
const { READY } = require('./support/stale-findings-fixture.cjs');

const { model: MODEL } = require('../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].routes.BUILDER;
// What the train finder asks of a finished pull request's body.
const BUILT = `\n\nRoute: host-verified ${MODEL}/high pin=owner-claude/BUILDER\nUAT: NOT_REQUIRED (internal)`;
const START = Date.parse('2026-11-30T09:00:00Z');
const iso = ms => new Date(ms).toISOString();
const sha = character => character.repeat(40);
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const check = (name, status, conclusion) => ({ __typename: 'CheckRun', name, status, conclusion, completedAt: status === 'COMPLETED' ? iso(START) : null, databaseId: 1, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: false });
const GREEN = [check('validate', 'COMPLETED', 'SUCCESS')];
const SETTINGS_PATH = 'state/acme/app/controller-settings.json';

// Tasks: #1 to #<live> each run a live gate; #6 has PR #60, ready (G2 PASS, green); #9 is queued; #10 is
// queued after #6.
// `finished`: live-gate tasks whose work is done (closed, DONE) with the gate left behind; `quiet`: live-gate
// tasks whose session last checkpointed two days ago.
function fixture({ live = 3, tier = 'RISKY', files = ['skills/example/scripts/a.cjs'], dependentGate = false, reviewed = false, finished = [], quiet = [], asks = undefined, body = 'Change.\n\nRefs #6', minToolkit = null } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  github.clock = START;
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'], ...(minToolkit ? { min_toolkit: minToolkit } : {}),
    task_prs: { auto_merge: 'after-gates', ...(asks ? { ask_owner: asks } : {}) },
  });
  const numbers = [...Array.from({ length: live }, (_, i) => i + 1), ...(reviewed ? [7] : []), 6, 9, 10];
  const catalogue = numbers.map((issue, i) => ({ issue, class: 'COMMITTED', parent: 421, order: i + 1, ...(issue === 10 ? { after: [6] } : {}) }));
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const issue of numbers) github.addIssue(issue, { parent: 421 });
  let storeNow = START;
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => iso(storeNow), toolkitVersion: '3.9.0' });
  store.write('parent', 421, placed(state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {})), { sha: null, previous: null });
  const gate = id => ({ role: 'G1', state: 'ACTIVE', session_id: null, assignment: { id, role: 'G1' }, route: null, returns: [] });
  for (const outcome of catalogue) {
    const doc = state.newChild({ repository, outcome });
    if (outcome.issue <= live) Object.assign(doc, { lifecycle: finished.includes(outcome.issue) ? 'DONE' : 'ACTIVE', gate: gate(`g1-${outcome.issue}`) });
    if (finished.includes(outcome.issue)) Object.assign(github.issues.get(outcome.issue), { state: 'closed', state_reason: 'completed', closed_at: iso(START - 3600000) });
    if (outcome.issue === 6) Object.assign(doc, { lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 60, state: 'OPEN', head: sha('6') } });
    if (outcome.issue === 10 && dependentGate) Object.assign(doc, { lifecycle: 'ACTIVE', gate: gate('g1-10') });
    // #7: its builder still at work on open PR #70 (its G1 session open, its return naming #70's head)
    // while a G2 reviewer is assigned on the same task: two live sessions, one gate record.
    if (outcome.issue === 7) Object.assign(doc, { lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 70, state: 'OPEN', head: sha('7') },
      gate: { role: 'G2', state: 'ASSIGNED', session_id: null, assignment: { id: 'g2-7', role: 'G2' }, route: null,
        returns: [{ return_id: 'r1', verdict: 'ACCEPT', consumed: true, epoch: 0, assignment: 'g1-7', at_head: sha('7') }] },
      private: { ...doc.private, gate_sessions: [
        { assignment: 'g1-7', role: 'G1', at: '2026-11-30T08:00:00Z', host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000007', closed_at: null },
        { assignment: 'g2-7', role: 'G2', at: '2026-11-30T08:30:00Z', host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000017', closed_at: null }] } });
    store.write('child', outcome.issue, doc, { sha: null, previous: null });
    // A live G1 is bound: its session wrote a checkpoint journal (the board reads its gate as at work).
    storeNow = quiet.includes(outcome.issue) ? START - 48 * 3600000 : START;
    if (doc.gate.state === 'ACTIVE') store.writeJournal(outcome.issue, `${doc.gate.assignment.id}--${'1'.repeat(16)}.json`, checkpoint.newJournal({ repository, issue: outcome.issue, assignment: doc.gate.assignment.id, hash: '1'.repeat(16) }), {});
  }
  storeNow = START;
  github.addPr(60, { head: sha('6'), contexts: GREEN, branch: 'toolkit/6-work', body: body + BUILT, files, createdAt: iso(START - 3600000) });
  github.addComment(60, { body: `Toolkit-G2: PASS ${sha('6')} tier=${tier}\nRoute: host-verified ${MODEL}/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association: 'OWNER' });
  github.mainContexts = GREEN;
  const fx = { github, store, binding };
  fx.parent = () => store.read('parent', 421).doc;
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => iso(START) }).run({ apply: true });
  // The holder's own reconcile (no refresh facts): the whole parent, or one task (`--issue`).
  fx.holderPass = (issue = null) => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: controller, toolkitVersion: '3.9.0', refreshFacts: false, now: () => iso(START) }).run({ apply: true, issue });
  fx.open = code => (fx.parent().attention || []).filter(entry => entry.code === code && ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.issue).sort((a, b) => a - b);
  fx.detail = (report, issue) => report.findings.find(row => row.code === 'MERGE_WAIT_IDLE' && row.issue === issue)?.detail;
  // What the turn-end check reads from the attention cache: the lanes in use, and the next task a free
  // lane takes, leaving out the task whose own PR waits (#6) and the tasks the sweep names to start stacked.
  // `next` is the pick itself: a task at work keeps its place first, for another conflict-free slice beside its
  // running one (#1808 row 181); `fresh` is the next task with nothing at work.
  fx.lanes = () => {
    const parent = fx.parent();
    const docs = new Map(parent.outcomes.map(outcome => [outcome.issue, store.read('child', outcome.issue).doc]));
    const board = new state.BoardFactsReader({ store, now: iso(START) }).facts(parent, docs);
    const skip = new Set([6, ...fx.open('MERGE_WAIT_IDLE')]);
    const pick = state.lanePickRow(parent, docs, board, { skip });
    for (let row = pick; row?.more; row = state.lanePickRow(parent, docs, board, { skip })) skip.add(row.outcome.issue);
    return { inUse: state.lanesInUse(parent, docs, board), next: pick?.outcome.issue ?? null, fresh: state.freeLanePick(parent, docs, board, { skip }) };
  };
  // The controller's chores the cache holds beside the lanes (laneChores).
  fx.chores = () => {
    const parent = fx.parent();
    const docs = new Map(parent.outcomes.map(outcome => [outcome.issue, store.read('child', outcome.issue).doc]));
    return state.laneChores(parent, docs, new state.BoardFactsReader({ store, now: iso(START) }).facts(parent, docs));
  };
  return fx;
}

// A lane is held only by work that moves (INT-TK1808-31): #6, whose PR waits only for the owner's merge card, holds none
// beside the three gates at work.
test('S2b.1 a RISKY ready PR waits for the owner with 3 gates at work: the sweep names only the stacked task, its PR holds no lane, and the free-lane pick is the next unblocked queued task', () => {
  const fx = fixture();
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [10], 'the sweep counts no lanes');
  assert.deepEqual(fx.lanes(), { inUse: 3, next: 1, fresh: 9 });
  assert.ok(state.netCallout(fx.parent().attention, START).entries.some(row => row.code === 'MERGE_WAIT_IDLE'), 'called out at once');
  assert.equal(state.FINDING_CODES.MERGE_WAIT_IDLE.ack_max_hours, 24, 'a deliberate pause may be acknowledged');
});

test('S2b.2 five gates at work take five lanes, and the task whose PR waits for the owner holds none', () => {
  const fx = fixture({ live: 5 });
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [10], 'only the stacked dependent is named');
  assert.equal(fx.lanes().inUse, 5);
});

test('S2b.3 free lanes and queued work but no ready PR waiting for the owner: not this cause, nothing named', () => {
  const fx = fixture({ tier: 'NORMAL', files: ['src/a.js'] });
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), []);
});

test('S2b.4 a task after the task whose PR waits for the owner is named, to start stacked on that PR\'s branch', () => {
  const fx = fixture({ live: 5 });
  const report = fx.pass();
  assert.match(fx.detail(report, 10), /^waits on #6, whose PR #60 is ready and waits only for the owner's merge card \(RISKY members wait for the owner's merge card: #60\), and has no live gate: start its gate now, stacked on branch toolkit\/6-work \(its PR targets that branch and is retargeted to main once #60 lands\)$/);
});

// #1808 row 398: what must be done first is the controller's, so nothing is said to wait only for the owner.
for (const [what, facts] of [['is behind main', { mergeState: 'BEHIND' }], ['clashes with main', { mergeable: 'CONFLICTING', mergeState: 'DIRTY' }]]) test(`S2b.4b no task is named to start stacked on a PR that ${what}`, () => {
  const fx = fixture({ live: 5 });
  Object.assign(fx.github.prs.get(60), facts);
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), []);
});

test('red-first (#1808 row 447): a task whose open rows all wait is not asked to start stacked on a landing it waits for', () => {
  const digest = require('node:crypto').createHash('sha256').update('One').digest('hex').slice(0, 12);
  const named = (waits, { at = iso(START), until = null, rows = ['One'], checks = [{ at, waits, ...(until ? { note: until } : {}), rows: [[1, digest]] }] } = {}) => {
    const fx = fixture({ minToolkit: READY });
    fx.github.issues.get(10).body = `## DONE WHEN\n\n${rows.map((text, i) => `- [ ] **${i + 1}.** ${text}\n`).join('')}`;
    fx.store.mutate('parent', 421, { writer: controller, change: doc => { doc.private = { ...doc.private, row_checks: { 10: checks } }; return doc; } });
    fx.pass();
    return fx.open('MERGE_WAIT_IDLE');
  };
  assert.deepEqual([named('person'), named('build')], [[], [10]]);
  // Each meets that condition as it is written, and must be named as on main: a row with other words, a day that came, a second open row, and an answer that does not read.
  for (const [what, given] of Object.entries({ words: ['live', { rows: ['Two'] }], day: ['date', { until: 'until 2026-11-29: the shop opens' }], second: ['live', { rows: ['One', 'Two'] }], unread: ['live', { checks: 'x' }] })) assert.deepEqual(named(...given), [10], what);
});

test('S2b.5 that dependent task with a live gate is not named', () => {
  const fx = fixture({ live: 5, dependentGate: true });
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), []);
});

// INT-TK421-1526: no store copy of the controller settings returns, so the sweep never reads one.
test('S2b.6 the sweep reads no controller settings: a store copy changes nothing and is never read', () => {
  const fx = fixture();
  fx.github.files.set(SETTINGS_PATH, { text: '{"live_lanes": 1}\n', sha: sha('5') });
  const seen = [];
  const request = fx.github.request.bind(fx.github);
  fx.github.request = (method, path, ...rest) => { seen.push(path); return request(method, path, ...rest); };
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [10]);
  assert.equal(seen.filter(path => String(path).includes('controller-settings')).length, 0);
});

test('S2b.8 the controller rules say a pending owner merge holds no lane and dependants stack on its branch', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = rel => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
  assert.match(read('repo/controller/principles.md'), /^- \*\*Finish fast:\*\* lanes never idle; merge trains never wait\.$/m);
  assert.match(read('repo/controller/roles-and-routes.md'), /A pending owner merge holds no lane; dependants stack on its branch, then retarget\./);
  // Row 12 (INT-TK421-1452): a builder and its reviewer are one lane. Since one gate chat per job (owner,
  // 4 Dec 2026), the parked reviewer is a spare for one review round, not one reviewer per builder or lane.
  assert.match(read('repo/controller/roles-and-routes.md'), /G2 begins after builder readiness; owner UAT follows the merge \(gate rules\)\. A parked G2 is a spare for one review round \(host contract\); it and its builder are one lane\./);
});

test('S2b.7 a ready NORMAL PR the controller merges itself (task auto-merge on, clean scope): no MERGE_WAIT_IDLE, LAND_DUE covers it', () => {
  const fx = fixture({ tier: 'NORMAL', files: ['src/a.js'], live: 5 });
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), []);
  assert.deepEqual(fx.open('LAND_DUE'), [60]);
  // A scope on the merge-authority list waits for the owner, at any tier.
  const listed = fixture({ tier: 'NORMAL', files: ['.github/workflows/ci.yml'], live: 5 });
  listed.pass();
  assert.deepEqual(listed.open('MERGE_WAIT_IDLE'), [10]);
});

// #1430 row 12 (INT-TK421-1452, correcting M3): when the controller starts a G1 builder it also starts
// that task's G2 reviewer, parked until READY, which takes no lane. Red on eb266ce: the two were two lanes,
// so 4 tasks read as no lane free. #7's open pull request is its one cycle, and #6's waiting one holds no lane.
test('row 12 a parked reviewer takes no lane beside its builder: 3 builders and #7\'s pull request, 4 lanes', () => {
  const fx = fixture({ reviewed: true });
  fx.pass();
  assert.deepEqual(fx.lanes(), { inUse: 4, next: 1, fresh: 9 });
});

// G2 round 1 L8: a PR's tier is the higher of its verdict's and its files' (the repository's risk-tier
// list), as find reads it, so a NORMAL verdict over RISKY files still waits for the owner.
test('L8 a NORMAL verdict over files the risk-tier list calls RISKY waits for the owner', () => {
  const fx = fixture({ tier: 'NORMAL', files: ['src/a.js'], live: 5 });
  const list = risky => `${JSON.stringify({ schema: 'toolkit-risk-tiers/v1', risky, normal: [], light: [] })}\n`;
  fx.github.riskTiersText = list(['src/**']);
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [10]);
  // Control: a list that leaves those files NORMAL keeps the controller's own merge (no owner wait).
  const normal = fixture({ tier: 'NORMAL', files: ['src/a.js'], live: 5 });
  normal.github.riskTiersText = list(['other/**']);
  normal.pass();
  assert.deepEqual(normal.open('MERGE_WAIT_IDLE'), []);
  // An unreadable list reads the files as RISKY, so the owner's card is never skipped.
  const broken = fixture({ tier: 'NORMAL', files: ['src/a.js'], live: 5 });
  broken.github.riskTiersText = '{ not json';
  broken.pass();
  assert.deepEqual(broken.open('MERGE_WAIT_IDLE'), [10]);
});

// G2 round 1 L10: a task waiting on a train member's task is named too, stacked on the train's branch.
test('L10 a task after a train member\'s task is named while that RISKY train waits for the owner', () => {
  const fx = fixture({ tier: 'NORMAL', files: ['src/a.js'], live: 5 });
  fx.github.addPr(80, { head: sha('8'), contexts: GREEN, branch: 'toolkit-train/one', files: ['src/a.js'],
    body: `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n| #60 | \`${sha('6')}\` | RISKY | patch | x |\n\nTier: RISKY\nBump: patch\nUAT: NOT_REQUIRED (internal)\n` });
  const report = fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [10]);
  assert.match(fx.detail(report, 10), /^waits on #6, whose PR #60 rides train #80, which is ready and waits only for the owner's merge card .* stacked on branch toolkit-train\/one/);
});

// The note says what the merge check does with a train (toolkit-train-owner.cjs): it waits for the owner
// where a member is RISKY, whatever the train's own body says, and not for the version bump's files. Red
// before: the train's tier came from its own `Tier:` line and its own changed files.
test('a train waits for the owner by its members\' own tiers, not by its body\'s tier line or its bump', () => {
  const train = (tier, files, named) => {
    const fx = fixture({ tier, files: ['src/a.js'], live: 5 });
    fx.github.riskTiersText = `${JSON.stringify({ schema: 'toolkit-risk-tiers/v1', risky: ['version.json'], normal: [], light: [] })}\n`;
    fx.github.addPr(80, { head: sha('8'), contexts: GREEN, branch: 'toolkit-train/one', files,
      body: `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #60 | \`${sha('6')}\` | ${named} | x |\n\nTier: ${named}\nUAT: NOT_REQUIRED (internal)\n` });
    const report = fx.pass();
    return [fx.open('MERGE_WAIT_IDLE'), fx.detail(report, 10) || ''];
  };
  const [open, detail] = train('RISKY', ['src/a.js'], 'NORMAL');
  assert.deepEqual(open, [10], 'a body that says NORMAL hides nothing');
  assert.match(detail, /RISKY members wait for the owner's merge card: #60/);
  assert.deepEqual(train('NORMAL', ['src/a.js', 'version.json'], 'NORMAL')[0], [], 'an all-NORMAL train with its bump is the controller\'s own merge');
});

// I5 and I2 (INT-TK421-1507, -1516, -1520): a lane is a session at work. A finished task's leftover gate
// takes none (2 Dec: 26 finished Toolkit tasks held a live-looking gate). A gate whose session has not
// checkpointed for a day still reads IN PROGRESS until the controller confirms it (-1520), but confirming it
// is a controller chore (INT-TK421-1529): nothing says it stopped, so it counts until then. Red on main before #1671 S1: the finished task's gate
// counted, so no lane read free.
test('a finished task\'s leftover gate takes no lane, so a free lane is named; a task whose gate is quiet for two days counts until the controller confirms it', () => {
  const full = fixture({ live: 5 });
  full.pass();
  assert.equal(full.lanes().inUse, 5, 'control: five gates at work');
  const finished = fixture({ live: 5, finished: [5] });
  finished.pass();
  assert.deepEqual(finished.lanes(), { inUse: 4, next: 1, fresh: 9 });
  const quiet = fixture({ live: 5, quiet: [4, 5] });
  quiet.pass();
  assert.deepEqual(quiet.lanes(), { inUse: 5, next: 1, fresh: 9 }, 'the quiet gates still count');
  assert.deepEqual(quiet.chores(), { items: [{ issue: 4, kind: 'quiet' }, { issue: 5, kind: 'quiet' }], count: 2 }, 'confirming them is the controller\'s to-do');
});

// INT-TK421-1529: the pick takes tasks only, never a controller chore, and skips a task that is blocked,
// waits or is finished. A task with a live gate keeps its place first, for another conflict-free slice beside its
// running one (#1808 row 181, INT-TK1808-9).
test('the free-lane pick takes a task at work first for another slice, and skips blocked, finished and waiting tasks and the tasks named elsewhere', () => {
  const fx = fixture();
  fx.pass();
  const parent = fx.parent();
  const docs = new Map(parent.outcomes.map(outcome => [outcome.issue, fx.store.read('child', outcome.issue).doc]));
  const board = new state.BoardFactsReader({ store: fx.store, now: iso(START) }).facts(parent, docs);
  // #1 to #3 have live gates: each keeps its place, the lowest first, for another conflict-free slice.
  assert.equal(state.freeLanePick(parent, docs, board), 1);
  assert.equal(state.lanePickRow(parent, docs, board).more, true);
  const atWork = [1, 2, 3];
  // #6 has no live gate (its PR waits) and the lowest queue number of those that can start; the turn-end check
  // leaves it out by its PR number.
  assert.equal(state.freeLanePick(parent, docs, board, { skip: new Set(atWork) }), 6);
  const skip = new Set([...atWork, 6]);
  assert.equal(state.freeLanePick(parent, docs, board, { skip }), 9);
  // #10 waits on #6 (after), so it is the stacked finding's, never the free lane's.
  assert.equal(state.freeLanePick(parent, docs, board, { skip: new Set([...atWork, 6, 9]) }), null, 'a waiting task is never picked');
  assert.equal(state.freeLanePick(parent, docs, board, { skip, blockedBy: issue => (issue === 9 ? [77] : []) }), null, 'a native blocked-by, when read, holds the task');
  docs.set(9, { ...docs.get(9), blockers: [{ kind: 'owner', text: 'waits for the owner' }] });
  assert.equal(state.freeLanePick(parent, docs, board, { skip }), null, 'a page blocker holds the task');
});

// A G1 that returned with its session open is the controller's step (INT-TK421-1529, #1467 S6), and a task
// whose PR passed review at its head is a merge due: the first the free lane goes to, though it holds none itself
// (INT-TK1808-31). The gate returned minutes ago holds its lane until its next step is due.
test('red-first: a gate just returned keeps its lane and a merge due holds none and is the free-lane pick; both are listed as the controller\'s to-do', () => {
  const fx = fixture({ live: 5 });
  const doc = fx.store.read('child', 3).doc;
  fx.store.mutate('child', 3, { writer: controller, parentDoc: fx.parent(), change: () => ({ ...doc, gate: { ...doc.gate, state: 'SUBMITTED' } }) });
  fx.store.mutate('child', 9, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: `Change.\n\nRefs #9${BUILT}`, files: ['src/b.js'], createdAt: iso(START - 3600000) });
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [10], 'the sweep names only the stacked task');
  assert.deepEqual(fx.lanes(), { inUse: 5, next: 9, fresh: 9 }, 'four builders and the returned gate; neither #6\'s nor #9\'s pull request, and #9 is landed first');
  assert.deepEqual(fx.chores(), { items: [{ issue: 3, kind: 'returned' }, { issue: 9, kind: 'merge' }], count: 2 });
});

// G2 L1 on PR 1733, through the sweep: the board reads the verdicts the pass read for the landing rule.
test('red-first (G2 L1 on PR 1733): the sweep shows a PASS listing Lows as Fix due on the board, not Merge due', () => {
  const fx = fixture({ live: 5 });
  fx.store.mutate('child', 9, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: `Change.\n\nRefs #9${BUILT}`, files: ['src/b.js'], createdAt: iso(START - 3600000) });
  fx.github.addComment(90, { body: `Toolkit-G2: PASS ${sha('9')} tier=NORMAL\nRoute: host-verified ${MODEL}/xhigh pin=owner-claude/opus\nLows: 2\nMediums: 0`, association: 'OWNER' });
  fx.pass();
  const page = fx.github.issues.get(421).body;
  assert.match(page, /PR #90 - G1 fix due/);
  assert.doesNotMatch(page, /PR #90 - merge due/);
});

// G2 L1 on PR 1733, round 3 (and M1 on PR 1737, round 2, the same cause): a pass that reads no open-PR
// facts (the holder's reconcile, one task with --issue or all of them) still redraws every task's cell on
// the parent board. Red on a60e97c: it read no G2 verdicts, so another task's Fix due was redrawn as Merge
// due until the next refresh.
test('red-first (G2 L1 on PR 1733, round 3): a single-task or holder pass keeps another task\'s Fix due, not Merge due', () => {
  const fx = fixture({ live: 5 });
  fx.store.mutate('child', 9, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: `Change.\n\nRefs #9${BUILT}`, files: ['src/b.js'], createdAt: iso(START - 3600000) });
  fx.github.addComment(90, { body: `Toolkit-G2: PASS ${sha('9')} tier=NORMAL\nRoute: host-verified ${MODEL}/xhigh pin=owner-claude/opus\nLows: 2\nMediums: 0`, association: 'OWNER' });
  const page = () => fx.github.issues.get(421).body;
  fx.pass();
  assert.match(page(), /PR #90 - G1 fix due/, 'the refresh draws Fix due');
  // Another task's cell moves, so the single-task pass writes the parent page.
  fx.store.mutate('child', 1, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'HOLD' }) });
  const before = fx.github.issues.get(421).body;
  fx.holderPass(1);
  assert.notEqual(page(), before, 'the single-task pass redrew the parent page');
  assert.match(page(), /PR #90 - G1 fix due/, 'a single-task pass on #1 keeps #9 as Fix due');
  assert.doesNotMatch(page(), /PR #90 - merge due/);
  fx.store.mutate('child', 2, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'HOLD' }) });
  const again = page();
  fx.holderPass();
  assert.notEqual(page(), again, 'the holder\'s reconcile redrew the parent page');
  assert.match(page(), /PR #90 - G1 fix due/, 'the holder\'s whole-parent reconcile keeps it too');
  assert.doesNotMatch(page(), /PR #90 - merge due/);
});

// G2 L1 (rest) on PR 1733, round 2: `show --queue`, the controller's pick view, reads the same verdicts as
// the board beside it. Red on 38dee04: it built its facts with no verdicts, so the task read as the merge
// chore while the board read Fix due.
test('red-first (G2 L1 on PR 1733, round 2): show --queue reads a PASS listing Lows as lane work, not the merge chore; an unread verdict says so', () => {
  const fx = fixture({ live: 5 });
  fx.store.mutate('child', 9, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: `Change.\n\nRefs #9${BUILT}`, files: ['src/b.js'], createdAt: iso(START - 3600000) });
  fx.github.addComment(90, { body: `Toolkit-G2: PASS ${sha('9')} tier=NORMAL\nRoute: host-verified ${MODEL}/xhigh pin=owner-claude/opus\nLows: 2\nMediums: 0`, association: 'OWNER' });
  const context = { repository: 'acme/app', store: fx.store, transport: fx.github, binding: fx.binding };
  const queue = queueOf(context, { now: () => iso(START) });
  assert.equal(queue.verdicts_unread, undefined);
  assert.deepEqual(queue.queue.chores.filter(chore => chore.issue === 9), [], 'a PASS listing fixes is the builder\'s fix, not the controller\'s merge');
  assert.equal(queue.queue.rows.find(row => row.issue === 9)?.chore, null);
  // With no Lows, the same task is the merge chore.
  const clean = fixture({ live: 5 });
  clean.store.mutate('child', 9, { writer: controller, parentDoc: clean.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  clean.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: `Change.\n\nRefs #9${BUILT}`, files: ['src/b.js'], createdAt: iso(START - 3600000) });
  clean.github.addComment(90, { body: `Toolkit-G2: PASS ${sha('9')} tier=NORMAL\nRoute: host-verified ${MODEL}/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association: 'OWNER' });
  const merge = queueOf({ ...context, store: clean.store, transport: clean.github, binding: clean.binding }, { now: () => iso(START) });
  assert.deepEqual(merge.queue.chores.filter(chore => chore.issue === 9).map(chore => chore.kind), ['merge']);
  // A verdict read that fails keeps the merge chore and says the verdicts were not read.
  const refused = { request: () => ({ status: 502, json: null }), graphql: () => ({ status: 502, json: null }) };
  const unread = queueOf({ ...context, transport: refused }, { now: () => iso(START) });
  assert.equal(typeof unread.verdicts_unread, 'string');
  assert.deepEqual(unread.queue.chores.filter(chore => chore.issue === 9).map(chore => chore.kind), ['merge']);
});

// #1467 row 28 (found by the builder on PR 1750): `status`, the controller's read of one task, draws the
// same cell as the board. Red on 67a402f: it built its board facts with no G2 verdicts, so a PASS listing
// Lows read as Merge due there while the board read Fix due.
test('red-first (#1467): the status read draws the same Fix due as the board for a PASS listing Lows', () => {
  const fx = fixture({ live: 5 });
  fx.store.mutate('child', 9, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: `Change.\n\nRefs #9${BUILT}`, files: ['src/b.js'], createdAt: iso(START - 3600000) });
  fx.github.addComment(90, { body: `Toolkit-G2: PASS ${sha('9')} tier=NORMAL\nRoute: host-verified ${MODEL}/xhigh pin=owner-claude/opus\nLows: 2\nMediums: 0`, association: 'OWNER' });
  fx.pass();
  const board = fx.github.issues.get(421).body.split('\n').find(line => line.startsWith('|Issue 9|') && line.includes('PR #90')) || '';
  assert.match(board, /PR #90 - G1 fix due/, 'the board draws Fix due');
  const reader = new (require('../../skills/github-program-reconciler/scripts/programme-status.cjs').TaskStatusReader)({ state, store: fx.store,
    reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: 'acme/app' }), history: require('../../skills/github-program-reconciler/scripts/decision-history.cjs'),
    rows: require('../../skills/github-program-reconciler/scripts/programme-child-rows.cjs'), isBot: require('../../skills/github-program-reconciler/scripts/decision-trace-audit.cjs').isBot,
    binding: { ...fx.binding, parent_issue: 421, repository: 'acme/app' }, now: () => iso(START) });
  const task = reader.read({ issues: [9] }).tasks[0];
  assert.equal(task.waiting, 'PR #90 - G1 fix due', 'status draws the same Fix due');
  // The board's last cell is the task's Queue # (the pick order), which the status read does not draw.
  assert.equal(board.replace(/[^|]*\|$/, ''), `|Issue 9|#9|${task.status}|${task.waiting}|2026-11-30 17:00|`, 'the board line carries the same cells');
});

// #1467 (seen 4 Dec 2026 by the PR 1733 G2): a pass whose G2 verdict read failed cannot tell a merge due
// from a builder's fix due, so the board cell says the verdict was not read, as show --queue does, on a
// full pass and on a single-task pass alike. Red on 1436c1b: both drew Merge due.
test('red-first (#1467): a failed G2 verdict read never draws Merge due silently, on a full or a single-task pass', t => {
  t.mock.method(state.ProgrammeGraphReader.prototype, 'boardingFacts', () => { throw new state.ProgrammeError('BOARDING_UNREAD', 'The boarding read was refused.'); });
  for (const run of [fx => fx.pass(), fx => fx.holderPass(1)]) {
    const fx = fixture({ live: 5 });
    fx.store.mutate('child', 9, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
      review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
    fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: `Change.\n\nRefs #9${BUILT}`, files: ['src/b.js'], createdAt: iso(START - 3600000) });
    fx.store.mutate('child', 1, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'HOLD' }) });
    run(fx);
    const page = fx.github.issues.get(421).body;
    assert.match(page, /PR #90 - merge or fix due, review not read/);
    assert.doesNotMatch(page, /PR #90 - merge due/);
  }
});

// Under an always-ask list the sweep asks the merge check's own rule (owner-ask.cjs). Red before: it said a reviewed
// RISKY pull request waits for the owner, which the merge check lands, and nothing of one that touches an entry.
test('under an always-ask list the sweep names a wait only where the merge check asks', () => {
  const asks = [{ words: 'Who can sign in', paths: ['auth/**'] }];
  const open = (options, code = 'MERGE_WAIT_IDLE') => { const fx = fixture({ live: 5, asks, ...options }); const report = fx.pass(); return [fx.open(code), fx.detail(report, 10) || '']; };
  assert.deepEqual(open({}), [[], ''], 'RISKY, reviewed, nothing listed');
  for (const [options, why] of [[{ files: ['auth/login.ts'], tier: 'NORMAL' }, /touches "Who can sign in" on the always-ask list \(auth\/login\.ts\)/],
    [{ body: 'Change.\n\nAlways ask: Who can sign in\n\nRefs #6' }, /marks it "Always ask: Who can sign in"/], [{ files: ['.github/workflows/ci.yml'] }, /\.github\/workflows\/ci\.yml/],
    [{ files: Array.from({ length: 101 }, (_, at) => `skills/example/scripts/${at}.cjs`) }, /changes more than the 100 files this read lists/]]) {
    const [named, detail] = open(options);
    assert.deepEqual(named, [10], String(why));
    assert.match(detail, why);
  }
});

// The train that lands is judged itself, as the merge check judges it. Red before: only its members were asked about, so a
// word in the train's own description or review, or a failed review of the train, was left out of the sweep.
test('under an always-ask list a train waits for its own words and a failed review of it, beside its members', () => {
  const train = ({ words = '', said = null, files = ['src/a.js'] }) => {
    const fx = fixture({ tier: 'NORMAL', files: ['src/a.js'], live: 5, asks: [{ words: 'Who can sign in', paths: ['auth/**'] }] });
    fx.github.addPr(80, { head: sha('8'), contexts: GREEN, branch: 'toolkit-train/one', files,
      body: `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #60 | \`${sha('6')}\` | NORMAL | x |\n\nTier: NORMAL\nUAT: NOT_REQUIRED (internal)\n${words}` });
    if (said) fx.github.addComment(80, { body: said, association: 'OWNER' });
    const report = fx.pass();
    return [fx.open('MERGE_WAIT_IDLE'), fx.detail(report, 10) || ''];
  };
  const verdict = (result, head, more = '') => `Toolkit-G2: ${result} ${head} tier=NORMAL\nRoute: x\nLows: 0\nMediums: 0${more}`;
  const word = '\nAlways ask: Who can sign in\n';
  for (const [name, facts, why] of [['as built, with no review of its own', {}, null], ['reviewed itself', { said: verdict('PASS', sha('8')) }, null], ['reviewed at an earlier commit', { said: verdict('PASS', sha('5')) }, null],
    ['more files than one read lists', { files: Array.from({ length: 101 }, (_, at) => `src/${at}.js`) }, null],
    ['a word in its description', { words: word }, /marks it "Always ask: Who can sign in"/], ['a word in its review', { said: verdict('PASS', sha('8'), word) }, /marks it "Always ask: Who can sign in"/],
    ['its review failed', { said: verdict('FAIL', sha('8')) }, /no review stands at its head: its newest review failed/], ['its review failed at an earlier commit', { said: verdict('FAIL', sha('5')) }, /its newest review failed/]]) {
    const [named, detail] = train(facts);
    assert.deepEqual(named, why ? [10] : [], `${name}: ${detail}`);
    if (why) assert.match(detail, why, name);
  }
});
