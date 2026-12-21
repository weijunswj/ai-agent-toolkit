'use strict';

// Parallel jobs on one task (#1467 row 61, INT-TK421-1755): `programme.cjs assign --slice <name>` gives a
// separate piece of one task its own assignment, gate chats, returns, verdicts and pull request beside the
// task's own job. The failure this prevents: on 17 December 2026 the review of a merge train's shared file
// had to run on #1546 while that task's fix round was at work, and it could not be given an assignment without
// replacing the builder's, so the board, the lane count and the close check did not know it ran.
//
// Every row goes through the real commands on a fake GitHub and a scratch store. Red on the parent: assign had
// no --slice (an unknown option) and refused a second live assignment on one task (ASSIGNMENT_LIVE).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const holderOrder = require('../../skills/github-program-reconciler/scripts/programme-holder-order.cjs');
const readers = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs');
const { OPEN_PR_CAP, openPrLoad } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { OwnAccount } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');
const { JOBS_LIMIT } = require('../../skills/github-program-reconciler/scripts/programme-jobs.cjs');
const { renderHandover, stateDigest } = require('../../skills/github-program-reconciler/scripts/programme-handover.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { laneSettingsHome } = require('./support/lane-settings.cjs');
const { boardFactsOf } = require('./support/board-facts.cjs');

const REPOSITORY = 'acme/app';
const TASK = 424;
const OTHER = 425;
const THIRD = 426;
const TASK_PR = 1852;
const SECOND_PR = 1860;
const TRAIN = 1872;
const sha = prefix => String(prefix).padEnd(40, '0');
const TASK_HEAD = sha('4aceeb6');
const SECOND_HEAD = sha('5bd1e01');
const TRAIN_HEAD = sha('b4cde26');
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const GREEN = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: '2026-12-17T00:00:00Z', databaseId: 1,
  checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: false }];
