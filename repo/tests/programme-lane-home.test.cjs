'use strict';

// A started task stays its lane's home through a real BLOCKED, and the graph's first read is one plain
// state per task (#1808 rows 41 and 42; INT-TK421-1707, -1708, -1710). On 10 Dec 2026 the controller kept
// moving slots between tasks: a home that went BLOCKED dropped out of the lanes, the task started in its
// place became a second home, and when the first unblocked both held a lane and the pick ranked them by
// work order alone, so the home could wait behind the task that only borrowed its lane. The owner also
// asked to see at a glance what is being worked on, what is blocked, what is finished and what is retired;
// the Status cell led with NOW for all of them. Driven through the real `assign`, `update`, `interrupt`
// and `show --queue` commands on the in-memory GitHub, with this computer's lane cap set as the owner
// sets it. Tasks: #424 the home, #425 its prerequisite (open), #430 the task a lane borrows for, #431 another.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
// Loaded when used, so on a parent without it each test fails on its own assertion.
const laneHome = () => require('../../skills/github-program-reconciler/scripts/programme-lane-home.cjs');
const archive = require('../../skills/github-program-reconciler/scripts/programme-page-archive.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { laneSettingsHome } = require('./support/lane-settings.cjs');

const REPOSITORY = 'acme/app';
const HOME = 424;
const PREREQ = 425;
const BORROW = 430;
const OTHER = 431;
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-home-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// #430 is P0 and #424 has no priority, so plain work order would put the borrower first.
function fixture({ live = 1 } = {}) {
  const github = new FakeGitHub({ repository: REPOSITORY, store: 'acme/state-store' });
  const catalogue = [BORROW, OTHER, HOME, PREREQ].map((issue, i) => ({ issue, class: 'COMMITTED', parent: 421, order: i + 1, ...(issue === BORROW ? { priority: 'P0' } : {}) }));
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository: REPOSITORY, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${REPOSITORY}/` }, required_checks: ['validate'],
    min_toolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').NEW_READERS_SINCE,
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const outcome of catalogue) github.addIssue(outcome.issue, { parent: 421 });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0', readers: true });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository: REPOSITORY, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  for (const outcome of catalogue) store.write('child', outcome.issue, state.newChild({ repository: REPOSITORY, outcome }), { sha: null, previous: null });
  const fx = { github, store, binding, output: '' };
  const lanesDir = tmp();
  fx.lanes = cap => { fx.lanesHome = laneSettingsHome({ repository: REPOSITORY, directory: lanesDir, live: cap, repositoryId: 'lane-home-lanes' }); };
  fx.lanes(live);
  fx.parent = () => store.read('parent', 421).doc;
  fx.child = n => store.read('child', n).doc;
  fx.deps = () => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', settingsHome: fx.lanesHome, repoRoot: tmp(), toolkitVersion: '3.9.0',
    lockFile: path.join(tmp(), 'pass.lock'), attentionDir: tmp(), environment: {}, localAppData: tmp(), now: () => new Date(github.clock).toISOString(),
    orderClock: () => github.clock, stdout: { write: text => { fx.output += text; } }, stderr: { write: () => {} } });
  fx.run = (argv, { as = ['--session', controller.session, '--controller'] } = {}) => {
    fx.output = '';
    try {
      cli.main([...argv, ...as, '--json'], fx.deps());
      return { result: JSON.parse(fx.output.split(/\n(?=\{)/).at(-1)), error: null };
    } catch (error) { return { result: null, error }; }
  };
  fx.assign = (issue, role, id) => fx.run(['assign', '--issue', String(issue), '--role', role, '--assignment', id]);
  fx.patch = (issue, value) => { const file = path.join(tmp(), 'patch.json'); fs.writeFileSync(file, JSON.stringify(value)); return fx.run(['update', '--issue', String(issue), '--patch', file]); };
  fx.queue = () => fx.run(['show', '--queue'], { as: [] }).result.queue;
  fx.board = () => {
    const docs = new Map(fx.parent().outcomes.map(outcome => [outcome.issue, fx.child(outcome.issue)]));
    return { docs, facts: new state.BoardFactsReader({ store, now: new Date(github.clock).toISOString() }).facts(fx.parent(), docs) };
  };
  fx.band = n => { const { docs, facts } = fx.board(); return state.taskBand(fx.parent().outcomes.find(entry => entry.issue === n), docs.get(n), facts); };
  fx.inUse = () => { const { docs, facts } = fx.board(); return state.lanesInUse(fx.parent(), docs, facts); };
  // The home: started, one row of three done, nobody on it, waiting on its prerequisite #425 (a real BLOCKED).
  store.mutate('child', HOME, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', private: { ...doc.private, done_when: { ticked: 1, total: 3 } },
    blockers: [`task #${PREREQ}: the store change lands first`] }) });
  return fx;
}

const ok = (run, what) => assert.equal(run.error, null, `${what}: ${run.error?.code} ${run.error?.message}`);
// A graph row's cells (no cell in these fixtures holds an escaped bar).
const cellsOf = line => String(line).split('|').slice(1, -1);

test('red-first (row 41): a start on a blocked home\'s lent lane records the borrow; the home unblocks and is the lane\'s next start, then the borrower is the top pick', () => {
  const fx = fixture({ live: 1 });
  assert.equal(fx.band(HOME).status, state.NOW_BLOCKED);
  assert.equal(fx.inUse(), 0, 'a blocked home lends its lane');
  ok(fx.assign(BORROW, 'G1', 'g1-borrow'), 'the start on the lent lane');
  // Red on the parent: no record named the home the lane was borrowed from.
  const borrow = fx.child(BORROW).private.lane_borrow;
  assert.deepEqual(borrow, { home: HOME, at: borrow?.at });
  assert.deepEqual(laneHome().borrowProblems(borrow, BORROW), [], 'stored in its one shape');
  assert.equal(fx.band(HOME).reason, `Blocked: task #${PREREQ}: the store change lands first; lane lent to #${BORROW}`);
  assert.equal(fx.assign(OTHER, 'G0', 'g0-other').error?.code, 'LANE_CAP', 'the lent lane is in use: nothing else starts');
  // The home's prerequisite clears while the borrowed gate still runs: the home is held again and the first pick.
  ok(fx.patch(HOME, { blockers: [] }), 'the controller removes the met blocker');
  assert.equal(fx.band(HOME).status, state.NOW_LANE_HELD);
  assert.equal(fx.band(BORROW).status, state.NOW_IN_PROGRESS, 'a running gate is never stopped');
  // The borrowed gate ends: the lane goes back to the home, and the borrower waits as the first pick for a free lane.
  ok(fx.run(['interrupt', '--issue', String(BORROW), '--reason', 'G1 returned']), 'the borrowed gate ends');
  assert.deepEqual(fx.band(BORROW), { status: state.NOW_PAUSED, reason: `Lane went back to #${HOME}; first pick for a free lane`, chore: null });
  assert.equal(fx.inUse(), 1, 'the borrower holds no lane once its lane went back: only the home does');
  const queue = fx.queue();
  // Red on the parent: the P0 borrower was held too and came first in work order.
  assert.deepEqual(queue.rows.slice(0, 2).map(row => row.issue), [HOME, BORROW]);
  assert.equal(queue.next, HOME);
  assert.match(queue.rows[0].why, /^home task, its lent lane comes back first, /);
  assert.match(queue.rows[1].why, new RegExp(`^its borrowed lane went back to #${HOME}, so it is the first pick for a free lane, `));
  ok(fx.assign(HOME, 'G1', 'g1-home'), 'the lane goes back to its home');
  assert.equal(fx.child(HOME).private.lane_borrow, undefined, 'a home records no borrow');
  assert.equal(fx.queue().next, BORROW, 'with the home at work, the borrower is the top pick');
  assert.equal(fx.assign(BORROW, 'G1', 'g1-borrow-2').error?.code, 'LANE_CAP', 'one lane, and it is the home\'s again');
  fx.lanes(2);
  ok(fx.assign(BORROW, 'G1', 'g1-borrow-2'), 'a free lane takes the borrower');
  assert.equal(fx.child(BORROW).private.lane_borrow, undefined, 'started on a free lane, the borrower is a home of its own');
});

// The pick order alone, from a stored borrow: red on the parent, which put the P0 borrower first.
test('red-first (row 41): show --queue and the free-lane pick put the unblocked home first, then its borrower', () => {
  const fx = fixture({ live: 'uncapped' });
  fx.store.mutate('child', BORROW, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE',
    private: { ...doc.private, done_when: { ticked: 0, total: 2 }, lane_borrow: { home: HOME, at: '2026-10-23T00:00:00.000Z' } } }) });
  ok(fx.patch(HOME, { blockers: [] }), 'the home unblocks');
  const queue = fx.queue();
  assert.deepEqual(queue.rows.slice(0, 2).map(row => row.issue), [HOME, BORROW], JSON.stringify(queue.rows));
  const { docs, facts } = fx.board();
  assert.equal(state.freeLanePick(fx.parent(), docs, facts), HOME);
  assert.equal(state.freeLanePick(fx.parent(), docs, facts, { skip: new Set([HOME]) }), BORROW, 'then the borrower, ahead of #431 and the queue');
});

