'use strict';

// One controller per GitHub account (#1934 S1, INT-TK421-1674): the merge train's find, build and join
// and the sweep's landing findings act only on pull requests the controller's own account opened, and
// only that account's G2 verdicts and `Ejected:` comments count. Another account's pull request is named
// and left alone, whether or not that account runs Toolkit; its open train or lone landing makes ours
// wait and is never joined or stacked onto; an unread login boards nothing. Rows follow the G0 plan's
// closure matrix (TRANSPORT evidence/g0-1934-plan/PLAN.md, "Invariant model"). Red on the parent: every
// pull request and every writer's comment counted, whoever opened or wrote it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { failedBoardings } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { OwnAccount } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');

const ME = 'example-builder';
const MATE = 'teammate-2';
// The route stamps' model, read from the stack registry's owner-claude stack rather than copied here.
const REGISTRY = require('../contracts/controller-kernel/stack-registry-v3.json');
const MODEL = (function find(node) {
  if (!node || typeof node !== 'object') return null;
  return node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(REGISTRY)).routes.BUILDER.model;
const G2_STAMP = `Route: host-verified ${MODEL}/xhigh pin=owner-claude/opus`;
const G1_STAMP = `Route: host-verified ${MODEL}/high pin=owner-claude/BUILDER`;
const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];
const running = [{ id: 9, name: 'validate', status: 'in_progress', conclusion: null }];
const sha = n => n.toString(16).padStart(40, 'a');

// A pull request as GitHub's REST list gives it. `toolkit` false: a teammate who does not run Toolkit
// (no Bump, UAT or Route line in the body).
const pull = (number, { by = ME, toolkit = true, extra = {} } = {}) => ({
  number, draft: false, user: { login: by, type: 'User' }, base: { ref: 'main' }, head: { sha: sha(number), ref: `task/${number}`, repo: { full_name: 'example/repo' } },
  body: toolkit ? `Change ${number}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}` : `Fix the thing (${number}).`, ...extra,
});
// A G2 verdict comment, written by `by` (a writer here either way).
const verdict = (head, by = ME, association = by === ME ? 'OWNER' : 'COLLABORATOR') => ({
  body: `Toolkit-G2: PASS ${head} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0`, user: { login: by, type: 'User' }, author_association: association,
  created_at: '2026-12-11T00:01:00Z', html_url: `https://example.test/c/${head.slice(0, 6)}`,
});
const trainBody = (...members) => `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n${members.map(n => `| #${n} | \`${sha(n)}\` | NORMAL | patch | x |\n`).join('')}`;
const trainPull = (number, by, ...members) => ({ ...pull(number, { by }), head: { sha: sha(number), ref: `toolkit-train/${number}`, repo: { full_name: 'example/repo' } }, body: trainBody(...members) });