// A pinned model, read from the route registry.
const REVIEW_MODEL = require('../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].routes.BUILDER.model;
const verdict = (word, head) => `Toolkit-G2: ${word} ${head} tier=RISKY\nRoute: host-verified ${REVIEW_MODEL}/xhigh pin=owner-claude/REVIEWER`;
const trainBody = rows => ['## Merge train', '', '| Member | Reviewed head | Tier | Bump | Review |', '|---|---|---|---|---|', ...rows.map(([pr, head]) => `| #${pr} | \`${head}\` | RISKY | patch | G2 |`), ''].join('\n');

const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parallel-jobs-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// Tasks #424-#426 under parent #421, in a repository whose every Toolkit copy reads named jobs, unless
// `minToolkit` says otherwise.
function fixture({ minToolkit = readers.PARALLEL_JOBS_READERS_SINCE || '3.337.0' } = {}) {
  const github = new FakeGitHub({ repository: REPOSITORY, store: 'acme/state-store' });
  const outcomes = [TASK, OTHER, THIRD].map((issue, i) => ({ issue, class: 'COMMITTED', parent: 421, order: i + 1 }));
  const binding = state.validateBinding({ schema: state.SCHEMA.bindingV2, repository: REPOSITORY, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${REPOSITORY}/` }, required_checks: ['validate'], min_toolkit: minToolkit });
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 421 });
  const now = () => new Date(github.clock).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now, toolkitVersion: '9.9.9', readers: true });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository: REPOSITORY, parentIssue: 421, outcomes }), controller, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, { ...state.newChild({ repository: REPOSITORY, outcome }), lifecycle: 'ACTIVE' }, { sha: null, previous: null });
  const fx = { github, store, binding, attentionDir: tmp(), sessionsDir: tmp(), output: '' };
  const lanesDir = tmp();
  fx.lanes = live => { fx.lanesHome = laneSettingsHome({ repository: REPOSITORY, directory: lanesDir, live, repositoryId: 'parallel-jobs' }); };
  fx.lanes(9);
  fx.parent = () => store.read('parent', 421).doc;
  fx.child = (issue = TASK) => store.read('child', issue).doc;
  fx.deps = () => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', settingsHome: fx.lanesHome, repoRoot: tmp(), toolkitVersion: '9.9.9', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir: fx.attentionDir, sessionsDir: fx.sessionsDir, environment: {}, localAppData: tmp(), now, orderClock: () => github.clock, stdout: { write: text => { fx.output += text; } }, stderr: { write: () => {} } });
  fx.run = (argv, as = ['--session', controller.session, '--controller']) => {
    fx.output = '';
    try {
      cli.main([...argv, ...as, '--json'], fx.deps());
      return { result: JSON.parse(fx.output.split(/\n(?=\{)/).at(-1)), error: null };
    } catch (error) { return { result: null, error }; }
  };
  // Each step moves the clock a minute on, as real commands do.
  fx.ok = (command, ...extra) => {
    github.clock += 60000;
    const { result, error } = fx.run([...command.split(' '), ...extra]);
    assert.equal(error, null, `${command}: ${error?.message}`);
    return result;
  };
  fx.refuses = (code, command, ...extra) => {
    const before = JSON.stringify(fx.child());
    const { error } = fx.run([...command.split(' '), ...extra]);
    assert.equal(error?.code, code, `${command}: ${error?.message || 'ran'}`);
    assert.equal(JSON.stringify(fx.child()), before, `${command}: nothing was written`);
    return error.message;
  };
  fx.bind = (assignment, session) => {
    const { result, error } = fx.run(['bind', '--issue', String(TASK), '--assignment', assignment, '--session', session], []);
    assert.equal(error, null, error?.message);
    return result;
  };
  fx.pr = (number, head, { body = `Refs #${TASK}`, verdict: word = null, at = number } = {}) => {
    github.addPr(number, { head, contexts: GREEN, branch: `task/${number}`, body });
    github.commitPulls.set(head, [at]);
    if (word) github.addComment(number, { body: verdict(word, head), association: 'OWNER' });
  };
  // The sweep's part: the task's tracked pull request, the others it lists and the heads it saw.
  fx.tracks = (number, others = [], issue = TASK) => store.mutate('child', issue, { writer: controller, parentDoc: fx.parent(), change: doc => {
    const pr = github.prs.get(number);
    doc.pr = { ...doc.pr, number, state: pr.merged ? 'MERGED' : 'OPEN', head: pr.head };
    doc.prs = [number, ...others].map(entry => ({ number: entry, state: github.prs.get(entry).merged ? 'MERGED' : 'OPEN', merge_sha: null }));
    doc.private = { ...doc.private, pr_heads: [number, ...others].map(entry => ({ pr: entry, head: github.prs.get(entry).head })) };
    return doc;
  } });
  return fx;
}

// What one job of the task holds, as the stored document has it: the bytes another job must never change.
function jobBytes(doc, name) {
  const sessions = (doc.private.gate_sessions || []).filter(entry => (entry.job ?? 'main') === name);
  const own = name === 'main' ? { gate: doc.gate, review: doc.review, next_action: doc.next_action, history: doc.private.gate_history, fix_round: doc.private.fix_round }
    : doc.private.jobs.find(job => job.name === name);
  return JSON.stringify([own, sessions]);
}
const assign = (id, role = 'G1', slice = null) => `assign --issue ${TASK} --role ${role} --assignment ${id}${slice ? ` --slice ${slice}` : ''}`;
const launched = (id, session) => `gate-session --issue ${TASK} --assignment ${id} --host codex-app --host-session session-${session}`;
// The task's row as the board renders it, each live job's session at work.
function boardOf(fx) {
  const docs = new Map([TASK, OTHER, THIRD].map(issue => [issue, fx.child(issue)]));
  const facts = boardFactsOf(state, fx.parent(), docs, { now: new Date(fx.github.clock).toISOString() });
  const [outcome] = fx.parent().outcomes;
  return { cell: state.statusCell(outcome, docs.get(TASK), facts), ...state.taskBand(outcome, docs.get(TASK), facts) };
}

test('row 61, red-first: two slices of one task each get their own assignment and gate chat, and each closes on its own return', () => {
  const fx = fixture();
  fx.ok(assign('g1-a1', 'G1', 'api'));
  fx.ok(assign('g1-b1', 'G1', 'docs'));
  fx.ok(launched('g1-a1', 'chat-a'));
  fx.ok(launched('g1-b1', 'chat-b'));
  const sessions = () => fx.child().private.gate_sessions.map(entry => [entry.job, entry.assignment, entry.session, Boolean(entry.closed_at)]);
  assert.deepEqual(sessions(), [['api', 'g1-a1', 'session-chat-a', false], ['docs', 'g1-b1', 'session-chat-b', false]]);
  assert.deepEqual(state.validateChild(fx.child()), []);
  const docs = jobBytes(fx.child(), 'docs');
  fx.ok(`return --issue ${TASK} --record ret-a1 --assignment g1-a1 --at-head ${TASK_HEAD}`);
  fx.ok(`gate-session --issue ${TASK} --assignment g1-a1 --closed`);
  const [api, other] = fx.child().private.jobs;
  assert.deepEqual([api.gate.state, api.gate.returns.map(entry => entry.return_id)], ['SUBMITTED', ['ret-a1']]);
  assert.equal(other.gate.state, 'ASSIGNED', 'the other slice is still at work');
  assert.equal(jobBytes(fx.child(), 'docs'), docs);
  assert.deepEqual(sessions().map(entry => entry[3]), [true, false]);
});

test('a slice starts only once every Toolkit copy here reads one; the task\'s own job needs no such release', () => {
  const fx = fixture({ minToolkit: '3.335.0' });
  assert.match(fx.refuses('READERS_NOT_READY', assign('g1-a1', 'G1', 'api')), /min_toolkit must be 3\.\d+\.0 or later \(now 3\.335\.0\)/);
  fx.ok(assign('g1-a1', 'G1', 'main'));
  assert.equal(fx.child().gate.assignment.id, 'g1-a1');
  assert.equal(fx.child().private.jobs, undefined, 'the task\'s own job is stored as it always was');
  assert.match(fx.refuses('ASSIGNMENT_LIVE', assign('g1-a2')), /--slice <name>/, 'the refusal names the way to run a piece beside it');
});

// The #1546 case: PR 1852's builder is on a fix round while the train that carries it needs a review of the file
// both touch.
function trainReview(word = 'PASS') {
  const fx = fixture();
  fx.pr(TASK_PR, TASK_HEAD);
  fx.tracks(TASK_PR);
  fx.ok(assign('g1-fix'), '--for-pr', String(TASK_PR));
  fx.ok(launched('g1-fix', 'builder'));
  fx.pr(TRAIN, TRAIN_HEAD, { body: trainBody([[TASK_PR, TASK_HEAD]]), verdict: word });
  return fx;
}

test('the #1546 case: a train\'s shared-file review runs beside the task\'s fix round, and its PASS leaves the builder\'s job untouched', () => {
  const fx = trainReview();
  const builder = jobBytes(fx.child(), 'main');
  fx.ok(assign('g2-train-1872', 'G2', 'train-1872'));
  fx.ok(launched('g2-train-1872', 'reviewer'));
  assert.deepEqual(boardOf(fx).reason, 'slice main: G1; slice train-1872: G2');
  fx.ok(`return --issue ${TASK} --record g2-train-1872-r1 --assignment g2-train-1872 --at-head ${TRAIN_HEAD}`);
  fx.ok(`return --issue ${TASK} --consume g2-train-1872-r1 --verdict ACCEPT`);
  assert.deepEqual(state.closeDueOf(fx.child()).map(({ entry }) => entry.assignment), ['g2-train-1872'], 'only the reviewer\'s chat is due to close');
  fx.ok(`gate-session --issue ${TASK} --assignment g2-train-1872 --closed`);
  assert.deepEqual(state.closeDueOf(fx.child()), []);
  assert.equal(jobBytes(fx.child(), 'main'), builder, 'the builder\'s gate, chat, trail and fix round are byte for byte as they were');
  const [review] = fx.child().private.jobs;
  assert.deepEqual([review.gate.state, review.review], ['RETIRED', { state: 'PASSED', verdicts: [{ reviewer: 'g2-train-1872', head: TRAIN_HEAD, verdict: 'PASSED' }] }]);
  assert.equal(review.history.at(-1).pr, TRAIN, 'the trail names the train the verdict came from');
  // The builder goes on and returns; its own review is still owed, whatever the train's says.
  fx.ok(`return --issue ${TASK} --record g1-fix-r1 --assignment g1-fix --at-head ${TASK_HEAD}`);
  assert.match(fx.refuses('EVIDENCE_STALE', `return --issue ${TASK} --consume g1-fix-r1 --verdict ACCEPT`), /assign --issue 424 --slice main --role G2/);
});

test('two builders on one task, each with its own pull request, are reviewed, fixed and accepted apart', () => {
  const fx = fixture();
  fx.pr(TASK_PR, TASK_HEAD, { verdict: 'PASS' });
  fx.pr(SECOND_PR, SECOND_HEAD, { verdict: 'FAIL' });
  fx.ok(assign('g1-a1', 'G1', 'main'));
  fx.ok(assign('g1-b1', 'G1', 'docs'));
  fx.tracks(TASK_PR, [SECOND_PR]);
  fx.ok(`return --issue ${TASK} --record ra --assignment g1-a1 --at-head ${TASK_HEAD}`);
  fx.ok(`return --issue ${TASK} --record rb --assignment g1-b1 --at-head ${SECOND_HEAD}`);
  fx.ok(assign('g2-a1', 'G2', 'main'), '--supersede', '--reason', 'review');
  fx.ok(assign('g2-b1', 'G2', 'docs'), '--supersede', '--reason', 'review');
  fx.ok(`return --issue ${TASK} --record sa --assignment g2-a1 --at-head ${TASK_HEAD}`);
  fx.ok(`return --issue ${TASK} --record sb --assignment g2-b1 --at-head ${SECOND_HEAD}`);
  fx.ok(`return --issue ${TASK} --consume sa --verdict ACCEPT`);
  const docs = () => fx.child().private.jobs[0];
  assert.deepEqual([fx.child().gate.state, fx.child().gate.returns.map(entry => entry.verdict)], ['RETIRED', ['ACCEPT', 'ACCEPT']]);
  assert.deepEqual([docs().gate.state, docs().gate.returns.map(entry => entry.verdict)], ['SUBMITTED', [null, null]], 'the other slice\'s returns wait for their own review');
  assert.equal(state.completionAccepted(fx.child()), false);
  fx.refuses('REVIEW_FAILED', `return --issue ${TASK} --consume sb --verdict ACCEPT`);
  fx.ok(`return --issue ${TASK} --consume sb --verdict REOPEN`);
  // The fix round of the failed slice works on its own pull request, whose new head passes.
  const fixed = sha('c0ffee1');
  fx.ok(assign('g1-b2', 'G1', 'docs'), '--supersede', '--reason', 'fix', '--for-pr', String(SECOND_PR));
  Object.assign(fx.github.prs.get(SECOND_PR), { head: fixed, rollupOid: fixed });
  fx.github.commitPulls.set(fixed, [SECOND_PR]);
  fx.github.addComment(SECOND_PR, { body: verdict('PASS', fixed), association: 'OWNER' });
  fx.tracks(TASK_PR, [SECOND_PR]);
  fx.ok(`return --issue ${TASK} --record rb2 --assignment g1-b2 --at-head ${fixed}`);
  fx.ok(assign('g2-b2', 'G2', 'docs'), '--supersede', '--reason', 'review');
  fx.ok(`return --issue ${TASK} --record sb2 --assignment g2-b2 --at-head ${fixed}`);
  fx.ok(`return --issue ${TASK} --consume sb2 --verdict ACCEPT`);
  assert.deepEqual([docs().gate.state, docs().review.state, docs().review.verdicts.at(-1).head], ['RETIRED', 'PASSED', fixed]);
  assert.deepEqual(fx.child().review.verdicts.map(entry => entry.head), [TASK_HEAD], 'the task\'s own review names only its own head');
  assert.equal(state.completionAccepted(fx.child()), true);
});

test('a train review that fails is its own slice\'s verdict: the builder\'s job has none', () => {
  const fx = trainReview('FAIL');
  fx.ok(assign('g2-train-1872', 'G2', 'train-1872'));
  fx.ok(`return --issue ${TASK} --record r1 --assignment g2-train-1872 --at-head ${TRAIN_HEAD}`);
  const builder = jobBytes(fx.child(), 'main');
  fx.refuses('REVIEW_FAILED', `return --issue ${TASK} --consume r1 --verdict ACCEPT`);
  fx.ok(`return --issue ${TASK} --consume r1 --verdict REOPEN`);
  assert.equal(jobBytes(fx.child(), 'main'), builder);
  assert.equal(fx.child().private.jobs[0].review.state, 'NOT_PASSED');
});

// Closure matrix: every command that moves a job, in every state it can move, on the named slice while the task's
// own job is live, then the other way round. The job the command is not for keeps its bytes.
const PREPARE = {
  ASSIGNED: () => {},
  SUBMITTED: (fx, id) => { fx.ok(`return --issue ${TASK} --record ${id}-r1 --assignment ${id} --at-head ${id.endsWith('-main') ? TASK_HEAD : SECOND_HEAD}`); },
  WAITING_OWNER: (fx, id) => { PREPARE.SUBMITTED(fx, id); fx.ok(`return --issue ${TASK} --consume ${id}-r1 --verdict WAITING_OWNER`); },
  RETIRED: (fx, id) => { PREPARE.SUBMITTED(fx, id); fx.ok(`return --issue ${TASK} --consume ${id}-r1 --verdict ACCEPT`); },
  INTERRUPTED: (fx, id, slice) => { fx.ok(`interrupt --issue ${TASK} --slice ${slice} --reason lost`); },
};
const MOVES = [
  ['ASSIGNED', 'G2', (id, slice) => `interrupt --issue ${TASK} --slice ${slice} --reason lost`, 'INTERRUPTED'],
  ['ASSIGNED', 'G2', id => `return --issue ${TASK} --record ${id}-r1 --assignment ${id}`, 'SUBMITTED'],
  ['ASSIGNED', 'G2', id => `gate-session --issue ${TASK} --assignment ${id} --host codex-app --host-session chat-of-${id} --replace --reason wrong-chat`, 'ASSIGNED'],
  ['ASSIGNED', 'G2', (id, slice) => `assign --issue ${TASK} --role G2 --assignment ${id}-next --slice ${slice} --supersede --reason lost`, 'ASSIGNED'],
  ['SUBMITTED', 'G2', id => `return --issue ${TASK} --consume ${id}-r1 --verdict ACCEPT`, 'RETIRED'],
  ['SUBMITTED', 'G2', id => `return --issue ${TASK} --consume ${id}-r1 --verdict REOPEN`, 'ACTIVE'],
  ['SUBMITTED', 'G2', id => `return --issue ${TASK} --consume ${id}-r1 --verdict WAITING_OWNER`, 'WAITING_OWNER'],
  ['SUBMITTED', 'G2', (id, slice) => `reopen --issue ${TASK} --slice ${slice} --reason correction`, 'ACTIVE'],
  ['SUBMITTED', 'G2', id => `gate-session --issue ${TASK} --assignment ${id} --closed`, 'SUBMITTED'],
  ['WAITING_OWNER', 'G2', id => `return --issue ${TASK} --consume ${id}-r1 --verdict ACCEPT --reason answered`, 'RETIRED'],
  ['WAITING_OWNER', 'G2', (id, slice) => `reopen --issue ${TASK} --slice ${slice} --reason answered`, 'ACTIVE'],
  ['RETIRED', 'G2', (id, slice) => `reopen --issue ${TASK} --slice ${slice} --reason correction --assignment ${id}-fix`, 'ASSIGNED'],
  ['RETIRED', 'G2', (id, slice) => `assign --issue ${TASK} --role G0 --assignment ${id}-next --slice ${slice}`, 'ASSIGNED'],
  ['INTERRUPTED', 'G2', (id, slice) => `assign --issue ${TASK} --role G2 --assignment ${id}-next --slice ${slice}`, 'ASSIGNED'],
];
for (const [moved, kept] of [['beta', 'main'], ['main', 'beta']]) {
  test(`one job's command never touches the other: every move on ${moved}, with ${kept} live`, () => {
    for (const [from, role, command, to] of MOVES) {
      const fx = fixture();
      fx.pr(TASK_PR, TASK_HEAD, { verdict: 'PASS' });
      fx.pr(SECOND_PR, SECOND_HEAD, { verdict: 'PASS' });
      fx.tracks(TASK_PR, [SECOND_PR]);
      const id = `g2-${moved}`;
      fx.ok(assign(`g1-${kept}`, 'G1', kept), '--for-pr', String(kept === 'main' ? TASK_PR : SECOND_PR));
      fx.ok(launched(`g1-${kept}`, `chat-${kept}`));
      fx.ok(assign(id, role, moved));
      fx.ok(launched(id, `chat-${moved}`));
      PREPARE[from](fx, id, moved);
      const gateOf = () => (moved === 'main' ? fx.child().gate : fx.child().private.jobs.find(job => job.name === moved).gate);
      assert.equal(gateOf().state, from, 'the state it starts from');
      const before = jobBytes(fx.child(), kept);
      const text = command(id, moved);
      fx.ok(text);
      assert.equal(gateOf().state, to, text);
      assert.equal(jobBytes(fx.child(), kept), before, `${text} left ${kept} as it was`);
      assert.deepEqual(state.validateChild(fx.child()), [], text);
    }
  });
}

test('two jobs never share an assignment, a return ID or a pull request', () => {
  const fx = fixture();
  fx.pr(TASK_PR, TASK_HEAD);
  fx.tracks(TASK_PR);
  fx.ok(assign('g1-a1'), '--for-pr', String(TASK_PR));
  assert.match(fx.refuses('USAGE', assign('g1-a1', 'G1', 'api')), /used before, on slice main/);
  assert.match(fx.refuses('PR_HELD', assign('g1-b1', 'G1', 'api'), '--for-pr', String(TASK_PR)), /belongs to slice main .*--slice main/);
  fx.ok(assign('g1-b1', 'G1', 'api'));
  assert.match(fx.refuses('PR_HELD', `return --issue ${TASK} --record r1 --assignment g1-b1 --at-head ${TASK_HEAD}`), /two jobs never return on one pull request/);
  fx.ok(`return --issue ${TASK} --record r1 --assignment g1-a1 --at-head ${TASK_HEAD}`);
  fx.refuses('RETURN_CONFLICT', `return --issue ${TASK} --record r1 --assignment g1-b1 --at-head ${SECOND_HEAD}`);
  fx.ok(`interrupt --issue ${TASK} --slice api --reason done`);
  assert.match(fx.refuses('USAGE', assign('g1-b1')), /used before, on slice api/, 'an ended job still holds its assignment');
  // The stored document says the same, whoever writes it.
  const doc = fx.child();
  doc.private.jobs[0].gate.assignment.id = 'g1-a1';
  assert.ok(state.validateChild(doc).includes('two jobs of the task must not share an assignment'));
});

test('with two live jobs, a command that names neither is refused; with one it can mean, it runs', () => {
  const fx = fixture();
  fx.ok(assign('g1-a1'));
  fx.ok(assign('g2-b1', 'G2', 'beta'));
  assert.match(fx.refuses('SLICE_UNNAMED', `interrupt --issue ${TASK} --reason lost`), /2 of them \(main, beta\) could take this interrupt/);
  assert.match(fx.refuses('SLICE_UNNAMED', assign('g1-a2'), '--supersede', '--reason', 'lost'), /name one with --slice/);
  fx.refuses('USAGE', `interrupt --issue ${TASK} --slice gamma --reason lost`);
  fx.refuses('ASSIGNMENT_LIVE', assign('g2-b2', 'G2', 'beta'));
  fx.ok(`return --issue ${TASK} --record r1 --assignment g2-b1`);
  fx.ok(`reopen --issue ${TASK} --reason correction`);
  assert.equal(fx.child().private.jobs[0].gate.state, 'ACTIVE', 'only the returned job could be reopened');
  fx.ok(`interrupt --issue ${TASK} --slice main --reason lost`);
  fx.ok(`interrupt --issue ${TASK} --reason lost`);
  assert.deepEqual([fx.child().gate.state, fx.child().private.jobs[0].gate.state], ['INTERRUPTED', 'INTERRUPTED']);
  assert.match(fx.refuses('SLICE_UNNAMED', `interrupt --issue ${TASK} --reason lost`), /none can take this interrupt/);
});

test('--slice goes with assign, reopen and interrupt, and takes a plain name', () => {
  const fx = fixture();
  assert.match(fx.refuses('USAGE', `gate-session --issue ${TASK} --assignment g1-a1 --closed --slice api`), /--slice goes with assign, reopen and interrupt/);
  for (const name of ['Api', 'a b', '-api', 'a'.repeat(41)]) fx.refuses('USAGE', `assign --issue ${TASK} --role G1 --assignment g1-a1`, '--slice', name);
});

test('each job is bound by its own assignment, and a checkpoint of one is never another\'s', () => {
  const fx = fixture();
  fx.ok(assign('g1-a1'));
  fx.ok(assign('g2-b1', 'G2', 'beta'));
  assert.equal(fx.bind('g2-b1', 'reviewer').acting.assignment, 'g2-b1');
  const main = jobBytes(fx.child(), 'main');
  const pass = () => new state.Reconciler({ store: fx.store, reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: REPOSITORY }), mutator: new state.GitHubMutator({ transport: fx.github, repository: REPOSITORY }),
    binding: fx.binding, writer: controller, toolkitVersion: '9.9.9', now: () => new Date(fx.github.clock).toISOString() }).run({ apply: true });
  // Interrupting the builder leaves the reviewer's checkpoint unread, so the next pass still acts on it.
  fx.ok(`interrupt --issue ${TASK} --slice main --reason lost`);
  assert.deepEqual(Object.keys(fx.child().journals_seen || {}), []);
  fx.ok(assign('g1-a2'));
  const findings = pass().findings.map(entry => entry.code);
  assert.ok(findings.includes('GATE_ACTIVE'), findings.join());
  assert.equal(findings.includes('STALE_ASSIGNMENT'), false, 'a live slice\'s checkpoint is not stale');
  assert.deepEqual([fx.child().gate.state, fx.child().private.jobs[0].gate.state], ['ASSIGNED', 'ACTIVE']);
  assert.equal(jobBytes(fx.child(), 'main') === main, false, 'the builder\'s own job moved only by its own commands');
  const refused = fx.run(['bind', '--issue', String(TASK), '--assignment', 'g1-a1', '--session', 'late'], []);
  assert.equal(refused.error?.code, 'STALE_ASSIGNMENT', 'an ended assignment binds nobody');
});