test('row 41: a home waiting only on CI, a review, a landing or a lane wait keeps its lane and lends nothing', () => {
  for (const [what, change] of [
    ['its own open PR (CI or review)', doc => ({ blockers: [], pr: { ...doc.pr, number: 77, state: 'OPEN', head: 'a'.repeat(40) } })],
    ['a pr blocker on its own PR (landing)', doc => ({ blockers: ['pr #77: lands after its train'], pr: { ...doc.pr, number: 77, state: 'OPEN', head: 'a'.repeat(40) } })],
    ['a build-slot wait on the parent', () => ({ blockers: ['task #421: every build slot is in use; its next G1 starts when one frees'] })],
    ['the owner\'s decision', () => ({ blockers: [], next_action: 'Owner: pick the store layout' })],
  ]) {
    const fx = fixture({ live: 1 });
    fx.store.mutate('child', HOME, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, ...change(doc) }) });
    assert.notEqual(fx.band(HOME).status, state.NOW_BLOCKED, what);
    const run = fx.assign(BORROW, 'G1', 'g1-borrow');
    if (what === 'the owner\'s decision') {
      // An owner decision shows BLOCKED on the owner, but no prerequisite holds it: its lane is not lent.
      assert.equal(fx.inUse(), 1, `${what}: the home holds its lane`);
    }
    assert.equal(run.error?.code, 'LANE_CAP', `${what}: nothing borrows a lane that is not lent`);
    assert.equal(fx.child(BORROW).private?.lane_borrow, undefined, what);
  }
});

