'use strict';

// A merge waiting for the owner's merge card holds nothing (owner decision INT-TK421-1445, #1430 row 6):
// while a ready pull request waits only for the owner, a free lane takes the next unblocked queued task
// and a task that waits on that pull request's task starts stacked on its branch. MERGE_WAIT_IDLE names
// each lane or task left idle for that cause only, on a refresh pass. Red on the parent (67b33a5): no
// check compared live gates with the lane count, and a task waiting on a pending owner merge was never
// flagged (TASK_IDLE needs no moving PR).

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { controllerLanes, queueOf } = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const START = Date.parse('2026-11-30T09:00:00Z');
const iso = ms => new Date(ms).toISOString();
const sha = character => character.repeat(40);
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const check = (name, status, conclusion) => ({ __typename: 'CheckRun', name, status, conclusion, completedAt: status === 'COMPLETED' ? iso(START) : null, checkSuite: { app: { databaseId: 15368 } }, isRequired: false });
const GREEN = [check('validate', 'COMPLETED', 'SUCCESS')];
const SETTINGS_PATH = 'state/acme/app/controller-settings.json';

// The controller settings file exactly as `toolkit-controller-settings.cjs set` writes it.
function settingsText(lanes, repository = 'acme/app') {
  const said = { at: '2026-11-28T18:41:07.945Z', owner_said: `limit to ${lanes} lanes` };
  return `${JSON.stringify({ schema: 'toolkit.controller-settings.v1', repository, stack_profile: 'owner-claude', live_lanes: lanes,
    placement: { default: 'remote_control' }, said: { live_lanes: said }, changes: [{ at: said.at, keys: ['live_lanes'], owner_said: said.owner_said }] }, null, 2)}\n`;
}

// Tasks: #1 to #<live> each run a live gate; #6 has PR #60, ready (G2 PASS, green); #9 is queued; #10 is
// queued after #6.
// `finished`: live-gate tasks whose work is done (closed, DONE) with the gate left behind; `quiet`: live-gate
// tasks whose session last checkpointed two days ago.
function fixture({ live = 3, lanes = 5, tier = 'RISKY', files = ['skills/example/scripts/a.cjs'], dependentGate = false, settings = true, reviewed = false, finished = [], quiet = [] } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  github.clock = START;
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
    task_prs: { auto_merge: 'after-gates' },
  });
  const numbers = [...Array.from({ length: live }, (_, i) => i + 1), ...(reviewed ? [7] : []), 6, 9, 10];
  const catalogue = numbers.map((issue, i) => ({ issue, class: 'COMMITTED', parent: 421, order: i + 1, ...(issue === 10 ? { after: [6] } : {}) }));
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const issue of numbers) github.addIssue(issue, { parent: 421 });
  let storeNow = START;
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => iso(storeNow), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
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
  github.addPr(60, { head: sha('6'), contexts: GREEN, branch: 'toolkit/6-work', body: 'Change.\n\nRefs #6', files, createdAt: iso(START - 3600000) });
  github.addComment(60, { body: `Toolkit-G2: PASS ${sha('6')} tier=${tier}\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus`, association: 'OWNER' });
  github.mainContexts = GREEN;
  if (settings) github.files.set(SETTINGS_PATH, { text: settingsText(lanes), sha: sha('5') });
  const fx = { github, store, binding };
  fx.parent = () => store.read('parent', 421).doc;
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => iso(START), lanes: controllerLanes(store, repository) }).run({ apply: true });
  // The holder's own reconcile (no refresh facts): the whole parent, or one task (`--issue`).
  fx.holderPass = (issue = null) => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: controller, toolkitVersion: '3.9.0', refreshFacts: false, now: () => iso(START), lanes: controllerLanes(store, repository) }).run({ apply: true, issue });
  fx.open = code => (fx.parent().attention || []).filter(entry => entry.code === code && ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.issue).sort((a, b) => a - b);
  fx.detail = (report, issue) => report.findings.find(row => row.code === 'MERGE_WAIT_IDLE' && row.issue === issue)?.detail;
  return fx;
}