// find's --live facts: `ready` pull requests, each with its verdicts and green checks; `viewer` the
// signed-in login (null: it could not be read); `others` more pulls (trains, landings) with their checks; `more` further facts.
function live(f, { ready = [], others = [], viewer = ME, checks = {}, files = {}, main = [], more = {} }) {
  const pulls = [...ready.map(entry => entry.pull), ...others];
  const file = path.join(f.root, `facts-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({
    default_branch: 'main', ...(viewer === null ? {} : { viewer }), pulls,
    comments: Object.fromEntries(ready.map(entry => [entry.pull.number, entry.comments])),
    ...checkFacts.live(null, main),
    ...checkFacts.liveAll([...ready.map(entry => [entry.pull.head.sha, green]), ...Object.entries(checks)]),
    files: { ...Object.fromEntries(ready.map(entry => [entry.pull.number, [`f${entry.pull.number}.txt`]])), ...files }, ...more,
  }));
  return file;
}
const mine = number => ({ pull: pull(number), comments: [verdict(sha(number))] });
const theirs = (number, { toolkit = true, reviewer = MATE } = {}) => ({ pull: pull(number, { by: MATE, toolkit }), comments: [verdict(sha(number), reviewer)] });
const find = (f, file, extra = []) => {
  const out = path.join(f.root, `found-${Math.random().toString(16).slice(2)}.json`);
  const result = train.run(['find', '--out', out, '--live', file, ...extra], f.repo, f.opts);
  return { result, manifest: result.written ? JSON.parse(fs.readFileSync(out, 'utf8')) : null };
};
const reason = (result, number) => result.skipped.find(line => line.startsWith(`#${number}: `)) || '';

test('find: a teammate\'s ready pull request is left alone, with or without Toolkit, whoever reviewed it; ours boards', t => {
  const f = fixture(t);
  for (const [what, entry] of [
    ['with Toolkit, their own PASS', theirs(2)],
    ['without Toolkit (no Bump, UAT or Route line)', theirs(3, { toolkit: false })],
    ['with a PASS from our own account', theirs(4, { reviewer: ME })],
  ]) {
    const { result } = find(f, live(f, { ready: [mine(1), entry] }));
    assert.deepEqual(result.ready, ['#1'], `${what}: ${JSON.stringify(result)}`);
    assert.match(reason(result, entry.pull.number), new RegExp(`opened by ${MATE}, not ${ME}: another account's pull request is left alone`), what);
  }
  // Logins are case-insensitive: our login in other letter case is still ours.
  const upper = { pull: pull(5, { by: ME.toUpperCase() }), comments: [verdict(sha(5))] };
  assert.deepEqual(find(f, live(f, { ready: [mine(1), upper] })).result.ready.sort(), ['#1', '#5']);
});

// The failure this prevents: a failed review of the very head that would land, said by no command. Red before: with no
// always-ask list every one of the held ones was ready. Each place that takes a failed review as answered, or as nobody's, has
// inputs that must still hold: a plain one, a second behind an answered one, one of an older commit, and one behind an author nobody could read. Where nobody could tell, it is not ready either, and says so.
// With a list it is named as one that asks: toolkit-landing-kinds.test.cjs.
test('find: ours that a teammate failed is not ready until a later review answers it', t => {
  const f = fixture(t);
  // Each has a commit of its own beside the others: what a failed one brings along is read from the commits.
  const heads = Array.from({ length: 15 }, (_, number) => f.branch(`pr-${number}`, { [`f${number}.txt`]: 'x\n' })), sha = number => heads[number];
  const OLD = '0'.repeat(40), at = (minute, state, by, { head, association } = {}) => number => ({ ...verdict(head || sha(number), by, association), body: verdict(head || sha(number)).body.replace('PASS', state), created_at: `2026-12-11T00:${minute}:00Z` });
  const ours = (minute, more) => at(minute, 'PASS', ME, more), failed = (minute, by = MATE, more = {}) => at(minute, 'FAIL', by, more);
  const said = {
    1: [ours(10)],
    2: [ours(10), failed(20)],
    3: [failed(10), ours(20), failed(30, 'teammate-3')],
    4: [ours(10), failed(20, 'may-write', { association: 'NONE' })],
    5: [ours(10), failed(20, 'nobody-knows', { association: 'NONE' })],
    6: [failed(10), ours(20, { head: OLD })],
    7: [failed(10), ours(20, { head: OLD })],
    8: [failed(10)],
    9: [ours(10), failed(20, 'nobody-knows', { association: 'NONE' }), failed(21)],
    // Answered, or said by one who cannot write here.
    11: [failed(10), ours(20)],
    12: [failed(10, MATE, { head: OLD }), ours(20)],
    13: [ours(10), failed(20), at(30, 'PASS', MATE)],
    14: [ours(10), failed(20, 'may-read', { association: 'NONE' })],
  };
  const ready = Object.entries(said).map(([number, comments]) => ({ pull: pull(Number(number), { extra: { head: { sha: sha(number), ref: `task/${number}`, repo: { full_name: 'example/repo' } } } }), comments: comments.map(make => make(Number(number))) }));
  const facts = { main_head: f.main, permissions: { 'may-write': 'write', 'may-read': 'read' }, api: { [`repos/example/repo/compare/${OLD}...${sha(6)}`]: { status: 'ahead' } } };
  const { result } = find(f, live(f, { ready, files: { 8: ['notes.md'] }, more: facts }));
  for (const [number, by] of [[2, MATE], [3, 'teammate-3'], [4, 'may-write'], [6, MATE], [7, MATE], [8, MATE], [9, MATE]]) assert.equal(reason(result, number), `#${number}: ${by} failed it at ${sha(number).slice(0, 7)}, and no later review answers that, so get that answered first`);
  assert.deepEqual(result.ready, ['#1', '#11', '#12', '#13', '#14']);
  assert.match(reason(result, 5), new RegExp(`^#5: whether the author of .* could not be read .* Run it again.* A PASS of ${sha(5).slice(0, 7)} by ${ME}, written after the failed review, answers it as well$`));
});

test('find: our pull request whose only PASS a teammate wrote is not ready; an Ejected line from a teammate never closes our train', t => {
  const f = fixture(t);
  const { result } = find(f, live(f, { ready: [mine(1), { pull: pull(2), comments: [verdict(sha(2), MATE)] }] }));
  assert.deepEqual(result.ready, ['#1']);
  assert.match(reason(result, 2), /no review verdict comment for its head/);
  const body = trainBody(1);
  const ejected = by => ({ body: `Ejected: #1 at ${sha(1).slice(0, 12)} (red CI); this train takes no more joiners.`, user: { login: by }, author_association: by === ME ? 'OWNER' : 'COLLABORATOR' });
  const me = OwnAccount.of(ME);
  assert.equal(failedBoardings(body, [ejected(MATE)], me).length > 0, false, 'a teammate\'s comment decides nothing for our train');
  assert.equal(failedBoardings(body, [ejected(ME)], me).length > 0, true);
  assert.equal(failedBoardings(body, [ejected(ME)], OwnAccount.unread('no login')).length > 0, false, 'no comment counts while our login is unknown; the body still does');
  assert.equal(failedBoardings(`${body}\nEjected: #1 at ${sha(1).slice(0, 12)} (red CI)\n`, [], OwnAccount.unread('no login')).length > 0, true);
});

test('find: a teammate\'s open train is a landing in flight until it lands or closes, whatever its checks say: never joined or stacked onto', t => {
  const f = fixture(t);
  const their = trainPull(50, MATE, 7);
  // Ours waits for it (WAIT_FOR): its checks running or finished, main's running or done, one ready or two.
  for (const [what, facts] of [
    ['their checks done, main running, two ready', { ready: [mine(1), mine(2)], checks: { [sha(50)]: green }, main: running }],
    ['their checks done, no version file, one ready', { ready: [mine(1)], checks: { [sha(50)]: green } }],
    ['their checks run', { ready: [mine(1)], checks: { [sha(50)]: running }, files: { 50: ['repo/contracts/toolkit-local-bridge/version.json'] } }],
    ['their checks done, two ready', { ready: [mine(1), mine(2)], checks: { [sha(50)]: green } }],
  ]) {
    const { result } = find(f, live(f, { ...facts, others: [their] }));
    assert.equal(result.written, false, `${what}: ${JSON.stringify(result)}`);
    assert.equal(result.landing, '#50', what);
    assert.match(result.next[0], /^#50 is another account's open train, never ours to join or stack onto: .* once it lands or closes/, what);
  }
  // Our own open train still takes joiners while main's checks run.
  const { result } = find(f, live(f, { ready: [mine(2)], others: [trainPull(51, ME, 1)], main: running }));
  assert.equal(result.join.pr, 51, JSON.stringify(result));
});

test('find --pr: a teammate\'s pull request named by number is refused with the reason; an unread login boards nothing', t => {
  const f = fixture(t);
  const file = live(f, { ready: [mine(1), theirs(2)] });
  const named = find(f, file, ['--pr', '2']).result;
  assert.deepEqual(named.ready, []);
  assert.match(reason(named, 2), /opened by teammate-2, not example-builder/);
  const unread = find(f, live(f, { ready: [mine(1), theirs(2)], viewer: null })).result;
  assert.deepEqual(unread.ready, []);
  assert.equal(unread.written, false);
  for (const number of [1, 2]) assert.match(reason(unread, number), /your GitHub login could not be read/);
});

test('build and join: a teammate\'s open pull request never boards or joins, and their train is never joined', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const open = (viewer, ...pulls) => live(f, { others: pulls, viewer });
  const build = file => train.run(['build', '--manifest', f.manifestFile({ members: [f.member(1, one), f.member(2, two)] }), '--branch', 'toolkit-train/one', '--main', 'main', '--live', file], f.repo, f.opts);
  const refused = build(open(ME, { ...pull(1), head: { ...pull(1).head, sha: one } }, { ...pull(2, { by: MATE }), head: { ...pull(2).head, sha: two } }));
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.match(refused.problems.join('\n'), /#2 was opened by teammate-2, not example-builder/);
  const blind = build(open(null, { ...pull(1), head: { ...pull(1).head, sha: one } }));
  assert.equal(blind.ok, false);
  assert.match(blind.problems.join('\n'), /your GitHub login could not be read/);
  assert.equal(build(open(ME, { ...pull(1), head: { ...pull(1).head, sha: one } }, { ...pull(2), head: { ...pull(2).head, sha: two } })).ok, true, 'our own members board');

  const first = built(f, [f.member(1, one)]);
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  const join = (by, joiner) => train.run(['join', '--manifest', first.out, '--add', f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(2, two)] }, 'add.json'),
    '--main', 'main', '--live', open(ME, { ...trainPull(50, by, 1), head: { sha: first.result.head, ref: 'toolkit-train/one', repo: { full_name: 'example/repo' } } }, { ...pull(2, { by: joiner }), head: { ...pull(2).head, sha: two } })], f.repo, f.opts);
  const theirTrain = join(MATE, ME);
  assert.equal(theirTrain.ok, false, JSON.stringify(theirTrain));
  assert.match(theirTrain.problems.join('\n'), /train #50 was opened by teammate-2/);
  const theirJoiner = join(ME, MATE);
  assert.equal(theirJoiner.ok, false);
  assert.match(theirJoiner.problems.join('\n'), /#2 was opened by teammate-2/);
});

test('build: never stacks onto a teammate\'s open train, by --onto or a manifest onto, and its refusal beside one never offers to', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const below = f.branch('toolkit-train/theirs', { 'd.txt': 'their member\n' });
  const their = { ...trainPull(50, MATE, 7), head: { sha: below, ref: 'toolkit-train/theirs', repo: { full_name: 'example/repo' } } };
  const ours = [{ ...pull(1), head: { ...pull(1).head, sha: one } }, { ...pull(2), head: { ...pull(2).head, sha: two } }];
  const members = [f.member(1, one), f.member(2, two)];
  const build = (manifest, extra = [], viewer = ME) => train.run(['build', '--manifest', manifest, '--branch', `toolkit-train/ours-${Math.random().toString(16).slice(2, 8)}`, '--main', 'main', ...extra, '--live', live(f, { others: [...ours, their], viewer })], f.repo, f.opts);
  const onto = build(f.manifestFile({ members }), ['--onto', below]);
  assert.equal(onto.ok, false, JSON.stringify(onto));
  assert.match(onto.problems.join('\n'), /train #50 was opened by teammate-2, not example-builder: .*never joined or stacked onto/);
  const written = build(f.manifestFile({ onto: { pr: 50, branch: 'toolkit-train/theirs', head: below }, members }, 'onto.json'));
  assert.equal(written.ok, false, JSON.stringify(written));
  assert.match(written.problems.join('\n'), /train #50 was opened by teammate-2/);
  // On main beside their train: told to wait for it, never to stack onto it.
  const beside = build(f.manifestFile({ members }, 'beside.json'));
  assert.equal(beside.ok, false, JSON.stringify(beside));
  assert.match(beside.problems[0], /train #50 is open and another account opened it, so it is never ours to stack onto .*wait until it lands or closes/);
  assert.doesNotMatch(beside.problems.join('\n'), /stack onto #50|--onto/);
  // Our own open train beside is still offered to stack onto.
  const mineBeside = train.run(['build', '--manifest', f.manifestFile({ members }, 'mine.json'), '--branch', 'toolkit-train/ours-2', '--main', 'main', '--live', live(f, { others: [...ours, { ...their, user: { login: ME, type: 'User' } }] })], f.repo, f.opts);
  assert.match(mineBeside.problems.join('\n'), /stack onto #50 instead/);
});

// The sweep's landing findings (programme-state.cjs boardingOf through a real refresh pass on a fake
// GitHub): LAND_DUE and TRAIN_BOARD_DUE only for our own pull requests and from our own verdicts.
// `bindingExtra`: more binding keys (min_toolkit, for a finding code older copies refuse).
function sweep(bindingExtra = {}, docs = []) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  github.login = 'owner';
  github.clock = Date.parse('2026-12-11T09:00:00Z');
  const request = github.request.bind(github);
  let userRefused = false;
  github.request = (method, endpoint, body) => (userRefused && endpoint === 'user' ? { status: 502, json: null } : request(method, endpoint, body));
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'], ...bindingExtra,
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: docs.map(({ issue }, index) => ({ issue, class: 'COMMITTED', parent: 421, order: index + 1 })) }), { session: 'controller-1', prefix: 'INT-TK421-' }, {}), { sha: null, previous: null });
  for (const { issue, change } of docs) {
    github.addIssue(issue, { parent: 421 });
    store.write('child', issue, change(state.newChild({ repository, outcome: { issue, class: 'COMMITTED', parent: 421, order: 1 } })), { sha: null, previous: null });
  }
  const check = (status, conclusion) => [{ __typename: 'CheckRun', name: 'validate', status, conclusion, completedAt: status === 'COMPLETED' ? '2026-12-11T08:00:00Z' : null, databaseId: 1,
    checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: false }];
  const fx = { github, GREEN: check('COMPLETED', 'SUCCESS'), RUNNING: check('IN_PROGRESS', null), refuseUser: () => { userRefused = true; } };
  fx.pr = (number, { by = 'owner', toolkit = true, checks = fx.GREEN, ...options } = {}) => github.addPr(number, { head: sha(number), contexts: checks, author: by, branch: `task/${number}`,
    body: toolkit ? `Change.\n\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 800}` : 'A plain change.', createdAt: '2026-12-11T08:00:00Z', ...options });
  fx.pass = (number, by = 'owner') => github.addComment(number, { body: `Toolkit-G2: PASS ${sha(number)} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0`, login: by, association: by === 'owner' ? 'OWNER' : 'COLLABORATOR' });
  // A refresh pass; with `cloudOwner`, read as the cloud sweep reads it (no signed-in user, that owner named).
  // `refreshFacts` false: a reconcile pass, which reads no pull request list.
  fx.run = ({ cloudOwner = null, refreshFacts = true } = {}) => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository, cloudOwner }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  fx.parent = () => store.read('parent', 421).doc;
  fx.open = code => (store.read('parent', 421).doc.attention || []).filter(entry => entry.code === code && ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.issue).sort((a, b) => a - b);
  // The cloud sweep's scheduled pass, as the workflow runs it: no signed-in user, the repository owner
  // named by GITHUB_REPOSITORY_OWNER.
  fx.cloud = owner => cli.main(['refresh', '--scheduled', '--json'], { transport: github, binding, originUrl: `https://github.com/${repository}.git`, repoRoot: '.', toolkitVersion: '3.9.0',
    now: () => new Date(github.clock).toISOString(), passClock: () => github.clock, lockFile: null, stdout: { write: () => {} },
    environment: { GITHUB_ACTIONS: 'true', TOOLKIT_PROGRAMME_CLOUD_SWEEP: '1', SWEEP_LOGIN: 'example-bot', ...(owner === null ? {} : { GITHUB_REPOSITORY_OWNER: owner }) } });
  return fx;
}