test('each job takes one lane, and each build one build slot', () => {
  const fx = fixture();
  fx.lanes(2);
  fx.ok(assign('g1-a1'));
  fx.ok(launched('g1-a1', 'chat-a'));
  fx.ok(assign('g1-b1', 'G1', 'beta'));
  fx.ok(launched('g1-b1', 'chat-b'));
  const { error } = fx.run(['assign', '--issue', String(OTHER), '--role', 'G0', '--assignment', 'g0-c1']);
  assert.equal(error?.code, 'LANE_CAP', error?.message || 'a third lane was handed out');
  fx.refuses('LANE_CAP', assign('g0-d1', 'G0', 'gamma'));
  // The attention cache the turn-end check reads holds both builds, and each goes when its own job ends.
  assert.equal(fx.run(['attention'], []).error, null);
  const builds = () => cache.readCache(REPOSITORY, { attentionDir: fx.attentionDir }).lanes.builds.map(entry => entry.issue);
  assert.deepEqual(builds(), [TASK, TASK]);
  fx.ok(`interrupt --issue ${TASK} --slice beta --reason lost`);
  assert.deepEqual(builds(), [TASK], 'the other build keeps its slot');
  fx.ok(`gate-session --issue ${TASK} --assignment g1-b1 --closed`);
  fx.ok(`assign --issue ${OTHER} --role G0 --assignment g0-c1`);
});

