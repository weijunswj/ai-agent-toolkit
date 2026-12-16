'use strict';

// Governance setup step 7 from end to end: the parent's programme state written by the programme's own
// command (init-parent --apply --setup) and the page drawn by its own cloud sweep, against the fake
// GitHub and store. Nothing between setup and the programme is stood in for, so a list the programme
// refuses fails here.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const journey = require(path.join(scripts, 'toolkit-governance-journey.cjs'));
const steps = require(path.join(scripts, 'toolkit-governance-steps.cjs'));
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { merged, setupRun, appAnswer } = require('./support/governance-setup-fixture.cjs');

const REPOSITORY = 'example-owner/example-repo';
const STORE = 'example-owner/example-store';
const PARENT = 3;
const BOT = 'example-bot';
const CLOUD = Object.freeze({ GITHUB_ACTIONS: 'true', TOOLKIT_PROGRAMME_CLOUD_SWEEP: '1', SWEEP_LOGIN: BOT });
const HAND = `# Automation programme\n\nKept by hand.\n\n## DECISIONS\n\n${Array.from({ length: 160 }, (_, i) => `- Decision ${i + 1}: ${'the reason for it, in words. '.repeat(7)}`).join('\n')}\n\n## Children\n\n- [x] #11\n- [ ] #12\n`;
const TASK = '## What\n\nA check that always passes.\n\n## DONE WHEN\n\n- [ ] The check can fail.\n';

const OLDER = [
  [11, { title: 'Older finished task', body: 'Done long ago.', state: 'closed' }],
  [12, { title: 'Older open task', body: `${TASK}\nOpened by hand.\n` }],
  [13, { title: 'Task of the earlier governance period', body: TASK }],
  [14, { title: 'Nested under an older task', body: 'A detail.', parent: 12 }],
  [41, { title: 'The tests check never fails', body: `${TASK}\n<!-- toolkit-weakness:0123456789ab -->\n` }],
  [42, { title: 'The lint check skips files', body: `${TASK}\n<!-- toolkit-weakness:ba9876543210 -->\n` }],
];
const DONE = /^Done: the App is set up and the first sweep drew parent issue #3\.$/m;
const RUNNING = /^Running: the first sweep is drawing parent issue #3\./m;

// The live case: a parent issue with a long hand-written page and older children, governed once before
// and turned off since, so the store still holds that period's task files but no parent record.
function world(t, tasks, { page = HAND, refuse = catalogue => catalogue, sweepLater = false, children = OLDER } = {}) {
  const ctx = merged(t);
  const binding = state.validateBinding(JSON.parse(fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8')));
  const github = new FakeGitHub({ repository: REPOSITORY, store: STORE });
  github.addIssue(PARENT, { title: 'Programme: automation', body: page });
  for (const [number, issue] of children) github.addIssue(number, { parent: PARENT, ...issue });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => '2026-11-01T00:00:00.000Z', toolkitVersion: '3.200.0' });
  if (children === OLDER) store.write('child', 13, state.newChild({ repository: REPOSITORY, outcome: { issue: 13, class: 'COMMITTED', parent: PARENT, order: 1 } }), { sha: null, previous: null });
  new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).keep(ctx.id, { merged: ctx.commit, protection: 'done', shown: ['permissions', 'app'], tasks });

  const deps = (environment = {}) => ({ transport: github, binding, originUrl: `https://github.com/${REPOSITORY}.git`, repoRoot: ctx.repo, toolkitVersion: '3.316.0', lockFile: null, leasePause: () => {}, environment });
  // The programme's own entry, as its process runs it: its arguments, its exit code and its error line.
  const programme = args => {
    let stdout = '', stderr = '';
    const io = { stdout: { write: text => { stdout += text; } }, stderr: { write: text => { stderr += text; } } };
    try { return { status: cli.main(args, { ...deps(args[0] === 'refresh' ? CLOUD : {}), ...io }), stdout, stderr }; }
    catch (error) { return { status: 2, stdout, stderr: `${stderr}${error.code || 'FAIL'}: ${error.message}\n` }; }
  };
  const sweeps = [];
  let starts = 0;
  const sweep = () => { github.login = BOT; sweeps.push(programme(['refresh', '--scheduled', '--json'])); github.login = 'owner'; };
  const readers = {
    appReader: appAnswer(true),
    parentHolder: root => cli.ownerParentHolder(root, deps()),
    parentSeed: (root, catalogue) => steps.seedParent(root, refuse(catalogue), { spawn: (node, [script, ...args]) => {
      assert.equal(path.basename(script), 'programme.cjs');
      return programme(args);
    } }),
    sweepStarter: slug => { assert.equal(slug, REPOSITORY); starts += 1; if (!sweepLater) sweep(); return true; },
    sweepRunReader: () => null,
    parentPageReader: (slug, issue) => github.issues.get(issue).body,
  };
  // GitHub's list of sweep runs: the setup merge's own run, then one finished run per sweep setup started.
  // `ahead` is how far this computer's clock runs ahead of GitHub's.
  const finishedRuns = ({ ahead = 0 } = {}) => () => ({ status: 'completed', conclusion: 'success', url: `https://github.com/${REPOSITORY}/actions/runs/${starts + 1}`,
    created_at: new Date(Date.now() - ahead - (starts ? 0 : 5 * 60000)).toISOString() });
  return { ctx, github, store, seed: readers.parentSeed, sweeps, finishedRuns, sweep, setup: (more = {}) => setupRun(ctx, { ...readers, ...more }), parent: () => store.read('parent', PARENT).doc, records: () => new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).answers(ctx.id) };
}