test('sweep: no landing finding for a teammate\'s ready pull request, with or without Toolkit, or for ours with only a teammate\'s PASS; a bot\'s is judged as before', () => {
  const fx = sweep();
  fx.pr(8); fx.pass(8); // ours, ready
  fx.pr(9, { by: MATE }); fx.pass(9, MATE); // theirs, their own PASS
  fx.pr(10, { by: MATE, toolkit: false }); fx.pass(10, MATE); // theirs, no Toolkit lines
  fx.pr(11, { by: MATE }); fx.pass(11); // theirs, a PASS from us
  fx.pr(12); fx.pass(12, MATE); // ours, only a teammate's PASS
  fx.pr(13, { by: 'github-actions[bot]' }); fx.pass(13); // an automation PR with our PASS: no other controller's work
  fx.run();
  assert.deepEqual(fx.open('LAND_DUE'), [8, 13]);
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), []);
});

test('sweep: a teammate\'s open train holds ours as a landing in flight whatever its checks say, never boarded; an unread login holds every finding', () => {
  for (const checks of ['RUNNING', 'GREEN']) {
    const fx = sweep();
    fx.pr(8); fx.pass(8);
    fx.pr(9); fx.pass(9);
    fx.pr(50, { by: MATE, branch: 'toolkit-train/theirs', checks: fx[checks], files: ['repo/contracts/toolkit-local-bridge/version.json'], body: trainBody(7) });
    fx.run();
    assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), [], `${checks}: not told to start a train beside, or board, a teammate's train`);
    assert.deepEqual(fx.open('LAND_DUE'), [], checks);
  }

  // An unread login judges nothing: no new finding is raised, and one already raised is held, not cleared.
  const blind = sweep();
  blind.pr(8); blind.pass(8);
  blind.refuseUser();
  blind.run();
  assert.deepEqual(blind.open('LAND_DUE'), [], 'nothing is due while the login is unknown');
  const held = sweep();
  held.pr(8); held.pass(8);
  held.run();
  assert.deepEqual(held.open('LAND_DUE'), [8]);
  held.refuseUser();
  held.github.clock += 60 * 60 * 1000;
  held.run();
  assert.deepEqual(held.open('LAND_DUE'), [8], 'a raised finding is held while the login is unknown, never cleared');
});