test('the open build cap counts every slice at build', () => {
  const fx = fixture();
  for (let n = 1; n <= OPEN_PR_CAP - 2; n += 1) fx.pr(100 + n, sha(`1${n}`), { body: `Refs #${900 + n}` });
  fx.ok(assign('g1-a1'));
  fx.ok(assign('g1-b1', 'G1', 'beta'));
  assert.match(fx.refuses('OPEN_PR_CAP', assign('g1-c1', 'G1', 'gamma')), /builds with no PR yet on #424, #424/);
});

test('one pull request stands in for one build of its task, never for two', () => {
  const open = [10, 11].map(number => ({ number, state: 'OPEN', branch: `task/${number}`, author: 'me', head_repo: REPOSITORY, train: [], tasks: [7] }));
  const alone = (prs, ...list) => openPrLoad({ open: open.slice(0, prs), builds: list.map(own => ({ issue: 7, prs: own })), repository: REPOSITORY, isBot: () => false, account: new OwnAccount('me', null) }).builds;
  assert.deepEqual(alone(1, [10], [10]), [7], 'one of the two has no pull request of its own');
  assert.deepEqual(alone(2, [10, 11], [10]), [], 'the one that could take either leaves #10 to the other');
  assert.deepEqual(alone(1, [10]), []);
  assert.deepEqual(alone(0, [], []), [7, 7]);
});

test('the board row names every live job, and a task is not over while one is', () => {
  const fx = fixture();
  fx.ok(assign('g1-a1'));
  assert.equal(boardOf(fx).reason.includes('slice'), false, 'a task with one job reads as it always did');
  fx.ok(assign('g2-b1', 'G2', 'beta'));
  fx.ok(launched('g1-a1', 'chat-a'));
  fx.ok(launched('g2-b1', 'chat-b'));
  assert.equal(boardOf(fx).cell, 'WORKING · IN PROGRESS');
  fx.ok(`return --issue ${TASK} --record r1 --assignment g2-b1`);
  assert.deepEqual([boardOf(fx).reason, boardOf(fx).chore], ['slice main: G1; slice beta: G2 returned, controller\'s step', 'returned']);
  fx.ok(`interrupt --issue ${TASK} --slice main --reason lost`);
  assert.equal(boardOf(fx).reason, 'slice beta: G2 returned, controller\'s step', 'the slice still live leads the row');
});

test('a chat recorded without an ID on one slice never hides another slice\'s finished one', () => {
  const fx = fixture();
  fx.ok(assign('g1-a1'));
  fx.ok(assign('g0-b1', 'G0', 'beta'));
  fx.ok(`gate-session --issue ${TASK} --assignment g0-b1 --host codex-app`);
  fx.ok(`interrupt --issue ${TASK} --slice beta --reason dropped`);
  assert.deepEqual(state.closeDueOf(fx.child()).map(({ entry }) => entry.assignment), ['g0-b1']);
});

test('the moved-head reminder: a review slice that names another pull request does not answer for the task\'s own', () => {
  const { movedHeads } = require('../scripts/toolkit-owed-landing-items.cjs');
  const owed = assignment => movedHeads({ repository: REPOSITORY, transcript: { launches: [], archived: [] }, covered: new Set(), cache: { builders: [{ pr: TASK_PR, issue: TASK }] },
    landing: { moved: [{ number: TASK_PR, head: SECOND_HEAD, from: TASK_HEAD, at: '2026-12-17T00:00:00Z', carried: false }] }, recorded: [{ assignment, issue: TASK, at: '2026-12-17T01:00:00Z', closed: false }] }).items.length;
  assert.equal(owed(`g2-${TASK}-pr${TRAIN}`), 1, 'the train\'s review leaves the task\'s recheck owed');
  assert.equal(owed(`g2-${TASK}-pr${TASK_PR}`), 0);
  assert.equal(owed(`g2-${TASK}-b1`), 0, 'one that names none is the task\'s');
});

test('a takeover and the handover file name every live job with its slice', () => {
  const fx = fixture();
  fx.ok(assign('g1-a1'));
  fx.ok(launched('g1-a1', 'chat-a'));
  fx.ok(assign('g2-b1', 'G2', 'beta'));
  const { TakeoverWork } = require('../../skills/github-program-reconciler/scripts/programme-takeover-work.cjs');
  const work = new TakeoverWork({ store: fx.store, transport: fx.github, repository: REPOSITORY, binding: fx.binding, now: new Date(fx.github.clock).toISOString() });
  const gates = work.openGates(fx.parent(), new Map([[TASK, fx.child()]]), new Map());
  assert.deepEqual(gates.map(gate => [gate.slice, gate.assignment, gate.kind]), [['main', 'g1-a1', 'live'], ['beta', 'g2-b1', 'live']]);
  const text = renderHandover({ issue: TASK, title: 'A task', open: true, chain: [421, TASK], child: fx.child(), findings: [], decisions: [], plan: null, evidence: [], note: null, gate: 'G1', at: 'now' });
  assert.match(text, /gate slice main G1 ASSIGNED \(g1-a1\), slice beta G2 ASSIGNED \(g2-b1\);/);
  assert.match(text, /^- Next action, slice beta: Executor: bind to assignment g2-b1 and start G2$/m);
  const before = stateDigest(fx.child());
  fx.ok(`return --issue ${TASK} --record r1 --assignment g2-b1`);
  assert.notEqual(stateDigest(fx.child()), before, 'a slice\'s return redraws the file');
});

test('the completion of a task waits for every live slice', () => {
  const fx = fixture();
  fx.pr(TASK_PR, TASK_HEAD, { verdict: 'PASS' });
  fx.tracks(TASK_PR);
  fx.ok(assign('g2-a1', 'G2'));
  fx.ok(`return --issue ${TASK} --record r1 --assignment g2-a1 --at-head ${TASK_HEAD}`);
  fx.ok(`return --issue ${TASK} --consume r1 --verdict ACCEPT`);
  assert.equal(state.completionAccepted(fx.child()), true);
  fx.ok(assign('g0-b1', 'G0', 'beta'));
  assert.equal(state.completionAccepted(fx.child()), false, 'a live slice holds the close');
  fx.ok(`interrupt --issue ${TASK} --slice beta --reason dropped`);
  assert.equal(state.completionAccepted(fx.child()), true, 'an ended one does not');
});

test('a patch never writes a slice: only the gate commands do', () => {
  const fx = fixture();
  fx.ok(assign('g2-b1', 'G2', 'beta'));
  const file = path.join(tmp(), 'patch.json');
  fs.writeFileSync(file, JSON.stringify({ private: { jobs: null } }));
  fx.refuses('PATCH_REFUSED', `update --issue ${TASK} --patch`, file);
});

test('a holder order carries --slice for the same three commands', () => {
  for (const op of ['assign', 'reopen', 'interrupt']) assert.ok(holderOrder.OPS[op].optional.includes('slice'), op);
  for (const op of ['return', 'gate-session']) assert.equal([...holderOrder.OPS[op].required, ...holderOrder.OPS[op].optional].includes('slice'), false, op);
});

test('a task keeps a bounded list of slices: the oldest wholly over makes room, a live one never does', () => {
  const fx = fixture();
  // At most 9 chats work at once (the lane cap), so three chats close first: their jobs stay live, their lanes free.
  for (let n = 1; n <= 9; n += 1) fx.ok(assign(`g0-${n}`, 'G0', `s${n}`));
  for (const n of [4, 5, 6]) fx.ok(`gate-session --issue ${TASK} --assignment g0-${n} --closed`);
  for (let n = 10; n <= JOBS_LIMIT; n += 1) fx.ok(assign(`g0-${n}`, 'G0', `s${n}`));
  assert.match(fx.refuses('GATE_STATE', assign('g0-x', 'G0', 'extra')), /none is wholly over/);
  fx.ok(`interrupt --issue ${TASK} --slice s3 --reason dropped`);
  assert.match(fx.refuses('GATE_STATE', assign('g0-x', 'G0', 'extra')), /its chats closed/, 'its chat is still open');
  fx.ok(`gate-session --issue ${TASK} --assignment g0-3 --closed`);
  fx.ok(assign('g0-x', 'G0', 'extra'));
  const names = fx.child().private.jobs.map(job => job.name);
  assert.deepEqual([names.length, names.includes('s3'), names.at(-1)], [JOBS_LIMIT, false, 'extra']);
});

// The first review of slices: whose pull request is whose, and one review owed per job. `sweep` is a real refresh.
const sweep = fx => new state.Reconciler({ store: fx.store, reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: REPOSITORY }), mutator: new state.GitHubMutator({ transport: fx.github, repository: REPOSITORY }),
  binding: fx.binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '9.9.9', refreshFacts: true, now: () => new Date(fx.github.clock).toISOString() }).run({ apply: true });
