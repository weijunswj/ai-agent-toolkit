'use strict';

// The open-PR cap and land before launch at `programme.cjs assign` and `reopen` (INT-TK421-1643, scope
// INT-TK421-1644, INT-TK1467-1): a new G1 build is refused while a ready PR of its own task waits to land
// (LAND_FIRST; a ready PR of another task holds nothing) or while open task work is at the cap of 9
// (OPEN_PR_CAP), always on where governance is on, with no setting and no override. G0, G2, fix rounds on the task's open PR (`--for-pr <n>`) and a successor of a live G1 always
// start. Red on the parent: assign had no cap, no land-first hold and no --for-pr (an unknown option),
// so every row below that must refuse assigned the build. Rows follow the G0 plan's closure matrix M1
// (evidence/g0-1030-cap/PLAN.md); the plan's `off` rows are replaced by the owner's pick 4 (no off
// switch): a programme file cannot set the cap at all.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { cycleText } = require('../../skills/github-program-reconciler/scripts/programme-lane-cycles.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const number = require('../../skills/github-program-reconciler/scripts/programme-number.cjs');
const { OPEN_PR_CAP } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const { fixture: trainFixture } = require('./support/merge-train-fixture.cjs');
const { laneSettingsHome } = require('./support/lane-settings.cjs');
// The route stamps' model, read from the stack registry's owner-claude stack rather than copied here.
const REGISTRY = require('../contracts/controller-kernel/stack-registry-v3.json');
const MODEL = (function find(node) {
  if (!node || typeof node !== 'object') return null;
  return node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(REGISTRY)).routes.BUILDER.model;

const REPOSITORY = 'acme/app';
const TASK = 424;
const OTHER = 425;
const LANDED = 423;
const BUILDS = [430, 431, 432];
const HEAD = 'c'.repeat(40);
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const sha = number => String(number).padStart(4, '0').repeat(10);
const GREEN = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: '2026-10-23T00:00:00Z', databaseId: 1,
  checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: false }];