// PR 2040 G2 L3: a stacked build checks the commit it stacks on, not only open trains' current heads.
// Red on the parent: an earlier head of a teammate's train, by --onto or a manifest onto, stacks.
test('build: stacks only onto the current head of our own open train; an earlier head of a teammate\'s train, or a moved head of ours, is refused: run find again', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const earlier = f.branch('toolkit-train/theirs', { 'd.txt': 'their member\n' });
  const later = f.branch('toolkit-train/theirs-later', { 'd.txt': 'their member, moved on\n' });
  const ours = [{ ...pull(1), head: { ...pull(1).head, sha: one } }, { ...pull(2), head: { ...pull(2).head, sha: two } }];
  const members = [f.member(1, one), f.member(2, two)];
  const trainAt = (by, head) => ({ ...trainPull(50, by, 7), head: { sha: head, ref: 'toolkit-train/theirs', repo: { full_name: 'example/repo' } } });
  const build = (manifest, by, extra = []) => train.run(['build', '--manifest', manifest, '--branch', `toolkit-train/ours-${Math.random().toString(16).slice(2, 8)}`, '--main', 'main', ...extra,
    '--live', live(f, { others: [...ours, trainAt(by, later)] })], f.repo, f.opts);
  const onto = build(f.manifestFile({ members }), MATE, ['--onto', earlier]);
  assert.equal(onto.ok, false, JSON.stringify(onto));
  assert.match(onto.problems.join('\n'), /is not the current head of an open train of ours: .*run find again/);
  const written = build(f.manifestFile({ onto: { pr: 50, branch: 'toolkit-train/theirs', head: earlier }, members }, 'onto-earlier.json'), MATE);
  assert.equal(written.ok, false, JSON.stringify(written));
  assert.match(written.problems.join('\n'), /train #50 was opened by teammate-2, not example-builder/);
  // Our own train moved past the head a stale manifest names: refused, never stacked on the old commit.
  const stale = build(f.manifestFile({ onto: { pr: 50, branch: 'toolkit-train/theirs', head: earlier }, members }, 'onto-stale.json'), ME);
  assert.equal(stale.ok, false, JSON.stringify(stale));
  assert.match(stale.problems.join('\n'), /is not the current head of an open train of ours: .*run find again/);
  // Our own train's current head still stacks.
  const current = build(f.manifestFile({ onto: { pr: 50, branch: 'toolkit-train/theirs', head: later }, members }, 'onto-current.json'), ME);
  assert.equal(current.ok, true, JSON.stringify(current));
  assert.equal(current.stacked, true);
});

