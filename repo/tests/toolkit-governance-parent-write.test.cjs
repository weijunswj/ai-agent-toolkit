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
// `tasks` null: step 5 has not run yet, and runs on the merged `files`.
function world(t, tasks, { page = HAND, refuse = catalogue => catalogue, sweepLater = false, children = OLDER, files = {} } = {}) {
  const ctx = merged(t, { files });
  const binding = state.validateBinding(JSON.parse(fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8')));
  const github = new FakeGitHub({ repository: REPOSITORY, store: STORE });
  github.addIssue(PARENT, { title: 'Programme: automation', body: page });
  for (const [number, issue] of children) github.addIssue(number, { parent: PARENT, ...issue });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => '2026-11-01T00:00:00.000Z', toolkitVersion: '3.200.0' });
  if (children === OLDER) store.write('child', 13, state.newChild({ repository: REPOSITORY, outcome: { issue: 13, class: 'COMMITTED', parent: PARENT, order: 1 } }), { sha: null, previous: null });
  new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).keep(ctx.id, { merged: ctx.commit, shown: ['permissions', 'app'], ...(tasks ? { protection: 'done', tasks } : {}) });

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
    sweepStarter: slug => { assert.equal(slug, REPOSITORY); starts += 1; if (!sweepLater) sweep(); return { ok: true }; },
    sweepRunReader: () => null,
    parentPageReader: (slug, issue) => github.issues.get(issue).body,
  };
  // GitHub's list of sweep runs: the setup merge's own run, then one finished run per sweep setup started.
  // `ahead` is how far this computer's clock runs ahead of GitHub's.
  const finishedRuns = ({ ahead = 0 } = {}) => () => ({ status: 'completed', conclusion: 'success', url: `https://github.com/${REPOSITORY}/actions/runs/${starts + 1}`,
    created_at: new Date(Date.now() - ahead - (starts ? 0 : 5 * 60000)).toISOString() });
  return { ctx, github, store, seed: readers.parentSeed, sweeps, finishedRuns, sweep, setup: (more = {}) => setupRun(ctx, { ...readers, ...more }), parent: () => store.read('parent', PARENT).doc, records: () => new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).answers(ctx.id) };
}

// The GitHub command line tool as the weakness filer runs it (`gh api <endpoint> --method <M> [--input -]`),
// answered by the fake GitHub with gh's own exit code and error line.
const ghOver = github => (file, args, options) => {
  const [api, endpoint, , method] = args;
  assert.equal(api, 'api');
  const answer = github.request(method, endpoint, options.input === undefined ? undefined : JSON.parse(options.input));
  return answer.status < 300 ? { status: 0, stdout: JSON.stringify(answer.json), stderr: '' } : { status: 1, stdout: '', stderr: `gh: ${answer.json.message} (HTTP ${answer.status})\n` };
};

