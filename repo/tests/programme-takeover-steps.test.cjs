'use strict';

// The steps of a takeover after its claim (programme-takeover-steps.cjs), through the real commands: which starts wait for
// them and which never do, who marks them, and what a damaged or older record reads as. Red on the parent of the change:
// a claim said "Takeover done", every start passed at once, and no record said what was still owed.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { catalogue, fixture, gate, state, world, wroteNothing, PREFIX, MINUTE, NEW, controller } = require('./programme-takeover-fixture.cjs');
const readers = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs');
const steps = require('../../skills/github-program-reconciler/scripts/programme-takeover-steps.cjs');

const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const temporary = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takeover-steps-')); temps.push(dir); return dir; };
const LOCAL = n => `local_00000000-0000-4000-8000-00000000000${n}`;
const HEAD = 'c'.repeat(40);
const HAND = steps.IDS.filter(id => id !== 'numbers').join(',');
const AS = session => ['--controller', '--session', session];
const launched = n => ({ host: 'claude-code', session: LOCAL(n), computer: { id: 'a'.repeat(12) }, active: true });
const live = fx => fx.parentDoc().private.takeovers.at(-1);

// A world whose parent NEW has just taken over, so every step is open.
function taken(tasks = { 501: doc => doc, 502: doc => doc }, prepare = () => {}) {
  const fx = world(tasks);
  prepare(fx);
  const done = fx.takeover();
  assert.equal(done.error, null, done.error?.message);
  fx.marks = (argv = [], session = NEW, extra) => fx.run(['takeover-steps', ...argv, ...(session ? AS(session) : [])], extra);
  fx.assign = (role, id, argv = [], { issue = 501, session = NEW, prefix = null } = {}) => fx.run(['assign', '--issue', String(issue), '--role', role, '--assignment', id, ...argv, ...AS(session), ...(prefix ? ['--prefix', prefix] : [])]);
  fx.parentIs = change => fx.aside(() => fx.other().mutate('parent', 421, { writer: { session: NEW, prefix: PREFIX }, change: doc => change(structuredClone(doc)) }));
  fx.stepsAre = value => fx.parentIs(doc => { const entry = doc.private.takeovers.at(-1); if (value === undefined) delete entry.steps; else entry.steps = value; return doc; });
  fx.child = issue => fx.aside(() => fx.other().read('child', issue)).doc;
  fx.claim = done.result;
  return fx;
}
const retired = role => doc => { const next = gate(`${role.toLowerCase()}-old`, role, launched(1))(doc); next.lifecycle = 'ACTIVE'; next.gate.state = 'RETIRED'; return next; };
const interrupted = doc => { doc.gate.state = 'INTERRUPTED'; return doc; };
const REPLACE = ['--supersede', '--reason', 'the old chat is gone'];