// PR 2040 G2 L4: another account's draft train is no landing in flight (find and the sweep skip drafts),
// so build ignores it too, and the train find writes beside it builds. Red on the parent: build refused
// beside it, so find, build and the sweep looped.
test('find, build and the sweep: another account\'s draft train is ignored everywhere, so the train find writes beside it builds', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const draft = { ...trainPull(50, MATE, 7), draft: true };
  const ready = [one, two].map((head, i) => ({ pull: { ...pull(i + 1), head: { ...pull(i + 1).head, sha: head } }, comments: [verdict(head)] }));
  const file = live(f, { ready, others: [draft], checks: { [sha(50)]: green } });
  const found = find(f, file);
  assert.equal(found.result.written, true, JSON.stringify(found.result));
  assert.equal(found.manifest.onto, undefined, 'never stacked onto their draft');
  fs.writeFileSync(path.join(f.root, 'found.json'), JSON.stringify(found.manifest));
  const built = train.run(['build', '--manifest', path.join(f.root, 'found.json'), '--branch', 'toolkit-train/ours', '--main', 'main', '--live', file], f.repo, f.opts);
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.deepEqual(built.boarded, [1, 2]);
  // Not a draft, it is waited for again (find and build agree).
  const open = live(f, { ready, others: [{ ...draft, draft: false }], checks: { [sha(50)]: green } });
  assert.equal(find(f, open).result.written, false);
  const beside = train.run(['build', '--manifest', path.join(f.root, 'found.json'), '--branch', 'toolkit-train/ours-2', '--main', 'main', '--live', open], f.repo, f.opts);
  assert.match(beside.problems.join('\n'), /train #50 is open and another account opened it/);

  // The sweep: a teammate's draft train raises the same landing finding for our ready pull request as none.
  const fx = sweep();
  fx.pr(8); fx.pass(8);
  fx.pr(50, { by: MATE, branch: 'toolkit-train/theirs', isDraft: true, body: trainBody(7) });
  fx.run();
  assert.deepEqual(fx.open('LAND_DUE'), [8]);
});

// PR 2040 G2 L2: the cloud sweep has no signed-in user, so it acts for the repository's owner
// (GITHUB_REPOSITORY_OWNER) only when GitHub says that owner is a user account. An organisation opens
// no pull request of its own, so there the sweep's account is unread and its landing findings are held,
// never cleared (until the programme names its account). Red on the parent: no test drove the cloud
// account, and an organisation was taken as the account, which judged every pull request another's.
test('cloud sweep: acts for the repository owner when it is a user account; an organisation, or no owner named, holds the landing findings', () => {
  const run = ({ owner = 'acme', type = 'User', raised = false } = {}) => {
    const fx = sweep();
    fx.github.repos.get('acme/app').owner.type = type;
    fx.pr(8, { by: 'acme' }); fx.pass(8, 'acme');
    fx.pr(9, { by: MATE }); fx.pass(9, MATE);
    if (raised) { fx.github.login = 'acme'; fx.run(); fx.github.clock += 60 * 60 * 1000; }
    fx.cloud(owner);
    return fx;
  };
  assert.deepEqual(run().open('LAND_DUE'), [8], 'a user-owned repository: the owner\'s ready pull request is due, a teammate\'s is not');
  for (const [what, options] of [['an organisation', { type: 'Organization' }], ['no owner named', { owner: null }]]) {
    assert.deepEqual(run(options).open('LAND_DUE'), [], `${what}: nothing is judged`);
    assert.deepEqual(run({ ...options, raised: true }).open('LAND_DUE'), [8], `${what}: a raised finding is held, never cleared`);
  }
});

// #1808 row 259 (22 Dec 2026): the board of an organisation's repository said "Merge or fix due (ACCOUNT_UNREAD)" on every
// reviewed pull request, since its cloud sweep acts for no user account. Each cell now reads the verdict the pull
// request's own author wrote; the landing findings stay held, and another account's verdict still counts for nothing.
const reviewed = (issue, number) => ({ issue, change: doc => ({ ...doc, lifecycle: 'ACTIVE', pr: { ...doc.pr, number, state: 'OPEN', head: sha(number) },
  review: { ...doc.review, state: 'PASSED', verdicts: [{ reviewer: 'reviewer-1', head: sha(number), verdict: 'PASSED' }] } }) });