test('row 41: with room under the cap, or no cap, a start is a home of its own and borrows nothing', () => {
  const room = fixture({ live: 2 });
  ok(room.assign(BORROW, 'G1', 'g1-borrow'), 'a free lane');
  assert.equal(room.child(BORROW).private?.lane_borrow, undefined);
  const open = fixture({ live: 'uncapped' });
  ok(open.assign(BORROW, 'G1', 'g1-borrow'), 'no cap');
  assert.equal(open.child(BORROW).private?.lane_borrow, undefined);
  // A start on a blocked home itself (a G0 to work around its prerequisite) uses its own lane: never a borrow,
  // even with another home's lane lent and spare.
  const own = fixture({ live: 1 });
  own.store.mutate('child', OTHER, { writer: controller, parentDoc: own.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE',
    private: { ...doc.private, done_when: { ticked: 0, total: 1 } }, blockers: [`task #${PREREQ}: needs it too`] }) });
  ok(own.assign(HOME, 'G0', 'g0-home'), 'the home starts on its own lane');
  assert.equal(own.child(HOME).private?.lane_borrow, undefined);
  // A borrow left from an earlier cap is dropped by the next start once there is no cap.
  const left = fixture({ live: 1 });
  ok(left.assign(BORROW, 'G1', 'g1-borrow'), 'borrows');
  ok(left.run(['interrupt', '--issue', String(BORROW), '--reason', 'paused']), 'paused');
  left.lanes('uncapped');
  ok(left.assign(BORROW, 'G1', 'g1-borrow-2'), 'restart with no cap');
  assert.equal(left.child(BORROW).private?.lane_borrow, undefined);
});

test('row 41: while its home stays blocked, a borrower between gates keeps the lent lane', () => {
  const fx = fixture({ live: 1 });
  ok(fx.assign(BORROW, 'G1', 'g1-borrow'), 'borrows');
  ok(fx.run(['interrupt', '--issue', String(BORROW), '--reason', 'G1 returned']), 'gate ends');
  assert.equal(fx.band(BORROW).status, state.NOW_LANE_HELD);
  assert.match(fx.band(BORROW).reason, new RegExp(`; lane borrowed from #${HOME}$`));
  assert.equal(fx.assign(OTHER, 'G0', 'g0-other').error?.code, 'LANE_CAP', 'the borrower holds the lent lane');
  ok(fx.assign(BORROW, 'G2', 'g2-borrow'), 'the borrower\'s next gate stays on the lent lane');
  assert.equal(fx.child(BORROW).private.lane_borrow.home, HOME, 'the borrow stands');
});

test('row 41: a borrow record of any other shape is refused when stored, and read as none', () => {
  const good = { home: HOME, at: '2026-12-11T00:00:00.000Z' };
  assert.deepEqual(laneHome().borrowProblems(good, BORROW), []);
  for (const bad of [null, [], 'task #424', { home: HOME }, { ...good, lane: 2 }, { ...good, home: '424' }, { ...good, home: 0 }, { ...good, home: BORROW },
    { ...good, home: 1.5 }, { ...good, at: '2026-12-11' }, { ...good, at: 'yesterday' }]) {
    assert.notDeepEqual(laneHome().borrowProblems(bad, BORROW), [], JSON.stringify(bad));
    const doc = { ...state.newChild({ repository: REPOSITORY, outcome: { issue: BORROW, class: 'COMMITTED', order: 1 } }), private: { lane_borrow: bad } };
    assert.ok(state.validateChild(doc).some(problem => problem.startsWith('private.lane_borrow')), JSON.stringify(bad));
  }
  for (const bad of [null, 'task #424', { home: '0' }, { home: -3 }, { home: 'x' }]) assert.equal(laneHome().borrowHome({ private: { lane_borrow: bad } }), null, JSON.stringify(bad));
});