test('red-first: a claim keeps an open list, says it is not done, and names each step with its command and the one that marks them', () => {
  const fx = taken();
  assert.deepEqual(live(fx).steps, {});
  assert.deepEqual(steps.IDS, ['numbers', 'gates', 'orientation', 'findings', 'sweep', 'shards', 'memory', 'table', 'scheduled', 'land']);
  assert.match(fx.claim.done_line, /^Takeover claimed, not done yet: .*; open steps: numbers, gates, orientation, findings, sweep, shards, memory, table, scheduled, land; /);
  assert.deepEqual(fx.claim.steps.open, steps.IDS);
  assert.equal(fx.claim.steps.lines.length, 10);
  for (const line of fx.claim.steps.lines) assert.match(line, /^\d+\. .* \([a-z]+\): .*\. See (?:`node "[^"]+"|the takeover playbook's step 9g)/, line);
  assert.match(fx.claim.next_action, /takeover-steps --done gates,orientation,findings,sweep,shards,memory,table,scheduled,land .*takeover-steps --skip <ids> --reason "<why>"/);
  // Only what this run read as empty is offered ready made: no gate chats here, no ready merges; never the numbers.
  assert.match(fx.claim.steps.ready_made, /takeover-steps --done gates,land --reason "the takeover read it as empty"/);
});

// Each start on #501 while all ten steps are open.
const lane = 'INT-TK501-';
const returned = (fx, id = 'g1-old') => { const back = fx.run(['return', '--issue', '501', '--record', `${id}-r1`, '--assignment', id, '--at-head', HEAD, ...AS(controller.session)]); assert.equal(back.error, null, back.error?.message); };
const REFUSED = [
  ['a new plan', {}, fx => fx.assign('G0', 'g0-new')],
  ['a new build', {}, fx => fx.assign('G1', 'g1-new')],
  ['a finished build reopened as a new build', { 501: retired('G1') }, fx => fx.run(['reopen', '--issue', '501', '--reason', 'more to do', '--assignment', 'g1-more', ...AS(NEW)])],
  ['a finished plan reopened as a build', { 501: retired('G0') }, fx => fx.run(['reopen', '--issue', '501', '--reason', 'next gate', '--role', 'G1', '--assignment', 'g1-more', ...AS(NEW)])],
  ['a build that replaces one assigned and never launched', { 501: gate('g1-old', 'G1') }, fx => fx.assign('G1', 'g1-new', REPLACE)],
  ['a plan that replaces one assigned and never launched', { 501: gate('g0-old', 'G0') }, fx => fx.assign('G0', 'g0-new', REPLACE)],
  ['a build after one stopped before it was launched', { 501: doc => interrupted(gate('g1-old', 'G1')(doc)) }, fx => fx.assign('G1', 'g1-new')],
  ['the successor of a build that was stopped at work', { 501: doc => interrupted(gate('g1-old', 'G1', launched(1))(doc)) }, fx => fx.assign('G1', 'g1-new')],
  ['the successor of a plan that was stopped at work', { 501: doc => interrupted(gate('g0-old', 'G0', launched(1))(doc)) }, fx => fx.assign('G0', 'g0-new')],
  ['a plan over a running build', { 501: gate('g1-old', 'G1', launched(1)) }, fx => fx.assign('G0', 'g0-new', REPLACE)],
  ['a build over a returned build', { 501: gate('g1-old', 'G1', launched(1)) }, fx => fx.assign('G1', 'g1-new', REPLACE), fx => returned(fx)],
  ['a build started over a running plan', { 501: gate('g0-old', 'G0', launched(1)) }, fx => fx.assign('G1', 'g1-new', REPLACE)],
  ['a second build on a slice of its own beside a running one', { 501: gate('g1-old', 'G1', launched(1)) }, fx => fx.assign('G1', 'g1-new', ['--slice', 'second']), fx => { fx.binding.min_toolkit = readers.PARALLEL_JOBS_READERS_SINCE; }],
];
const PASSES = [
  ['a review of a returned build', { 501: gate('g1-old', 'G1', launched(1)) }, fx => fx.assign('G2', 'g2-new', ['--supersede', '--reason', 'its review']), fx => returned(fx)],
  ['a fix round on the task\'s open pull request', {}, fx => fx.assign('G1', 'g1-fix', ['--for-pr', '900']), fx => fx.github.addPr(900, { head: HEAD, body: 'Refs #501' })],
  ['a build that replaces one that was launched', { 501: gate('g1-old', 'G1', launched(1)) }, fx => fx.assign('G1', 'g1-new', REPLACE)],
  ['a plan that replaces one that was launched', { 501: gate('g0-old', 'G0', launched(1)) }, fx => fx.assign('G0', 'g0-new', REPLACE)],
  ['a build whose chat was recorded closed before the claim, as the claim says', { 501: gate('g1-old', 'G1', { ...launched(1), closed: true }) }, fx => fx.assign('G1', 'g1-new', REPLACE)],
  ['a fix round over a returned build, on its open pull request', { 501: gate('g1-old', 'G1', launched(1)) }, fx => fx.assign('G1', 'g1-fix', ['--for-pr', '900', ...REPLACE]), fx => { fx.github.addPr(900, { head: HEAD, body: 'Refs #501' }); returned(fx); }],
  ['a fix round over a stopped build, on its open pull request', { 501: doc => interrupted(gate('g1-old', 'G1', launched(1))(doc)) }, fx => fx.assign('G1', 'g1-fix', ['--for-pr', '900']), fx => fx.github.addPr(900, { head: HEAD, body: 'Refs #501' })],
  ['a build whose chat bound itself, with no launch recorded', { 501: gate('g1-old', 'G1') }, fx => fx.assign('G1', 'g1-new', REPLACE), fx => {
    const bound = fx.run(['bind', '--issue', '501', '--assignment', 'g1-old', '--session', 'builder-1']);
    assert.equal(bound.error, null, bound.error?.message);
  }],
  ['a start on the owner\'s record', {}, fx => fx.assign('G1', 'g1-new', ['--queue-skip', `${PREFIX}900`])],
  ['a task with queue number 0', {}, fx => fx.assign('G1', 'g1-new'), fx => fx.aside(() => fx.other().mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, outcomes: doc.outcomes.map(outcome => (outcome.issue === 501 ? { ...outcome, order: 0, urgent: true } : outcome)) }) }))],
  ['a lane controller\'s start on its own task', {}, fx => fx.assign('G1', 'g1-new', [], { session: 'lane-1', prefix: lane }), fx => {
    fx.aside(() => fx.other().mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, outcomes: doc.outcomes.map(outcome => (outcome.issue === 501 ? { ...outcome, owner_prefix: lane } : outcome)) }) }));
    const claimed = fx.run(['claim', '--issue', '501', '--lane', '--session', 'lane-1', '--prefix', lane, '--controller']);
    assert.equal(claimed.error, null, claimed.error?.message);
  }],
  ['an assignment already issued, sent again', { 501: gate('g1-old', 'G1') }, fx => fx.assign('G1', 'g1-old')],
];
const starts = ([, tasks, , prepare]) => taken({ 501: doc => doc, 502: doc => doc, ...tasks }, fx => { if (prepare) { prepare(fx); fx.wait(60); } });

for (const row of REFUSED) {
  test(`red-first: while steps are open, ${row[0]} is refused with the steps and the command, and starts after the last mark`, () => {
    const fx = starts(row);
    const before = JSON.stringify(fx.child(501));
    const run = row[2](fx);
    assert.equal(run.error?.code, 'TAKEOVER_OPEN', run.error?.message ?? 'it started');
    assert.match(run.error.message, /^G[01] not assigned on #501: new plans and builds start last in a takeover, and 10 of its 10 steps are open: numbers, gates, orientation, findings, sweep, shards, memory, table, scheduled, land\. /);
    assert.match(run.error.message, /`node "[^"]+programme\.cjs" takeover-steps --done gates,/);
    assert.match(run.error.message, /a review \(G2\), a fix round \(--for-pr <n>\).*Nothing was written\.$/);
    wroteNothing(fx, run, row[0]);
    assert.equal(JSON.stringify(fx.child(501)), before);
    assert.equal(fx.marks(['--done', HAND]).error, null);
    const after = row[2](fx);
    assert.equal(after.error, null, `after the last mark: ${after.error?.message}`);
  });
}