test('red-first (row 259): an organisation\'s cloud sweep says "waits for the owner\'s OK" and "G1 fix due" as the controller\'s own pass does, and no board line shows an internal code', () => {
  const world = () => {
    const fx = sweep({}, [reviewed(11, 8), reviewed(12, 9), reviewed(13, 10)]);
    fx.github.repos.get('acme/app').owner.type = 'Organization';
    fx.github.login = ME;
    for (const [number, issue] of [[8, 11], [9, 12], [10, 13]]) fx.pr(number, { by: ME, body: `Change.\n\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${issue}` });
    fx.pass(8, ME);
    fx.github.addComment(9, { body: `Toolkit-G2: PASS ${sha(9)} tier=NORMAL\n${G2_STAMP}\nLows: 1\nMediums: 0`, login: ME, association: 'COLLABORATOR' });
    // The only verdict on #10 a teammate wrote, listing a fix: it decides nothing.
    fx.github.addComment(10, { body: `Toolkit-G2: PASS ${sha(10)} tier=NORMAL\n${G2_STAMP}\nLows: 1\nMediums: 0`, login: MATE, association: 'COLLABORATOR' });
    return fx;
  };
  const steps = fx => fx.github.issues.get(421).body.split('\n').filter(line => /^\|Issue 1\d\|/.test(line)).map(line => /PR #\d+ - [^|;<]*/.exec(line)?.[0].trim() ?? line);
  const own = world();
  own.run();
  const cloud = world();
  cloud.cloud('acme');
  assert.deepEqual(steps(cloud), ["PR #8 - waits for the owner's OK", 'PR #9 - G1 fix due', "PR #10 - waits for the owner's OK"]);
  assert.deepEqual(steps(cloud), steps(own), 'the same words on both');
  assert.deepEqual([own.open('LAND_DUE'), cloud.open('LAND_DUE')], [[8], []], 'the landing findings stay the controller\'s');
  // Its verdict read fails, or a bot opened the pull request: words, never a code.
  const refused = world();
  const request = refused.github.request;
  refused.github.request = (method, endpoint, body) => (endpoint === 'graphql' && /headRefName baseRefName mergeable mergeStateStatus body files\(/.test(body?.query || '') ? { status: 502, json: null } : request(method, endpoint, body));
  refused.cloud('acme');
  const bot = world();
  bot.github.prs.get(8).author = 'renovate[bot]';
  bot.cloud('acme');
  for (const [what, fx] of [['cloud', cloud], ['unread', refused], ['bot', bot]]) assert.doesNotMatch(fx.github.issues.get(421).body, /ACCOUNT_UNREAD|GITHUB_|HTTP_|\(([A-Z]+_)+[A-Z]+\)/, what);
  assert.match(steps(bot)[0], /^PR #8 - merge or fix due, review not read$/);
  assert.match(steps(refused)[0], /^PR #8 - merge or fix due, review not read$/);
});

// PR 2073 G2 M1: the cloud sweep of an organisation's repository reads no login, so it judges none of a
// person's closed pull requests and keeps the closed-list watermark before them; the next local pass
// with the login read raises PR_WITHOUT_TASK for ours. Red on the parent: the sweep moved the watermark
// past our merged pull request and no pass ever raised it.
test('cloud sweep: an organisation\'s sweep keeps the watermark before our merged pull request with no task, so the next local pass raises it', () => {
  const fx = sweep();
  fx.github.repos.get('acme/app').owner.type = 'Organization';
  fx.github.login = 'acme';
  const read = () => {
    const parent = new state.StateStore({ transport: fx.github, store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: 'state/acme/app/' },
      now: () => new Date(fx.github.clock).toISOString(), toolkitVersion: '3.9.0' }).read('parent', 421).doc;
    return { watermark: parent.private?.graph_pr_watermark ?? null, open: fx.open('PR_WITHOUT_TASK') };
  };
  fx.run();
  const seeded = read().watermark;
  assert.ok(seeded);
  fx.github.clock += 60 * 60 * 1000;
  fx.pr(40, { by: 'acme', toolkit: false, merged: true, mergedAt: new Date(fx.github.clock).toISOString() });
  fx.github.clock += 60 * 60 * 1000;
  fx.cloud('acme');
  assert.deepEqual(read(), { watermark: seeded, open: [] }, 'the sweep judges nothing and keeps the watermark');
  fx.github.clock += 60 * 60 * 1000;
  fx.run();
  assert.deepEqual(read().open, [40], 'the next local pass raises it');
});

// PR 2073 G2 L3: an organisation's repository run only by the cloud sweep never reads the login, so the
// closed-PR watermark it holds never moves, each pass reads more closed pull requests, and nothing said so.
// The pass that holds it raises one PR_SCAN_HELD on the parent naming the watermark and the pull requests
// it could not judge; a pass with the login read judges them, moves the watermark and resolves it. Red on
// the parent: the sweep held the watermark with no finding.
test('cloud sweep: an organisation\'s sweep that holds the watermark raises one PR_SCAN_HELD naming it, and a pass with the login read resolves it', () => {
  const { NEW_READERS_SINCE } = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs');
  const watermark = fx => fx.parent().private?.graph_pr_watermark ?? null;
  const world = bindingExtra => {
    const fx = sweep(bindingExtra);
    fx.github.repos.get('acme/app').owner.type = 'Organization';
    fx.github.login = 'acme';
    fx.run();
    fx.seeded = watermark(fx);
    fx.github.clock += 60 * 60 * 1000;
    fx.pr(40, { by: 'acme', toolkit: false, merged: true, mergedAt: new Date(fx.github.clock).toISOString() });
    fx.pr(41, { by: MATE, toolkit: false, merged: true, mergedAt: new Date(fx.github.clock).toISOString() });
    fx.github.clock += 60 * 60 * 1000;
    return fx;
  };
  const fx = world({ min_toolkit: NEW_READERS_SINCE });
  assert.ok(fx.seeded);
  const held = fx.run({ cloudOwner: 'acme' }).findings.filter(finding => finding.code === 'PR_SCAN_HELD');
  assert.deepEqual(held.map(finding => finding.issue), [421], 'one finding, on the parent');
  assert.ok(held[0].detail.includes(`closed-PR watermark stays at ${fx.seeded}:`), `it names the held watermark: ${held[0].detail}`);
  assert.match(held[0].detail, /#40, #41/, 'and the pull requests it could not judge');
  assert.ok(held[0].detail.includes('belongs to an organisation (acme)'), `and why the login is unread: ${held[0].detail}`);
  assert.deepEqual([fx.open('PR_SCAN_HELD'), watermark(fx)], [[421], fx.seeded]);
  fx.github.clock += 60 * 60 * 1000;
  fx.cloud('acme');
  assert.deepEqual([fx.open('PR_SCAN_HELD'), watermark(fx)], [[421], fx.seeded], 'the next sweep keeps the one finding, not a second');
  // A pass that judged nothing keeps it as it stands: one whose closed list failed, and one that reads no list.
  const request = fx.github.request;
  fx.github.request = (method, endpoint, body) => (/\/pulls\?state=closed/.test(endpoint) ? { status: 502, json: null } : request(method, endpoint, body));
  fx.github.clock += 60 * 60 * 1000;
  fx.run();
  fx.github.request = request;
  assert.deepEqual(fx.open('PR_SCAN_HELD'), [421], 'an incomplete closed-list read holds it');
  fx.run({ refreshFacts: false });
  assert.deepEqual(fx.open('PR_SCAN_HELD'), [421], 'a reconcile pass holds it');
  fx.github.clock += 60 * 60 * 1000;
  fx.run();
  assert.deepEqual(fx.open('PR_SCAN_HELD'), [], 'a pass with the login read resolves it');
  assert.ok(Date.parse(watermark(fx)) > Date.parse(fx.seeded), 'and moves the watermark');
  assert.deepEqual(fx.open('PR_WITHOUT_TASK'), [40], 'after judging ours');

  // Below the readers release no copy may be handed the new code: the watermark is held all the same.
  const old = world({});
  assert.deepEqual(old.run({ cloudOwner: 'acme' }).findings.filter(finding => finding.code === 'PR_SCAN_HELD'), []);
  assert.deepEqual([old.open('PR_SCAN_HELD'), watermark(old)], [[], old.seeded]);
});

// PR 2095 G2 L2: with the login unread, a merged merge train is judged (settled: it carried its members,
// so it is never a task's own pull request) and so neither holds the watermark nor is named by
// PR_SCAN_HELD; and PR_SCAN_HELD is raised only by a pass that read every list in full. Red on mutants
// of programme-state.cjs that drop the train check from `settled`, or raise the finding on any pass.
test('cloud sweep: PR_SCAN_HELD leaves out a merged train it can judge, and an incomplete pass raises none', () => {
  const { NEW_READERS_SINCE } = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs');
  const watermark = fx => fx.parent().private?.graph_pr_watermark ?? null;
  const world = () => {
    const fx = sweep({ min_toolkit: NEW_READERS_SINCE });
    fx.github.repos.get('acme/app').owner.type = 'Organization';
    fx.github.login = 'acme';
    fx.run();
    fx.seeded = watermark(fx);
    fx.github.clock += 60 * 60 * 1000;
    const at = new Date(fx.github.clock).toISOString();
    fx.pr(40, { by: 'acme', toolkit: false, merged: true, mergedAt: at });
    fx.pr(41, { by: MATE, toolkit: false, merged: true, mergedAt: at });
    fx.github.clock += 60 * 60 * 1000;
    return { fx, at };
  };
  // A merged train carrying #40 and #41, opened by a person: the train is judged, its members are not.
  const { fx, at } = world();
  fx.pr(45, { by: 'acme', toolkit: false, merged: true, mergedAt: at, branch: 'toolkit-train/45', body: `## Merge train\n\n| Member | Reviewed head |\n|---|---|\n| #40 | \`${sha(40)}\` |\n| #41 | \`${sha(41)}\` |\n` });
  const held = fx.run({ cloudOwner: 'acme' }).findings.filter(finding => finding.code === 'PR_SCAN_HELD');
  assert.equal(held.length, 1);
  assert.ok(held[0].detail.includes('whose pull requests #40, #41 are was not judged'), `the train is not named: ${held[0].detail}`);
  // A pass whose open list failed keeps the watermark but raises no finding: it read nothing in full.
  const partial = world().fx;
  const request = partial.github.request;
  partial.github.request = (method, endpoint, body) => (/\/pulls\?state=open/.test(endpoint) ? { status: 502, json: null } : request(method, endpoint, body));
  const findings = partial.run({ cloudOwner: 'acme' }).findings.filter(finding => finding.code === 'PR_SCAN_HELD');
  partial.github.request = request;
  assert.deepEqual(findings, [], 'no PR_SCAN_HELD from an incomplete pass');
  assert.deepEqual([partial.open('PR_SCAN_HELD'), watermark(partial)], [[], partial.seeded], 'and the watermark stays');
});

// PR 2058 G2 L2: find, the sweep and build share one rule for another account's landing in flight
// (landing-route.cjs theirLandings): its train that is not a draft, on any base. Red on the parent: their
// non-draft train stacked on their own draft train, or on any branch that is neither main nor a train, was
// waited for by build only, so find wrote a train build then refused, and the sweep called ours due.
test('find, build and the sweep: another account\'s train on any base, stacked on their draft train included, is waited for by all three alike', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const ready = [one, two].map((head, i) => ({ pull: { ...pull(i + 1), head: { ...pull(i + 1).head, sha: head } }, comments: [verdict(head)] }));
  const draft = { ...trainPull(50, MATE, 7), draft: true };
  for (const [what, above] of [
    ['stacked on their draft train', { ...trainPull(51, MATE, 8), base: { ref: 'toolkit-train/50' } }],
    ['on a branch that is neither main nor a train', { ...trainPull(51, MATE, 8), base: { ref: 'release/next' } }],
  ]) {
    const file = live(f, { ready, others: [draft, above], checks: { [sha(50)]: green, [sha(51)]: green } });
    const found = find(f, file);
    assert.equal(found.result.written, false, `${what}: ${JSON.stringify(found.result)}`);
    assert.equal(found.result.landing, '#51', what);
    assert.match(found.result.next[0], /^#51 is another account's open train, never ours to join or stack onto/, what);
    // build agrees: on main beside it, it is refused for the same train, so find and build never loop.
    const manifest = f.manifestFile({ members: [f.member(1, one), f.member(2, two)] }, `beside-${what.length}.json`);
    const beside = train.run(['build', '--manifest', manifest, '--branch', `toolkit-train/ours-${what.length}`, '--main', 'main', '--live', file], f.repo, f.opts);
    assert.equal(beside.ok, false, what);
    assert.match(beside.problems.join('\n'), /train #51 is open and another account opened it/, what);
    assert.doesNotMatch(beside.problems.join('\n'), /#50/, `${what}: their draft train holds nothing`);
  }

  // The sweep reads the same rule: no landing finding for our ready pull request while their train waits.
  for (const base of ['toolkit-train/50', 'release/next']) {
    const fx = sweep();
    fx.pr(8); fx.pass(8);
    fx.pr(50, { by: MATE, branch: 'toolkit-train/50', isDraft: true, body: trainBody(7) });
    fx.pr(51, { by: MATE, branch: 'toolkit-train/51', base, body: trainBody(6) });
    fx.run();
    assert.deepEqual([fx.open('LAND_DUE'), fx.open('TRAIN_BOARD_DUE')], [[], []], `${base}: ours waits for their train`);
  }
});

// PR 2058 G2 L3: a rebuild (build --replaces) of our stacked train whose manifest onto names an earlier
// head of our train below is refused with the routes that work, never "run find again" (find writes
// nothing for an open train's members) or "build on main" (refused while a train is open). Red on the
// parent: the refusal named only those two.
test('build --replaces: a stale onto names the routes that work for a rebuild, and the one it names builds', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const earlier = f.branch('toolkit-train/50', { 'd.txt': 'our train below\n' });
  const now = f.branch('toolkit-train/50-moved', { 'd.txt': 'our train below, moved on\n' });
  const members = [f.member(1, one), f.member(2, two)];
  const below = { ...trainPull(50, ME, 7), head: { sha: now, ref: 'toolkit-train/50', repo: { full_name: 'example/repo' } } };
  const ours51 = { ...pull(51), head: { sha: sha(51), ref: 'toolkit-train/51', repo: { full_name: 'example/repo' } }, base: { ref: 'toolkit-train/50' },
    body: `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n| #1 | \`${one}\` | NORMAL | patch | x |\n| #2 | \`${two}\` | NORMAL | patch | x |\n` };
  const ready = [one, two].map((head, i) => ({ pull: { ...pull(i + 1), head: { ...pull(i + 1).head, sha: head } }, comments: [verdict(head)] }));
  const rebuild = (onto, others, branch) => train.run(['build', '--manifest', f.manifestFile({ ...(onto ? { onto } : {}), members }, `${branch.replace(/\//g, '-')}.json`), '--branch', branch, '--replaces', '51', '--main', 'main',
    '--live', live(f, { ready, others, checks: { [now]: green, [sha(51)]: green } })], f.repo, f.opts);

  const stale = rebuild({ pr: 50, branch: 'toolkit-train/50', head: earlier }, [below, ours51], 'toolkit-train/51-r2');
  assert.equal(stale.ok, false, JSON.stringify(stale));
  const said = stale.problems.join('\n');
  assert.match(said, /this rebuild of #51 cannot stack on it: set the manifest's onto head to train #50's head now, [0-9a-f]{40} \(git fetch origin toolkit-train\/50 first\), and build again/);
  assert.ok(said.includes(now), 'it names the head the train below has now');
  assert.match(said, /or close #51 and run find again \(find writes nothing for #51's members while it is open\); or pass --separate/);
  assert.doesNotMatch(said, /it writes the onto to stack on|or build on main$/);
  // The route it names builds.
  const fixed = rebuild({ pr: 50, branch: 'toolkit-train/50', head: now }, [below, ours51], 'toolkit-train/51-r3');
  assert.equal(fixed.ok, true, JSON.stringify(fixed));
  assert.equal(fixed.stacked, true);

  // The train below landed or closed: the rebuild is told to drop the onto, and without it, it builds on main.
  const gone = rebuild({ pr: 50, branch: 'toolkit-train/50', head: earlier }, [ours51], 'toolkit-train/51-r4');
  assert.equal(gone.ok, false, JSON.stringify(gone));
  assert.match(gone.problems.join('\n'), /train #50 is no longer open, so remove the manifest's onto and build again/);
  const onMain = rebuild(null, [ours51], 'toolkit-train/51-r5');
  assert.equal(onMain.ok, true, JSON.stringify(onMain));
  assert.equal(onMain.stacked, false);

  // PR 2073 G2 L2: no manifest onto (a stale --onto), or a manifest onto naming another account's train,
  // gets no step about the manifest's onto: only the routes that work there, and each of them does.
  const closeOrBeside = /cannot stack on it: close #51 and run find again \(find writes nothing for #51's members while it is open\); or pass --separate/;
  const byFlag = train.run(['build', '--manifest', f.manifestFile({ members }, 'by-flag.json'), '--branch', 'toolkit-train/51-r6', '--replaces', '51', '--onto', earlier, '--main', 'main',
    '--live', live(f, { ready, others: [below, ours51], checks: { [now]: green, [sha(51)]: green } })], f.repo, f.opts);
  assert.equal(byFlag.ok, false, JSON.stringify(byFlag));
  assert.match(byFlag.problems.join('\n'), closeOrBeside);
  assert.doesNotMatch(byFlag.problems.join('\n'), /manifest's onto|train #\?/);
  const theirBelow = { ...below, user: { login: MATE } };
  const theirs = rebuild({ pr: 50, branch: 'toolkit-train/50', head: earlier }, [theirBelow, ours51], 'toolkit-train/51-r7');
  assert.equal(theirs.ok, false, JSON.stringify(theirs));
  assert.match(theirs.problems.join('\n'), /train #50 was opened by teammate-2, not example-builder/);
  assert.match(theirs.problems.join('\n'), closeOrBeside);
  assert.doesNotMatch(theirs.problems.join('\n'), /manifest's onto/);
  const beside = train.run(['build', '--manifest', f.manifestFile({ members }, 'beside.json'), '--branch', 'toolkit-train/51-r8', '--replaces', '51', '--separate', 'their train below is not ours to stack on',
    '--main', 'main', '--live', live(f, { ready, others: [theirBelow, ours51], checks: { [now]: green, [sha(51)]: green } })], f.repo, f.opts);
  assert.equal(beside.ok, true, JSON.stringify(beside));
  assert.equal(beside.stacked, false);

  // A fresh build (no --replaces) keeps its own step: run find again.
  const fresh = train.run(['build', '--manifest', f.manifestFile({ onto: { pr: 50, branch: 'toolkit-train/50', head: earlier }, members }, 'fresh.json'), '--branch', 'toolkit-train/fresh', '--main', 'main',
    '--live', live(f, { ready, others: [below] })], f.repo, f.opts);
  assert.match(fresh.problems.join('\n'), /is not the current head of an open train of ours: .*run find again \(it writes the onto to stack on\), or build on main/);
});