// A start of a later task in a test that is not about the queue order: the owner ordered it ahead.
const skipQueue = { extra: ['--queue-skip', 'INT-TEST-8'] };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-cap-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// Tasks #423 (landed), #424 (the one assigned), #425 and #430-#432 (builds) under parent #421. `uatOwed`:
// #423 landed with an owed agent UAT not started; `lanePrefix`: #424 is delegated to that lane controller.
function fixture({ uatOwed = false, lanePrefix = null, minToolkit = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').NEW_READERS_SINCE } = {}) {
  const github = new FakeGitHub({ repository: REPOSITORY, store: 'acme/state-store' });
  const catalogue = [LANDED, TASK, OTHER, ...BUILDS].map((issue, i) => ({ issue, class: 'COMMITTED', parent: 421, order: i + 1, ...(lanePrefix && issue === TASK ? { owner_prefix: lanePrefix } : {}) }));
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository: REPOSITORY, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${REPOSITORY}/` }, required_checks: ['validate'],
    min_toolkit: minToolkit,
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const outcome of catalogue) github.addIssue(outcome.issue, { parent: 421 });
  github.addPr(22, { head: HEAD, merged: true, state: 'MERGED', body: `Refs #${LANDED}` });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0', readers: true });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository: REPOSITORY, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  for (const outcome of catalogue) {
    const doc = state.newChild({ repository: REPOSITORY, outcome });
    // Landed: every row done, so it waits for its sign-off and is no lane work ahead of the others in the queue.
    if (outcome.issue === LANDED) Object.assign(doc, { lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 22 }, private: { ...doc.private, done_when: { ticked: 1, total: 1 } }, uat: uatOwed ? { state: 'PENDING', at_head: HEAD } : { state: 'NOT_REQUIRED', at_head: null } });
    store.write('child', outcome.issue, doc, { sha: null, previous: null });
  }
  const fx = { github, store, binding, output: '', attentionDir: tmp(), failOpenList: false };
  // The CLI's transport: the fake GitHub, with the open pull request list failing when asked to.
  const transport = Object.create(github);
  transport.request = (method, endpoint, body) => ((fx.failOpenList && /\/pulls\?state=open/.test(endpoint)) || (fx.failUser && endpoint === 'user') ? { status: 502, json: null } : github.request(method, endpoint, body));
  fx.parent = () => store.read('parent', 421).doc;
  fx.child = n => store.read('child', n).doc;
  // The programme CLI's deps; the merge train's load takes the same ones (programmeDeps).
  fx.deps = () => ({ transport, binding, originUrl: 'https://github.com/acme/app.git', settingsHome: fx.lanesHome, repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir: fx.attentionDir, userStateDir: fx.userState, environment: {}, localAppData: tmp(), now: () => new Date(github.clock).toISOString(), orderClock: () => github.clock, stdout: { write: text => { fx.output += text; } }, stderr: { write: () => {} } });
  // `toolkit-merge-train.cjs load --json` on the same GitHub and store.
  fx.load = () => train.run(['load', '--json'], tmp(), { programmeDeps: fx.deps() });
  fx.run = (argv, { as = ['--session', controller.session, '--controller'] } = {}) => {
    fx.output = '';
    const deps = fx.deps();
    try {
      cli.main([...argv, ...as, '--json'], deps);
      return { result: JSON.parse(fx.output.split(/\n(?=\{)/).at(-1)), error: null };
    } catch (error) { return { result: null, error }; }
  };
  fx.assign = (role, id, { issue = TASK, extra = [] } = {}) => fx.run(['assign', '--issue', String(issue), '--role', role, '--assignment', id, ...extra]);
  // Open task PRs #101 on, green with no review (not ready), each claiming a task outside the catalogue.
  fx.openPrs = (count, from = 101) => { for (let n = from; n < from + count; n += 1) github.addPr(n, { head: sha(n), contexts: GREEN, branch: `task/${n}`, body: `Refs #${n + 800}` }); };
  // A ready PR: a writer's G2 PASS at its head and its required check green.
  fx.ready = (number, body = `Refs #${number + 800}`) => {
    github.addPr(number, { head: sha(number), contexts: GREEN, branch: `task/${number}`, body });
    github.addComment(number, { body: `Toolkit-G2: PASS ${sha(number)} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association: 'OWNER' });
  };
  fx.setGate = (issue, gate, extra = {}) => store.mutate('child', issue, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', ...extra, gate: { ...doc.gate, ...gate } }) });
  // This computer's lane cap (toolkit-controller-settings.cjs): a count from 1 to 9. The PR-cap tests
  // run with 9 lanes, Toolkit's default; the lane-cap tests set theirs.
  const lanesDir = tmp();
  fx.lanes = live => { fx.lanesHome = laneSettingsHome({ repository: REPOSITORY, directory: lanesDir, live, repositoryId: 'build-cap-lanes' }); };
  fx.lanes(9);
  fx.refuses = (run, code, what) => {
    assert.equal(run.error?.code, code, `${what}: ${run.error?.message || 'assigned'}`);
  };
  return fx;
}

const snapshotOf = fx => JSON.stringify(fx.child(TASK));

// #1467 (owner, 11 Dec 2026: free build slots are owed work): the turn-end check reads the builds and the
// picks from this computer's attention cache. `attention` writes the builds as assign counts them
// (programme-state.cjs buildTasks), and each accepted assign or interrupt patches that task at once, so a
// task started this turn takes its slot and is not named again. Red on the parent: the cache held no builds.
test('free slots: attention caches the builds assign counts; assign and interrupt patch the task at once', () => {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const fx = fixture();
  fx.setGate(BUILDS[0], { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-b0', role: 'G1' } });
  assert.equal(fx.run(['attention'], { as: [] }).error, null);
  const lanes = () => cache.readCache(REPOSITORY, { attentionDir: fx.attentionDir }).lanes;
  const old = { issue: BUILDS[0], pr: null, since: null, fix: null };
  assert.deepEqual(lanes().builds, [old]);
  assert.equal(lanes().picks.some(entry => entry.issue === TASK), true, 'the task is a pick before its start');
  const assigned = fx.assign('G1', 'g1-a1');
  assert.equal(assigned.error, null, assigned.error?.message);
  assert.deepEqual(lanes().builds, [{ issue: TASK, pr: null, since: fx.child(TASK).private.gate_sessions[0].at, fix: null }, old]);
  assert.equal(lanes().picks.some(entry => entry.issue === TASK), false, 'a task started this turn is no pick');
  assert.equal(fx.run(['interrupt', '--issue', String(TASK), '--reason', 'next gate']).error, null);
  assert.deepEqual(lanes().builds, [old], 'an interrupted build frees its slot');
});

test('M1 rows 1, 2: G0 and G2 start over the cap and beside a ready PR, and read nothing', () => {
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP + 1);
  fx.ready(300);
  const reads = fx.github.calls.length;
  for (const [role, id] of [['G0', 'g0-a1']]) assert.equal(fx.assign(role, id).error, null, role);
  fx.run(['interrupt', '--issue', String(TASK), '--reason', 'next gate']);
  assert.equal(fx.assign('G2', 'g2-a1').error, null, 'G2');
  assert.equal(fx.github.calls.slice(reads).some(call => /pulls\?state=open/.test(JSON.stringify(call))), false, 'no open-list read for G0 or G2');
});

test('M1 row 3: a G1 build under the cap with nothing ready is assigned', () => {
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP - 1);
  const run = fx.assign('G1', 'g1-a1');
  assert.equal(run.error, null, run.error?.message);
  assert.equal(fx.child(TASK).gate.state, 'ASSIGNED');
});

test('M1 rows 4, 5: at or over the cap a new G1 build is refused, naming the count and what counts, and nothing is written', () => {
  for (const count of [OPEN_PR_CAP, OPEN_PR_CAP + 3]) {
    const fx = fixture();
    fx.openPrs(count);
    const before = snapshotOf(fx);
    const run = fx.assign('G1', 'g1-a1');
    fx.refuses(run, 'OPEN_PR_CAP', `${count} open`);
    assert.match(run.error.message, new RegExp(`open task work is ${count} of ${OPEN_PR_CAP} \\(PRs #101, `));
    assert.match(run.error.message, /--for-pr <n>; a G2 reviews work its PR already counts, and G0 is outside this cap, though every start still needs a free lane\. Nothing was written\./);
    assert.equal(snapshotOf(fx), before, 'nothing written');
  }
});

test('M2 row 13 through assign: builds with no PR yet count toward the cap; one whose PR is open counts once', () => {
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP - 3);
  for (const issue of BUILDS) fx.setGate(issue, { role: 'G1', state: 'ACTIVE', assignment: { id: `g1-${issue}`, role: 'G1' } });
  const run = fx.assign('G1', 'g1-a1');
  fx.refuses(run, 'OPEN_PR_CAP', 'six PRs and three builds');
  assert.match(run.error.message, /builds with no PR yet on #430, #431, #432/);
  assert.match(run.error.message, /A counted build that is no longer running is cleared with `node "[^"]*programme\.cjs" interrupt --issue <n> --reason <why>`\./);
  // #430's build opens its PR: the PR counts and the build no more, so the work is still 9.
  fx.github.addPr(140, { head: sha(140), contexts: GREEN, branch: 'task/430', body: 'Refs #430' });
  const again = fx.assign('G1', 'g1-a2');
  assert.match(again.error?.message || '', /open task work is 9 of 9 \(PRs #101, #102, #103, #104, #105, #106, #140; builds with no PR yet on #431, #432\)/);
  // A G0 or G2 gate on a task is no build.
  fx.setGate(431, { role: 'G2', state: 'ASSIGNED', assignment: { id: 'g2-431', role: 'G2' } });
  assert.equal(fx.assign('G1', 'g1-a3').error, null, 'eight: assigned');
});

// INT-TK421-1759 (owner, 17 Dec 2026), and INT-TK421-1837: a build at work counts whatever blocks its task. A pull request whose task another open task blocks held a slot for three days
// while its task waited. Red on the parent: both refusals below count 9 and name nothing left out.
const WAITS_FOR_OTHER = { blockers: [`task #${OTHER}: the contract lands first`] };
test('the idle pull request of a task another open task blocks holds no slot and is named; a build at work on one counts', () => {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP - 2);
  fx.github.addPr(140, { head: sha(140), contexts: GREEN, branch: 'task/430', body: 'Refs #430' });
  fx.setGate(431, { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-431', role: 'G1' } });
  fx.refuses(fx.assign('G1', 'g1-a1'), 'OPEN_PR_CAP', 'seven PRs, #430\'s PR and #431\'s build');
  fx.setGate(430, {}, WAITS_FOR_OTHER);
  fx.setGate(431, {}, WAITS_FOR_OTHER);
  const load = fx.load();
  assert.deepEqual([load.count, load.waits], [8, [{ pr: 140, issue: 430, on: [OTHER] }]]);
  assert.match(load.line, /8 of 9 .*; not counted while another task blocks it: PR #140 on #430, which waits for #425\); new builds may start/);
  assert.equal(fx.run(['attention'], { as: [] }).error, null);
  const blocked = () => cache.readCache(REPOSITORY, { attentionDir: fx.attentionDir }).lanes.blocked;
  assert.deepEqual(blocked(), [{ issue: 430, pr: null, on: [OTHER] }]);
  assert.equal(fx.assign('G1', 'g1-a2').error, null, 'the freed slot takes a new build');
  // Unblocked, both count again: over the limit nothing running stops, and only a new build waits.
  fx.setGate(430, {}, { blockers: [] });
  fx.setGate(431, {}, { blockers: [] });
  assert.equal(fx.load().count, 10);
  fx.refuses(fx.assign('G1', 'g1-b1', { issue: OTHER, ...skipQueue }), 'OPEN_PR_CAP', 'ten of nine');
  assert.equal(fx.child(431).gate.state, 'ACTIVE');
});

// Any other wait still counts, and so does a pull request a task at work shares. Each case is one way a slot could be
// freed by mistake.
test('a slot is kept through every other wait, once the blocker is finished, and for a shared pull request', () => {
  const held = (blockers, { body = 'Refs #430', done = false } = {}) => {
    const fx = fixture();
    fx.github.addPr(140, { head: sha(140), contexts: GREEN, branch: 'task/430', body });
    fx.setGate(430, {}, { blockers });
    if (done) fx.setGate(OTHER, {}, { lifecycle: 'DONE' });
    return fx.load().count;
  };
  const other = WAITS_FOR_OTHER.blockers;
  assert.equal(held(other), 0, 'another open task');
  assert.equal(held(['pr #101: that pull request lands first']), 1, 'a pull request');
  assert.equal(held(['toolkit 9.9.9: the release']), 1, 'a release');
  assert.equal(held(['owner #430 after 2026-12-10: the owner decides']), 1, 'the owner');
  assert.equal(held(['task #425: waits for a free build slot']), 1, 'a slot');
  assert.equal(held(['task #430: its own next step']), 1, 'itself');
  assert.equal(held(['waits for its review']), 1, 'free text');
  assert.equal(held(other, { done: true }), 1, 'a finished task blocks nothing');
  assert.equal(held(other, { body: 'Refs #430, #431' }), 1, 'another task shares the pull request');
  const tracks = fixture();
  tracks.github.addPr(140, { head: sha(140), contexts: GREEN, branch: 'task/430', body: 'Refs #430' });
  tracks.setGate(430, {}, { blockers: other });
  tracks.setGate(431, { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-431', role: 'G1' } }, { pr: { ...tracks.child(431).pr, number: 140, state: 'OPEN' } });
  assert.equal(tracks.load().count, 1, 'a build at work tracks the pull request, though its body names only the blocked task');
  // Its blockers met, the UNBLOCKED finding open or disposed: it counts again before anyone removes them.
  const docs = new Map([[430, { lifecycle: 'ACTIVE', issue: 430, blockers: other, pr: { number: 140 } }]]);
  const left = attention => state.blockedTasks({ parent_issue: 421, outcomes: [{ issue: 430 }, { issue: OTHER }], attention }, docs);
  assert.deepEqual(left([]), [{ issue: 430, pr: 140, on: [OTHER] }]);
  for (const [finding, count] of [['new', 0], ['disposed', 0], ['resolved', 1]]) assert.equal(left([{ code: 'UNBLOCKED', issue: 430, state: finding, changed_at: '2026-12-01T00:00:00Z' }]).length, count, finding);
});

// PR 2177 G2 M1: the turn-end count reads the cache, which each write on a task patches. Red on 7308961: a write on the blocked
// task read its finished blocker as open, so the turn end offered a slot that assign then refused.
test('after the blocker finishes, a write on the task it blocked leaves the turn-end count as assign counts', () => {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const fx = fixture();
  const blocked = () => cache.readCache(REPOSITORY, { attentionDir: fx.attentionDir }).lanes.blocked;
  const patch = path.join(tmp(), 'patch.json');
  const update = change => { fs.writeFileSync(patch, JSON.stringify(change)); assert.equal(fx.run(['update', '--issue', '430', '--patch', patch]).error, null); };
  fx.openPrs(OPEN_PR_CAP - 1);
  fx.github.addPr(140, { head: sha(140), contexts: GREEN, branch: 'task/430', body: 'Refs #430' });
  fx.setGate(430, {}, WAITS_FOR_OTHER);
  assert.equal(fx.run(['attention'], { as: [] }).error, null);
  update({ next_action: 'Controller: wait for the contract' });
  assert.deepEqual([blocked(), fx.load().count], [[{ issue: 430, pr: null, on: [OTHER] }], 8], 'an open blocker keeps the task out of both counts');
  fx.setGate(OTHER, {}, { lifecycle: 'DONE' });
  assert.equal(fx.run(['attention'], { as: [] }).error, null);
  update({ next_action: 'Controller: carry on' });
  assert.deepEqual([blocked(), fx.load().count], [[], 9]);
  fx.refuses(fx.assign('G1', 'g1-x', skipQueue), 'OPEN_PR_CAP', 'nine of nine');
});

// A running build counts until its own pull request opens, whatever else its task has open. Red on the parent:
// on 17 Dec 2026 two builds with no pull request were left out of the count, since an older pull request naming
// the same task stood in for each, so a taken slot read as free and one build too many could start.
test('a running build with no pull request of its own counts once, though its task has older ones open', () => {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP - 3);
  const day = days => new Date(fx.github.clock + days * 24 * 3600 * 1000).toISOString();
  const open = (number, body, createdAt) => fx.github.addPr(number, { head: sha(number), contexts: GREEN, branch: `task/${number}`, body, createdAt });
  open(150, `Refs #${TASK}`, day(-2));
  assert.equal(fx.assign('G1', 'g1-table').error, null, 'seven open: one more build starts');
  const line = () => fx.load().line;
  assert.match(line(), /^Open task work: 8 of 9 \(7 PRs [^;]*#150, 1 build with no PR yet on #424\)/, 'the older #150 is not this build\'s');
  // The turn-end check counts from the cache the same way.
  assert.equal(fx.run(['attention'], { as: [] }).error, null);
  const kept = cache.readCache(REPOSITORY, { attentionDir: fx.attentionDir }).lanes.builds;
  assert.deepEqual(kept, [{ issue: TASK, pr: null, since: fx.child(TASK).private.gate_sessions[0].at, fix: null }]);
  // Another build is the ninth, and a tenth is held.
  assert.equal(fx.assign('G1', 'g1-lookup', { issue: OTHER, ...skipQueue }).error, null);
  fx.refuses(fx.assign('G1', 'g1-c', { issue: BUILDS[0], ...skipQueue }), 'OPEN_PR_CAP', 'seven PRs and two builds');
  // A successor of a lost session goes on with its work: its pull request, opened before the successor, stands in.
  open(151, `Refs #${TASK}`, day(1));
  assert.match(line(), /^Open task work: 9 of 9 \(8 PRs [^;]*#150, #151, 1 build with no PR yet on #425\)/);
  fx.github.clock += 2 * 24 * 3600 * 1000;
  assert.equal(fx.assign('G1', 'g1-table-2', { extra: ['--supersede', '--reason', 'session lost'] }).error, null);
  assert.match(line(), /^Open task work: 9 of 9 \(8 PRs [^;]*#150, #151, 1 build with no PR yet on #425\)/);
});

test('a fix round counts as the open pull request --for-pr names, and so does its successor; the next build does not', () => {
  const fx = fixture();
  const ago = new Date(fx.github.clock - 48 * 3600 * 1000).toISOString();
  for (const number of [150, 152]) fx.github.addPr(number, { head: sha(number), contexts: GREEN, branch: `task/${number}`, body: `Refs #${TASK}`, createdAt: ago });
  const counted = () => fx.load().line.replace(/\).*/, ')');
  const fixRound = () => fx.child(TASK).private.fix_round;
  assert.equal(fx.assign('G1', 'g1-fix', { extra: ['--for-pr', '150'] }).error, null);
  assert.deepEqual(fixRound(), { assignment: 'g1-fix', pr: 150 });
  assert.equal(counted(), 'Open task work: 2 of 9 (2 PRs #150, #152, 0 builds with no PR yet)');
  assert.equal(fx.assign('G1', 'g1-fix-2', { extra: ['--supersede', '--reason', 'session lost'] }).error, null);
  assert.deepEqual(fixRound(), { assignment: 'g1-fix-2', pr: 150 });
  assert.equal(counted(), 'Open task work: 2 of 9 (2 PRs #150, #152, 0 builds with no PR yet)');
  // Only assign and reopen write it.
  const patch = path.join(tmp(), 'patch.json');
  fs.writeFileSync(patch, JSON.stringify({ private: { fix_round: { assignment: 'g1-fix-2', pr: 152 } } }));
  fx.refuses(fx.run(['update', '--issue', String(TASK), '--patch', patch]), 'PATCH_REFUSED', 'a hand-made fix round');
  // The next build is none: it has no pull request of its own.
  assert.equal(fx.run(['interrupt', '--issue', String(TASK), '--reason', 'next build']).error, null);
  assert.equal(fx.assign('G1', 'g1-next').error, null);
  assert.equal(fixRound(), undefined);
  assert.equal(counted(), 'Open task work: 3 of 9 (2 PRs #150, #152, 1 build with no PR yet on #424)');
});

// #1934 S1 (one controller per GitHub account): a teammate's open and ready PRs leave our count and our
// builds alone, and a teammate's ready PR that names our task (`Refs #424`, its own PASS) holds nothing;
// the load line names them read-only. With our login unread, every open task PR counts and the refusal
// says why. Red on the parent: the teammate's three PRs counted, and their ready PR held #424's build.
test('#1934: a teammate\'s open and ready PRs neither count nor hold our build; an unread login counts every one', () => {
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP - 2);
  for (const number of [201, 202]) fx.github.addPr(number, { head: sha(number), contexts: GREEN, branch: `mate/${number}`, author: 'teammate-2', body: `Refs #${number + 800}` });
  fx.github.addPr(203, { head: sha(203), contexts: GREEN, branch: 'mate/203', author: 'teammate-2', body: `Refs #${TASK}` });
  fx.github.addComment(203, { body: `Toolkit-G2: PASS ${sha(203)} tier=NORMAL\nRoute: host-verified ${MODEL}/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, login: 'teammate-2', association: 'COLLABORATOR' });
  const load = fx.load();
  assert.match(load.line, /^Open task work: 7 of 9 \(7 PRs #101, #102, #103, #104, #105, #106, #107, 0 builds with no PR yet\); new builds may start; other accounts' open PRs #201, #202, #203 are left alone and not counted$/);
  const before = snapshotOf(fx);
  fx.failUser = fx.github.viewerUnread = true;
  const blind = fx.assign('G1', 'g1-a0');
  fx.refuses(blind, 'OPEN_PR_CAP', 'every PR counts while the login is unread');
  assert.match(blind.error.message, /open task work is 10 of 9 .*your GitHub login could not be read/);
  assert.equal(snapshotOf(fx), before, 'nothing written');
  fx.failUser = fx.github.viewerUnread = false;
  const run = fx.assign('G1', 'g1-a1');
  assert.equal(run.error, null, run.error?.message);
});

// INT-TK1467-1 (1A, owner 11 Dec 2026): a ready PR holds only its own task's next build. Red on 3d869fd: the
// build on #425 was refused with LAND_FIRST while #424's PR waited to land.
test('M1 row 6 (1A): under the cap, a ready PR holds only its own task\'s new G1 build, naming it and its find step', () => {
  const fx = fixture();
  fx.ready(300, `Refs #${TASK}`);
  const before = snapshotOf(fx);
  const run = fx.assign('G1', 'g1-a1');
  fx.refuses(run, 'LAND_FIRST', 'its own ready PR');
  assert.match(run.error.message, /a ready PR holds its own task's next build, and #424's #300 waits to land: #300 at 0300030 \(`node "[^"`]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr 300 --out <file>`\)\. Builds on other tasks may start beside it\./);
  // The installed copy by its absolute path, never the checkout's repo/scripts path (it runs only inside the Toolkit repository).
  assert.doesNotMatch(run.error.message, /node repo\/scripts\//);
  assert.match(run.error.message, /Open task work is 1 of 9 \(PRs #300\)\./);
  assert.equal(snapshotOf(fx), before, 'nothing written');
  // The task's records track its ready PR and the review that passed it: landing it is the controller's step, so the
  // task is no plan or build ahead of #425 in the queue.
  fx.setGate(TASK, { role: 'G2', state: 'RETIRED', assignment: { id: 'g2-task', role: 'G2' } }, { pr: { ...fx.child(TASK).pr, number: 300, state: 'OPEN', head: sha(300) }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha(300), verdict: 'PASSED' }] } });
  const other = fx.assign('G1', 'g1-b1', { issue: OTHER, ...skipQueue });
  assert.equal(other.error, null, `another task builds beside it: ${other.error?.message}`);
  // A ready PR the task tracks holds it too, with no reference line in its body.
  fx.ready(301, 'No reference line.');
  fx.setGate(BUILDS[0], { role: 'G2', state: 'RETIRED', assignment: { id: 'g2-old', role: 'G2' } }, { pr: { ...fx.child(BUILDS[0]).pr, number: 301, state: 'OPEN', head: sha(301) }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: sha(301), verdict: 'PASSED' }] } });
  fx.refuses(fx.assign('G1', 'g1-c1', { issue: BUILDS[0], ...skipQueue }), 'LAND_FIRST', 'a tracked ready PR');
  assert.equal(fx.assign('G1', 'g1-d1', { issue: BUILDS[1], ...skipQueue }).error, null, 'a third task builds beside both');
});

test('a ready PR an open train ejected still holds its own task\'s next build', () => {
  const fx = fixture();
  fx.ready(300, `Refs #${TASK}`);
  fx.github.addPr(50, { head: sha(50), contexts: GREEN, branch: 'toolkit-train/one', body: `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n| #22 | \`${HEAD}\` | NORMAL | patch | x |\n` });
  fx.github.addComment(50, { body: `Ejected: #300 at ${sha(300).slice(0, 12)} (red CI); this train takes no more joiners.`, association: 'OWNER' });
  fx.ready(400, `Refs #${OTHER}`);
  const before = snapshotOf(fx);
  const run = fx.assign('G1', 'g1-a1');
  fx.refuses(run, 'LAND_FIRST', 'its own ejected PR');
  assert.equal(snapshotOf(fx), before, 'nothing written');
  // Each line says why it waits and the way out, never the find step that would skip it.
  const why = `train #50 ejected it at its head ${sha(300).slice(0, 12)} (red CI): it boards no train until it has a new commit, or that train lands or closes`;
  assert.ok(run.error.message.includes(`waits to land: #300 at ${sha(300).slice(0, 7)} (${why}). `), run.error.message);
  assert.doesNotMatch(run.error.message, /--pr 300/);
  const load = fx.load();
  assert.ok(load.line.includes(`; 1 ready PR #400 (task #${OTHER}) waits to land first, holding only its own task's next build; 1 ejected PR #300 (task #${TASK}; ${why}) waits for that, holding only its own task's next build`), load.line);
  assert.equal(load.steps[1], `#300 at ${sha(300).slice(0, 7)} waits: ${why}`);
  assert.match(load.steps[0], /^#400 at [0-9a-f]{7} is ready to land: .* find --pr 400 /);
  assert.deepEqual(load.held, [TASK, OTHER].sort((a, b) => a - b));
  assert.equal(fx.assign('G1', 'g1-fix', { extra: ['--for-pr', '300'] }).error, null, 'its fix round starts');
});

test('M1 row 7: a ready PR held on purpose at its head (its landing finding disposed) holds no build', () => {
  const fx = fixture();
  fx.ready(300, `Refs #${TASK}\nRefs #${OTHER}`);
  fx.refuses(fx.assign('G1', 'g1-a0'), 'LAND_FIRST', 'its own ready PR, before the hold');
  new state.Reconciler({ store: fx.store, reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: REPOSITORY }), mutator: new state.GitHubMutator({ transport: fx.github, repository: REPOSITORY }),
    binding: fx.binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(fx.github.clock).toISOString() }).run({ apply: true });
  const finding = fx.parent().attention.find(entry => entry.code === 'LAND_DUE' && entry.issue === 300);
  assert.ok(finding, JSON.stringify(fx.parent().attention));
  assert.equal(fx.run(['dispose', '--finding', finding.id, '--reason', 'Owner: hold PR 300 until the release']).error, null);
  const run = fx.assign('G1', 'g1-a1');
  assert.equal(run.error, null, run.error?.message);
  // A new head on it is ready again, and holds builds again.
  fx.github.prs.get(300).head = sha(301);
  fx.github.prs.get(300).rollupOid = sha(301);
  fx.github.addComment(300, { body: `Toolkit-G2: PASS ${sha(301)} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association: 'OWNER' });
  fx.refuses(fx.assign('G1', 'g1-b1', { issue: OTHER, ...skipQueue }), 'LAND_FIRST', 'moved head');
});

test('M1 row 8: a fix round on the task\'s own open PR (--for-pr) starts over the cap and beside a ready PR', () => {
  for (const tracked of [true, false]) {
    const fx = fixture();
    fx.openPrs(OPEN_PR_CAP + 2);
    fx.ready(300);
    fx.github.addPr(150, { head: sha(150), contexts: GREEN, branch: 'task/424', body: tracked ? 'No reference line.' : `Refs #${TASK}` });
    if (tracked) fx.setGate(TASK, { role: 'G2', state: 'RETIRED', assignment: { id: 'g2-old', role: 'G2' } }, { pr: { ...fx.child(TASK).pr, number: 150 } });
    const run = fx.assign('G1', 'g1-fix', { extra: ['--for-pr', '150'] });
    assert.equal(run.error, null, `${tracked ? 'tracked' : 'claimed'}: ${run.error?.message}`);
    assert.equal(fx.child(TASK).gate.assignment.id, 'g1-fix');
  }
});

test('M1 rows 9-11: --for-pr naming a merged PR, another task\'s PR or a fork\'s branch is refused, and nothing is written', () => {
  const fx = fixture();
  fx.github.addPr(160, { head: sha(160), state: 'MERGED', merged: true, branch: 'task/424', body: `Refs #${TASK}` });
  fx.github.addPr(161, { head: sha(161), contexts: GREEN, branch: 'task/425', body: `Refs #${OTHER}` });
  fx.github.addPr(162, { head: sha(162), contexts: GREEN, branch: 'task/424', body: `Refs #${TASK}`, headRepository: 'someone/app' });
  const before = snapshotOf(fx);
  for (const [number, words] of [[160, /#160 is not an open pull request here/], [161, /#161 is not #424's pull request/], [162, /#162 comes from another repository's branch/], [999, /#999 is not an open pull request here/]]) {
    const run = fx.assign('G1', `g1-${number}`, { extra: ['--for-pr', String(number)] });
    fx.refuses(run, 'USAGE', `--for-pr ${number}`);
    assert.match(run.error.message, words);
  }
  assert.equal(snapshotOf(fx), before, 'nothing written');
  for (const bad of ['0', '-3', 'x', '12a']) fx.refuses(fx.assign('G1', 'g1-bad', { extra: ['--for-pr', bad] }), 'USAGE', `--for-pr ${bad}`);
  fx.refuses(fx.assign('G0', 'g0-a1', { extra: ['--for-pr', '161'] }), 'USAGE', '--for-pr on a G0');
});

// #1030 row 113 (a takeover review, 18 Dec 2026): these refusals said what was wrong and left the command that works
// to be guessed. Each test runs the command its refusal names.
// The command in brackets in a refusal that starts with `start`, as arguments, with each placeholder filled in.
function named(run, start, fill = {}) {
  const text = new RegExp(`(?:\\(|: )(${start} --[^).,]*)`).exec(run.error?.message || '')?.[1];
  assert.ok(text, `names ${start}: ${run.error?.message || 'not refused'}`);
  return text.split(/ (?![^<]*>)/).map(word => (word.startsWith('<') ? fill[word] ?? assert.fail(`${word} in ${text}`) : word));
}

test('row 113: assigning a G2 over an accepted G2, with or without --supersede, names the reopen that starts it', () => {
  for (const extra of [[], ['--supersede', '--reason', 'recheck']]) {
    const fx = fixture();
    fx.setGate(TASK, { role: 'G2', state: 'RETIRED', assignment: { id: 'g2-a1', role: 'G2' } });
    const run = fx.assign('G2', 'g2-a2', { extra });
    fx.refuses(run, 'GATE_STATE', 'an accepted G2');
    const command = named(run, 'reopen', { '<why>': 'delta review' });
    assert.deepEqual(command, ['reopen', '--issue', String(TASK), '--role', 'G2', '--assignment', 'g2-a2', '--reason', 'delta review']);
    assert.equal(fx.run(command).error, null);
    assert.deepEqual([fx.child(TASK).gate.state, fx.child(TASK).gate.assignment], ['ASSIGNED', { id: 'g2-a2', role: 'G2' }]);
  }
  // --supersede with nothing live and another role: the plain assign.
  const fx = fixture();
  fx.setGate(TASK, { role: 'G1', state: 'RETIRED', assignment: { id: 'g1-a1', role: 'G1' } });
  const run = fx.assign('G2', 'g2-a1', { extra: ['--supersede', '--reason', 'review'] });
  fx.refuses(run, 'GATE_STATE', 'nothing live');
  assert.equal(fx.run(named(run, 'assign')).error, null);
  // An accepted G1 names the fix round's pull request too.
  const build = fixture();
  build.setGate(TASK, { role: 'G1', state: 'RETIRED', assignment: { id: 'g1-a1', role: 'G1' } });
  assert.match(build.assign('G1', 'g1-a2').error.message, /--role G1 --assignment g1-a2 --reason <why>, with --for-pr <n> for a fix round on its open PR\)/);
});

test('row 129: a fix round refused for --supersede with nothing live names the same fix round, which starts over the cap', () => {
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP + 2);
  fx.github.addPr(150, { head: sha(150), contexts: GREEN, branch: 'task/424', body: `Refs #${TASK}` });
  fx.setGate(TASK, { role: 'G2', state: 'RETIRED', assignment: { id: 'g2-a1', role: 'G2' } });
  const run = fx.assign('G1', 'g1-fix', { extra: ['--supersede', '--reason', 'review findings', '--for-pr', '150'] });
  fx.refuses(run, 'GATE_STATE', 'nothing live');
  // Red before: the command had no --for-pr, so it was held as a new build over the cap.
  const started = fx.run(named(run, 'assign'));
  assert.equal(started.error, null, started.error?.message);
  assert.deepEqual(fx.child(TASK).private.fix_round, { assignment: 'g1-fix', pr: 150 });
  // Without one, none is named.
  fx.setGate(TASK, { role: 'G2', state: 'RETIRED', assignment: { id: 'g2-a1', role: 'G2' } });
  assert.doesNotMatch(fx.assign('G2', 'g2-a2', { extra: ['--supersede', '--reason', 'x'] }).error.message, /for-pr/);
});

test('row 113: a G1 return refused as EVIDENCE_STALE names the G2 to assign, and one sent back says the same head needs a second return', () => {
  const returned = () => {
    const fx = fixture();
    fx.github.addPr(150, { head: sha(150), contexts: GREEN, branch: 'task/424', body: `Refs #${TASK}` });
    assert.equal(fx.assign('G1', 'g1-a1').error, null);
    assert.equal(fx.run(['return', '--issue', String(TASK), '--record', 'g1-a1.r1', '--assignment', 'g1-a1', '--at-head', sha(150)]).error, null);
    const stale = fx.run(['return', '--issue', String(TASK), '--consume', 'g1-a1.r1', '--verdict', 'ACCEPT']);
    fx.refuses(stale, 'EVIDENCE_STALE', 'no review yet');
    return { fx, review: named(stale, 'assign', { '<new id>': 'g2-a1', '<why>': 'READY' }) };
  };
  const { fx, review } = returned();
  assert.equal(fx.run(review).error, null, 'the review starts with no second return');
  assert.deepEqual(fx.child(TASK).gate.assignment, { id: 'g2-a1', role: 'G2' });
  // Sent back instead, as the old refusal offered: the review waits for a second return at the same head.
  const back = returned();
  assert.equal(back.fx.run(['return', '--issue', String(TASK), '--consume', 'g1-a1.r1', '--verdict', 'REOPEN']).error, null);
  const waits = back.fx.run(back.review);
  back.fx.refuses(waits, 'READY_NOT_RECORDED', 'the return is spent');
  assert.match(waits.error.message, /Its return g1-a1\.r1 was sent back \(REOPEN\) and no longer counts: the same head needs a second return, under a new ID\./);
  assert.equal(back.fx.run(named(waits, 'return', { '<new id>': 'g1-a1.r2' })).error, null);
  assert.equal(back.fx.run(back.review).error, null);
});

test('row 113: --for-pr on a G2 is refused with the same start without it, for assign and reopen', () => {
  const fx = fixture();
  const assign = fx.assign('G2', 'g2-a1', { extra: ['--for-pr', '150'] });
  fx.refuses(assign, 'USAGE', '--for-pr on a G2');
  assert.match(assign.error.message, /^--for-pr goes with a G1 fix round; a G2 starts without it: .* Its review is of the pull request the task already tracks\. Nothing was written\.$/);
  assert.equal(fx.run(named(assign, 'assign')).error, null);
  fx.setGate(TASK, { state: 'RETIRED' });
  const reopen = fx.run(['reopen', '--issue', String(TASK), '--reason', 'recheck', '--assignment', 'g2-a2', '--for-pr', '150']);
  fx.refuses(reopen, 'USAGE', '--for-pr on a G2 reopen');
  assert.equal(fx.run(named(reopen, 'reopen', { '<why>': 'recheck' })).error, null);
  assert.deepEqual(fx.child(TASK).gate.assignment, { id: 'g2-a2', role: 'G2' });
});

test('M1 rows 12, 13: superseding a live G1 is its successor and starts; a G1 superseding a live G2 is a new build', () => {
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP + 1);
  fx.ready(300);
  fx.setGate(TASK, { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-lost', role: 'G1' } });
  const run = fx.assign('G1', 'g1-next', { extra: ['--supersede', '--reason', 'session lost'] });
  assert.equal(run.error, null, run.error?.message);
  fx.setGate(OTHER, { role: 'G2', state: 'ACTIVE', assignment: { id: 'g2-live', role: 'G2' } });
  fx.refuses(fx.assign('G1', 'g1-other', { issue: OTHER, extra: ['--supersede', '--reason', 'build again', ...skipQueue.extra] }), 'OPEN_PR_CAP', 'G1 over a live G2');
});

test('M1 row 12b: only a G1 still being built (ASSIGNED or ACTIVE) has a successor; a new G1 over a submitted or owner-waiting G1 is held', () => {
  for (const [gateState, held] of [['ASSIGNED', false], ['ACTIVE', false], ['SUBMITTED', true], ['WAITING_OWNER', true]]) {
    const fx = fixture();
    fx.openPrs(OPEN_PR_CAP + 1);
    fx.ready(300);
    fx.setGate(TASK, { role: 'G1', state: gateState, assignment: { id: 'g1-old', role: 'G1' } });
    const before = snapshotOf(fx);
    const run = fx.assign('G1', 'g1-next', { extra: ['--supersede', '--reason', 'next slice'] });
    if (!held) { assert.equal(run.error, null, `${gateState}: ${run.error?.message}`); continue; }
    fx.refuses(run, 'OPEN_PR_CAP', `G1 over a ${gateState} G1`);
    assert.equal(snapshotOf(fx), before, `${gateState}: nothing written`);
  }
});

test('M1 row 24: G1 gates left live on finished tasks (DONE or RETIRED) are no builds, and the hold names them', () => {
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP - 3);
  fx.setGate(430, { role: 'G1', state: 'ASSIGNED', assignment: { id: 'g1-430-old', role: 'G1' } }, { lifecycle: 'DONE' });
  fx.setGate(431, { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-431-old', role: 'G1' } }, { lifecycle: 'RETIRED' });
  fx.setGate(432, { role: 'G1', state: 'SUBMITTED', assignment: { id: 'g1-432-old', role: 'G1' } }, { lifecycle: 'DONE' });
  assert.equal(fx.assign('G1', 'g1-a1').error, null, 'six open PRs and no running build: assigned');
  // #424's new build counts; at the cap the hold names the leftover gates it did not count, beside the
  // step that clears a counted build no longer running.
  fx.openPrs(2, 107);
  const run = fx.assign('G1', 'g1-b1', { issue: OTHER, ...skipQueue });
  fx.refuses(run, 'OPEN_PR_CAP', 'eight PRs and one build');
  assert.match(run.error.message, /open task work is 9 of 9 \(PRs #101, #102, #103, #104, #105, #106, #107, #108; builds with no PR yet on #424; not counted: G1 gates left live on finished tasks #430, #431, #432\)/);
  assert.match(run.error.message, /programme\.cjs" interrupt --issue <n>/);
});

test('M1 rows 14, 15: an open list that cannot be read refuses a G1 build with a retry line, never a G0 or G2', () => {
  const fx = fixture();
  fx.failOpenList = true;
  const before = snapshotOf(fx);
  const run = fx.assign('G1', 'g1-a1');
  fx.refuses(run, 'READ_FAILED', 'read failed');
  assert.match(run.error.message, /the live read of the open PRs and task states did not finish \(\w+\), so the open-PR cap and the ready PRs could not be checked\. Nothing was written; run it again\./);
  assert.equal(snapshotOf(fx), before, 'nothing written');
  fx.refuses(fx.assign('G1', 'g1-fix', { extra: ['--for-pr', '150'] }), 'READ_FAILED', 'a fix round that cannot be checked');
  assert.equal(fx.assign('G0', 'g0-a1').error, null, 'G0');
  fx.run(['interrupt', '--issue', String(TASK), '--reason', 'next gate']);
  assert.equal(fx.assign('G2', 'g2-a1').error, null, 'G2');
});

test('M1 rows 16, 17 (owner pick 4): no programme file turns the cap off or changes it', () => {
  const base = { schema: state.SCHEMA.bindingV2, repository: REPOSITORY, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${REPOSITORY}/` }, required_checks: ['validate'] };
  for (const value of ['off', 20, 0, 8, 9, '9']) {
    assert.throws(() => state.validateBinding({ ...base, task_prs: { open_cap: value } }), /task_prs may hold only auto_merge/, `open_cap ${JSON.stringify(value)}`);
  }
  assert.equal(OPEN_PR_CAP, 9);
});

test('M1 rows 18-20: reopening an accepted gate into a G1 build is held; with --for-pr, or a submitted gate sent back, it is not', () => {
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP);
  fx.github.addPr(150, { head: sha(150), contexts: GREEN, branch: 'task/424', body: `Refs #${TASK}` });
  fx.setGate(TASK, { role: 'G2', state: 'RETIRED', assignment: { id: 'g2-old', role: 'G2' } });
  const before = snapshotOf(fx);
  fx.refuses(fx.run(['reopen', '--issue', String(TASK), '--reason', 'next slice', '--assignment', 'g1-next', '--role', 'G1']), 'OPEN_PR_CAP', 'reopen into G1');
  assert.equal(snapshotOf(fx), before, 'nothing written');
  const fix = fx.run(['reopen', '--issue', String(TASK), '--reason', 'fix round', '--assignment', 'g1-fix', '--role', 'G1', '--for-pr', '150']);
  assert.equal(fix.error, null, fix.error?.message);
  // Reopening an accepted G1 keeps its role: still a new build.
  fx.setGate(OTHER, { role: 'G1', state: 'RETIRED', assignment: { id: 'g1-done', role: 'G1' } });
  fx.refuses(fx.run(['reopen', '--issue', String(OTHER), '--reason', 'correction', '--assignment', 'g1-again', ...skipQueue.extra]), 'OPEN_PR_CAP', 'reopen an accepted G1');
  // A submitted gate sent back reads nothing and continues.
  fx.setGate(OTHER, { role: 'G1', state: 'SUBMITTED', assignment: { id: 'g1-done', role: 'G1' } });
  fx.failOpenList = true;
  const back = fx.run(['reopen', '--issue', String(OTHER), '--reason', 'send back']);
  assert.equal(back.error, null, back.error?.message);
  fx.refuses(fx.run(['reopen', '--issue', String(TASK), '--reason', 'x', '--for-pr', '150']), 'USAGE', '--for-pr without --assignment');
});

test('M1 row 21: repeating an assignment already issued is no new build and is not refused', () => {
  const fx = fixture();
  assert.equal(fx.assign('G1', 'g1-a1').error, null);
  fx.openPrs(OPEN_PR_CAP + 1);
  assert.equal(fx.assign('G1', 'g1-a1').error, null, 'the same order again');
});

test('M1 row 22: a lane controller\'s new G1 build on its delegated task waits like the controller\'s', () => {
  const prefix = 'CDX-TK469-';
  const fx = fixture({ lanePrefix: prefix });
  const lane = ['--session', 'lane-1', '--prefix', prefix, '--controller'];
  assert.equal(fx.run(['claim', '--issue', String(TASK), '--lane'], { as: lane }).error, null);
  fx.openPrs(OPEN_PR_CAP);
  const before = snapshotOf(fx);
  fx.refuses(fx.run(['assign', '--issue', String(TASK), '--role', 'G1', '--assignment', 'g1-lane'], { as: lane }), 'OPEN_PR_CAP', 'lane controller');
  assert.equal(snapshotOf(fx), before, 'nothing written');
  assert.equal(fx.run(['assign', '--issue', String(TASK), '--role', 'G0', '--assignment', 'g0-lane'], { as: lane }).error, null, 'its G0 starts');
});

test('M1 row 23: an unstarted agent UAT is named first, as before', () => {
  const fx = fixture({ uatOwed: true });
  fx.openPrs(OPEN_PR_CAP + 1);
  new state.Reconciler({ store: fx.store, reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: REPOSITORY }), mutator: new state.GitHubMutator({ transport: fx.github, repository: REPOSITORY }),
    binding: fx.binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', now: () => new Date(fx.github.clock).toISOString() }).run({ apply: true });
  fx.refuses(fx.assign('G1', 'g1-a1'), 'AGENT_UAT_UNSTARTED', 'agent UAT first');
});

test('a holder order carries for-pr: its fix round runs over the cap, and a new build in one is refused', () => {
  const holderOrder = require('../../skills/github-program-reconciler/scripts/programme-holder-order.cjs');
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP + 1);
  fx.github.addPr(150, { head: sha(150), contexts: GREEN, branch: 'task/424', body: `Refs #${TASK}` });
  const order = ops => ({ schema: holderOrder.SCHEMA, order_id: `fix-${ops.length}`, parent_issue: 421, holder_session: controller.session, epoch: fx.parent().fence.epoch,
    expires_at: new Date(fx.github.clock + 2 * 3600 * 1000).toISOString(), record: 'INT-TK421-900', ops });
  const dryRun = ops => {
    const file = path.join(tmp(), 'order.json');
    fs.writeFileSync(file, JSON.stringify(order(ops)));
    return fx.run(['run-order', '--order', file, '--session', 'order-runner', '--dry-run'], { as: [] });
  };
  const fix = dryRun([{ command: 'assign', issue: TASK, role: 'G1', assignment: 'g1-fix', 'for-pr': 150 }]);
  assert.equal(fix.error, null, fix.error?.message);
  assert.deepEqual(fix.result.ops.map(op => op.status), ['WOULD_RUN']);
  const build = dryRun([{ command: 'assign', issue: TASK, role: 'G1', assignment: 'g1-new' }, { command: 'assign', issue: OTHER, role: 'G1', assignment: 'g1-x', 'for-pr': 'x' }]);
  assert.equal(build.error?.code, 'ORDER_INVALID', 'a for-pr that is not a whole number is refused whole');
  // A controller with no shell answers the queue in its order, by the same check (#1808 row 244).
  const plan = { command: 'assign', issue: OTHER, role: 'G0', assignment: 'g0-x' };
  assert.equal(dryRun([plan]).result.ops[0].code, 'QUEUE_ORDER');
  assert.match(dryRun([plan]).result.ops[0].detail, new RegExp(`#${TASK} \\(queue 2`), 'the cut detail still names the task ahead');
  assert.equal(dryRun([{ ...plan, 'queue-full': `${TASK}=waits 9.9.9` }]).result.ops[0].status, 'WOULD_RUN');
  assert.equal(dryRun([{ ...plan, 'queue-skip': 'INT-TEST-8' }]).result.ops[0].status, 'WOULD_RUN');
  for (const bad of [{ 'queue-full': `${TASK}=<choice>` }, { 'queue-full': `${TASK}=waits on a release` }, { 'queue-full': 5 }, { 'queue-skip': 'hello' }]) assert.equal(dryRun([{ ...plan, ...bad }]).error?.code, 'ORDER_INVALID', JSON.stringify(bad));
  const refused = dryRun([{ command: 'assign', issue: TASK, role: 'G1', assignment: 'g1-new' }]);
  assert.equal(refused.result.ops[0].code, 'OPEN_PR_CAP', JSON.stringify(refused.result || refused.error?.message));
});

// One start check, two layers (INT-TK421-1673). Layer 1, the lane cap, holds first every start that adds a pull
// request cycle (a G0, G1 or G2 on a task with none running); under the cap every unblocked task gets a lane. Red on 5f82415: assign read no lane cap, so
// the third task's starts below were all assigned.
test('lane cap, layer 1: past this computer\'s live lanes every role is refused; with 9 lanes every unblocked task gets a lane', () => {
  const fx = fixture();
  fx.lanes(2); // #423 landed with rows left, and nobody is on it: it takes no lane
  for (const issue of [TASK, OTHER]) assert.equal(fx.assign('G0', `g0-${issue}`, { issue, ...skipQueue }).error, null, `#${issue} takes a lane`);
  const before = JSON.stringify(fx.child(BUILDS[0]));
  for (const role of ['G0', 'G1', 'G2']) {
    const run = fx.assign(role, `${role.toLowerCase()}-third`, { issue: BUILDS[0] });
    fx.refuses(run, 'LANE_CAP', `${role} on a third task with 2 lanes`);
    assert.match(run.error.message, new RegExp(`^${role} not assigned: the lane cap comes first, and every lane is in use \\(2 of 2: #${TASK} G0, #${OTHER} G0\\)\\. A lane is held only by work that moves, whichever task it is on: a plan, build, fix round or review at work, checks that run, or a landing under way; a pull request that waits holds none\\. A review, fix round or successor of work that holds its lane takes no other\\.`));
    assert.match(run.error.message, /Nothing running is stopped: wait for one of them to end or stop, or the owner raises the cap \(toolkit governance, Live lanes\)\. When a lane frees, it goes to another conflict-free slice of #424 beside its running one, if it has one \(queue 2\)\. Nothing was written\.$/);
  }
  assert.equal(JSON.stringify(fx.child(BUILDS[0])), before, 'nothing written');
  // A repeated order adds no lane and is not refused.
  assert.equal(fx.assign('G0', `g0-${OTHER}`, { issue: OTHER }).error, null, 'a repeated order');
  fx.lanes(9);
  for (const issue of BUILDS) assert.equal(fx.assign('G0', `g0-${issue}`, { issue, ...skipQueue }).error, null, `9 lanes: #${issue} gets a lane`);
  for (const issue of [OTHER, TASK, ...BUILDS]) assert.equal(fx.child(issue).gate.state, 'ASSIGNED', `#${issue}`);
});

// #1808 row 185: the default is 9 lanes: with no settings file, and with one still holding Toolkit's old
// default of 1 that the owner never said; and where no settings can be kept (the cloud sweep running a holder
// order, row 30). A file that cannot be used is no default: the start is refused and says what to look at, never a guess
// (PR 1935 G2 L3). Red on 8e3bcb7: the first three were held to 1 lane.
test('the lane cap is 9 until the owner sets a number; a settings file that cannot be used refuses the start in plain words', () => {
  const settings = require('../scripts/toolkit-controller-settings.cjs');
  assert.equal(settings.defaultSettings().live_lanes, 9);
  const file = fx => settings.localFile(fx.lanesHome.repositoryId, fx.lanesHome.registryOptions);
  const open = [
    ['no settings file made yet', fx => { fx.lanesHome = { repositoryId: 'build-cap-none', registryOptions: { testOnly: true, stateDirectory: tmp() } }; }],
    ['Toolkit\'s old default of 1, which the owner never said', fx => {
      const stored = JSON.parse(fs.readFileSync(file(fx), 'utf8'));
      fs.writeFileSync(file(fx), `${JSON.stringify({ ...stored, live_lanes: 1, said: {}, changes: [] }, null, 2)}\n`);
    }],
    ['no place for a settings file (cloud holder orders)', fx => { fx.lanesHome = null; }],
  ];
  for (const [what, shape] of open) {
    const fx = fixture();
    shape(fx);
    for (const issue of [TASK, OTHER, BUILDS[0]]) assert.equal(fx.assign('G0', `g0-${issue}`, { issue, ...skipQueue }).error, null, `${what}: #${issue}`);
  }
  const own = fixture();
  own.lanes(1);
  assert.equal(own.assign('G0', 'g0-first').error, null);
  own.refuses(own.assign('G0', 'g0-second', { issue: OTHER, ...skipQueue }), 'LANE_CAP', 'a 1 the owner said stays');
  for (const [what, shape] of [
    ['a settings file that cannot be read', fx => fs.writeFileSync(file(fx), '{"schema": "toolkit.controller-settings.v1", "live_lanes": ')],
    ['a settings file naming another repository', fx => { fx.lanesHome = laneSettingsHome({ repository: 'acme/other', directory: tmp(), live: 9, repositoryId: 'build-cap-other' }); }],
  ]) {
    const fx = fixture();
    shape(fx);
    const before = snapshotOf(fx);
    for (const role of ['G0', 'G1', 'G2']) {
      const run = fx.assign(role, `${role.toLowerCase()}-${what.length}`);
      fx.refuses(run, 'LANE_CAP', `${what}: ${role}`);
      assert.match(run.error.message, /this computer's controller settings file cannot be used, so how many pull request cycles may run at once is not known/, what);
    }
    assert.equal(snapshotOf(fx), before, `${what}: nothing written`);
  }
});

// #1808 row 180 (owner, 21 Dec 2026, INT-TK1808-9, -10): a lane is one pull request's cycle, a G0 plan until it
// returns or a G1 build through CI, every review and fix round and the owner's merge tap until its pull request merges
// or closes. A review inside the cycle takes no lane of its own, and nothing reserves a lane for it; a pull request that
// waits only for the owner's merge still holds its lane. Red on main: lanes counted working gate chats, so the waiting
// PR held none, the free lane was kept for #425's review, and the review then took a lane of its own.
test('red-first (row 180): a lane is a pull request\'s cycle; its review takes none and waits for no lane', () => {
  const fx = fixture();
  fx.lanes(2);
  // #425's build returned on its open PR #140: one cycle, its review still to come.
  fx.setGate(OTHER, { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-done', role: 'G1' } }, { pr: { ...fx.child(OTHER).pr, number: 140, state: 'OPEN', head: HEAD } });
  fx.store.mutate('child', OTHER, { writer: controller, parentDoc: fx.parent(), change: doc => state.recordReturn(doc, { returnId: 'g1-done-r1', assignment: 'g1-done', atHead: HEAD }) });
  // A gate that waits for the owner with no pull request of its own holds no cycle.
  fx.setGate(BUILDS[1], { role: 'G1', state: 'WAITING_OWNER', assignment: { id: 'g1-owner', role: 'G1' } });
  assert.equal(fx.assign('G0', 'g0-a').error, null, 'the second lane goes to a new plan: no lane waits for a review');
  const before = JSON.stringify(fx.child(BUILDS[0]));
  for (const role of ['G0', 'G1']) {
    const run = fx.assign(role, `${role.toLowerCase()}-new`, { issue: BUILDS[0] });
    fx.refuses(run, 'LANE_CAP', role);
    assert.match(run.error.message, new RegExp(`^${role} not assigned: the lane cap comes first, and every lane is in use \\(2 of 2: #${TASK} G0, #${OTHER} PR #140\\)\\. A lane is held only by work that moves, whichever task it is on: `));
  }
  assert.equal(JSON.stringify(fx.child(BUILDS[0])), before, 'nothing written, and nothing running is stopped');
  // The review is inside #425's cycle: it starts at a full cap, and the count stays 2.
  const review = fx.assign('G2', 'g2-review', { issue: OTHER, extra: ['--supersede', '--reason', 'the build returned'] });
  assert.equal(review.error, null, review.error?.message);
  // Accepted and its checks done, the PR waits only for the owner's merge tap: its lane is free.
  fx.setGate(OTHER, { role: 'G2', state: 'RETIRED', assignment: { id: 'g2-review', role: 'G2' } }, { pr: { ...fx.child(OTHER).pr, checks: checks(HEAD) }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2-review', head: HEAD, verdict: 'PASSED' }] } });
  const docs = new Map(fx.parent().outcomes.map(outcome => [outcome.issue, fx.child(outcome.issue)]));
  const board = new state.BoardFactsReader({ store: fx.store, now: new Date(fx.github.clock).toISOString() }).facts(fx.parent(), docs);
  assert.deepEqual(state.liveCycles(fx.parent(), docs, board).map(cycleText), [`#${TASK} G0`]);
  assert.equal(fx.assign('G0', 'g0-late', { issue: BUILDS[0], ...skipQueue }).error, null, 'the lane goes to other work');
});

// #1808 row 180, PR 2269 G2 M1: a build holds its lane from its return until a pass records its pull request, and while
// its returned review waits for the owner; its own review still starts. On 22 Dec 2026 two builds returned on open pull
// requests no pass had recorded and counted no lane for over an hour. Red before this fix: the third plan was assigned
// and #425's review was refused at the cap.
test('red-first (row 180): a returned build whose open pull request no pass recorded yet still holds its lane', () => {
  const fx = fixture();
  fx.lanes(2);
  fx.github.addPr(140, { head: HEAD, contexts: GREEN, branch: 'task/425', body: `Refs #${OTHER}` });
  fx.setGate(OTHER, { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-done', role: 'G1' } });
  fx.store.mutate('child', OTHER, { writer: controller, parentDoc: fx.parent(), change: doc => state.recordReturn(doc, { returnId: 'g1-done-r1', assignment: 'g1-done', atHead: HEAD }) });
  assert.equal(fx.assign('G0', 'g0-a').error, null, 'the second lane goes to a new plan');
  const third = fx.assign('G0', 'g0-new', { issue: BUILDS[0], extra: ['--queue-skip', 'INT-TEST-8'] });
  fx.refuses(third, 'LANE_CAP', 'a third cycle at cap 2');
  assert.match(third.error.message, new RegExp(`every lane is in use \\(2 of 2: #${TASK} G0, #${OTHER} build at ccccccc\\)`));
  const review = fx.assign('G2', 'g2-review', { issue: OTHER, extra: ['--supersede', '--reason', 'the build returned'] });
  assert.equal(review.error, null, 'the review is inside #425\'s cycle and starts');
  // The review returns and waits for the owner, the pull request still unrecorded: the cycle still holds its lane.
  fx.store.mutate('child', OTHER, { writer: controller, parentDoc: fx.parent(), change: doc => state.recordReturn(doc, { returnId: 'g2-review-r1', assignment: 'g2-review', atHead: HEAD }) });
  fx.refuses(fx.assign('G0', 'g0-later', { issue: BUILDS[0], extra: ['--queue-skip', 'INT-TEST-8'] }), 'LANE_CAP', 'the returned review keeps the cycle');
  // Once its pull request is recorded merged, the cycle has ended.
  fx.setGate(OTHER, {}, { pr: { ...fx.child(OTHER).pr, number: 140, state: 'MERGED', head: HEAD } });
  assert.equal(fx.assign('G0', 'g0-last', { issue: BUILDS[0], extra: ['--queue-skip', 'INT-TEST-8'] }).error, null, 'a merged pull request frees its lane');
});

// #1808 row 225 (PR 2269 G2 M2): only a G1 or G2 return of the job's current assignment is a returned build. Red before
// this fix: a plan that returned at a head held a lane as "#425 build at ddddddd" until its return was consumed, and a new
// plan on a task whose last build had merged at a head no pass kept counted that old build again, so the start was refused
// with "every lane is in use (1 of 2: #424 G0)".
const cyclesOf = fx => {
  const docs = new Map(fx.parent().outcomes.map(outcome => [outcome.issue, fx.child(outcome.issue)]));
  return state.liveCycles(fx.parent(), docs, new state.BoardFactsReader({ store: fx.store, now: new Date(fx.github.clock).toISOString() }).facts(fx.parent(), docs)).map(cycleText);
};
test('red-first (row 225): a plan that returned at a head holds no lane', () => {
  const fx = fixture();
  fx.lanes(2);
  assert.equal(fx.assign('G0', 'g0-a').error, null);
  assert.equal(fx.assign('G0', 'g0-plan', { issue: OTHER, ...skipQueue }).error, null);
  assert.deepEqual(cyclesOf(fx), [`#${TASK} G0`, `#${OTHER} G0`], 'both plans at work');
  fx.store.mutate('child', OTHER, { writer: controller, parentDoc: fx.parent(), change: doc => state.recordReturn(doc, { returnId: 'g0-plan-r1', assignment: 'g0-plan', atHead: 'd'.repeat(40) }) });
  assert.deepEqual(cyclesOf(fx), [`#${TASK} G0`]);
  assert.equal(fx.assign('G0', 'g0-new', { issue: BUILDS[0], ...skipQueue }).error, null, 'its lane takes the next plan');
});

test('red-first (row 225): a new plan on a task whose last build merged at a head no pass kept is one cycle', () => {
  const fx = fixture();
  fx.lanes(2);
  fx.github.addPr(140, { head: HEAD, contexts: GREEN, branch: 'task/425', body: `Refs #${OTHER}` });
  fx.setGate(OTHER, { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-done', role: 'G1' } });
  fx.store.mutate('child', OTHER, { writer: controller, parentDoc: fx.parent(), change: doc => state.recordReturn(doc, { returnId: 'g1-done-r1', assignment: 'g1-done', atHead: HEAD }) });
  assert.equal(fx.assign('G0', 'g0-a').error, null);
  assert.equal(fx.assign('G2', 'g2-review', { issue: OTHER, extra: ['--supersede', '--reason', 'the build returned'] }).error, null);
  fx.store.mutate('child', OTHER, { writer: controller, parentDoc: fx.parent(), change: doc => state.recordReturn(doc, { returnId: 'g2-review-r1', assignment: 'g2-review', atHead: HEAD }) });
  assert.deepEqual(cyclesOf(fx), [`#${TASK} G0`, `#${OTHER} build at ccccccc`], 'the returned review keeps the build\'s lane');
  // Merged at a head the merge-time bump made; the reviewed head is on no list the task keeps.
  fx.setGate(OTHER, { state: 'RETIRED', returns: fx.child(OTHER).gate.returns.map(entry => ({ ...entry, consumed: true, verdict: 'ACCEPT' })) },
    { pr: { ...fx.child(OTHER).pr, number: 140, state: 'MERGED', head: 'd'.repeat(40) }, prs: [{ number: 140, state: 'MERGED', merge_sha: null }] });
  assert.deepEqual(cyclesOf(fx), [`#${TASK} G0`]);
  assert.equal(fx.assign('G0', 'g0-next', { issue: OTHER, ...skipQueue }).error, null, 'one cycle in use of two');
  assert.deepEqual(cyclesOf(fx), [`#${TASK} G0`, `#${OTHER} G0`]);
});

// #1808 row 218 (PR 2269 G2 L3): the gate the governance advice names (the cache's `frees`) is one whose interrupt lets
// the next gate start at the cap, and no other gate's does. Red before this fix: the cache said nothing of it.
test('red-first (row 218): at a full cap the interrupt of a gate marked as freeing a lane lets the next gate start; of one on an open pull request it does not', () => {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const chat = n => `local_00000000-0000-4000-8000-00000000000${n}`;
  const fx = fixture();
  fx.lanes(3);
  const [governed, building] = BUILDS;
  const launch = (role, issue, n) => {
    const run = fx.assign(role, `gate-${n}`, { issue, ...skipQueue });
    assert.equal(run.error, null, run.error?.message);
    assert.equal(fx.run(['gate-session', '--issue', String(issue), '--assignment', `gate-${n}`, '--host', 'claude-code', '--host-session', chat(n)]).error, null);
  };
  assert.equal(fx.run(['attention'], { as: [] }).error, null);
  launch('G0', TASK, 1);
  launch('G1', OTHER, 2);
  launch('G1', building, 3);
  // The builder of #${OTHER} opened its pull request, and a pass has recorded it.
  fx.github.addPr(140, { head: HEAD, contexts: GREEN, branch: 'task/425', body: `Refs #${OTHER}` });
  fx.setGate(OTHER, {}, { pr: { ...fx.child(OTHER).pr, number: 140, state: 'OPEN', head: HEAD }, prs: [{ number: 140, state: 'OPEN', merge_sha: null }] });
  assert.equal(fx.run(['attention'], { as: [] }).error, null);
  const working = () => cache.readCache(REPOSITORY, { attentionDir: fx.attentionDir }).lanes.working.map(({ issue, frees }) => [issue, frees]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(working(), [[TASK, 'main'], [OTHER, false], [building, 'main']]);
  const start = id => fx.assign('G0', id, { issue: governed, ...skipQueue });
  const stop = issue => assert.equal(fx.run(['interrupt', '--issue', String(issue), '--slice', 'main', '--reason', 'governance goes first']).error, null);
  fx.refuses(start('g0-gov'), 'LANE_CAP', 'every lane is in use');
  stop(OTHER);
  fx.refuses(start('g0-gov'), 'LANE_CAP', 'its open pull request still holds the lane');
  stop(building);
  assert.deepEqual(working().map(([issue]) => issue), [TASK], 'the interrupt patches the cache at once');
  assert.equal(start('g0-gov').error, null, 'the freed lane takes the governance gate');
  // Later the same chat goes on under a new assignment.
  stop(TASK);
  const again = fx.assign('G1', 'gate-4', { issue: building, ...skipQueue });
  assert.equal(again.error, null, again.error?.message);
  const resumed = fx.run(['gate-session', '--issue', String(building), '--assignment', 'gate-4', '--host', 'claude-code', '--host-session', chat(3)]);
  assert.equal(resumed.error, null, resumed.error?.message);
  assert.deepEqual(working(), [[building, 'main']]);
});

// #1808 row 180: a pull request two tasks track is one cycle, and a plan beside a task's open pull request is a cycle of
// its own. Red on main: no gate chat works, so nothing counted.
test('red-first (row 180): a pull request two tasks track is one lane; a plan beside an open pull request is another', () => {
  const fx = fixture();
  const open = { number: 140, state: 'OPEN', head: HEAD };
  for (const issue of [OTHER, BUILDS[0]]) fx.setGate(issue, {}, { pr: { ...fx.child(issue).pr, ...open } });
  fx.setGate(BUILDS[1], { role: 'G0', state: 'ACTIVE', assignment: { id: 'g0-next', role: 'G0' } }, { pr: { ...fx.child(BUILDS[1]).pr, number: 141, state: 'DRAFT', head: HEAD } });
  const docs = new Map(fx.parent().outcomes.map(outcome => [outcome.issue, fx.child(outcome.issue)]));
  const board = new state.BoardFactsReader({ store: fx.store, now: new Date(fx.github.clock).toISOString() }).facts(fx.parent(), docs);
  assert.equal(state.lanesInUse(fx.parent(), docs, board), 3);
  assert.deepEqual(state.liveCycles(fx.parent(), docs, board).map(cycleText), [`#${OTHER} PR #140 (its checks were not read, so counted)`, `#${BUILDS[1]} G0 (quiet for over 3 hours, so counted until you confirm or close it)`, `#${BUILDS[1]} PR #141 (its checks were not read, so counted)`]);
});

// #1808 rows 257 and 395: a pull request that only waited held a lane for days, so a start the cap had room for was refused. Its
// lane is held while its checks run, whatever its task waits on. The start check, `show --queue`, the turn-end cache and the page read one count.
const checks = (head, state = 'GREEN') => ({ state, at_head: head, required_total: 1, required_passed: state === 'GREEN' ? 1 : 0 });
test('red-first (rows 257, 395): a pull request holds a lane on every reader while its checks run, blocked or not, and none once it waits', () => {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const fx = fixture();
  fx.lanes(2);
  const onPr = (issue, number, state, extra = {}) => fx.setGate(issue, { role: 'G1', state: 'RETIRED', assignment: { id: `g1-${issue}`, role: 'G1' } }, { pr: { ...fx.child(issue).pr, number, state: 'OPEN', head: sha(number), checks: checks(sha(number), state) }, ...extra });
  onPr(430, 140, 'PENDING');
  onPr(431, 141, 'PENDING');
  const page = issue => {
    const docs = new Map(fx.parent().outcomes.map(outcome => [outcome.issue, fx.child(outcome.issue)]));
    const board = new state.BoardFactsReader({ store: fx.store, now: new Date(fx.github.clock).toISOString() }).facts(fx.parent(), docs);
    return { row: board.lanesOn(issue).length, sum: fx.parent().outcomes.reduce((sum, outcome) => sum + board.lanesOn(outcome.issue).length, 0), in_use: state.lanesInUse(fx.parent(), docs, board) };
  };
  const queue = () => fx.run(['show', '--queue'], { as: [] }).result.lanes;
  const told = () => { assert.equal(fx.run(['attention'], { as: [] }).error, null); return cache.readCache(REPOSITORY, { attentionDir: fx.attentionDir }).lanes.in_use; };
  const plan = (id, extra) => fx.assign('G0', id, { issue: 432, ...extra });
  fx.refuses(plan('g0-a', skipQueue), 'LANE_CAP', 'both pull requests count');
  onPr(430, 140, 'PENDING', WAITS_FOR_OTHER);
  fx.refuses(plan('g0-a', skipQueue), 'LANE_CAP', 'a blocker on the task stops no check that runs');
  assert.deepEqual([page(430), told()], [{ row: 1, sum: 2, in_use: 2 }, 2]);

  onPr(430, 140, 'GREEN', WAITS_FOR_OTHER);
  assert.deepEqual([page(430), page(431).row, told()], [{ row: 0, sum: 1, in_use: 1 }, 1, 1]);
  assert.deepEqual([queue().cycles.map(cycleText), queue().waiting.map(cycleText)], [['#431 PR #141 (checks running)'], ['#430 PR #140']]);
  onPr(430, 140, 'GREEN', { blockers: [] });
  assert.deepEqual([page(430).in_use, told()], [1, 1], 'its blocker gone, it still waits');
  assert.equal(plan('g0-b', skipQueue).error, null, 'its lane goes to the next task');

  onPr(430, 140, 'PENDING');
  assert.deepEqual([page(430).in_use, told(), queue().waiting], [3, 3, []], 'counted again, over the cap');
  assert.equal(fx.child(432).gate.state, 'ASSIGNED', 'and nothing running is stopped');
  fx.refuses(fx.assign('G0', 'g0-c', { issue: OTHER, ...skipQueue }), 'LANE_CAP', 'three of two');
});

test('(rows 257, 395): whatever a task waits on, its pull request holds a lane while its checks run and none after, one for two tasks that share it', () => {
  const inUse = (blockers, state, shared = false) => {
    const fx = fixture();
    for (const [issue, waits] of [[430, blockers], ...(shared ? [[431, []]] : [])]) fx.setGate(issue, {}, { pr: { ...fx.child(issue).pr, number: 140, state: 'OPEN', head: HEAD, checks: checks(HEAD, state) }, blockers: waits });
    const lanes = fx.run(['show', '--queue'], { as: [] }).result.lanes;
    return [lanes.cycles.length, lanes.waiting.length];
  };
  const other = WAITS_FOR_OTHER.blockers;
  for (const waits of [[], other, ['waits for CI on its pull request'], ['waits for its review'], ['pr #101: that pull request lands first'], ['owner #430 after 2026-12-10: the owner decides']]) {
    assert.deepEqual([inUse(waits, 'PENDING'), inUse(waits, 'GREEN')], [[1, 0], [0, 1]], waits.join());
  }
  assert.deepEqual([inUse(other, 'PENDING', true), inUse(other, 'GREEN', true)], [[1, 0], [0, 1]], 'one lane, never named as waiting too');
});

// #1808 row 30 (PR 1964 G2 L1): where no controller settings are kept (the cloud sweep running a holder order) the start
// check uses Toolkit's default of 9 lanes and says so, never no cap and never a local fix. Red on main: no cap, so the
// tenth cycle was assigned.
test('red-first (row 30): with no settings home the start check holds 9 lanes and says it uses the default', () => {
  const fx = fixture();
  fx.lanesHome = null;
  // Nine cycles: an open pull request on each of the six tasks, and a plan at work beside three of them.
  [LANDED, TASK, OTHER, ...BUILDS].forEach((issue, at) => fx.setGate(issue, {}, { pr: { ...fx.child(issue).pr, number: 140 + at, state: 'OPEN', head: HEAD } }));
  for (const issue of [TASK, OTHER, BUILDS[0]]) fx.setGate(issue, { role: 'G0', state: 'ACTIVE', assignment: { id: `g0-${issue}`, role: 'G0' } });
  const run = fx.assign('G0', 'g0-tenth', { issue: BUILDS[1], extra: ['--queue-skip', 'INT-TEST-8'] });
  fx.refuses(run, 'LANE_CAP', 'a tenth cycle with no settings home');
  assert.match(run.error.message, /^G0 not assigned: the lane cap \(no controller settings are kept where this runs, as in the cloud sweep, so it uses Toolkit's default of 9\) comes first, and every lane is in use \(9 of 9: /);
  assert.doesNotMatch(run.error.message, /set --here/);
});

// A builder chat with no gate record (a second builder on one task, which assign cannot record) cannot be
// counted from the records, so the refusal names it as not counted. Red on 8e3bcb7: it was never said.
test('a builder chat on this computer that no gate record names is said as not counted, never guessed into the count', () => {
  const fx = fixture();
  fx.lanes(1);
  fx.userState = tmp();
  const { GateChats, chatHash } = require('../scripts/toolkit-gate-chats.cjs');
  const chats = new GateChats({ directory: fx.userState, now: () => fx.github.clock });
  const record = (id, repo, branch) => ({ schema: 'toolkit.gate-chat.v1', hash: chatHash(id), id, name: null, host: 'claude-code', gate: 'G1', job: null, repo, state: 'open', opened_at: new Date(fx.github.clock).toISOString(), tie: { repo, branch } });
  chats.write(record('slice-chat-two', 'github.com/acme/app', 'toolkit/second-slice'));
  chats.write(record('other-repo-chat', 'github.com/acme/other', 'toolkit/elsewhere'));
  assert.equal(chats.list().length, 2, 'both records read');
  assert.equal(fx.assign('G0', 'g0-other').error, null);
  const run = fx.assign('G0', 'g0-next', { issue: OTHER });
  fx.refuses(run, 'LANE_CAP', 'the cap');
  assert.match(run.error.message, /every lane is in use \(1 of 1: /, 'the count holds only recorded gates');
  assert.match(run.error.message, /Not counted, because no gate record names it: 1 builder chat on this computer \(toolkit\/second-slice\)\./);
});

// When the caps disagree the lane cap wins: a full lane cap refuses a G1 build with PR-cap room, and a fix
// round or successor that the PR cap lets through; a free lane with the PR cap full is the PR cap's refusal.
// A start that adds no lane (the successor of a live G1 on its own task) passes a full lane cap.
test('the caps disagree: the lane cap always comes first, and the PR cap never gets around it', () => {
  const full = fixture();
  full.lanes(1);
  assert.equal(full.assign('G0', 'g0-task').error, null);
  full.refuses(full.assign('G1', 'g1-a1', { issue: OTHER }), 'LANE_CAP', 'lane cap full, PR cap empty');
  full.github.addPr(150, { head: sha(150), contexts: GREEN, branch: 'task/425', body: `Refs #${OTHER}` });
  full.refuses(full.assign('G1', 'g1-fix', { issue: OTHER, extra: ['--for-pr', '150'] }), 'LANE_CAP', 'a fix round still needs a lane');
  const pr = fixture();
  pr.lanes(5);
  pr.openPrs(OPEN_PR_CAP);
  pr.refuses(pr.assign('G1', 'g1-a1'), 'OPEN_PR_CAP', 'a free lane, the PR cap full');
  assert.equal(pr.assign('G0', 'g0-a1').error, null, 'G0 is outside the PR cap');
  const own = fixture();
  own.lanes(1);
  own.setGate(TASK, { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-lost', role: 'G1' } });
  const next = own.assign('G1', 'g1-next', { extra: ['--supersede', '--reason', 'session lost'] });
  assert.equal(next.error, null, `a successor on its own task adds no lane: ${next.error?.message}`);
  own.refuses(own.assign('G0', 'g0-other', { issue: OTHER }), 'LANE_CAP', 'another task with the one lane in use');
});

// The merge train's `load` and `find` (INT-TK421-1643, G0 plan slice S2): the open-PR cap's load and
// every ready PR, from the very read assign refuses a new build from (programme.cjs buildLoadOf), so the
// controller sees what holds new builds before it starts one. Red on the parent: `load` was an unknown
// train command and find printed no load line.

test('S2: load says what assign decides, from the same read: may start, at the cap, a ready PR waiting', () => {
  const shapes = [
    ['under the cap, nothing ready', fx => fx.openPrs(3), false, null,
      'Open task work: 3 of 9 (3 PRs #101, #102, #103, 0 builds with no PR yet); new builds may start'],
    ['at the cap', fx => fx.openPrs(OPEN_PR_CAP), true, 'OPEN_PR_CAP',
      'Open task work: 9 of 9 (9 PRs #101, #102, #103, #104, #105, #106, #107, #108, #109, 0 builds with no PR yet); new builds wait (at the cap, until it drops below 9)'],
    ['a ready PR of the task waits', fx => { fx.openPrs(1); fx.ready(300, `Refs #${TASK}`); }, false, 'LAND_FIRST',
      'Open task work: 2 of 9 (2 PRs #101, #300, 0 builds with no PR yet); new builds may start; 1 ready PR #300 (task #424) waits to land first, holding only its own task\'s next build'],
    ['a ready PR of another task waits', fx => { fx.openPrs(1); fx.ready(300); }, false, null,
      'Open task work: 2 of 9 (2 PRs #101, #300, 0 builds with no PR yet); new builds may start; 1 ready PR #300 (task #1100) waits to land first, holding only its own task\'s next build'],
    ['builds with no PR', fx => { fx.openPrs(1); for (const issue of BUILDS) fx.setGate(issue, { role: 'G1', state: 'ACTIVE', assignment: { id: `g1-${issue}`, role: 'G1' } }); }, false, null,
      'Open task work: 4 of 9 (1 PR #101, 3 builds with no PR yet on #430, #431, #432); new builds may start'],
  ];
  for (const [what, setup, wait, code, line] of shapes) {
    const fx = fixture();
    setup(fx);
    const load = fx.load();
    assert.equal(load.ok, true, what);
    assert.equal(load.governance, 'on', what);
    assert.equal(load.line, line, what);
    assert.equal(load.wait, wait, what);
    assert.equal(load.cap, OPEN_PR_CAP, what);
    const run = fx.assign('G1', 'g1-a1');
    if (code) fx.refuses(run, code, what);
    else assert.equal(run.error, null, `${what}: ${run.error?.message}`);
  }
});

test('S2: load names each ready PR with its find step', () => {
  const fx = fixture();
  fx.ready(300);
  fx.ready(301, `Refs #${TASK}`);
  const load = fx.load();
  assert.deepEqual(load.ready, [{ number: 300, head: sha(300), tasks: [1100] }, { number: 301, head: sha(301), tasks: [TASK] }]);
  assert.deepEqual(load.held, [TASK, 1100]);
  assert.equal(load.steps.length, 2);
  load.steps.forEach((step, index) => assert.match(step, new RegExp(`^#30${index} at 030${index}030 is ready to land: node "[^"]+/repo/scripts/toolkit-merge-train\\.cjs" find --pr 30${index} --out <file>$`)));
  assert.match(load.line, /new builds may start; 2 ready PRs #300 \(task #1100\), #301 \(task #424\) wait to land first, holding only their own task's next build$/);
});

test('S2: a load read that fails names why and exits 2, never a guessed load; load takes only --json', () => {
  const fx = fixture();
  fx.openPrs(2);
  fx.failOpenList = true;
  assert.throws(() => fx.load(), error => error instanceof train.TrainError && error.code === 2
    && /^the open PRs and task states could not be read \([A-Z_]+\), so the open-PR cap's load is unknown; run it again$/.test(error.message));
  for (const extra of [['--pr', '3'], ['--live', 'x.json'], ['--manifest', 'm.json'], ['--next-train']]) {
    assert.throws(() => train.run(['load', ...extra], process.cwd(), { programmeDeps: fx.deps() }), /load takes only --json|unknown or incomplete argument/, extra.join(' '));
  }
});

test('S2: where Toolkit\'s GitHub governance is off there is no cap, and load says so without reading GitHub', t => {
  const f = trainFixture(t);
  f.governed(null, { governance: 'disabled' });
  const result = f.cli('load');
  assert.equal(result.status, 0, result.stderr);
  const load = JSON.parse(result.stdout);
  assert.deepEqual(load, { ok: true, command: 'load', governance: 'off', wait: false, line: "Open task work: no open-PR cap here, since Toolkit's GitHub governance is off; new builds may start" });
});

test('S2: find prints the same load line under its result; a load it cannot read is named and find goes on', t => {
  const f = trainFixture(t);
  const live = path.join(f.root, 'none-open.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', pulls: [] }));
  const fx = fixture();
  fx.openPrs(OPEN_PR_CAP);
  const found = train.run(['find', '--out', path.join(f.root, 'found.json'), '--live', live], f.repo, { ...f.opts, programmeDeps: fx.deps() });
  assert.equal(found.ok, true);
  assert.equal(found.load, fx.load().line);
  assert.match(found.load, /^Open task work: 9 of 9 .*new builds wait \(at the cap, until it drops below 9\)$/);
  fx.failOpenList = true;
  const unread = train.run(['find', '--out', path.join(f.root, 'found.json'), '--live', live], f.repo, { ...f.opts, programmeDeps: fx.deps() });
  assert.equal(unread.ok, true);
  assert.match(unread.load, /^not read: the open PRs and task states could not be read \([A-Z_]+\)/);
  // With --live and no programme read brought along, find reads no load at all.
  assert.equal('load' in train.run(['find', '--out', path.join(f.root, 'found.json'), '--live', live], f.repo, f.opts), false);
});

// PR 1905 G2 L4 (round 2, then=row): a follow-up G1 on a task the catalogue calls COMPLETED reopens its
// lifecycle and is a running build, so it counts whatever the class. Red on the parent: BuildCapReader
// read the class first (isFinished), so the COMPLETED build dropped out and a new build on #425 was
// assigned at a load of 8. A G1 gate left live on a task whose lifecycle is DONE still counts as nothing.
// A follow-up G1 on #430 (class `cls`, lifecycle DONE before the assign, ACTIVE after), then eight open PRs.
function followUpBuild(cls) {
  const fx = fixture();
  fx.store.mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, outcomes: doc.outcomes.map(outcome => (outcome.issue === 430 ? { ...outcome, class: cls } : outcome)) }) });
  fx.setGate(430, {}, { lifecycle: 'DONE' });
  fx.openPrs(OPEN_PR_CAP - 2);
  const follow = fx.assign('G1', 'g1-430-follow', { issue: 430, extra: ['--queue-skip', 'INT-TK421-9'] });
  assert.equal(follow.error, null, `${cls}: ${follow.error?.message}`);
  assert.equal(fx.child(430).lifecycle, 'ACTIVE');
  fx.openPrs(1, 200);
  return fx;
}
const taskDoneAgain = fx => fx.store.mutate('child', 430, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'DONE' }) });

for (const cls of ['COMMITTED', 'COMPLETED']) {
  test(`PR 1905 G2 L4: a running G1 on a task of class ${cls} counts toward the cap at assign`, () => {
    const fx = followUpBuild(cls);
    fx.refuses(fx.assign('G1', 'g1-424', { issue: TASK }), 'OPEN_PR_CAP', `${cls}: eight PRs and the #430 build`);
    // Once its task is DONE again, its left-over live gate counts as nothing: eight, so a build starts.
    taskDoneAgain(fx);
    const run = fx.assign('G1', 'g1-424', { issue: TASK });
    assert.equal(run.error, null, `${cls}: ${run.error?.message}`);
  });

  test(`PR 1905 G2 L4: the load line counts a running G1 on a task of class ${cls}, and names it once its task is DONE`, () => {
    const fx = followUpBuild(cls);
    assert.match(fx.load().line, /^Open task work: 9 of 9 \(8 PRs [^;]*, 1 build with no PR yet on #430\); new builds wait \(at the cap, until it drops below 9\)$/, cls);
    taskDoneAgain(fx);
    assert.match(fx.load().line, /^Open task work: 8 of 9 \(8 PRs [^;]*, 0 builds with no PR yet; not counted: G1 gates left live on finished tasks #430\); new builds may start$/, cls);
  });
}

// G2 round 1 L1 (PR 1933): where Toolkit's GitHub governance is ENABLED but programme commands cannot run
// yet (the merged binding read is over 24 hours old), assign refuses new builds, so load must not say
// governance is off and that new builds may start: the load is unknown, and it names the governance
// status step. Only DISABLED or UNDECIDED governance means no cap. Red on 0ba541a: load said
// "governance is off; new builds may start" and exited 0. (From the reviewer's proof test.)
test('S2 fix 1 L1: an ENABLED repository whose merged binding read is stale is no "governance off": load is unknown and exits 2', t => {
  const governance = require('../scripts/toolkit-governance-state.cjs');
  const bindingCache = require('../scripts/toolkit-governance-binding.cjs');
  const f = trainFixture(t);
  const identity = governance.readIdentity(f.repo);
  const file = bindingCache.cacheFileFor(governance.userStateDirectory(f.opts.registryOptions), identity.repository_id);
  const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
  entry.fetched_at = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  fs.writeFileSync(file, JSON.stringify(entry));
  assert.equal(governance.governanceState(f.repo, f.opts.registryOptions).state, 'ENABLED', 'the repository is governed');
  const result = f.cli('load');
  assert.equal(result.status, 2, result.stdout);
  const load = JSON.parse(result.stdout);
  assert.equal(load.ok, false);
  assert.equal('governance' in load, false);
  assert.match(load.error, /^governance is ENABLED here but programme commands cannot run yet \(the merged binding read is stale or incomplete\), so the open-PR cap's load is unknown and assign refuses new builds: read it again online with .*status.*, then retry$/);
});

// #1030 row 47 (PR 1933 G2 L6): ERROR governance (here a merged binding that asks for a newer Toolkit) is not a
// stale or incomplete binding read, so the unknown-load message must not say it is. Red on 12d024d: it did.
test('PR 1933 G2 L6: ERROR governance gives the unknown load without the stale-read reason, naming the status step', t => {
  const governance = require('../scripts/toolkit-governance-state.cjs');
  const f = trainFixture(t);
  f.governed(null, { min_toolkit: '999.0.0' });
  assert.equal(governance.governanceState(f.repo, f.opts.registryOptions).state, 'ERROR', 'the binding asks for a newer Toolkit');
  const result = f.cli('load');
  assert.equal(result.status, 2, result.stdout);
  const load = JSON.parse(result.stdout);
  assert.equal(load.ok, false);
  assert.match(load.error, /^governance is ERROR here, so programme commands cannot run and the open-PR cap's load is unknown; assign refuses new builds: run .*status.* to see why \(such as an invalid merged binding, or one that asks for a newer Toolkit\), fix that, then retry$/);
});

// #1808 row 198 (owner, 21 Dec 2026, INT-TK1808-9, -10; plan g0-1808-lanes r2 slice A): lanes fill the lowest queue
// number first, so a new plan or build that jumps a task able to start with nothing at work on it is refused
// (QUEUE_ORDER), naming that task. The failure it prevents: on 21 Dec 2026 the controller started work out of queue
// order by hand. Every case sets its lane cap with a number, never Toolkit's default. Red on main: assign started them.
const queueOrder = () => { const fx = fixture(); fx.lanes(9); return fx; };
test('red-first (row 198): a new G0 or G1 that jumps a task able to start is refused QUEUE_ORDER, naming it, and nothing is written', () => {
  const fx = queueOrder();
  const before = JSON.stringify(fx.child(BUILDS[1]));
  for (const role of ['G1', 'G0']) {
    const run = fx.assign(role, `${role.toLowerCase()}-jump`, { issue: BUILDS[1] });
    fx.refuses(run, 'QUEUE_ORDER', role);
    assert.match(run.error.message, new RegExp(`^${role} not assigned on #${BUILDS[1]} \\(queue 5\\): #${TASK} \\(queue 2\\), #${OTHER} \\(queue 3\\), #${BUILDS[0]} \\(queue 4\\) come first, with a finished pull request to land or open rows, not blocked, on hold or waiting on the owner\\. `));
    assert.match(run.error.message, new RegExp(`run assign --issue ${BUILDS[1]} --role ${role} --assignment ${role.toLowerCase()}-jump --queue-skip <the owner's decision record ID, INT-\\.\\.\\.>\\. Nothing was written\\.$`));
  }
  // Reopening an accepted gate into a new build is a new start too.
  fx.setGate(BUILDS[1], { role: 'G0', state: 'RETIRED', assignment: { id: 'g0-done', role: 'G0' } });
  const reopened = JSON.stringify(fx.child(BUILDS[1]));
  fx.refuses(fx.run(['reopen', '--issue', String(BUILDS[1]), '--reason', 'build it', '--assignment', 'g1-after', '--role', 'G1']), 'QUEUE_ORDER', 'reopen into G1');
  assert.equal(JSON.stringify(fx.child(BUILDS[1])), reopened, 'nothing written');
  assert.notEqual(before, reopened);
  // The lowest task itself starts.
  assert.equal(fx.assign('G1', 'g1-first').error, null);
});

test('row 198: --queue-skip with the owner\'s record ID passes and is kept in the gate log; any other text is refused before anything is read', () => {
  const hostile = require('./support/hostile-inputs.cjs');
  const fx = queueOrder();
  const run = fx.assign('G1', 'g1-skip', { issue: BUILDS[1], extra: ['--queue-skip', 'INT-TEST-8'] });
  assert.equal(run.error, null, run.error?.message);
  const entry = fx.child(BUILDS[1]).private.gate_sessions.find(item => item.assignment === 'g1-skip');
  assert.equal(entry.reason, 'started ahead of the queue: INT-TEST-8');
  assert.deepEqual(state.validateChild(fx.child(BUILDS[1])), [], 'stored in a shape every reader takes');
  // A record ID on a start that jumps nothing is no skip: the gate log never says it went ahead of the queue.
  const inOrder = queueOrder();
  assert.equal(inOrder.assign('G1', 'g1-first', { extra: ['--queue-skip', 'INT-TEST-8'] }).error, null);
  assert.equal(inOrder.child(TASK).private.gate_sessions.find(item => item.assignment === 'g1-first').reason, undefined);
  const calls = fx.github.calls.length;
  for (const text of ['hello', 'INT-TEST', 'int-test-8', 'INT-TEST-0', 'INT-TEST-8 ', ' INT-TEST-8', 'INT-TEST-8;rm', 'INT--8', 'TEST-8']) {
    fx.refuses(fx.assign('G1', 'g1-bad', { issue: BUILDS[2], extra: ['--queue-skip', text] }), 'USAGE', JSON.stringify(text));
  }
  assert.equal(fx.github.calls.length, calls, 'a bad record ID is refused before any read');
  const accepts = text => { try { cli.parseArgs(['assign', '--issue', '432', '--role', 'G1', '--assignment', 'g1-x', '--queue-skip', text, '--session', 's', '--controller']); return true; } catch (error) { if (error.code !== 'USAGE') throw error; return false; } };
  assert.equal(accepts('INT-TEST-8'), true);
  hostile.expectDefaultDeny(assert, accepts, hostile.shapes);
  for (const variant of hostile.variants('INT-TEST-8\n')) assert.equal(accepts(variant.text), false, variant.id);
  fx.refuses(fx.run(['interrupt', '--issue', String(TASK), '--reason', 'x', '--queue-skip', 'INT-TEST-8']), 'USAGE', 'only assign and reopen take it');
});

test('row 198: a review, a fix round on the task\'s own PR, a successor and a repeated order never wait for the queue', () => {
  const fx = queueOrder();
  // A G2 on a later task.
  fx.setGate(BUILDS[1], { role: 'G1', state: 'RETIRED', assignment: { id: 'g1-built', role: 'G1' } });
  assert.equal(fx.assign('G2', 'g2-review', { issue: BUILDS[1] }).error, null, 'G2');
  // A fix round on its own open PR.
  fx.github.addPr(150, { head: sha(150), contexts: GREEN, branch: 'task/432', body: `Refs #${BUILDS[2]}` });
  const fix = fx.assign('G1', 'g1-fix', { issue: BUILDS[2], extra: ['--for-pr', '150'] });
  assert.equal(fix.error, null, fix.error?.message);
  // A successor of its live G1, and the same order again.
  fx.setGate(BUILDS[0], { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-lost', role: 'G1' } });
  const successor = fx.assign('G1', 'g1-next', { issue: BUILDS[0], extra: ['--supersede', '--reason', 'session lost'] });
  assert.equal(successor.error, null, successor.error?.message);
  assert.equal(fx.assign('G1', 'g1-next', { issue: BUILDS[0] }).error, null, 'a repeated order');
});

// G2 round 1 M2: --supersede took any start over any live gate past the queue. Only a successor of a same-role gate still
// at work (ASSIGNED or ACTIVE) takes that gate's place; a G1 after a returned plan, a live G0 or G2, or a returned build is a
// new cycle and waits its turn. Red on d5fa39f: all five passed with --supersede.
test('red-first (row 198): --supersede passes the queue only for a same-role successor of a gate still at work', () => {
  for (const [label, gate] of [
    ['a returned plan', { role: 'G0', state: 'SUBMITTED', assignment: { id: 'g0-plan', role: 'G0' } }],
    ['a plan waiting on the owner', { role: 'G0', state: 'WAITING_OWNER', assignment: { id: 'g0-plan', role: 'G0' } }],
    ['a plan still at work', { role: 'G0', state: 'ACTIVE', assignment: { id: 'g0-plan', role: 'G0' } }],
    ['a review at work', { role: 'G2', state: 'ACTIVE', assignment: { id: 'g2-rev', role: 'G2' } }],
    ['a returned build', { role: 'G1', state: 'SUBMITTED', assignment: { id: 'g1-done', role: 'G1' } }],
  ]) {
    const fx = queueOrder();
    fx.setGate(BUILDS[1], gate);
    const before = JSON.stringify(fx.child(BUILDS[1]));
    fx.refuses(fx.assign('G1', 'g1-jump', { issue: BUILDS[1], extra: ['--supersede', '--reason', 'next step'] }), 'QUEUE_ORDER', label);
    assert.equal(JSON.stringify(fx.child(BUILDS[1])), before, `nothing written over ${label}`);
  }
  const fx = queueOrder();
  fx.setGate(BUILDS[1], { role: 'G0', state: 'ACTIVE', assignment: { id: 'g0-lost', role: 'G0' } });
  const successor = fx.assign('G0', 'g0-next', { issue: BUILDS[1], extra: ['--supersede', '--reason', 'session lost'] });
  assert.equal(successor.error, null, successor.error?.message);
  assert.equal(fx.child(BUILDS[1]).gate.assignment.id, 'g0-next');
});

// G2 round 1 L1: a task with no queue number comes after every numbered one, so its refusal also names how to place it.
test('row 198: QUEUE_ORDER on a task with no queue number names number --set', () => {
  const fx = queueOrder();
  fx.store.mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, outcomes: doc.outcomes.map(outcome => (outcome.issue === BUILDS[2] ? { ...outcome, order: 0 } : outcome)) }) });
  const run = fx.assign('G0', 'g0-new', { issue: BUILDS[2] });
  fx.refuses(run, 'QUEUE_ORDER', 'no number');
  assert.match(run.error.message, new RegExp(`^G0 not assigned on #${BUILDS[2]} \\(no queue number\\): .* Land the finished ones together, or start the next plan or build of the first one that can take a lane, instead, or give #${BUILDS[2]} its place in the queue first \\(number --set ${BUILDS[2]}=<number> --reason <why>\\)\\. `));
});

// #1808 row 244 (owner, 22 Dec 2026, INT-TK1808-21): a start asks whether a lower queue number can take one more lane.
// Queue 2 got one lane that day, then three later tasks were started though it had two more builds that shared no file
// with its running one, and nothing asked (programme-gate-start.cjs refuseOutOfOrder). Red before this change: assign started #425 beside #424's one build.
const full = (...pairs) => ['--queue-full', pairs.map(([issue, why]) => `${issue}=${why}`).join('; ')];
const ok = run => assert.equal(run.error, null, run.error?.message);
test('red-first (row 244): the owner\'s story: 1 fills up, then 2, then 3, and a lane that frees goes back to 1', () => {
  const fx = fixture({ minToolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').PARALLEL_JOBS_READERS_SINCE });
  fx.lanes(4);
  const [third] = BUILDS;
  ok(fx.assign('G1', 'g1-1a'));
  // 1 has one build running and may have more to give: a build on 2 is asked about it, and nothing is written.
  const before = JSON.stringify(fx.child(OTHER));
  const asked = fx.assign('G1', 'g1-2a', { issue: OTHER });
  fx.refuses(asked, 'QUEUE_ORDER', 'queue 1 has a lane and open rows');
  assert.match(asked.error.message, new RegExp(`#${TASK} \\(queue 2, at work\\)`));
  assert.match(asked.error.message, new RegExp(`run assign --issue ${OTHER} --role G1 --assignment g1-2a --queue-full "${TASK}=<choice>"`));
  assert.equal(JSON.stringify(fx.child(OTHER)), before, 'nothing written');
  assert.match(asked.error.message, new RegExp(`For example, "${TASK}=building g1-1a"\\.`), 'an example that works as it stands');
  // 1 takes its second build, never asked about itself; then it is full and says why.
  ok(fx.assign('G1', 'g1-1b', { extra: ['--slice', 'second'] }));
  ok(fx.assign('G1', 'g1-2a', { issue: OTHER, extra: full([TASK, 'building g1-1a, files g1-1b']) }));
  // 3 is asked about 1 and 2 at once, in queue order, the reason already given kept in the command.
  const both = fx.assign('G1', 'g1-3a', { issue: third, extra: full([TASK, 'building g1-1a']) });
  fx.refuses(both, 'QUEUE_ORDER', 'queue 2 is not answered for');
  assert.match(both.error.message, new RegExp(`#${TASK} \\(queue 2, at work\\), #${OTHER} \\(queue 3, at work\\)`));
  const command = /--queue-full "([^"]+)"/.exec(both.error.message)[1];
  assert.equal(command, `${TASK}=building g1-1a; ${OTHER}=<choice>`);
  // The command as printed, its last reason filled in, is the one extra call.
  ok(fx.assign('G1', 'g1-3a', { issue: third, extra: ['--queue-full', command.replace('<choice>', 'building g1-2a, waits 9.9.9')] }));
  assert.deepEqual(cyclesOf(fx), [`#${TASK} slice main G1`, `#${TASK} slice second G1`, `#${OTHER} G1`, `#${third} G1`]);
  // The answer is kept with the assignment, in a shape every reader takes, and shown by show --queue.
  const entry = fx.child(third).private.gate_sessions.find(item => item.assignment === 'g1-3a');
  assert.equal(entry.reason, `queue ahead can take no more lanes: #${TASK} building g1-1a; #${OTHER} building g1-2a, waits 9.9.9`);
  assert.deepEqual(state.validateChild(fx.child(third)), []);
  const shown = fx.run(['show', '--queue'], { as: [] });
  ok(shown);
  assert.deepEqual(shown.result.lanes.passed.map(({ issue, assignment }) => [issue, assignment]), [[OTHER, 'g1-2a'], [third, 'g1-3a']]);
  assert.match(number.formatQueue(shown.result), new RegExp(`^#${third} g1-3a: queue ahead can take no more lanes: #${TASK} building g1-1a; #${OTHER} building g1-2a, waits 9\\.9\\.9$`, 'm'));
  // The pull request of 3 merges: its lane goes back to 1, and a new build on 3 is asked about 1 and 2 again.
  fx.github.addPr(160, { head: sha(160), contexts: GREEN, merged: true, state: 'MERGED', body: `Refs #${third}` });
  fx.setGate(third, { state: 'RETIRED' }, { pr: { ...fx.child(third).pr, number: 160, state: 'MERGED', head: sha(160) }, private: { ...fx.child(third).private, done_when: { ticked: 1, total: 3 } } });
  fx.refuses(fx.assign('G0', 'g0-3b', { issue: third }), 'QUEUE_ORDER', 'an old answer never carries over');
  const lanes = fx.run(['show', '--queue'], { as: [] }).result;
  assert.deepEqual([lanes.queue.next, lanes.queue.more], [TASK, true], 'the free lane is 1\'s again');
  ok(fx.assign('G1', 'g1-1c', { extra: ['--slice', 'third'] }));
});

test('red-first (row 244): a task ahead is asked about while it has open rows, and never when it is done, blocked, on hold or waiting on the owner', () => {
  const start = (change, code) => {
    const fx = fixture();
    fx.lanes(9);
    ok(fx.assign('G1', 'g1-1a'));
    change(fx);
    const run = fx.assign('G1', 'g1-2a', { issue: OTHER });
    assert.equal(run.error?.code ?? null, code, run.error?.message);
  };
  const patch = (fx, extra, gate = {}) => fx.setGate(TASK, gate, extra);
  const rows = (fx, ticked) => patch(fx, { private: { ...fx.child(TASK).private, done_when: { ticked, total: 3 } } });
  start(fx => rows(fx, 2), 'QUEUE_ORDER');
  start(fx => rows(fx, 3), null);
  start(fx => patch(fx, { blockers: [`task #${BUILDS[2]} merged`] }), null);
  start(fx => patch(fx, { blockers: ['waits for a supplier reply'] }), null);
  start(fx => patch(fx, { lifecycle: 'HOLD' }, { state: 'INTERRUPTED' }), null);
  start(fx => patch(fx, {}, { state: 'WAITING_OWNER' }), null);
  // Its build came back and its next step is the controller's: it can still take another lane, so it is asked about.
  start(fx => ok(fx.run(['return', '--issue', String(TASK), '--record', 'g1-1a-r1', '--assignment', 'g1-1a'])), 'QUEUE_ORDER');
});

test('row 244: a review, a fix round, a successor and urgent queue 0 work are never asked, and an owner record still passes', () => {
  const fx = fixture();
  fx.lanes(9);
  ok(fx.assign('G1', 'g1-1a'));
  fx.setGate(BUILDS[0], { role: 'G1', state: 'RETIRED', assignment: { id: 'g1-built', role: 'G1' } });
  ok(fx.assign('G2', 'g2-3', { issue: BUILDS[0] }));
  fx.github.addPr(150, { head: sha(150), contexts: GREEN, branch: 'task/431', body: `Refs #${BUILDS[1]}` });
  ok(fx.assign('G1', 'g1-fix', { issue: BUILDS[1], extra: ['--for-pr', '150'] }));
  fx.setGate(BUILDS[2], { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-lost', role: 'G1' } });
  ok(fx.assign('G1', 'g1-next', { issue: BUILDS[2], extra: ['--supersede', '--reason', 'session lost'] }));
  ok(fx.assign('G0', 'g0-skip', { issue: OTHER, extra: ['--queue-skip', 'INT-TEST-8'] }));
  assert.equal(fx.child(OTHER).private.gate_sessions.at(-1).reason, 'started ahead of the queue: INT-TEST-8');
  const urgent = fixture();
  ok(urgent.assign('G1', 'g1-1a'));
  // Queue 0 with another queue 0 task ahead of it: urgent work is not asked.
  urgent.store.mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, outcomes: doc.outcomes.map(outcome => ([TASK, OTHER].includes(outcome.issue) ? { ...outcome, order: 0, urgent: true } : outcome)) }) });
  ok(urgent.assign('G1', 'g1-urgent', { issue: OTHER }));
});

test('row 244: --queue-full takes only tasks with what holds their rows, keeps only what was asked, and survives a session replaced', () => {
  const hostile = require('./support/hostile-inputs.cjs');
  const parse = text => cli.parseArgs(['assign', '--issue', '432', '--role', 'G1', '--assignment', 'g1-x', '--queue-full', text, '--session', 's', '--controller']);
  const accepts = text => { try { parse(text); return true; } catch (error) { if (error.code !== 'USAGE') throw error; return false; } };
  for (const good of ['424=waits 9.9.9', '#424=files g1-a, pr 7; 425=building #424, waits 10 pushes', '424=owner', '424=waits 2027-02-28']) assert.equal(accepts(good), true, good);
  for (const bad of ['424', '424=', '424=<choice>', '424=ok', '=owner', '424=owner; 424=pr 7', '424=owner, owner', '424=files "g1-a"', '424=files $(word)', '424=owner\nbreak', '0=owner', '424=waits on a release', '424=waits 2027-02-30', '424=owner writes', '424=Owner', `424=${Array.from({ length: 60 }, (_, i) => `pr ${i + 1}`).join(', ')}`, `424=files ghp_${'a'.repeat(36)}`]) assert.equal(accepts(bad), false, bad);
  hostile.expectDefaultDeny(assert, accepts, hostile.shapes);
  assert.throws(() => cli.parseArgs(['assign', '--issue', '432', '--role', 'G1', '--assignment', 'g1-x', '--queue-full', '424=owner', '--queue-skip', 'INT-TEST-8', '--session', 's', '--controller']), { code: 'USAGE' });
  assert.throws(() => cli.parseArgs(['interrupt', '--issue', '432', '--reason', 'x', '--queue-full', '424=owner', '--session', 's', '--controller']), { code: 'USAGE' });
  const fx = fixture();
  ok(fx.assign('G1', 'g1-1a', { extra: full([OTHER, 'owner']) }));
  assert.equal(fx.child(TASK).private.gate_sessions[0].reason, undefined, 'nothing was ahead, so nothing is kept');
  ok(fx.assign('G1', 'g1-2a', { issue: OTHER, extra: full([TASK, 'files g1-1a'], [BUILDS[0], 'owner']) }));
  const bound = (n, ...extra) => fx.run(['gate-session', '--issue', String(OTHER), '--assignment', 'g1-2a', '--host', 'claude-code', '--host-session', `local_00000000-0000-4000-8000-00000000000${n}`, ...extra]);
  ok(bound(1));
  ok(bound(2, '--replace', '--reason', 'wrong chat'));
  assert.equal(fx.child(OTHER).private.gate_sessions.at(-1).reason, `queue ahead can take no more lanes: #${TASK} files g1-1a; session replaced: wrong chat`);
});

// Slice A change 5: the LANE_CAP refusal says where the next free lane goes, by queue number alone.
test('row 198: LANE_CAP names where the next free lane goes', () => {
  const fx = fixture();
  fx.lanes(1);
  assert.equal(fx.assign('G1', 'g1-first').error, null);
  const run = fx.assign('G0', 'g0-other', { issue: OTHER });
  fx.refuses(run, 'LANE_CAP', 'one lane, in use');
  assert.match(run.error.message, new RegExp(`When a lane frees, it goes to another conflict-free slice of #${TASK} beside its running one, if it has one \\(queue 2\\)\\. Nothing was written\\.$`));
});

// PR 2294 G2 M2 and L1: whether a start asks about a task ahead, by the state that task is in. Red before this fix: one that
// waits on its own pull request was skipped in silence, and one on hold with its gate still running, or with only the
// owner's test left, was asked about.
const ahead244 = (change, extra = {}) => {
  const fx = fixture();
  ok(fx.assign('G1', 'g1-1a'));
  change(fx);
  return fx.assign('G1', 'g1-2a', { issue: OTHER, ...extra }).error?.code ?? null;
};
const doneWhen = (fx, extra) => ({ ...fx.child(TASK).private, done_when: { ticked: 1, total: 5 }, ...extra });
const prOf = (fx, state) => ({ pr: { ...fx.child(TASK).pr, number: 160, state, head: sha(160) }, prs: [{ number: 160, state, merge_sha: null }] });
test('red-first (row 244): a task ahead that only waits on its own pull request, IN PROGRESS on the page, is asked about', () => {
  const at = (blockers, seen) => ahead244(fx => {
    fx.github.addPr(160, { head: sha(160), contexts: GREEN, branch: 'task/160', body: `Refs #${TASK}` });
    fx.setGate(TASK, {}, { blockers, ...prOf(fx, 'OPEN'), private: doneWhen(fx) });
    seen?.(fx.run(['show', '--queue'], { as: [] }).result.queue.rows.find(row => row.issue === TASK).band);
  });
  let band = null;
  assert.equal(at([]), 'QUEUE_ORDER', 'control: no blocker');
  assert.equal(at(['pr #160: its review and the merge'], value => { band = value; }), 'QUEUE_ORDER');
  assert.match(band, /IN PROGRESS/);
});
test('red-first (row 244): a task ahead on hold with its gate running, or with only the owner\'s test left, is not asked about', () => {
  const rows = { items: [{ id: 1, slice: 'S1', text: 'First' }, { id: 2, slice: 'You', text: 'The owner tries it' }], record: '1', set_at: '2026-10-23T00:00:00Z', taken: null, facts: { states: { 1: { state: 'done', prs: [160] } } } };
  assert.deepEqual([
    ahead244(fx => fx.setGate(TASK, {}, { lifecycle: 'HOLD' })),
    ahead244(fx => fx.setGate(TASK, { state: 'RETIRED' }, { ...prOf(fx, 'MERGED'), private: doneWhen(fx, { done_when: { ticked: 1, total: 2 }, rows }) })),
  ], [null, null]);
});

test('row 244: every state a task ahead can be in, and whether a start asks about it', () => {
  const open = fx => ({ ...prOf(fx, 'OPEN'), private: doneWhen(fx) });
  const rows = { items: [{ id: 1, slice: 'S1', text: 'First' }, { id: 2, slice: 'You', text: 'The owner tries it' }], record: '1', set_at: '2026-10-23T00:00:00Z', taken: null };
  const seen = (gate, extra = () => ({})) => ahead244(fx => fx.setGate(TASK, gate, extra(fx)));
  const asked = {
    'building': seen({}),
    'returned': seen({ state: 'SUBMITTED' }, open),
    'in review': seen({ role: 'G2', assignment: { id: 'g2-1a', role: 'G2' } }, open),
    'passed and waiting to merge': seen({ role: 'G2', state: 'RETIRED', assignment: { id: 'g2-1a', role: 'G2' } }, open),
    'its build interrupted': seen({ state: 'INTERRUPTED' }, fx => ({ private: doneWhen(fx) })),
    'landed with rows left': seen({ state: 'RETIRED' }, fx => ({ ...prOf(fx, 'MERGED'), private: doneWhen(fx) })),
    'waiting on its own pull request': seen({}, fx => ({ ...open(fx), blockers: ['pr #160: its review and the merge'] })),
    'a build row and the owner\'s test left': seen({}, fx => ({ private: doneWhen(fx, { rows }) })),
  };
  assert.deepEqual(Object.entries(asked).filter(([, code]) => code !== 'QUEUE_ORDER'), []);
  const skipped = {
    'waiting on another task': seen({}, () => ({ blockers: [`task #${BUILDS[2]} merged`] })),
    'waiting on its own pull request and another task': seen({}, fx => ({ ...open(fx), blockers: ['pr #160: the merge', `task #${BUILDS[2]} merged`] })),
    'waiting on another task\'s pull request': seen({}, () => ({ blockers: ['pr #999: the merge'] })),
    'waiting on a release': seen({}, () => ({ blockers: ['toolkit 9.9.9: the release'] })),
    'waiting on something in plain words': seen({}, () => ({ blockers: ['waits for a supplier reply'] })),
    'its gate waiting for the owner\'s answer': seen({ state: 'WAITING_OWNER' }),
    'on hold, nothing running': seen({ state: 'INTERRUPTED' }, () => ({ lifecycle: 'HOLD' })),
    'set back to planned with its gate still running': seen({}, () => ({ lifecycle: 'PLANNED' })),
    'every row ticked': seen({}, fx => ({ private: doneWhen(fx, { done_when: { ticked: 5, total: 5 } }) })),
  };
  assert.deepEqual(Object.entries(skipped).filter(([, code]) => code !== null), []);
  // Not started: asked about, until it waits on an unfinished task it comes after; never without a queue number.
  const queued = change => { const fx = fixture(); fx.store.mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, outcomes: doc.outcomes.map(outcome => (outcome.issue === TASK ? change(outcome) : outcome)) }) }); return fx.assign('G1', 'g1-2a', { issue: OTHER }).error?.code ?? null; };
  assert.deepEqual([queued(outcome => outcome), queued(outcome => ({ ...outcome, after: [BUILDS[2]] })), queued(outcome => ({ ...outcome, order: 0 }))], ['QUEUE_ORDER', null, null]);
});

// PR 2294 G2 L2: the words a refusal suggests must fit in the one more call it asks for, however many tasks are ahead.
test('row 244: with nine tasks ahead two choices for each fit in one more call, and one too long says by how much', () => {
  const fx = fixture();
  fx.lanes(9);
  const more = [1433, 1434, 1435, 1436, 1437, 1438];
  fx.store.mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, outcomes: [...doc.outcomes, ...more.map((issue, i) => ({ ...doc.outcomes.at(-1), issue, order: 20 + i }))] }) });
  for (const issue of more) fx.github.addIssue?.(issue, {});
  const last = more.at(-1);
  const asked = fx.assign('G0', 'g0-last', { issue: last });
  fx.refuses(asked, 'QUEUE_ORDER', 'nine and more tasks are ahead');
  const [, command] = /--queue-full "([^"]+)"/.exec(asked.error.message);
  const ahead = command.split('; ').length;
  assert.ok(ahead >= 9, `${ahead} ahead`);
  ok(fx.assign('G0', 'g0-last', { issue: last, extra: ['--queue-full', command.replaceAll('<choice>', 'waits 10 pushes, waits 9.9.9')] }));
  assert.deepEqual(state.validateChild(fx.child(last)), []);
  const parse = text => { try { cli.parseArgs(['assign', '--issue', String(last), '--role', 'G0', '--assignment', 'g0-x', '--queue-full', text, '--session', 's', '--controller']); return null; } catch (error) { return error.message; } };
  const named = size => command.replaceAll('<choice>', `files ${'g'.repeat(size)}`);
  const fits = Array.from({ length: 60 }, (_, i) => i + 1).filter(size => parse(named(size)) === null).length;
  assert.match(parse(named(fits + 1)), /--queue-full is \d+ characters too long to keep/);
});
