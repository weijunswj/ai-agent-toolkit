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

// The live case: a parent issue with a long hand-written page and older children, governed once before
// and turned off since, so the store still holds that period's task files but no parent record.
function world(t, tasks, { page = HAND, refuse = catalogue => catalogue, sweepLater = false } = {}) {
  const ctx = merged(t);
  const binding = state.validateBinding(JSON.parse(fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8')));
  const github = new FakeGitHub({ repository: REPOSITORY, store: STORE });
  github.addIssue(PARENT, { title: 'Programme: automation', body: page });
  github.addIssue(11, { title: 'Older finished task', body: 'Done long ago.', state: 'closed', parent: PARENT });
  github.addIssue(12, { title: 'Older open task', body: `${TASK}\nOpened by hand.\n`, parent: PARENT });
  github.addIssue(13, { title: 'Task of the earlier governance period', body: TASK, parent: PARENT });
  github.addIssue(14, { title: 'Nested under an older task', body: 'A detail.', parent: 12 });
  github.addIssue(41, { title: 'The tests check never fails', body: `${TASK}\n<!-- toolkit-weakness:0123456789ab -->\n`, parent: PARENT });
  github.addIssue(42, { title: 'The lint check skips files', body: `${TASK}\n<!-- toolkit-weakness:ba9876543210 -->\n`, parent: PARENT });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => '2026-11-01T00:00:00.000Z', toolkitVersion: '3.200.0' });
  store.write('child', 13, state.newChild({ repository: REPOSITORY, outcome: { issue: 13, class: 'COMMITTED', parent: PARENT, order: 1 } }), { sha: null, previous: null });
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
  const sweep = () => { github.login = BOT; sweeps.push(programme(['refresh', '--scheduled', '--json'])); github.login = 'owner'; };
  const readers = {
    appReader: appAnswer(true),
    parentHolder: root => cli.ownerParentHolder(root, deps()),
    parentSeed: (root, catalogue) => steps.seedParent(root, refuse(catalogue), { spawn: (node, [script, ...args]) => {
      assert.equal(path.basename(script), 'programme.cjs');
      return programme(args);
    } }),
    sweepStarter: slug => { assert.equal(slug, REPOSITORY); if (!sweepLater) sweep(); return true; },
    sweepRunReader: () => null,
    parentPageReader: (slug, issue) => github.issues.get(issue).body,
  };
  return { ctx, github, sweeps, sweep, setup: (more = {}) => setupRun(ctx, { ...readers, ...more }), parent: () => store.read('parent', PARENT).doc, records: () => new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).answers(ctx.id) };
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
  assert.match(done.out, /^\*\*Governance is set up for example-owner\/example-repo\.\*\*$/m);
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
  assert.match(stopped.out, /^Stopped: the parent's programme state could not be written: Toolkit's own check refused the record, because task 1 in its list is missing parent \(STATE_INVALID\)\. Fix: say setup toolkit to update Toolkit, then say toolkit governance; if it stops here again, report this line as a Toolkit fault, since trying again will not help\.$/m);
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
  for (const answer of [{}, { code: 'PASS_RUNNING', message: 'lock C:/Users/example/x.lock' }, { code: 'STATE_CONFLICT' }, { code: 'STATE_READBACK_MISMATCH' }, { code: 'GH_FAILED', message: `reading ${STORE} failed` }]) assert.match(said('write', answer), /Fix: say toolkit governance again in a moment\.$/, JSON.stringify(answer));
  for (const answer of [invalid('outcomes[1].issue 41 is listed twice'), { code: 'GH_AUTH' }, { code: 'STATE_STORE_UNVERIFIED', message: `The state store ${STORE} was not used` }, { code: 'STORE_NOT_PRIVATE', message: STORE }, { code: 'GOVERNANCE_NOT_READY' }, { code: 'BINDING_INVALID', message: STORE }, { code: 'ROLE_REFUSED' }]) {
    for (const action of ['write', 'read']) assert.doesNotMatch(said(action, answer), /again in a moment/, `${action} ${JSON.stringify(answer)}`);
  }
  assert.match(said('write', invalid('outcomes[1].issue 41 is listed twice')), /because task 2 in its list: issue 41 is listed twice \(STATE_INVALID\)/);
  assert.match(said('write', invalid('outcome 41: parent 9 is not the programme parent or a catalogued outcome')), /because task #41: parent 9 is not /);
  // A check holding anything but plain words (a repository, an address, a folder, markup) is left out.
  for (const check of [`${STORE} is odd`, 'owner@example.com is odd', 'C:\\Users\\example is odd', '`x` is odd', '<b>x</b>', 'a\nb', 'a'.repeat(400)]) {
    assert.match(said('write', invalid(check)), /^Stopped: the parent's programme state could not be written: Toolkit's own check refused the record \(STATE_INVALID\)\. /, check);
  }
  for (const answer of [invalid('x'), { code: 'STATE_STORE_UNVERIFIED', message: STORE }, { code: 'PASS_RUNNING', message: 'lock C:/Users/example/x.lock' }, { code: `x ${STORE}`, message: STORE }]) assert.doesNotMatch(said('write', answer), /example/);
});