test('S2b.1 a RISKY ready PR waits for the owner with 2 of 5 lanes free: the next unblocked queued task is named, at once', () => {
  const fx = fixture();
  const report = fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [9, 10]);
  assert.match(fx.detail(report, 9), /^2 of 5 lanes free \(3 lanes in use\) while #60 waits only for the owner's merge card: start #9, the next task in the pick order \(paused work first, then the queue\), in a free lane; a pending owner merge holds nothing$/);
  assert.ok(state.netCallout(fx.parent().attention, START).entries.some(row => row.code === 'MERGE_WAIT_IDLE'), 'called out at once');
  assert.equal(state.FINDING_CODES.MERGE_WAIT_IDLE.ack_max_hours, 24, 'a deliberate pause may be acknowledged');
});

test('S2b.2 every lane in use: no free-lane finding', () => {
  const fx = fixture({ live: 5 });
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [10], 'only the stacked dependent is named');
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

test('S2b.5 that dependent task with a live gate is not named', () => {
  const fx = fixture({ live: 5, dependentGate: true });
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), []);
});

test('S2b.6 unreadable controller settings raise nothing new and hold an open finding', () => {
  const none = fixture({ settings: false });
  none.pass();
  assert.deepEqual(none.open('MERGE_WAIT_IDLE'), [], 'no settings file: nothing raised');
  const fx = fixture();
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [9, 10]);
  // A hand edit makes the file unreadable (default-deny): the open findings stay as they are.
  fx.github.files.set(SETTINGS_PATH, { text: settingsText(5).replace('"live_lanes": 5', '"live_lanes": 5, "extra": 1'), sha: sha('7') });
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [9, 10], 'held while unread');
  // Settings for another repository read as unread too.
  fx.github.files.set(SETTINGS_PATH, { text: settingsText(5, 'acme/other'), sha: sha('8') });
  fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [9, 10]);
});