const run = (fx, command, ...extra) => { fx.github.clock += 60000; return fx.run([...command.split(' '), ...extra]); };
const said = ({ error }) => (error ? `${error.code}: ${error.message}` : 'ran');
const docsOf = fx => new Map([TASK, OTHER, THIRD].map(issue => [issue, fx.child(issue)]));
const twoBuilders = fx => { fx.ok(assign('g1-a1')); fx.ok(assign('g1-b1', 'G1', 'docs')); fx.ok(launched('g1-a1', 'chat-a')); fx.ok(launched('g1-b1', 'chat-b')); };
const journal = (assignment, head) => { const hash = 'a'.repeat(64); return { name: `${assignment}--${hash}.json`, assignment, session_hash: hash, sha: '1', error: null,
  doc: { issue: TASK, assignment, session_hash: hash, route: null, last_error: null, returns: [{ return_id: `${assignment}-r`, verdict_requested: 'READY_FOR_G2', at_head: head }] } }; };

test('H1 control: the task\'s own pull request opens first, and the slice returns on its own', () => {
  const fx = fixture(); twoBuilders(fx);
  fx.pr(TASK_PR, TASK_HEAD); sweep(fx); fx.pr(SECOND_PR, SECOND_HEAD); sweep(fx);
  assert.equal(said(run(fx, `return --issue ${TASK} --record rb --assignment g1-b1 --at-head ${SECOND_HEAD}`)), 'ran');
});