// Row 42 (INT-TK421-1710): the first word of every Status cell is one plain state, WORKING, BLOCKED,
// COMPLETED or RETIRED, or QUEUED for a task not started; any tag sits after it, under WORKING. Red on the
// parent: every started row, blocked ones included, read NOW · ....
test('red-first (row 42): the programme graph leads every row with one plain state', () => {
  const fx = fixture({ live: 'uncapped' });
  ok(fx.assign(BORROW, 'G1', 'g1-borrow'), 'a task at work');
  fx.store.mutate('child', OTHER, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'DONE', completed_at: new Date(fx.github.clock).toISOString() }) });
  const { docs, facts } = fx.board();
  const body = state.renderParentBlockBody(fx.parent(), docs, new Map(), new Map(), facts);
  const rows = body.split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line));
  const status = n => rows.find(line => line.includes(`|#${n}|`)).split('|')[3];
  assert.equal(status(BORROW), 'WORKING · IN PROGRESS');
  assert.equal(status(HOME), 'BLOCKED');
  assert.equal(status(PREREQ), 'QUEUED');
  assert.equal(status(OTHER), 'COMPLETED');
  for (const line of rows) assert.match(line.split('|')[3], /^(?:WORKING · [A-Z -]+|BLOCKED|QUEUED|COMPLETED|RETIRED)$/, line);
  assert.match(body, /Order: WORKING · IN PROGRESS, WORKING · AWAITING SIGN-OFF, WORKING · LANE HELD, WORKING · PAUSED, BLOCKED \(each in queue order: by Queue #, else in work order\)/);
  assert.doesNotMatch(body, /NOW ·/);
  // The archive keeps its groups: every started row, WORKING or BLOCKED, still archives as NOW, so no part is posted again.
  assert.deepEqual(['WORKING · LANE HELD', 'BLOCKED', 'QUEUED', 'COMPLETED', 'RETIRED'].map(archive.statusGroup), ['NOW', 'NOW', 'QUEUED', 'COMPLETED', 'RETIRED']);
});

// G2 round 1 on PR 2031 (M2): a borrower that got a prerequisite of its own dropped out of the lane count,
// so a second start took the lent lane as a new home, and when the first home unblocked two lanes were in
// use on a cap of 1. Red on 29d2b0d: the start was allowed.
test('row 41: a borrower blocked itself still holds the lent lane; nothing else starts on it', () => {
  const fx = fixture({ live: 1 });
  ok(fx.assign(BORROW, 'G1', 'g1-borrow'), 'borrows');
  ok(fx.run(['interrupt', '--issue', String(BORROW), '--reason', 'G1 returned']), 'gate ends');
  ok(fx.patch(BORROW, { blockers: [`task #${OTHER}: lands first`] }), 'the borrower gets a prerequisite of its own');
  assert.deepEqual(fx.band(BORROW), { status: state.NOW_BLOCKED, reason: `Blocked: task #${OTHER}: lands first; lane borrowed from #${HOME}` });
  assert.equal(fx.band(HOME).reason, `Blocked: task #${PREREQ}: the store change lands first; lane lent to #${BORROW}`);
  assert.equal(fx.inUse(), 1, 'the borrowed lane is still counted, idle');
  const start = fx.assign(PREREQ, 'G1', 'g1-prereq');
  assert.equal(start.error?.code, 'LANE_CAP', 'no second home on the lent lane');
  assert.equal(fx.child(PREREQ).private?.lane_borrow, undefined);
  // The home unblocks: the lane is its again, and the blocked borrower holds none.
  ok(fx.patch(HOME, { blockers: [] }), 'the home unblocks');
  assert.equal(fx.band(HOME).status, state.NOW_LANE_HELD);
  assert.equal(fx.band(BORROW).reason, `Blocked: task #${OTHER}: lands first`);
  assert.equal(fx.inUse(), 1, 'one lane on a cap of 1');
});