for (const [name, tasks] of [
  ['filed CI tasks', [{ issue: 42, first: false }, { issue: 41, first: true }]],
  ['one filed task named by two weaknesses', [{ issue: 42, first: false }, { issue: 41, first: false }, { issue: 41, first: true }]],
  ['no filed task', []],
]) test(`step 7 writes the parent through init-parent and its first sweep draws the page: ${name}`, async t => {
  const w = world(t, tasks);
  const done = await w.setup();
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /^Done: the App is set up and the first sweep drew parent issue #3\.$/m);
  assert.match(done.out, /^\*\*Governance is on for example-owner\/example-repo, but setup is not finished: 4 steps left\.\*\*$/m);
  const [sweep] = w.sweeps;
  assert.equal(w.sweeps.length, 1);
  assert.equal(sweep.status, 0, sweep.stdout + sweep.stderr);
  const doc = w.parent();
  assert.equal(doc.fence.holder_session, state.SETUP_HOLDER);
  const order = [...doc.outcomes].sort((a, b) => a.order - b.order);
  assert.ok(order.every(outcome => outcome.parent === PARENT), JSON.stringify(order));
  if (tasks.length) {
    assert.deepEqual(order.slice(0, 2).map(outcome => [outcome.issue, outcome.priority]), [[41, 'P0'], [42, undefined]], 'the task a held setting waits for goes first');
  }
  assert.deepEqual(order.map(outcome => outcome.issue).sort((a, b) => a - b), [11, 12, 13, 41, 42], 'every child is catalogued once; a nested task joins once its own parent is listed');
  const page = w.github.issues.get(PARENT).body;
  assert.match(page, /programme-state:BEGIN /);
  assert.ok(page.includes('- Decision 160: '), 'the hand-written page stays');
  for (const issue of [12, 13, 41, 42]) assert.ok(page.includes(`#${issue}`), `#${issue} is on the page`);
  assert.deepEqual(w.records(), {}, 'finished: the setup answers are forgotten');
});

// What an earlier governance period left, drawn by its own setup and settled by its own sweeps: { page, record }.
async function earlier(t, options = {}) {
  const old = world(t, [], options);
  await old.setup();
  old.sweep();
  return { page: old.github.issues.get(PARENT).body, record: old.parent() };
}

// Step 7's wait always has an input that ends it: governance off and on again with nothing changed on the
// tasks draws the very same status block, so this setup's own finished sweep ends the wait, not the block.
const open = numbers => numbers.map(number => [number, { title: `Open task ${number}`, body: TASK }]);
for (const [name, children] of [['no', []], ['one', open([12])], ['three', open([12, 13, 14])]]) test(`governance turned off and on again with nothing changed finishes once this setup's sweep ends: ${name} open tasks`, async t => {
  const { page: left } = await earlier(t, { children });
  const w = world(t, [], { page: left, children });
  const sweepRunReader = w.finishedRuns();
  assert.match((await w.setup({ sweepRunReader })).out, RUNNING);
  const done = await w.setup({ sweepRunReader });
  assert.match(done.out, DONE, done.out);
  assert.equal(journey.drawnBlock(w.github.issues.get(PARENT).body), journey.drawnBlock(left), 'the same tasks draw the same block');
  assert.equal(w.sweeps.length, 1);
});

