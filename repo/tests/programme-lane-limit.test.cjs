'use strict';

// No start takes the lanes over the limit, and a finished pull request gets its lane before new work (#1808 rows 443, 250
// and 414), through the real commands on a store of its own.
// The failure it prevents: on 30 December 2026 main moved while a finished pull request waited for the owner, two new gates
// started one minute apart on what the last pass had read, the second one took the last free lane, and bringing main into the
// finished one then ran past the limit.

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const settings = require('../scripts/toolkit-controller-settings.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const { LiveFacts } = require('../scripts/toolkit-merge-train-finder.cjs');
const { LaneWorld, head } = require('./support/lane-world.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const { facts: landingFacts } = require('./support/landing-facts.cjs');

const [A, B, C, D, E, F, G, LAST] = [250, 260, 270, 280, 290, 300, 310, 320];
const TASKS = [A, B, C, D, E, F, G, LAST];
const steps = (...all) => w => { for (const step of all) step(w); };
const world = (live, ...all) => worldOf(TASKS, live, ...all);
const worldOf = (tasks, live, ...all) => { const w = new LaneWorld({ tasks }); w.lanes(live); steps(...all)(w); return w; };
const gate = (issue, role, id, options) => w => w.gate(issue, role, id, options);
const passed = (issue, number) => w => { w.built(issue, number); w.passed(issue, number); };
const read = (issue, number, facts) => w => w.pass(issue, number, [], new Map([[number, facts]]));
const finished = (issue, number, facts = {}) => steps(passed(issue, number), read(issue, number, facts));
// What GitHub says of a pull request now, with no pass since.
const now = (number, facts) => w => w.onGitHub(number, facts);
const full = answers => ['--queue-full', Object.entries(answers).map(([issue, choice]) => `${issue}=${choice}`).join('; ')];
const refused = ({ error }, code, words) => { assert.equal(error?.code ?? null, code, error?.message); if (words) assert.match(error.message, words); return error?.message; };
const inUse = w => w.cycles().length;

test('30 December: main moved under a finished pull request, and the second new gate is refused the last free lane', () => {
  const w = world(3, gate(D, 'G1', 'g1-d'), finished(A, 140, { owner: true }), now(140, { owner: true, behind: true }));
  assert.equal(w.start(B, 'G0', 'g0-b', { queue: full({ [A]: 'pr #140' }) }).error, null, 'a lane is left for the finished one');
  const said = refused(w.start(C, 'G0', 'g0-c', { queue: full({ [A]: 'pr #140', [B]: 'files g0-b' }) }), 'LANE_CAP', /PR #140 of #250 \(behind main\)/);
  assert.match(said, /2 of 3/);
  assert.match(said, /Nothing was written/);
  assert.equal(inUse(w), 2);
  // Its next step takes the lane kept for it, and nothing is over the limit.
  assert.equal(w.reopen(A, 'G1', 'g1-main', { fix: 140 }).error, null);
  assert.equal(inUse(w), 3);
});

test('the queue order goes by the same read as the lanes, where one was made', () => {
  const w = world(4, gate(D, 'G1', 'g1-d'), gate(E, 'G1', 'g1-e'), finished(A, 140, { owner: true }), finished(G, 200, { owner: true }), now(140, { owner: true, behind: true }));
  refused(w.start(B, 'G0', 'g0-b', { queue: [] }), 'QUEUE_ORDER', /finished PR #140 to land/);
});

test('31 December: a finished pull request whose train opened since the last pass has its lane and holds nobody back', () => {
  const aboard = { train: { pr: 900, checks: 'RUNNING' } };
  const w = world(2, finished(A, 140, { behind: true }), finished(B, 150, { owner: true }), now(140, aboard), now(150, aboard));
  // Both tasks are asked only for their other rows, in the same words: neither has a pull request to land.
  const both = { [A]: 'pr #140', [B]: 'pr #150' };
  assert.doesNotMatch(refused(w.start(C, 'G0', 'g0-c', { queue: [] }), 'QUEUE_ORDER', /#250 \(queue 1, at work\), #260 \(queue 2, at work\) come first/), /finished PR/);
  assert.equal(w.start(C, 'G0', 'g0-c', { queue: full(both) }).error, null);
  w.lanes(3);
  assert.equal(w.start(D, 'G0', 'g0-d', { queue: full({ ...both, [C]: 'files g0-c' }) }).error, null, 'the train holds one lane, not two, and keeps no other');
  refused(w.start(E, 'G0', 'g0-e', { queue: full({ ...both, [C]: 'files g0-c', [D]: 'files g0-d' }) }), 'LANE_CAP', /3 of 3/);
});

// Each step of the landing of #140 (and #150, which fits one train with it) that has checks or a chat run, as its own command.
// It gives what it was refused with, or null. `f` is a scratch repository: a train's command stops there at its first look at git, long
// after the lane was asked for (toolkit-merge-train-*.test.cjs hold what comes next, with a lane free).
const refusal = run => { try { return run()?.refuse ?? null; } catch (error) { return error.message; } };
const laneOf = (f, w) => prs => cli.landingLane(f.repo, prs, w.deps());
const trains = (command, extra = {}) => (f, w) => {
  const manifest = f.manifestFile({ members: [140, 150].map(number => f.member(number, head(number))), ...extra });
  const args = { build: ['--branch', 'toolkit-train/one', '--live', f.noTrains, '--out', path.join(f.root, 'train.json')], join: ['--add', manifest, '--live', f.noTrains], catchup: ['--branch', 'toolkit-train/one'], eject: ['--branch', 'toolkit-train/one', '--pr', '150', '--reason', 'its checks failed'] };
  const said = refusal(() => train.run([command, '--manifest', manifest, ...args[command], '--main', 'main'], f.repo, { ...f.opts, lane: laneOf(f, w) }));
  return /lane/.test(said ?? '') ? said : null;
};
const STEPS = {
  'a short look or recheck (reopen)': (f, w) => w.reopen(A, 'G2', 'g2-look').error?.message ?? null,
  'main taken in by a builder (reopen --for-pr)': (f, w) => w.reopen(A, 'G1', 'g1-main', { fix: 140 }).error?.message ?? null,
  'the same after its gate was stopped (assign --for-pr)': (f, w) => {
    const live = w.live;
    w.lanes(9); w.reopened(A, 'G0', 'g0-stopped'); w.ok(`interrupt --issue ${A} --reason stopped`); w.lanes(live);
    return w.start(A, 'G1', 'g1-main', { fix: 140 }).error?.message ?? null;
  },
  'a version (bump-version.cjs --next)': (f, w) => {
    const heads = { 140: f.git('rev-parse', 'pr-140') };
    return refusal(() => new LoneLanding({ cwd: f.repo, ...f.opts, facts: repository => new LiveFacts(landingFacts(f, { heads, ready: [140] }), repository), lane: laneOf(f, w) }).bump('main'));
  },
  'a train built': trains('build'),
  'a train joined': trains('join'),
  'a train caught up with main': trains('catchup'),
  'a member taken off a train': trains('eject'),
};
const both = steps(finished(A, 140), finished(B, 150));
for (const [what, step] of Object.entries(STEPS)) test(`a landing step needs a free lane: ${what}`, t => {
  const busy = steps(both, gate(C, 'G1', 'g1-c'), gate(D, 'G0', 'g0-d'));
  const f = fixture(t);
  if (/version/.test(what)) { f.branch('pr-140', { 'b.txt': 'x\n' }); f.git('switch', '--quiet', 'pr-140'); }
  const said = step(f, world(2, busy));
  assert.match(String(said), /every lane is in use \(2 of 2: #270 G1, #280 G0\)/, 'at the limit it waits, and what holds the lanes is named');
  assert.match(said, /When a lane frees, it goes to this landing first, PR #140 of #250/, 'it is the first to get the next one');
  assert.match(said, /Nothing running is stopped/);
  assert.equal(step(f, world(3, busy)), null, 'one lane free');
  // Its landing holds its lane already: a version or main was pushed to it, and its checks run.
  const holds = steps(both, w => { w.pr(140, [A], 2); w.checking.add(140); w.pass(A, 140); }, gate(D, 'G0', 'g0-d'));
  assert.equal(step(f, world(2, holds)), null, 'at the limit, in a lane of its own');
  // Lowered under what runs: nothing is stopped, and that step still goes on.
  const lowered = world(3, holds, gate(C, 'G1', 'g1-c'));
  lowered.lanes(1);
  assert.equal(step(f, lowered), null, 'the limit lowered under it');
  assert.equal(lowered.cycles().length, 3);
});

test('a merge asks for no lane', t => {
  const f = fixture(t), never = () => { throw new Error('a merge asked for a lane'); };
  assert.equal(new LoneLanding({ cwd: f.repo, ...f.opts, facts: repository => new LiveFacts(landingFacts(f, { ready: [140] }), repository), lane: never }).merge('example/repo', 140), null);
});

test('a review, a fix round and a check repair inside work that holds its lane start at the limit', () => {
  const w = world(1, w => w.built(A, 140));
  assert.equal(w.start(A, 'G2', 'g2-a', { over: true }).error, null, 'its review');
  w.ok(`return --issue ${A} --consume ${w.back(A, 'g2-a', head(140))} --verdict REOPEN`);
  assert.equal(w.start(A, 'G1', 'g1-fix', { over: true, fix: 140 }).error, null, 'its fix round');
  w.pr(140, [A], 2);
  w.back(A, 'g1-fix', head(140, 2));
  read(A, 140, { checks: 'RED' })(w);
  assert.equal(w.start(A, 'G1', 'g1-ci', { over: true, fix: 140 }).error, null, 'its check repair');
  assert.deepEqual(w.cycles(), ['#250 PR #140']);
});

// How many plans start beside finished pull requests, by the lanes those want: [what waits, its steps, the lanes it keeps].
const WAITS = [
  ['one finished, behind main', finished(A, 140, { behind: true }), 1],
  ['two that fit one train', both, 1],
  ['two that do not', steps(finished(A, 140), finished(B, 150, { conflict: true })), 2],
  ['one that waits only for the owner', finished(A, 140, { owner: true }), 0],
  ['one that waits only for the owner, beside one behind main', steps(finished(A, 140, { owner: true }), finished(B, 150, { behind: true })), 1],
];
for (const [what, waiting, keeps] of WAITS) for (const live of [1, 2, 5]) test(`with a limit of ${live} and ${what}, new work gets ${Math.max(0, live - keeps)} of the lanes`, () => {
  const two = /two|beside/.test(what), w = worldOf(TASKS.filter(issue => two || issue !== B), live, waiting), queue = { [A]: 'pr #140', ...(two ? { [B]: 'pr #150' } : {}) };
  const fresh = TASKS.slice(2, -1);
  let started = 0, last = null;
  for (const issue of fresh) {
    last = w.start(issue, 'G0', `g0-${issue}`, { queue: full(queue) }).error;
    if (last) break;
    started += 1;
    queue[issue] = `files g0-${issue}`;
  }
  assert.equal(started, Math.max(0, live - keeps), last?.message);
  if (started < fresh.length) assert.equal(last.code, 'LANE_CAP');
  if (keeps && live >= keeps && last) assert.match(last.message, /kept for finished work, which lands before new work starts: PR #1[45]0 of #2[56]0/);
  assert.ok(w.cycles().length <= live);
  // The order the owner recorded goes before a finished one, and never past the limit.
  const more = w.start(LAST, 'G0', 'g0-owner').error;
  assert.equal(more?.code ?? null, started < live ? null : 'LANE_CAP', more?.message);
});

test('with a limit of 1, one pull request is built, reviewed, brought up to main, looked at again and landed, then the next task starts', () => {
  const w = world(1, w => w.built(A, 140));
  w.passed(A, 140);
  now(140, { behind: true })(w);
  const next = id => w.start(B, 'G0', id, { queue: full({ [A]: 'pr #140' }) });
  refused(next('g0-1'), 'LANE_CAP', /PR #140 of #250 \(behind main\)/);
  w.reopened(A, 'G1', 'g1-main', { fix: 140 });
  w.pr(140, [A], 2);
  w.back(A, 'g1-main', head(140, 2));
  w.pass(A, 140);
  refused(next('g0-2'), 'LANE_CAP');
  w.gate(A, 'G2', 'g2-look', { over: true });
  w.github.addComment(140, { body: `Toolkit-G2: PASS ${head(140, 2)} tier=NORMAL`, association: 'OWNER' });
  w.ok(`return --issue ${A} --consume ${w.back(A, 'g2-look', head(140, 2))} --verdict ACCEPT`);
  w.merged(140);
  assert.equal(w.start(B, 'G0', 'g0-3').error, null, 'seen as merged before any pass read it');
  w.pass(A, 140);
  assert.deepEqual(w.cycles(), ['#260 G0']);
});

test('at the limit with only finished work waiting, the lane that ends goes to it, and nothing stands still', () => {
  const w = world(1, both, gate(C, 'G1', 'g1-c'));
  refused(w.reopen(A, 'G2', 'g2-look'), 'LANE_CAP', /goes to this landing first/);
  w.ok(`interrupt --issue ${C} --reason ended`);
  refused(w.start(D, 'G0', 'g0-d', { queue: full({ [A]: 'pr #140', [B]: 'pr #150', [C]: 'files g1-c' }) }), 'LANE_CAP', /kept for finished work/);
  assert.equal(w.reopen(A, 'G2', 'g2-look').error, null);
});

// What cannot be read holds no landing back, and is said. [what, its step, what a landing step says of it]
const broken = w => { const file = settings.localFile(w.lanesHome.repositoryId, w.lanesHome.registryOptions); fs.writeFileSync(file, '{'); };
for (const [what, change, says] of [['the open pull requests', w => w.unread(), /What became of the open pull requests since the last pass could not be read/], ['the settings file', broken, /settings file cannot be used, so whether a lane is free is not known; a landing goes on/]]) test(`where ${what} cannot be read, a landing goes on and says so, and new work is held as before`, () => {
  const busy = () => { const w = world(1, both, gate(C, 'G1', 'g1-c')); change(w); return w; };
  const { result, error } = busy().reopen(A, 'G2', 'g2-look');
  assert.equal(error, null, error?.message);
  assert.match(result.lane_note, says);
  assert.match(cli.landingLane('.', [140], busy().deps()).note, says);
  assert.ok(busy().start(D, 'G0', 'g0-d').error, 'a new plan does not start on a guess');
});

test('without a settings file, or with governance off, a landing step and new work go on as before', t => {
  const w = world(1, both, gate(C, 'G1', 'g1-c'));
  fs.rmSync(settings.localFile(w.lanesHome.repositoryId, w.lanesHome.registryOptions));
  assert.equal(cli.landingLane('.', [140], w.deps()), null);
  const f = fixture(t);
  f.git('remote', 'set-url', 'origin', 'https://example.com/shop/app.git');
  assert.equal(cli.landingLane(f.repo, [140]), null, 'a repository that is not on GitHub');
  for (const issue of [D, E]) assert.equal(w.start(issue, 'G0', `g0-${issue}`, { queue: full({ [A]: 'pr #140', [B]: 'pr #150', [C]: 'files g1-c', [D]: 'files g0-280' }) }).error, null);
});