// G2 round 1 on PR 2031 (L1): update --patch wrote and removed the record, though only assign and reopen
// may. Red on 29d2b0d: the patch was written.
test('row 41: update --patch never writes or removes a borrow record', () => {
  const fx = fixture({ live: 1 });
  fx.store.mutate('child', BORROW, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', private: { ...doc.private, done_when: { ticked: 0, total: 2 } } }) });
  const written = fx.patch(BORROW, { private: { lane_borrow: { home: 9999, at: '2026-12-01T00:00:00.000Z' } } });
  assert.equal(written.error?.code, 'PATCH_REFUSED');
  assert.match(written.error.message, /private\.lane_borrow cannot be patched/);
  assert.equal(fx.child(BORROW).private?.lane_borrow, undefined);
  const lent = fixture({ live: 1 });
  ok(lent.assign(BORROW, 'G1', 'g1-borrow'), 'borrows');
  const removed = lent.patch(BORROW, { private: { lane_borrow: null } });
  assert.equal(removed.error?.code, 'PATCH_REFUSED');
  assert.equal(lent.child(BORROW).private.lane_borrow.home, HOME, 'the record stands');
  ok(lent.patch(BORROW, { next_action: 'Controller: assign G2' }), 'other fields still patch');
});

// G2 round 1 on PR 2031 (L2): a borrower whose home finished or retired read "Lane went back to #424", a lane
// that went back to nothing. Red on 29d2b0d.
test('row 41: a borrower whose home finished or retired says so, and stays the first pick', () => {
  for (const [lifecycle, word] of [['DONE', 'finished'], ['RETIRED', 'retired']]) {
    const fx = fixture({ live: 1 });
    ok(fx.assign(BORROW, 'G1', 'g1-borrow'), 'borrows');
    ok(fx.run(['interrupt', '--issue', String(BORROW), '--reason', 'G1 returned']), 'gate ends');
    fx.store.mutate('child', HOME, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle, completed_at: new Date(fx.github.clock).toISOString() }) });
    assert.deepEqual(fx.band(BORROW), { status: state.NOW_PAUSED, reason: `Home task #${HOME} ${word}; first pick for a free lane`, chore: null }, lifecycle);
    const queue = fx.queue();
    assert.equal(queue.next, BORROW, lifecycle);
    assert.match(queue.rows[0].why, new RegExp(`^its borrowed lane's home #${HOME} ${word}, so it is the first pick for a free lane, `), lifecycle);
    ok(fx.assign(BORROW, 'G1', 'g1-borrow-2'), `${lifecycle}: the borrower takes the free lane`);
    assert.equal(fx.child(BORROW).private?.lane_borrow, undefined, `${lifecycle}: a home of its own now`);
  }
});

// G2 round 1 on PR 2031 (L3): the reopen write of a borrow had no test.
test('row 41: reopen into a gate under the cap records the borrow like assign', () => {
  const fx = fixture({ live: 1 });
  fx.store.mutate('child', BORROW, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', private: { ...doc.private, done_when: { ticked: 0, total: 2 } } }) });
  ok(fx.assign(BORROW, 'G0', 'g0-borrow'), 'G0 assigned');
  // Its G0 accepted and the task set back to planned with no open PR: it holds no lane, so a reopen is a start.
  fx.store.mutate('child', BORROW, { writer: controller, parentDoc: fx.parent(), change: doc => {
    const { lane_borrow: _drop, ...rest } = doc.private;
    return { ...doc, lifecycle: 'PLANNED', private: rest, gate: { ...doc.gate, state: 'RETIRED' } };
  } });
  assert.equal(fx.inUse(), 0);
  ok(fx.run(['reopen', '--issue', String(BORROW), '--reason', 'next slice', '--assignment', 'g1-borrow', '--role', 'G1']), 'reopen');
  assert.equal(fx.child(BORROW).private.lane_borrow?.home, HOME);
  assert.equal(fx.band(HOME).reason, `Blocked: task #${PREREQ}: the store change lands first; lane lent to #${BORROW}`);
});

// G2 round 1 on PR 2031 (M1): the draw-on-write painter reads only the written task's document, so a
// borrower's row drawn after a write on it read `Lane went back to #424` while #424 was still BLOCKED; a full
// pass drew it borrowed. Red on 29d2b0d: the painter drew the wrong row.
test('row 41: the row painter leaves a borrower\'s row to the pass, which draws it borrowed', () => {
  const fx = fixture({ live: 1 });
  for (const issue of [421, BORROW, OTHER, HOME, PREREQ]) fx.github.issues.get(issue).body = issue === 421 ? '## CURRENT\n' : `Task ${issue}.\n`;
  const pass = () => new state.Reconciler({ store: fx.store, reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: REPOSITORY }),
    mutator: new state.GitHubMutator({ transport: fx.github, repository: REPOSITORY }), binding: fx.binding, writer: controller, toolkitVersion: '3.9.0',
    now: () => new Date(fx.github.clock).toISOString(), pageWriter: 'refresh' }).run({ apply: true });
  const row = issue => fx.github.issues.get(421).body.split('\n').find(line => line.startsWith('|') && line.includes(`|#${issue}|`));
  pass();
  ok(fx.assign(BORROW, 'G1', 'g1-borrow'), 'borrows');
  ok(fx.run(['interrupt', '--issue', String(BORROW), '--reason', 'G1 returned']), 'gate ends');
  const painted = fx.patch(BORROW, { next_action: 'Controller: assign G2' });
  ok(painted, 'a write on the borrower');
  assert.equal(painted.result.paint?.parent?.outcome, 'SKIPPED', JSON.stringify(painted.result.paint));
  assert.equal(painted.result.paint.parent.marked, true, 'marked for the next pass');
  assert.doesNotMatch(row(BORROW), /Lane went back/);
  pass();
  assert.match(row(BORROW), new RegExp(`\\|WORKING · LANE HELD\\|[^|]*; lane borrowed from #${HOME}\\|`));
  assert.match(row(HOME), new RegExp(`\\|BLOCKED\\|[^|]*; lane lent to #${BORROW}\\|`));
});