test('H1 proof: the slice\'s pull request opens first, and the slice still returns on its own', () => {
  const fx = fixture(); twoBuilders(fx);
  fx.pr(SECOND_PR, SECOND_HEAD); sweep(fx);
  assert.equal(said(run(fx, `return --issue ${TASK} --record rb --assignment g1-b1 --at-head ${SECOND_HEAD}`)), 'ran');
});

test('H1 proof: nor does it stay refused once the task\'s own job returned on another pull request', () => {
  const fx = fixture(); twoBuilders(fx);
  fx.pr(SECOND_PR, SECOND_HEAD); sweep(fx); fx.pr(TASK_PR, TASK_HEAD); sweep(fx);
  fx.ok(`return --issue ${TASK} --record ra --assignment g1-a1 --at-head ${TASK_HEAD}`);
  assert.equal(said(run(fx, `return --issue ${TASK} --record rb --assignment g1-b1 --at-head ${SECOND_HEAD}`)), 'ran');
});

test('H1 proof: the slice\'s own checkpoint return is captured', () => {
  const fx = fixture(); twoBuilders(fx);
  fx.pr(SECOND_PR, SECOND_HEAD); sweep(fx);
  const { findings } = state.foldJournals(fx.child(), { files: [journal('g1-b1', SECOND_HEAD)] });
  assert.deepEqual(findings.filter(finding => finding.code === 'JOURNAL_INVALID').map(finding => finding.detail), []);
});

// One finished build whose review nobody started, at a cap of two with the other lane at work.
function reviewWaits() {
  const fx = fixture(); fx.lanes(2);
  fx.pr(TASK_PR, TASK_HEAD); fx.tracks(TASK_PR);
  fx.ok(assign('g1-a1'), '--for-pr', String(TASK_PR)); fx.ok(launched('g1-a1', 'chat-a'));
  fx.ok(`assign --issue ${OTHER} --role G0 --assignment g0-o1`);
  fx.ok(`return --issue ${TASK} --record r1 --assignment g1-a1 --at-head ${TASK_HEAD}`);
  return fx;
}
test('M1 control: a new plan on another task leaves the waiting review its lane', () => {
  assert.equal(run(reviewWaits(), `assign --issue ${THIRD} --role G0 --assignment g0-n1`).error?.code, 'LANE_CAP');
});
test('M1 proof: a new slice of the same task leaves it too', () => {
  assert.equal(run(reviewWaits(), assign('g0-n1', 'G0', 'gamma')).error?.code, 'LANE_CAP');
});