for (const row of PASSES) {
  test(`while steps are open, ${row[0]} starts at once and settles no step`, () => {
    const fx = starts(row);
    const run = row[2](fx);
    assert.equal(run.error, null, run.error?.message);
    assert.deepEqual(steps.openSteps(fx.parentDoc()), steps.IDS);
  });
}

test('one start held by open steps and by an unstarted agent UAT is refused once, naming both', () => {
  const fx = taken({ 501: doc => doc, 502: doc => ({ ...doc, lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 22, state: 'MERGED' }, uat: { state: 'PENDING', at_head: HEAD } }) });
  const id = state.findingId('reconcile', 'AGENT_UAT_UNSTARTED', 502, HEAD);
  fx.parentIs(doc => ({ ...doc, attention: [{ id, source: 'reconcile', code: 'AGENT_UAT_UNSTARTED', issue: 502, head: HEAD, state: 'new', first_seen: fx.now(), changed_at: fx.now() }] }));
  const both = fx.assign('G1', 'g1-new');
  assert.equal(both.error?.code, 'TAKEOVER_OPEN');
  assert.match(both.error.message, /held for a second reason too: G1 not assigned: the agent UAT of #502 at ccccccc has not started/);
  assert.equal(fx.marks(['--done', HAND]).error, null);
  assert.equal(fx.assign('G1', 'g1-new').error?.code, 'AGENT_UAT_UNSTARTED', 'the other reason still holds it alone');
});