// PR 2031 G2 L7: a borrower whose home was put on hold or set back to planned read "Lane went back to #424", though
// the home holds no lane in either state. Red on 716ddf9 (main).
test('row 41: a borrower whose home is put on hold or set back to planned says so, and stays the first pick', () => {
  for (const [lifecycle, words] of [['HOLD', 'put on hold'], ['PLANNED', 'set back to planned']]) {
    const fx = fixture({ live: 1 });
    ok(fx.assign(BORROW, 'G1', 'g1-borrow'), 'borrows');
    ok(fx.run(['interrupt', '--issue', String(BORROW), '--reason', 'G1 returned']), 'gate ends');
    fx.store.mutate('child', HOME, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle }) });
    assert.equal(fx.inUse(), 0, `${lifecycle}: neither task holds a lane`);
    assert.deepEqual(fx.band(BORROW), { status: state.NOW_PAUSED, reason: `Home task #${HOME} ${words}; first pick for a free lane`, chore: null }, lifecycle);
    const queue = fx.queue();
    assert.equal(queue.next, BORROW, lifecycle);
    assert.match(queue.rows[0].why, new RegExp(`^its borrowed lane's home #${HOME} ${words}, so it is the first pick for a free lane, `), lifecycle);
  }
});

// #1808 row 54 (PR 2046 G2 L2): a home with every DONE WHEN row ticked holds no lane even while its prerequisite
// still blocks it, yet its borrower read "Lane went back to #424" and show --queue agreed. Red on main 34a8e10.
test('row 54: a borrower whose blocked home has every row done says so, and stays the first pick', () => {
  const fx = fixture({ live: 1 });
  ok(fx.assign(BORROW, 'G1', 'g1-borrow'), 'borrows');
  ok(fx.run(['interrupt', '--issue', String(BORROW), '--reason', 'G1 returned']), 'gate ends');
  fx.store.mutate('child', HOME, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, private: { ...doc.private, done_when: { ticked: 3, total: 3 } } }) });
  assert.equal(fx.band(HOME).status, state.NOW_BLOCKED, 'the home is still blocked');
  assert.equal(fx.inUse(), 0, 'neither task holds a lane');
  assert.deepEqual(fx.band(BORROW), { status: state.NOW_PAUSED, reason: `Home task #${HOME} has every row done; first pick for a free lane`, chore: null });
  const queue = fx.queue();
  assert.equal(queue.next, BORROW);
  const why = queue.rows.find(row => row.issue === BORROW).why;
  assert.match(why, new RegExp(`^its borrowed lane's home #${HOME} has every row done, so it is the first pick for a free lane, `));
  assert.doesNotMatch(why, /went back/);
});

// The board as a full pass draws it, and the row painter's write after a controller command.
function drawn(fx) {
  for (const issue of [421, BORROW, OTHER, HOME, PREREQ]) fx.github.issues.get(issue).body = issue === 421 ? '## CURRENT\n' : `Task ${issue}.\n`;
  fx.pass = () => new state.Reconciler({ store: fx.store, reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: REPOSITORY }),
    mutator: new state.GitHubMutator({ transport: fx.github, repository: REPOSITORY }), binding: fx.binding, writer: controller, toolkitVersion: '3.9.0',
    now: () => new Date(fx.github.clock).toISOString(), pageWriter: 'refresh' }).run({ apply: true });
  fx.row = issue => fx.github.issues.get(421).body.split('\n').find(line => line.startsWith('|') && line.includes(`|#${issue}|`));
  fx.pass();
  return fx;
}