test('M1 proof: two finished builds of one task hold two lanes for their reviews, as on two tasks', () => {
  const start = same => {
    const fx = fixture(); const other = same ? TASK : OTHER;
    fx.pr(TASK_PR, TASK_HEAD); fx.pr(SECOND_PR, SECOND_HEAD, same ? {} : { body: `Refs #${OTHER}` });
    fx.tracks(TASK_PR, same ? [SECOND_PR] : []); if (!same) fx.tracks(SECOND_PR, [], OTHER);
    fx.ok(assign('g1-a1'), '--for-pr', String(TASK_PR));
    fx.ok(same ? assign('g1-b1', 'G1', 'docs') : `assign --issue ${OTHER} --role G1 --assignment g1-b1`, '--for-pr', String(SECOND_PR));
    fx.ok(`return --issue ${TASK} --record ra --assignment g1-a1 --at-head ${TASK_HEAD}`);
    fx.ok(`return --issue ${other} --record rb --assignment g1-b1 --at-head ${SECOND_HEAD}`);
    fx.lanes(2);
    return run(fx, `assign --issue ${THIRD} --role G0 --assignment g0-n1`).error?.code ?? 'started';
  };
  assert.deepEqual({ twoTasks: start(false), oneTask: start(true) }, { twoTasks: 'LANE_CAP', oneTask: 'LANE_CAP' });
});

// A train review on its own slice whose verdict is FAIL, returned with no --at-head, beside the task's own job.
function trainReturn(mainReturnHead) {
  const fx = fixture();
  fx.pr(TASK_PR, TASK_HEAD, { verdict: 'PASS' }); fx.tracks(TASK_PR);
  fx.ok(assign('g1-a1'));
  fx.ok(`return --issue ${TASK} --record r1 --assignment g1-a1${mainReturnHead ? ` --at-head ${mainReturnHead}` : ''}`);
  fx.ok(assign('g2-a1', 'G2', 'main'), '--supersede', '--reason', 'review');
  fx.pr(TRAIN, TRAIN_HEAD, { body: trainBody([[TASK_PR, TASK_HEAD]]), verdict: 'FAIL' });
  fx.ok(assign('g2-train-1872', 'G2', 'train-1872'));
  fx.ok(`return --issue ${TASK} --record t1 --assignment g2-train-1872`);
  const refused = run(fx, `return --issue ${TASK} --consume t1 --verdict ACCEPT`).error?.code ?? null;
  return { refused, review: fx.child().private.jobs[0].review };
}
test('M2 control: with the task\'s own return at a head the sweep saw, the slice is not accepted', () => {
  assert.notEqual(trainReturn(TASK_HEAD).refused, null);
});
test('M2 proof: nor at a head no sweep saw yet: one job\'s PASS never accepts another job\'s failed review', () => {
  const { refused, review } = trainReturn(sha('abcdef1'));
  assert.notEqual(refused, null, `the slice was accepted, its review now ${JSON.stringify(review).slice(0, 200)}`);
});

test('L1 proof: a slice never takes the pull request the task\'s own job returned on, swept or not', () => {
  const fx = fixture(); const head = sha('abcdef1');
  fx.pr(TASK_PR, TASK_HEAD); fx.tracks(TASK_PR); fx.ok(assign('g1-a1'));
  Object.assign(fx.github.prs.get(TASK_PR), { head, rollupOid: head }); fx.github.commitPulls.set(head, [TASK_PR]);
  fx.ok(`return --issue ${TASK} --record r1 --assignment g1-a1 --at-head ${head}`);
  fx.ok(assign('g2-a1', 'G2', 'main'), '--supersede', '--reason', 'review');
  assert.equal(run(fx, assign('g1-b1', 'G1', 'beta'), '--for-pr', String(TASK_PR)).error?.code, 'PR_HELD');
});

test('L3 proof: a slice\'s pull request is never given to the task\'s own builder before the slice returns', () => {
  const fx = fixture(); twoBuilders(fx);
  fx.pr(TASK_PR, TASK_HEAD); sweep(fx); fx.pr(SECOND_PR, SECOND_HEAD); sweep(fx);
  const entry = state.prBuilders(fx.parent(), docsOf(fx)).find(item => item.pr === SECOND_PR);
  assert.notEqual(entry?.session, 'session-chat-a');
});

test('a slice\'s pull request opened first: --for-pr on it is taken, and it is nobody\'s until a job names one', () => {
  const fx = fixture(); twoBuilders(fx);
  fx.pr(SECOND_PR, SECOND_HEAD); sweep(fx);
  const builders = () => state.prBuilders(fx.parent(), docsOf(fx)).map(entry => [entry.pr, entry.session]);
  const status = number => state.renderPrStatusBlockBody(number, fx.github.prs.get(number).head, [{ issue: TASK, child: fx.child() }]).split('\n')[3];
  assert.deepEqual(builders(), [], 'either builder may have opened it');
  assert.match(status(SECOND_PR), /Gate - · Review none yet/);
  fx.pr(TASK_PR, TASK_HEAD); sweep(fx);
  fx.ok(`return --issue ${TASK} --record ra --assignment g1-a1 --at-head ${TASK_HEAD}`);
  // The task's own builder named its pull request, so the one left is the only other builder's.
  assert.deepEqual(builders(), [[TASK_PR, 'session-chat-a'], [SECOND_PR, 'session-chat-b']]);
  assert.match(status(SECOND_PR), /Gate G1 ASSIGNED · Review none yet/);
  fx.ok(assign('g1-b2', 'G1', 'docs'), '--supersede', '--reason', 'fix', '--for-pr', String(SECOND_PR));
  fx.ok(launched('g1-b2', 'chat-b2'));
  assert.deepEqual(builders(), [[TASK_PR, 'session-chat-a'], [SECOND_PR, 'session-chat-b2']]);
  assert.deepEqual(state.validateChild(fx.child()), []);
});

test('a review slice on the pull request a builder is still at never locks that builder out of its own return', () => {
  const fx = fixture();
  fx.ok(assign('g1-a1')); fx.ok(launched('g1-a1', 'chat-a'));
  fx.pr(TASK_PR, TASK_HEAD, { verdict: 'PASS' }); sweep(fx);
  fx.ok(assign('g2-r1', 'G2', 'review'));
  fx.ok(`return --issue ${TASK} --record r1 --assignment g2-r1 --at-head ${TASK_HEAD}`);
  fx.ok(assign('g2-r2', 'G2', 'second'));
  fx.refuses('PR_HELD', `return --issue ${TASK} --record r2 --assignment g2-r2 --at-head ${TASK_HEAD}`);
  fx.ok(`return --issue ${TASK} --record ra --assignment g1-a1 --at-head ${TASK_HEAD}`);
  fx.ok(`return --issue ${TASK} --consume r1 --verdict ACCEPT`);
  assert.deepEqual([fx.child().gate.state, fx.child().review.verdicts], ['SUBMITTED', []], 'the builder\'s own review is still its own');
});

// The task's own builder returned at a head no sweep has seen, as any return does until the next pass.
function unseenReturn(head = sha('abcdef1')) {
  const fx = fixture();
  fx.pr(TASK_PR, TASK_HEAD); fx.tracks(TASK_PR); fx.ok(assign('g1-a1'));
  Object.assign(fx.github.prs.get(TASK_PR), { head, rollupOid: head }); fx.github.commitPulls.set(head, [TASK_PR]);
  fx.ok(`return --issue ${TASK} --record r1 --assignment g1-a1 --at-head ${head}`);
  return fx;
}