test('S2b.8 the controller rules say a pending owner merge holds no lane and dependants stack on its branch', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = rel => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
  assert.match(read('repo/controller/principles.md'), /^- \*\*Finish fast:\*\* lanes never idle; merge trains never wait\.$/m);
  assert.match(read('repo/controller/roles-and-routes.md'), /A pending owner merge holds no lane; dependants stack on its branch, then retarget\./);
  // Row 12 (INT-TK421-1452): the reviewer starts parked with its builder, and the two are one lane.
  assert.match(read('repo/controller/roles-and-routes.md'), /G2 begins after builder readiness; owner UAT follows the merge \(gate rules\)\. G1 starts its G2 parked \(host contract\); the pair is one lane\./);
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
// that task's G2 reviewer, parked until READY, and the two on one task are one lane against the cap.
// Every other live session counts on its own. Red on eb266ce: a builder and its reviewer were two lanes,
// so 4 tasks read as no lane free.
test('row 12 a builder and its parked reviewer on one task are one lane: 4 tasks in use, 1 of 5 lanes free', () => {
  const fx = fixture({ reviewed: true });
  const report = fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [9, 10]);
  assert.match(fx.detail(report, 9), /^1 of 5 lanes free \(4 lanes in use\) while #60 waits only for the owner's merge card/);
  // Control: the pair still fills one lane, so with 4 lanes none is free (it is one, not none).
  const full = fixture({ reviewed: true, lanes: 4 });
  full.pass();
  assert.deepEqual(full.open('MERGE_WAIT_IDLE'), [10], 'only the stacked dependent is named; no free-lane finding');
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

// I5 and I2 (INT-TK421-1507, -1516, -1520): a lane is a session at work. A finished task's leftover gate
// takes none (2 Dec: 26 finished Toolkit tasks held a live-looking gate). A gate whose session has not
// checkpointed for a day still reads IN PROGRESS until the controller confirms it (-1520), but confirming it
// is a controller chore, so it takes no lane (INT-TK421-1529). Red on main before #1671 S1: the finished
// task's gate counted, so no lane read free.
test('a finished task\'s leftover gate takes no lane, so a free lane is named; a gate quiet for two days is the controller\'s to confirm and takes no lane', () => {
  const full = fixture({ live: 5 });
  full.pass();
  assert.deepEqual(full.open('MERGE_WAIT_IDLE'), [10], 'control: five gates at work fill five lanes');
  const finished = fixture({ live: 5, finished: [5] });
  const report = finished.pass();
  assert.deepEqual(finished.open('MERGE_WAIT_IDLE'), [9, 10]);
  assert.match(finished.detail(report, 9), /^1 of 5 lanes free \(4 lanes in use\)/);
  const quiet = fixture({ live: 5, quiet: [4, 5] });
  const told = quiet.pass();
  assert.deepEqual(quiet.open('MERGE_WAIT_IDLE'), [9, 10], 'the quiet gates fill no lane');
  assert.match(quiet.detail(told, 9), /^2 of 5 lanes free \(3 lanes in use\) while #60 waits only for the owner's merge card: start #9, .*; the controller's to-do now, never a lane's: #4 quiet gate to confirm, #5 quiet gate to confirm$/);
});

// Controller chores never take a lane (INT-TK421-1529, #1467 S6): a G1 that returned with its session open
// is the controller's step, not a lane's work, and a paused task whose PR passed review at its head is a
// merge due, never the free-lane pick. Red on the S4 head: the returned gate filled a lane and the pick
// named the merge due before the queued task.
test('red-first: a returned gate takes no lane and a merge due is never the free-lane pick; the returned gate is listed as the controller\'s to-do', () => {
  const fx = fixture({ live: 5 });
  const doc = fx.store.read('child', 3).doc;
  fx.store.mutate('child', 3, { writer: controller, parentDoc: fx.parent(), change: () => ({ ...doc, gate: { ...doc.gate, state: 'SUBMITTED' } }) });
  fx.store.mutate('child', 9, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: 'Change.\n\nRefs #9', files: ['src/b.js'], createdAt: iso(START - 3600000) });
  const report = fx.pass();
  assert.deepEqual(fx.open('MERGE_WAIT_IDLE'), [10], 'no lane task left to name: #9 is a merge due');
  const quietAll = fixture({ live: 5 });
  const back = quietAll.store.read('child', 3).doc;
  quietAll.store.mutate('child', 3, { writer: controller, parentDoc: quietAll.parent(), change: () => ({ ...back, gate: { ...back.gate, state: 'SUBMITTED' } }) });
  const freed = quietAll.pass();
  assert.deepEqual(quietAll.open('MERGE_WAIT_IDLE'), [9, 10], 'the returned gate frees its lane');
  assert.match(quietAll.detail(freed, 9), /^1 of 5 lanes free \(4 lanes in use\) while #60 waits .*: start #9, .*; the controller's to-do now, never a lane's: #3 returned gate to act on$/);
  assert.equal(report.findings.some(row => row.code === 'MERGE_WAIT_IDLE' && row.issue === 9), false);
});

// G2 L1 on PR 1733, through the sweep: the board reads the verdicts the pass read for the landing rule.
test('red-first (G2 L1 on PR 1733): the sweep shows a PASS listing Lows as Fix due on the board, not Merge due', () => {
  const fx = fixture({ live: 5 });
  fx.store.mutate('child', 9, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: 'Change.\n\nRefs #9', files: ['src/b.js'], createdAt: iso(START - 3600000) });
  fx.github.addComment(90, { body: `Toolkit-G2: PASS ${sha('9')} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 2\nMediums: 0`, association: 'OWNER' });
  fx.pass();
  const page = fx.github.issues.get(421).body;
  assert.match(page, /Fix due: PR #90 \(its G2 PASS lists fixes\)/);
  assert.doesNotMatch(page, /Merge due: PR #90/);
});

// G2 L1 on PR 1733, round 3 (and M1 on PR 1737, round 2, the same cause): a pass that reads no open-PR
// facts (the holder's reconcile, one task with --issue or all of them) still redraws every task's cell on
// the parent board. Red on a60e97c: it read no G2 verdicts, so another task's Fix due was redrawn as Merge
// due until the next refresh.
test('red-first (G2 L1 on PR 1733, round 3): a single-task or holder pass keeps another task\'s Fix due, not Merge due', () => {
  const fx = fixture({ live: 5 });
  fx.store.mutate('child', 9, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: 'Change.\n\nRefs #9', files: ['src/b.js'], createdAt: iso(START - 3600000) });
  fx.github.addComment(90, { body: `Toolkit-G2: PASS ${sha('9')} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 2\nMediums: 0`, association: 'OWNER' });
  const page = () => fx.github.issues.get(421).body;
  fx.pass();
  assert.match(page(), /Fix due: PR #90 \(its G2 PASS lists fixes\)/, 'the refresh draws Fix due');
  // Another task's cell moves, so the single-task pass writes the parent page.
  fx.store.mutate('child', 1, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'HOLD' }) });
  const before = fx.github.issues.get(421).body;
  fx.holderPass(1);
  assert.notEqual(page(), before, 'the single-task pass redrew the parent page');
  assert.match(page(), /Fix due: PR #90 \(its G2 PASS lists fixes\)/, 'a single-task pass on #1 keeps #9 as Fix due');
  assert.doesNotMatch(page(), /Merge due: PR #90/);
  fx.store.mutate('child', 2, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'HOLD' }) });
  const again = page();
  fx.holderPass();
  assert.notEqual(page(), again, 'the holder\'s reconcile redrew the parent page');
  assert.match(page(), /Fix due: PR #90 \(its G2 PASS lists fixes\)/, 'the holder\'s whole-parent reconcile keeps it too');
  assert.doesNotMatch(page(), /Merge due: PR #90/);
});

// G2 L1 (rest) on PR 1733, round 2: `show --queue`, the controller's pick view, reads the same verdicts as
// the board beside it. Red on 38dee04: it built its facts with no verdicts, so the task read as the merge
// chore while the board read Fix due.
test('red-first (G2 L1 on PR 1733, round 2): show --queue reads a PASS listing Lows as lane work, not the merge chore; an unread verdict says so', () => {
  const fx = fixture({ live: 5 });
  fx.store.mutate('child', 9, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: 'Change.\n\nRefs #9', files: ['src/b.js'], createdAt: iso(START - 3600000) });
  fx.github.addComment(90, { body: `Toolkit-G2: PASS ${sha('9')} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 2\nMediums: 0`, association: 'OWNER' });
  const context = { repository: 'acme/app', store: fx.store, transport: fx.github, binding: fx.binding };
  const queue = queueOf(context, { now: () => iso(START) });
  assert.equal(queue.verdicts_unread, undefined);
  assert.deepEqual(queue.queue.chores.filter(chore => chore.issue === 9), [], 'a PASS listing fixes is the builder\'s fix, not the controller\'s merge');
  assert.equal(queue.queue.rows.find(row => row.issue === 9)?.chore, null);
  // With no Lows, the same task is the merge chore.
  const clean = fixture({ live: 5 });
  clean.store.mutate('child', 9, { writer: controller, parentDoc: clean.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE', pr: { ...current.pr, number: 90, state: 'OPEN', head: sha('9') },
    review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha('9'), verdict: 'PASSED' }] } }) });
  clean.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: 'Change.\n\nRefs #9', files: ['src/b.js'], createdAt: iso(START - 3600000) });
  clean.github.addComment(90, { body: `Toolkit-G2: PASS ${sha('9')} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association: 'OWNER' });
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
  fx.github.addPr(90, { head: sha('9'), contexts: GREEN, branch: 'toolkit/9-work', body: 'Change.\n\nRefs #9', files: ['src/b.js'], createdAt: iso(START - 3600000) });
  fx.github.addComment(90, { body: `Toolkit-G2: PASS ${sha('9')} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 2\nMediums: 0`, association: 'OWNER' });
  fx.pass();
  const board = fx.github.issues.get(421).body.split('\n').find(line => line.includes('#9') && line.includes('PR #90')) || '';
  assert.match(board, /Fix due: PR #90 \(its G2 PASS lists fixes\)/, 'the board draws Fix due');
  const reader = new (require('../../skills/github-program-reconciler/scripts/programme-status.cjs').TaskStatusReader)({ state, store: fx.store,
    reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: 'acme/app' }), history: require('../../skills/github-program-reconciler/scripts/decision-history.cjs'),
    rows: require('../../skills/github-program-reconciler/scripts/programme-child-rows.cjs'), isBot: require('../../skills/github-program-reconciler/scripts/decision-trace-audit.cjs').isBot,
    binding: { ...fx.binding, parent_issue: 421, repository: 'acme/app' }, now: () => iso(START) });
  const task = reader.read({ issues: [9] }).tasks[0];
  assert.equal(task.waiting, 'Fix due: PR #90 (its G2 PASS lists fixes)', 'status draws the same Fix due');
  assert.equal(board, `|Issue 9|#9|${task.status}|${task.waiting}|2026-11-30 17:00|`, 'the board line carries the same cells');
});