test('this setup\'s sweep run is told from older runs by GitHub\'s times, so a wrong clock here never keeps step 7 waiting', async t => {
  const children = open([12]);
  const w = world(t, [], { page: (await earlier(t, { children })).page, children });
  const sweepRunReader = w.finishedRuns({ ahead: 3 * 60000 });
  assert.match((await w.setup({ sweepRunReader })).out, RUNNING);
  const done = await w.setup({ sweepRunReader });
  assert.match(done.out, DONE, done.out);
});

test('a page that grew too long to draw since the earlier period still stops, though its old block is there', async t => {
  const children = open([12]);
  const { page: left } = await earlier(t, { children });
  const page = left.replace('## DECISIONS\n', `## DECISIONS\n\n${'More words kept by hand. '.repeat(1060)}\n`);
  assert.ok(page.length > 60000 && page.length < 65536, String(page.length));
  const w = world(t, [], { page, children });
  const sweepRunReader = w.finishedRuns();
  for (let round = 0; round < 3; round += 1) {
    assert.match((await w.setup({ sweepRunReader })).out, RUNNING);
    const stopped = await w.setup({ sweepRunReader });
    assert.match(stopped.out, /^Stopped: the first sweep finished \(success\) without drawing parent issue #3 /m, stopped.out);
  }
  // Shortened, the next run finishes: the hold ends with the sweep that draws the page.
  w.github.issues.get(PARENT).body = left;
  let last = await w.setup({ sweepRunReader });
  if (RUNNING.test(last.out)) last = await w.setup({ sweepRunReader });
  assert.match(last.out, DONE, last.out);
});

test('a run that finished with success but swept nothing is no drawing of an unchanged page', async t => {
  const children = open([12]);
  const w = world(t, [], { page: (await earlier(t, { children })).page, children, sweepLater: true });
  const sweepRunReader = w.finishedRuns();
  assert.match((await w.setup({ sweepRunReader })).out, RUNNING);
  assert.match((await w.setup({ sweepRunReader })).out, /^Stopped: the first sweep finished \(success\) without drawing parent issue #3 /m);
});

// The page is noted before this setup starts its sweep, whatever happened to the parent record first.
test('an earlier page is never read as this setup\'s drawing before its sweep ran: a kept record, an unreadable page, a lost answer', async t => {
  const { page: left, record } = await earlier(t);
  const tasks = [{ issue: 41, first: true }];
  const finish = async (name, w, more = {}) => {
    const sweepRunReader = () => null;
    const waiting = await w.setup({ sweepRunReader, ...more });
    assert.match(waiting.out, RUNNING, `${name}: ${waiting.out}`);
    assert.match((await w.setup({ sweepRunReader })).out, RUNNING, `${name}: a later run still waits`);
    w.sweep();
    const done = await w.setup({ sweepRunReader: w.finishedRuns() });
    assert.match(done.out, DONE, `${name}: ${done.out}`);
  };
  const keptRecord = world(t, tasks, { page: left, sweepLater: true });
  keptRecord.store.write('parent', PARENT, record, { sha: null, previous: null });
  await finish('the store kept the parent record', keptRecord);

  const unreadable = world(t, tasks, { page: left, sweepLater: true });
  let reads = 0;
  await finish('the page could not be read', unreadable, { parentPageReader: () => (reads++ ? left : null) });

  const lost = world(t, tasks, { page: left, sweepLater: true });
  const stopped = await lost.setup({ parentSeed: (root, catalogue) => { assert.equal(lost.seed(root, catalogue).ok, true); return { ok: false, code: null, message: '' }; } });
  assert.match(stopped.out, /^Stopped: the parent's programme state could not be written: the programme command gave no answer\./m, stopped.out);
  await finish('the write landed but its answer was lost', lost);
});

// A page an earlier governance period drew still shows its status block: it is not this setup's drawing.
test('a status block left from an earlier governance period is never read as drawn; the first sweep draws over it', async t => {
  const old = world(t, []);
  await old.setup();
  const left = old.github.issues.get(PARENT).body;
  const w = world(t, [{ issue: 41, first: true }], { page: left, sweepLater: true });
  const waiting = await w.setup();
  assert.match(waiting.out, /^Running: the first sweep is drawing parent issue #3\./m, waiting.out);
  assert.match((await w.setup()).out, /^Running: the first sweep is drawing parent issue #3\./m, 'a later run still waits for this setup\'s sweep');
  w.sweep();
  const done = await w.setup();
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /^Done: the App is set up and the first sweep drew parent issue #3\.$/m);
  assert.notEqual(journey.drawnBlock(w.github.issues.get(PARENT).body), journey.drawnBlock(left));
});

test('a refused parent record is said with its failing check, never as something to try again; the next run finishes', async t => {
  let faulty = true;
  const refuse = catalogue => (faulty ? { outcomes: catalogue.outcomes.map(({ parent, ...outcome }) => outcome) } : catalogue);
  const w = world(t, [{ issue: 42, first: false }, { issue: 41, first: true }], { refuse });
  const stopped = await w.setup();
  assert.equal(stopped.code, 2, stopped.out);
  assert.match(stopped.out, /^Stopped: the parent's programme state could not be written: Toolkit's own check refused the record, because task 1 in its list is missing parent \(STATE_INVALID\)\.\n\n\*\*Next: say setup toolkit to update Toolkit, then say toolkit governance; if it stops here again, report this line as a Toolkit fault, since trying again will not help\.\*\*$/m);
  assert.doesNotMatch(stopped.out, /in a moment/);
  assert.deepEqual(journey.ownerTextProblems(stopped.out), []);
  assert.equal(w.parent(), null, 'nothing was written');
  // The answers and the filed tasks stay, so the run after the fix finishes with nothing to repair.
  faulty = false;
  const done = await w.setup();
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /^Done: the App is set up and the first sweep drew parent issue #3\.$/m);
});

test('step 7 says to try again only for what can pass by itself, and never repeats a private name', () => {
  const invalid = check => ({ code: 'STATE_INVALID', message: `The parent state document for #3 is invalid: ${check}. If a newer Toolkit wrote it, refresh Toolkit` });
  const said = (action, answer) => journey.stoppedLine(...journey.parentStopped(action, answer));
  for (const answer of [{}, { code: 'PASS_RUNNING', message: 'lock C:/Users/example/x.lock' }, { code: 'STATE_CONFLICT' }, { code: 'STATE_READBACK_MISMATCH' }, { code: 'GH_FAILED', message: `reading ${STORE} failed` }]) assert.match(said('write', answer), /\*\*Next: say toolkit governance again in a moment\.\*\*$/, JSON.stringify(answer));
  for (const answer of [invalid('outcomes[1].issue 41 is listed twice'), { code: 'GH_AUTH' }, { code: 'STATE_STORE_UNVERIFIED', message: `The state store ${STORE} was not used` }, { code: 'STORE_NOT_PRIVATE', message: STORE }, { code: 'GOVERNANCE_NOT_READY' }, { code: 'BINDING_INVALID', message: STORE }, { code: 'ROLE_REFUSED' }]) {
    for (const action of ['write', 'read']) assert.doesNotMatch(said(action, answer), /again in a moment/, `${action} ${JSON.stringify(answer)}`);
  }
  assert.match(said('write', invalid('outcomes[1].issue 41 is listed twice')), /because task 2 in its list: issue 41 is listed twice \(STATE_INVALID\)/);
  assert.match(said('write', invalid('outcome 41: parent 9 is not the programme parent or a catalogued outcome')), /because task #41: parent 9 is not /);
  // A check holding anything but plain words (a repository, an address, a folder, markup) is left out.
  for (const check of [`${STORE} is odd`, 'owner@example.com is odd', 'C:\\Users\\example is odd', '`x` is odd', '<b>x</b>', 'a\nb', 'a'.repeat(400)]) {
    assert.match(said('write', invalid(check)), /^Stopped: the parent's programme state could not be written: Toolkit's own check refused the record \(STATE_INVALID\)\.\n/, check);
  }
  for (const answer of [invalid('x'), { code: 'STATE_STORE_UNVERIFIED', message: STORE }, { code: 'PASS_RUNNING', message: 'lock C:/Users/example/x.lock' }, { code: `x ${STORE}`, message: STORE }]) assert.doesNotMatch(said('write', answer), /example/);
});