// PR 2031 G2 L6: the painter left every borrower's row to the pass, so a borrower whose G1 was at work kept its
// old QUEUED row until the next pass, though its row reads the same whatever its home does. Red on 716ddf9:
// the assign's paint was SKIPPED.
test('row 41: the row painter draws a borrower whose gate is at work on write', () => {
  const fx = drawn(fixture({ live: 1 }));
  const started = fx.assign(BORROW, 'G1', 'g1-borrow');
  ok(started, 'borrows');
  assert.equal(fx.child(BORROW).private.lane_borrow?.home, HOME);
  assert.equal(fx.band(BORROW).status, state.NOW_IN_PROGRESS);
  assert.equal(started.result.paint?.parent?.outcome, 'DONE', JSON.stringify(started.result.paint));
  assert.match(fx.row(BORROW), /\|WORKING · IN PROGRESS\|/);
  // A row the lanes do change is still left to the pass: the borrower between gates.
  const between = fx.run(['interrupt', '--issue', String(BORROW), '--reason', 'G1 returned']);
  ok(between, 'gate ends');
  assert.equal(between.result.paint?.parent?.outcome, 'SKIPPED', JSON.stringify(between.result.paint));
  assert.equal(between.result.paint.parent.marked, true);
});

// PR 2031 G2 L5: with only the home's document, the painter read a `pr #88` the home's page lists as its own PR,
// though #431 tracks it, so it drew the lent home `WORKING · LANE HELD | Own PR: ...`, unmarked. Red on 716ddf9.
test('row 41: the row painter leaves a home blocked on a listed PR another task may track to the pass', () => {
  const fx = drawn(fixture({ live: 'uncapped' }));
  const pr = { number: 88, state: 'OPEN', head: 'b'.repeat(40), checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null } };
  fx.store.mutate('child', OTHER, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, pr }) });
  fx.store.mutate('child', HOME, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, blockers: ['pr #88: lands first'], prs: [{ number: 88, state: 'OPEN', merge_sha: null }] }) });
  fx.store.mutate('child', BORROW, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE',
    private: { ...doc.private, done_when: { ticked: 0, total: 2 }, lane_borrow: { home: HOME, at: '2026-12-11T00:00:00.000Z' } } }) });
  assert.deepEqual(fx.band(HOME), { status: state.NOW_BLOCKED, reason: `Blocked: pr #88: lands first; lane lent to #${BORROW}` }, 'the board reads #88 as #431\'s');
  const painted = fx.patch(HOME, { next_action: 'Controller: wait for #431' });
  ok(painted, 'a write on the home');
  assert.equal(painted.result.paint?.parent?.outcome, 'SKIPPED', JSON.stringify(painted.result.paint));
  assert.equal(painted.result.paint.parent.marked, true, 'marked for the next pass');
  assert.doesNotMatch(fx.row(HOME), /Own PR/);
});

// Row 42 (INT-TK421-1708): the programme graph shows each task's place in the pick order, the order
// `show --queue` prints, lane-held and borrowed tasks included, so the owner sees why a task is next. Red on
// 716ddf9 (main): the graph had no Queue # column.
test('red-first (row 42): the programme graph\'s Queue # column matches show --queue', () => {
  const fx = fixture({ live: 1 });
  ok(fx.assign(BORROW, 'G1', 'g1-borrow'), 'borrows the lent lane');
  ok(fx.run(['interrupt', '--issue', String(BORROW), '--reason', 'G1 returned']), 'gate ends');
  ok(fx.patch(HOME, { blockers: [] }), 'the home unblocks');
  fx.store.mutate('child', PREREQ, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'DONE', completed_at: new Date(fx.github.clock).toISOString() }) });
  const queue = fx.queue();
  assert.deepEqual(queue.rows.map(row => row.issue), [HOME, BORROW, OTHER], 'the home, its borrower, then the queue');
  const { docs, facts } = fx.board();
  const body = state.renderParentBlockBody(fx.parent(), docs, new Map(), new Map(), facts);
  assert.ok(body.includes('| Task | Child # | Status | Waiting on | Last Updated (SGT) | Queue # |'), body);
  const cells = n => cellsOf(body.split('\n').find(line => line.includes(`|#${n}|`)));
  for (const row of queue.rows) assert.equal(cells(row.issue)[5], String(row.place), `#${row.issue}`);
  assert.equal(cells(PREREQ)[5], '-', 'a finished task has no place');
  assert.equal(cells(HOME)[2], state.NOW_LANE_HELD, 'Status stays the third cell');
  // Row 56 (INT-TK421-1715): a task at work ranks first, and the pick skips it.
  ok(fx.assign(HOME, 'G1', 'g1-home'), 'the home starts');
  const again = fx.board();
  const drawn = state.renderParentBlockBody(fx.parent(), again.docs, new Map(), new Map(), again.facts);
  const after = fx.queue();
  assert.deepEqual(after.rows.map(row => [row.issue, row.place]), [[HOME, 1], [BORROW, 2], [OTHER, 3]]);
  assert.equal(after.rows[0].band, state.NOW_IN_PROGRESS);
  assert.match(after.rows[0].why, /^at work now, skipped by the pick, /);
  assert.equal(after.next, BORROW, 'the pick skips the task at work');
  fx.output = '';
  cli.main(['show', '--queue'], fx.deps());
  assert.match(fx.output, new RegExp(`\\n1\\. #${HOME} · working · [a-z]+ · at work now, skipped by the pick, `), fx.output);
  for (const row of after.rows) assert.equal(cellsOf(drawn.split('\n').find(line => line.includes(`|#${row.issue}|`)))[5], String(row.place), `#${row.issue}`);
});