test('whose pull request is whose is read live: a pushed-over head, a stacked one, a train\'s and a failed read', () => {
  const head = sha('abcdef1');
  const start = (change, ...extra) => { const fx = unseenReturn(head); change(fx); return { fx, ran: run(fx, assign('g1-b1', 'G1', 'beta'), ...(extra.length ? extra : ['--for-pr', String(TASK_PR)])) }; };
  // The pull request moved on after the return: the commit is still its own.
  const moved = start(fx => Object.assign(fx.github.prs.get(TASK_PR), { head: sha('abcdef2') }));
  assert.equal(moved.ran.error?.code, 'PR_HELD');
  // One stacked on it holds the commit too, and is free for the slice.
  const stacked = start(fx => {
    Object.assign(fx.github.prs.get(TASK_PR), { head: sha('abcdef2') });
    fx.pr(SECOND_PR, SECOND_HEAD); fx.github.prs.get(SECOND_PR).base = `task/${TASK_PR}`;
    fx.github.commitPulls.set(head, [SECOND_PR, TASK_PR]);
  }, '--for-pr', String(SECOND_PR));
  assert.equal(stacked.ran.error, null, stacked.ran.error?.message);
  assert.deepEqual(stacked.fx.child().private.pr_heads, [{ pr: TASK_PR, head }, { pr: TASK_PR, head: TASK_HEAD }], 'what was read is kept, an older head before the newest');
  // A return at another job's pull request is refused there too.
  const { fx } = start(() => {}, '--reason', 'unused');
  assert.equal(fx.child().private.jobs, undefined);
  fx.ok(assign('g1-b1', 'G1', 'beta'));
  const next = sha('abcdef3');
  Object.assign(fx.github.prs.get(TASK_PR), { head: next }); fx.github.commitPulls.set(next, [TASK_PR]);
  fx.refuses('PR_HELD', `return --issue ${TASK} --record rb --assignment g1-b1 --at-head ${next}`);
  // Unreadable: nothing is written, and the same command runs once GitHub answers.
  const request = fx.github.request.bind(fx.github);
  fx.github.request = (method, url, ...rest) => (/\/commits\/[0-9a-f]{40}\/pulls/.test(url) ? { status: 503, json: null, error: 'HTTP 503' } : request(method, url, ...rest));
  fx.refuses('GH_FAILED', `return --issue ${TASK} --record rb --assignment g1-b1 --at-head ${next}`);
  fx.github.request = request;
  // A train is nobody's own pull request: two slices may each review a shared file of it.
  fx.pr(TRAIN, TRAIN_HEAD, { body: trainBody([[TASK_PR, TASK_HEAD]]) });
  for (const name of ['train-a', 'train-b']) {
    fx.ok(assign(`g2-${name}`, 'G2', name));
    fx.ok(`return --issue ${TASK} --record ${name}-r1 --assignment g2-${name} --at-head ${TRAIN_HEAD}`);
  }
});

test('a return that names no head is judged by its own job\'s pull request, and one with none is only sent back', () => {
  const fx = fixture();
  fx.pr(TASK_PR, TASK_HEAD, { verdict: 'PASS' }); fx.pr(SECOND_PR, SECOND_HEAD, { verdict: 'PASS' }); fx.tracks(TASK_PR, [SECOND_PR]);
  fx.ok(assign('g1-a1'));
  fx.ok(assign('g2-b1', 'G2', 'beta'));
  fx.ok(`return --issue ${TASK} --record rb --assignment g2-b1`);
  assert.match(fx.refuses('PR_AMBIGUOUS', `return --issue ${TASK} --consume rb --verdict ACCEPT`), /slice beta of #424 holds no pull request of its own.*--at-head/);
  fx.ok(`return --issue ${TASK} --consume rb --verdict REOPEN`);
  assert.deepEqual([fx.child().private.jobs[0].gate.state, fx.child().private.jobs[0].review.verdicts], ['ACTIVE', []]);
  // The task's own job is held to the same rule; once its builder named its pull request, its review is judged by that.
  fx.ok(`return --issue ${TASK} --record ra --assignment g1-a1`);
  fx.refuses('PR_AMBIGUOUS', `return --issue ${TASK} --consume ra --verdict ACCEPT`);
  fx.ok(`return --issue ${TASK} --consume ra --verdict REOPEN`);
  fx.ok(`return --issue ${TASK} --record ra2 --assignment g1-a1 --at-head ${TASK_HEAD}`);
  fx.ok(assign('g2-a1', 'G2', 'main'), '--supersede', '--reason', 'review');
  fx.ok(`return --issue ${TASK} --record sa --assignment g2-a1`);
  fx.ok(`return --issue ${TASK} --consume sa --verdict ACCEPT`);
  assert.deepEqual(fx.child().review.verdicts.map(entry => entry.head), [TASK_HEAD]);
});

test('the queue page, the takeover\'s free lanes and the attention cache count the same reviews due, one per slice', () => {
  const fx = fixture();
  fx.pr(TASK_PR, TASK_HEAD); fx.pr(SECOND_PR, SECOND_HEAD); fx.tracks(TASK_PR, [SECOND_PR]);
  fx.ok(assign('g1-a1'), '--for-pr', String(TASK_PR)); fx.ok(assign('g1-b1', 'G1', 'docs'), '--for-pr', String(SECOND_PR));
  fx.ok(`return --issue ${TASK} --record ra --assignment g1-a1 --at-head ${TASK_HEAD}`);
  fx.ok(`return --issue ${TASK} --record rb --assignment g1-b1 --at-head ${SECOND_HEAD}`);
  fx.lanes(3);
  const now = new Date(fx.github.clock).toISOString();
  assert.deepEqual(state.reviewsDue(fx.parent(), docsOf(fx), now), [TASK, TASK]);
  fx.output = '';
  cli.main(['show', '--queue'], fx.deps());
  assert.match(fx.output, /Reviews that go first: #424 slice main, #424 slice docs \(a finished build waits\)/);
  assert.equal(fx.run(['attention'], []).error, null);
  assert.deepEqual(cache.readCache(REPOSITORY, { attentionDir: fx.attentionDir }).lanes.reviews, [TASK, TASK]);
  // One lane is left for a new plan; a fix round of one of the two takes the place of its own review, not the other's.
  fx.ok(`assign --issue ${OTHER} --role G0 --assignment g0-o1`);
  const { error } = run(fx, `assign --issue ${THIRD} --role G0 --assignment g0-n1`);
  assert.match(error?.message || '', /The review of #424 slice main, #424 slice docs goes before/);
  // The review findings name each slice with its own pull request.
  const due = sweep(fx).findings.filter(entry => entry.code === 'REVIEW_DUE').map(entry => entry.detail);
  assert.ok(due.some(text => text.includes(`PR #${TASK_PR}, slice main`)) && due.some(text => text.includes(`PR #${SECOND_PR}, slice docs`)), due.join(' | ') || 'no REVIEW_DUE');
});