// Step 5 on GitHub Free, its CI weaknesses filed by the real weakness filer through `gh api` on the fake GitHub.
function step5Readers(w) {
  const weakness = require(path.join(scripts, 'toolkit-governance-weakness.cjs'));
  const security = () => ({ ok: true, binding: { status: 'ok', text: fs.readFileSync(path.join(w.ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') }, visibility: 'private', allow_auto_merge: false, delete_branch_on_merge: 'enabled', alerts: 'enabled', security_updates: 'enabled',
    secret_scanning: 'not-on-plan', push_protection: 'not-on-plan', code_scanning: 'not-on-plan', private_reporting: 'not-on-plan', advanced_codeql: null });
  return { rulesetReader: () => ({ ok: false, reason: 'plan-has-no-rulesets' }), protectionReader: () => ({ ok: false, reason: 'plan-has-no-protection' }), securityReader: security,
    weaknessTasks: new weakness.WeaknessTasks({ request: (method, endpoint, input) => weakness.ghRequest(method, endpoint, input, { spawn: ghOver(w.github) }) }) };
}

// PR 2133 G2 L1: step 5 names an open task again and leaves one the controller moved where it is; step 7
// then lists only the tasks still under the parent, so the first sweep never moves it back.
test('a filed task the controller moved under another task keeps its place through steps 5 and 7', async t => {
  // A Dependabot file that misses npm: a CI weakness step 5 files for the controller, filed before as #41.
  const files = { '.github/dependabot.yml': 'version: 2\nupdates:\n  - package-ecosystem: "github-actions"\n    directory: "/"\n    schedule:\n      interval: "weekly"\n', 'package.json': '{"name":"example","version":"1.0.0"}\n' };
  const key = require(path.join(scripts, 'toolkit-governance-weakness.cjs')).keyOf({ kind: 'dependabot-ecosystem', check: null, file: '.github/dependabot.yml' });
  const children = OLDER.map(([number, issue]) => [number, number === 41 ? { ...issue, body: `${TASK}\n<!-- toolkit-weakness:${key} -->\n` } : issue]);
  const w = world(t, null, { children, files });
  w.github.link(12, 41);
  const catalogues = [];
  const done = await w.setup({ ...step5Readers(w), parentSeed: (root, catalogue) => { catalogues.push(catalogue); return w.seed(root, catalogue); } });
  assert.match(done.out, /Already filed as #41, still open\./, done.out);
  assert.match(done.out, DONE, done.out);
  assert.deepEqual(catalogues.map(catalogue => catalogue.outcomes.map(outcome => outcome.issue)), [[]], 'the moved task is not listed under the parent');
  assert.equal(w.github.issues.get(41).parent, 12, 'the sweep left it under the task the controller chose');
  // A nested task joins the catalogue once its own parent is listed: on the next sweep, where it is.
  w.sweep();
  assert.equal(w.github.issues.get(41).parent, 12);
  assert.equal(w.parent().outcomes.find(outcome => outcome.issue === 41)?.parent, 12, 'catalogued where it is');
});

for (const [name, tasks] of [
  ['filed CI tasks', [{ issue: 42 }, { issue: 41 }]],
  ['one filed task named by two weaknesses', [{ issue: 42 }, { issue: 41 }, { issue: 41 }]],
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
  assert.ok(doc.outcomes.every(outcome => outcome.parent === PARENT), JSON.stringify(doc.outcomes));
  if (tasks.length) {
    assert.deepEqual(doc.outcomes.filter(outcome => outcome.order !== 0), [], 'setup gives no task a queue number: the first controller does');
  }
  assert.deepEqual(doc.outcomes.map(outcome => outcome.issue).sort((a, b) => a - b), [11, 12, 13, 41, 42], 'every child is catalogued once; a nested task joins once its own parent is listed');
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

// The sweep holds a page and still ends green, with a warning on the run: for markers damaged by hand (a
// stored finding), and for a page a newer Toolkit drew (a TOOLKIT_REF pin; its run report only). Neither
// page is drawn, so setup never says Done for it, and finishes once the page is put right.
const HOLDS = [
  ['damaged markers', page => page.replace(/<!-- AI-AGENT-TOOLKIT:programme-state:END CURRENT -->\n?/, '')],
  ['a newer Toolkit', page => page.replace(/(<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN [A-Z]+ v2 toolkit=)[^ ]+/g, '$19.0.0')],
];
for (const [why, hold] of HOLDS) {
  test(`a page the sweep held for ${why} is not accepted as drawn, though its run ended green`, async t => {
    // The earlier period ended before #41 was filed; its page shows a revision this setup's record reaches.
    const old = world(t, [], { children: OLDER.filter(([number]) => number !== 41) });
    await old.setup();
    const left = old.github.issues.get(PARENT).body;
    const held = hold(left);
    assert.notEqual(held, left);
    const w = world(t, [{ issue: 41 }], { page: held });
    const sweepRunReader = w.finishedRuns();
    let said = await w.setup({ sweepRunReader });
    if (RUNNING.test(said.out)) said = await w.setup({ sweepRunReader });
    assert.doesNotMatch(said.out, DONE, said.out);
    assert.match(said.out, /^Stopped: the first sweep finished \(success\) without drawing parent issue #3 /m, said.out);
    assert.equal(w.github.issues.get(PARENT).body, held, 'the sweep held the page as it was');
    assert.ok(!/#41\b/.test(held), 'the held page leaves the task out');
    // Put right, the next run draws the page and finishes.
    w.github.issues.get(PARENT).body = left;
    let last = await w.setup({ sweepRunReader });
    if (RUNNING.test(last.out)) last = await w.setup({ sweepRunReader });
    assert.match(last.out, DONE, last.out);
  });
}

// The two other checks on an unchanged page: this setup's run must have succeeded, and must be listed.
test('an unchanged page is not accepted as drawn after a failed run, or after an older green run with none of setup\'s own listed', async t => {
  const children = open([12]);
  const { page: left } = await earlier(t, { children });
  const failed = world(t, [], { page: left, children });
  const red = () => ({ ...failed.finishedRuns()(), conclusion: 'failure' });
  assert.match((await failed.setup({ sweepRunReader: red })).out, RUNNING);
  const stopped = await failed.setup({ sweepRunReader: red });
  assert.match(stopped.out, /^Stopped: the first sweep finished \(failure\) without drawing parent issue #3 /m, stopped.out);

  const older = world(t, [], { page: left, children });
  const before = { status: 'completed', conclusion: 'success', url: `https://github.com/${REPOSITORY}/actions/runs/1`, created_at: new Date(Date.now() - 30 * 60000).toISOString() };
  assert.match((await older.setup({ sweepRunReader: () => before })).out, RUNNING);
  // Past the wait, with only the run from before setup listed: no run of setup's own drew the page.
  const kept = older.records();
  new journey.JourneyRecords({ registryOptions: older.ctx.registryOptions }).keep(older.ctx.id, { sweep_started: new Date(Date.parse(kept.sweep_started) - (journey.SWEEP_WAIT_MINUTES + 1) * 60000).toISOString() });
  const none = await older.setup({ sweepRunReader: () => before });
  assert.match(none.out, /^Stopped: no sweep run started in 15 minutes, so parent issue #3 was not drawn\./m, none.out);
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
  const tasks = [{ issue: 41 }];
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
  // The earlier period ended before its newest task was filed.
  const old = world(t, [], { children: OLDER.slice(0, -1) });
  await old.setup();
  const left = old.github.issues.get(PARENT).body;
  const w = world(t, [{ issue: 41 }], { page: left, sweepLater: true });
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
  const w = world(t, [{ issue: 42 }, { issue: 41 }], { refuse });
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

// PR 2133 G2 L2: an evidence store that refuses writes for good names its cause and what to do; only what
// passes by itself (GitHub's rate limit, a server error) says to try again. GitHub's answers as it gives them.
for (const [name, answer, stop, next] of [
  ['archived', { status: 403, json: { message: 'Repository was archived so is read-only.' } }, 'the evidence store is archived, so GitHub keeps it read-only (STORE_ARCHIVED)', 'unarchive the store on GitHub'],
  ['missing', { status: 404, json: { message: 'Not Found' } }, 'the evidence store or its branch was not found, or this account cannot see it (STORE_MISSING)', 'check on GitHub that the store named in the programme file exists'],
  ['held by a ruleset', { status: 409, json: { message: 'Repository rule violations found\n\nChanges must be made through a pull request.\n\n' } }, 'a branch rule on the evidence store refuses direct writes (STORE_BRANCH_RULE)', 'let this account write to the store\'s branch directly'],
  ['held by branch protection', { status: 422, json: { message: 'Changes must be made through a pull request.' } }, 'a branch rule on the evidence store refuses direct writes (STORE_BRANCH_RULE)', 'let this account write to the store\'s branch directly'],
  ['refused for this account', { status: 403, json: { message: 'Resource not accessible by personal access token' } }, 'GitHub refused this account\'s write to the evidence store (STORE_WRITE_REFUSED)', 'check that this account can write to the store'],
  ['at GitHub\'s rate limit', { status: 403, json: { message: 'API rate limit exceeded for user ID 1.' } }, 'a GitHub request failed (GH_FAILED)', 'say toolkit governance again in a moment'],
  ['down for a moment', { status: 502, json: { message: 'Bad gateway' } }, 'a GitHub request failed (GH_FAILED)', 'say toolkit governance again in a moment'],
]) test(`step 7 says a store write that GitHub refused by its cause: ${name}`, async t => {
  const w = world(t, [{ issue: 41 }]);
  w.github.intercept(call => (call.method === 'PUT' && call.path.startsWith(`repos/${STORE}/contents/`) ? answer : undefined));
  const stopped = await w.setup();
  assert.equal(stopped.code, 2, stopped.out);
  assert.ok(stopped.out.includes(`Stopped: the parent's programme state could not be written: ${stop}.\n\n**Next: ${next}`), stopped.out);
  if (!next.endsWith('in a moment')) assert.doesNotMatch(stopped.out, /in a moment/);
  assert.ok(!stopped.out.includes(STORE), 'the store is never named');
});

// The first sweep starts on the repository's own default branch, and a start GitHub refused says GitHub's
// reason; only what passes by itself says to try again. `gh api` answers as gh gives them.
// GitHub's secondary rate limit answer, over 200 characters with its request ID and time.
const SECONDARY = 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again. If you reach out to GitHub Support for help, please include the request ID 0A1B:2C3D:4E5F6:7A8B9C:6789ABCD and timestamp 2026-12-21 05:12:34 UTC.';
test('step 7 starts the first sweep on the default branch, and says GitHub\'s reason when it cannot', async t => {
  assert.ok(SECONDARY.length > 200);
  const calls = [];
  const gh = (dispatch, read = { status: 0, stdout: 'trunk\n', stderr: '' }) => (file, args) => {
    calls.push(args);
    if (args[1] === `repos/${REPOSITORY}`) return read;
    return dispatch;
  };
  assert.deepEqual(steps.startSweep(REPOSITORY, { spawn: gh({ status: 0, stdout: '', stderr: '' }) }), { ok: true });
  assert.deepEqual(calls.at(-1), ['api', '--method', 'POST', `repos/${REPOSITORY}/actions/workflows/toolkit-programme-sweep.yml/dispatches`, '-f', 'ref=trunk']);
  const failed = stderr => ({ status: 1, stdout: '', stderr });
  const later = 'say toolkit governance again in a moment';
  for (const [spawn, stop, next] of [
    [gh(failed('gh: Workflow does not have \'workflow_dispatch\' trigger (HTTP 422)\n')), 'GitHub refused the start (422: Workflow does not have \'workflow_dispatch\' trigger)', 'fix what GitHub names, then say toolkit governance'],
    [gh(failed('gh: Not Found (HTTP 404)\n')), 'GitHub did not find the programme sweep workflow, or this account cannot see it (404: Not Found)', 'check that .github/workflows/toolkit-programme-sweep.yml is on the default branch'],
    [gh(failed('gh: Server Error (HTTP 502)\n')), 'GitHub answered 502: Server Error', later],
    [gh(failed('error connecting to api.github.com\n')), 'GitHub could not be reached', later],
    // A rate limit is named however long GitHub's answer, by 403 or 429, and only the first sentence is said.
    [gh(failed(`gh: ${SECONDARY} (HTTP 403)\n`)), 'GitHub answered 403: You have exceeded a secondary rate limit', later],
    [gh(failed(`gh: ${SECONDARY} (HTTP 429)\n`)), 'GitHub answered 429: You have exceeded a secondary rate limit', later],
    // A refusal with no plain reason names what to check instead of a reason that is not there.
    [gh(failed('gh: Resource not accessible by personal access token \u2014 see the docs (HTTP 403)\n')), 'GitHub refused the start (403)', 'check on GitHub that this account can run its workflows'],
    // The read of the default branch is named as that read, never as the sweep workflow.
    [gh(null, failed('gh: Not Found (HTTP 404)\n')), 'GitHub did not find the repository when reading its default branch, or this account cannot see it (404: Not Found)', 'check that this computer\'s GitHub sign-in (gh auth status) is the account you set governance up with'],
    [gh(null, failed('gh: Must have admin rights to Repository. (HTTP 403)\n')), 'GitHub refused the read of the repository\'s default branch (403: Must have admin rights to Repository)', 'fix what GitHub names, then say toolkit governance'],
  ]) {
    const w = world(t, [{ issue: 41 }]);
    const stopped = await w.setup({ sweepStarter: slug => steps.startSweep(slug, { spawn }) });
    assert.equal(stopped.code, 2, stopped.out);
    assert.ok(stopped.out.includes(`Stopped: the first sweep could not be started: ${stop}.\n\n**Next: ${next}`), stopped.out);
    if (next !== later) assert.doesNotMatch(stopped.out, /in a moment/);
    assert.doesNotMatch(stopped.out, /programme sweep workflow/.test(stop) ? /default branch \(/ : /did not find the programme sweep/);
  }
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