test('steps are marked in any order; the last mark reports each one, and the numbers settle themselves', () => {
  const fx = taken();
  const listed = fx.marks([], null);
  assert.equal(listed.error, null, listed.error?.message);
  wroteNothing(fx, listed, 'the list');
  assert.match(listed.result, /^Takeover of #421 at epoch 2: claimed, not done yet, 10 of 10 steps open\.\n1\. Queue numbers \(numbers\): open\. .*Now: every open task has its own; `node .* settles it\n2\. /s);
  const first = fx.marks(['--done', 'land,gates', '--reason', 'read as empty']);
  assert.match(first.result, /claimed, not done yet, 7 of 10 steps open\./);
  assert.deepEqual(steps.openSteps(fx.parentDoc()), ['orientation', 'findings', 'sweep', 'shards', 'memory', 'table', 'scheduled']);
  assert.deepEqual(live(fx).steps.land, { state: 'done', note: 'read as empty', at: live(fx).steps.land.at });
  assert.equal(fx.marks(['--skip', 'memory', '--reason', 'the owner tidied it today']).error, null);
  // A step marked done may be marked skipped, and the other way, while the list is open.
  assert.equal(fx.marks(['--skip', 'land', '--reason', 'nothing is ready']).error, null);
  const last = fx.marks(['--done', 'orientation,findings,sweep,shards,table,scheduled']);
  assert.match(last.result, /^Takeover done: the steps of #421 at epoch 2 are settled \(8 done, 2 skipped\)\. New plans and builds may start \(in a Projects chat, once its extras are done too\)\.\n1\. Queue numbers: done \(every open task has its own \(\d+\)\)\n/);
  assert.match(last.result, /\n7\. Memory tidy: skipped \(the owner tidied it today\)\n.*\n10\. Ready merges: skipped \(nothing is ready\)\n$/s);
  // Over: a further mark says so and writes nothing.
  const over = fx.marks(['--skip', 'land', '--reason', 'again']);
  assert.equal(over.error, null);
  wroteNothing(fx, over, 'a mark after the end');
  assert.match(over.result, /Nothing was marked \(land\)\./);
});

test('the queue numbers stay open while the task list is not read or a task has none, and settle once it is right', () => {
  const fx = taken();
  const { QueueNumberReader } = require('../../skills/github-program-reconciler/scripts/programme-number.cjs');
  const { read } = QueueNumberReader.prototype;
  QueueNumberReader.prototype.read = () => { throw new state.ProgrammeError('GH_FAILED', 'refused'); };
  let failed;
  try { failed = fx.marks(['--done', HAND]); } finally { QueueNumberReader.prototype.read = read; }
  assert.equal(failed.error, null, failed.error?.message);
  assert.match(failed.result, /claimed, not done yet, 1 of 10 steps open\.\n1\. Queue numbers \(numbers\): open\. .*The task list was not read \(GH_FAILED\), so it stays open/);
  assert.equal(fx.assign('G1', 'g1-new').error?.code, 'TAKEOVER_OPEN');
  fx.github.addIssue(599, { parent: 421 });
  assert.match(fx.marks().result, /no queue number: #599/);
  assert.deepEqual(steps.openSteps(fx.parentDoc()), ['numbers']);
  fx.github.issues.get(599).state = 'closed';
  assert.match(fx.marks().result, /^Takeover done: /);
});

test('a mark is refused, and writes nothing, without a reason to skip, by hand on the numbers, for an unknown step or by anyone but the holder', () => {
  const fx = taken();
  for (const [argv, words, session, code] of [
    [['--skip', 'memory'], /--skip needs --reason/], [['--skip', 'memory', '--reason', '  '], /--reason/],
    [['--done', 'numbers'], /never marked by hand/], [['--done', 'gates,numbers'], /never marked by hand/],
    [['--done', 'gate'], /knows no step/], [['--done', ''], /--done/], [['--done', 'gates,'], /knows no step/],
    [['--done', 'gates', '--skip', 'land', '--reason', 'x'], /not both/], [['--reason', 'x'], /--reason goes with/],
    [['--done', 'gates', '--reason', 'x'.repeat(201)], /at most 200 characters/],
    [['--done', 'gates', '--reason', `token ghp_${'a'.repeat(36)}`], /shaped like a secret/],
    [['--done', 'gates', '--issue', '501'], /takes only/],
    [['--done', 'gates'], /./, controller.session, 'STALE_WRITER'], [['--done', 'gates'], /./, 'someone-else', 'STALE_WRITER'],
  ]) {
    const run = fx.marks(argv, session ?? NEW);
    assert.equal(run.error?.code, code || 'USAGE', `${argv.join(' ')}: ${run.error?.message ?? run.result}`);
    assert.match(run.error.message, words);
    wroteNothing(fx, run, argv.join(' '));
  }
  const unnamed = fx.run(['takeover-steps', '--done', 'gates', '--session', NEW]);
  assert.ok(unnamed.error, 'a mark needs --controller');
  wroteNothing(fx, unnamed, 'a mark with no --controller');
  assert.equal(fx.run(['show', '--parent', '--done', 'gates']).error?.code, 'USAGE', 'and the options belong to this command alone');
  assert.deepEqual(live(fx).steps, {});
});

test('a record with no list is an older claim and holds nothing; a damaged one reads as open and heals on the next mark', () => {
  const older = taken();
  older.stepsAre(undefined);
  assert.match(older.marks([], null).result, /claimed by an older Toolkit, no list kept/);
  assert.match(older.run(['attention']).result, /claimed by an older Toolkit, no list kept/);
  const marked = older.marks(['--done', 'gates']);
  assert.match(marked.result, /claimed by an older Toolkit, no list kept\.\nNothing was marked \(gates\)\./);
  assert.doesNotMatch(marked.result, /done:/);
  assert.equal(older.assign('G1', 'g1-new').error, null);
  for (const damaged of [null, [], ['gates'], 'done', 7, true, { gates: 'done' }, { gates: { state: 'done' } }, { gates: { state: 'skipped', note: '', at: '2026-11-01T00:00:00.000Z' } }, { gates: { state: 'open', at: '2026-11-01T00:00:00.000Z' } }]) {
    const fx = taken();
    fx.stepsAre(damaged);
    assert.equal(fx.assign('G1', 'g1-new').error?.code, 'TAKEOVER_OPEN', JSON.stringify(damaged));
    assert.deepEqual(steps.openSteps(fx.parentDoc()), steps.IDS, JSON.stringify(damaged));
    assert.match(fx.marks(['--done', HAND]).result, /^Takeover done: /, JSON.stringify(damaged));
  }
});

// #2068 row 60, the first review's M4: with every other step marked, a takeover said it was done and the computer's
// scheduled tasks had not been looked at.
test('red-first: a takeover that left out the scheduled tasks ends with that step open; one claimed before the step existed is not asked for it', () => {
  const others = HAND.split(',').filter(id => id !== 'scheduled').join(',');
  const fx = taken();
  assert.match(fx.marks(['--done', others]).result, /claimed, not done yet, 1 of 10 steps open\.\n[^]*\n9\. Scheduled tasks \(scheduled\): open\. .*the takeover playbook's step 9g/);
  assert.equal(fx.assign('G1', 'g1-new').error?.code, 'TAKEOVER_OPEN');
  assert.match(fx.marks(['--skip', 'scheduled', '--reason', 'this app runs no such tasks']).result, /^Takeover done: /);
  assert.equal(fx.assign('G1', 'g1-new').error, null);
  // An older claim: finished it stays finished, unfinished it ends on its own nine.
  for (const early of [others, 'gates']) {
    const older = taken();
    older.parentIs(doc => { delete doc.private.takeovers.at(-1).step_list; return doc; });
    assert.match(older.marks([], null).result, /9 of 9 steps open\.\n[^]*\n9\. Ready merges/);
    older.marks(['--done', early]);
    if (early !== others) { assert.equal(steps.openSteps(older.parentDoc()).includes('scheduled'), false); older.marks(['--done', others]); }
    assert.match(older.marks([], null).result, /^Takeover done: [^]*\n9\. Ready merges: done/);
    assert.equal(older.assign('G1', 'g1-new').error, null);
    older.wait(60);
    assert.equal(older.takeover([], { session: 'desk-controller-3' }).result.steps.left ?? null, null, 'and the next claim says nothing was left');
  }
});

test('the list counts for its own claim alone: a moved epoch ends it, and the next claim says what was left and starts afresh', () => {
  const fx = taken();
  fx.marks(['--done', 'gates,land']);
  fx.marks(['--skip', 'memory', '--reason', 'tidied today']);
  fx.wait(60);
  const next = fx.takeover([], { session: 'desk-controller-3' });
  assert.equal(next.error, null, next.error?.message);
  assert.equal(next.result.steps.left, 'The last takeover (epoch 2) left open: orientation, findings, sweep, shards, table, scheduled; skipped: memory (tidied today)');
  const { takeovers } = fx.parentDoc().private;
  assert.deepEqual(takeovers.map(entry => Object.hasOwn(entry, 'steps')), [false, true]);
  assert.deepEqual(takeovers.at(-1).steps, {});
  assert.equal(fx.marks(['--done', HAND]).error?.code, 'STALE_WRITER', 'the replaced controller marks nothing');
  // Another claim that kept no list (an older copy's) ends this one too.
  fx.rivalClaims();
  assert.equal(steps.takeoverOf(fx.parentDoc()).kept, 'older');
});

test('red-first: update-parent cannot write the takeover record, whole or by clearing what holds it', () => {
  const fx = taken();
  const patch = value => { const file = path.join(temporary(), 'patch.json'); fs.writeFileSync(file, JSON.stringify(value)); return file; };
  for (const value of [{ private: { takeovers: [] } }, { private: { takeovers: null } }, { private: { takeovers: [{ comment_id: 1, from_epoch: 1 }], note: 'x' } }]) {
    const run = fx.run(['update-parent', '--patch', patch(value), ...AS(NEW)]);
    assert.equal(run.error?.code, 'PATCH_REFUSED', JSON.stringify(value));
    assert.match(run.error.message, /takeover-steps marks its steps/);
    wroteNothing(fx, run, JSON.stringify(value));
  }
  const cleared = fx.run(['update-parent', '--patch', patch({ private: null }), ...AS(NEW)]);
  assert.ok(cleared.error, 'clearing private is refused');
  assert.deepEqual(live(fx).steps, {});
});

test('one holder order marks the steps and then assigns; an order that assigns first is refused whole, its rehearsal too', () => {
  let orders = 0;
  const run = (fx, ops, extra = []) => {
    orders += 1;
    const file = path.join(temporary(), 'order.json');
    fs.writeFileSync(file, JSON.stringify({ schema: 'toolkit.programme-holder-order.v1', order_id: `steps-order-${orders}`, parent_issue: 421, holder_session: NEW, epoch: 2, expires_at: new Date(fx.github.clock + 60 * MINUTE).toISOString(), record: 'steps test', ops }));
    return fx.run(['run-order', '--order', file, '--session', NEW, '--json', ...extra], { orderClock: () => fx.github.clock });
  };
  const mark = { command: 'takeover-steps', done: HAND, reason: 'all read' };
  const assign = { command: 'assign', issue: 501, role: 'G1', assignment: 'g1-new' };
  for (const extra of [['--dry-run'], []]) {
    const fx = taken();
    const early = run(fx, [assign, mark], extra);
    assert.match(JSON.stringify([early.error?.message, early.result]), /TAKEOVER_OPEN|new plans and builds start last/);
    assert.deepEqual(live(fx).steps, {}, 'an order refused in its rehearsal writes nothing');
    const good = run(fx, [mark, assign], extra);
    assert.equal(good.error, null, good.error?.message);
    assert.equal(fx.child(501).gate.assignment?.id ?? null, extra.length ? null : 'g1-new');
  }
  const fx = taken();
  for (const bad of [{ command: 'takeover-steps', skip: 'memory' }, { command: 'takeover-steps', done: 'numbers' }, { command: 'takeover-steps', done: 'nope' }]) {
    const refused = run(fx, [{ command: 'update', issue: 501, patch: { next_action: 'x' } }, bad]);
    assert.ok(refused.error, JSON.stringify(bad));
    wroteNothing(fx, refused, JSON.stringify(bad));
  }
});

test('the stored attention line never reads as clear while steps are open, and reads as before once they are settled', () => {
  const fx = taken();
  fx.parentIs(doc => ({ ...doc, attention: [] }));
  assert.match(fx.run(['attention']).result, /^Attention: takeover claimed, not done yet \(open: numbers, gates, .*; run takeover-steps\); findings: /);
  fx.marks(['--done', HAND]);
  assert.match(fx.run(['attention']).result, /^Attention: clear/);
});

test('the same steps hold and settle on the public state branch', () => {
  const fx = fixture({ backend: 'branch', outcomes: catalogue([501, 502]) });
  const done = fx.takeover();
  assert.equal(done.error, null, done.error?.message);
  const assign = () => fx.run(['assign', '--issue', '501', '--role', 'G1', '--assignment', 'g1-new', ...AS(NEW)]);
  assert.equal(assign().error?.code, 'TAKEOVER_OPEN');
  assert.match(fx.run(['takeover-steps', '--done', HAND, ...AS(NEW)]).result, /^Takeover done: /);
  assert.equal(assign().error, null);
});