// Row 42: the row painter reads one task, so it keeps the Queue # cells as drawn; the next pass redraws them.
test('row 42: the row painter keeps Queue # as drawn and the next pass redraws it', () => {
  const fx = drawn(fixture({ live: 'uncapped' }));
  const place = issue => cellsOf(fx.row(issue))[5];
  const before = { BORROW: place(BORROW), OTHER: place(OTHER) };
  assert.equal(before.BORROW, '1', fx.row(BORROW));
  const started = fx.assign(BORROW, 'G1', 'g1-borrow');
  ok(started, 'starts');
  assert.equal(started.result.paint?.parent?.outcome, 'DONE', JSON.stringify(started.result.paint));
  assert.match(fx.row(BORROW), /\|WORKING · IN PROGRESS\|/);
  assert.equal(place(BORROW), before.BORROW, 'the painter leaves the place as drawn');
  // Row 56: the pass ranks the task at work first; the others keep their places.
  fx.pass();
  assert.equal(place(BORROW), '1');
  assert.equal(place(OTHER), before.OTHER);
});

// #1808 row 55 (PR 2046 G2 L3): the painter kept the drawn Queue # on a row it moved to a band that has no place,
// so the row showed a place it does not hold until the next pass. Red on main 34a8e10: the sign-off row kept its place.
test('row 55: the row painter draws no Queue # for a row it moves to a band with no place', () => {
  const fx = fixture({ live: 'uncapped' });
  fx.store.mutate('child', OTHER, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', private: { ...doc.private, done_when: { ticked: 1, total: 2 } } }) });
  drawn(fx);
  const place = issue => cellsOf(fx.row(issue))[5];
  assert.match(fx.row(OTHER), /\|WORKING · LANE HELD\|/);
  assert.match(place(OTHER), /^[1-9]$/, fx.row(OTHER));
  fx.store.mutate('child', OTHER, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, private: { ...doc.private, done_when: { ticked: 2, total: 2 } } }) });
  const painted = fx.patch(OTHER, { next_action: 'Controller: close it' });
  ok(painted, 'a write on the task');
  assert.equal(painted.result.paint?.parent?.outcome, 'DONE', JSON.stringify(painted.result.paint));
  assert.match(fx.row(OTHER), /\|WORKING · AWAITING SIGN-OFF\|/);
  assert.equal(place(OTHER), '-', 'a sign-off row has no place');
});

// #1808 row 56: the row painter moves a row that changes band into its new band in work order, as the pass orders
// it, not to the top of the band. Red on main 34a8e10: #425 went above #430 and #431.
test('row 56: the row painter puts a row that changes band where the queue order puts it', () => {
  const fx = fixture({ live: 'uncapped' });
  for (const issue of [BORROW, OTHER]) {
    fx.store.mutate('child', issue, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', private: { ...doc.private, done_when: { ticked: 1, total: 3 } } }) });
  }
  drawn(fx);
  const order = () => fx.github.issues.get(421).body.split('\n').filter(line => /^\|[^|\n]*\|#\d+\|/.test(line)).map(line => cellsOf(line).slice(1, 3).join(' '));
  ok(fx.assign(PREREQ, 'G1', 'g1-prereq'), 'starts');
  const ended = fx.run(['interrupt', '--issue', String(PREREQ), '--reason', 'G1 returned']);
  ok(ended, 'gate ends');
  assert.equal(ended.result.paint?.parent?.outcome, 'DONE', JSON.stringify(ended.result.paint));
  const painted = order();
  assert.deepEqual(painted.filter(line => line.endsWith(state.NOW_LANE_HELD)), [`#${BORROW} ${state.NOW_LANE_HELD}`, `#${OTHER} ${state.NOW_LANE_HELD}`, `#${PREREQ} ${state.NOW_LANE_HELD}`]);
  fx.pass();
  assert.deepEqual(order(), painted, 'the pass draws the same order');
});
