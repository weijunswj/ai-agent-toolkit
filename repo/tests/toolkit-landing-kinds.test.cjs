'use strict';

// Under an always-ask list landings that ask the owner and landings that ask nobody are kept apart
// (landing-route.cjs landingPlans, toolkit-landing-kinds.cjs), so work the owner did not list never waits for a card.
// Red before: find put both kinds on one train, a pull request that asks nobody joined or waited for a train that
// waits for the owner, and build and join took any mix.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const { landingPlans, landingRoute, trainsOfKind } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { find, read, world } = require('./support/landing-kinds-world.cjs');

// Each row: what is ready, open and in flight, and each plan as `<kind> <route> <board> [on <train>]`.
const S = { pr: 50, branch: 's', base: 'main', head: 'a', aboard: 1 };
const S2 = { pr: 51, branch: 's2', base: 's', head: 'b', aboard: 1 };
const A = { pr: 60, branch: 'a', base: 'main', head: 'c', aboard: 1 };
const PLANS = {
  'one of each, main free': [{ ready: [2, 3] }, ['silent LAND_ALONE 2', 'asks LAND_ALONE 3']],
  'two of each, main free': [{ ready: [2, 3, 4, 5] }, ['silent TRAIN_NEW 2,4', 'asks TRAIN_NEW 3,5']],
  'one that asks nobody while an asking train is open': [{ ready: [2], trains: [A] }, ['silent LAND_ALONE 2']],
  'the same while main runs': [{ ready: [2], trains: [A], mainRunning: true }, ['silent TRAIN_NEW 2']],
  'one that asks, behind a train that asks nobody': [{ ready: [3], trains: [S] }, ['asks STACK_ONTO 3 on 50']],
  'the same while that train takes joiners': [{ ready: [3], trains: [S], mainRunning: true }, ['asks STACK_ONTO 3 on 50']],
  'behind the last of two that ask nobody': [{ ready: [3], trains: [S, S2] }, ['asks STACK_ONTO 3 on 51']],
  'one that asks while both kinds are open': [{ ready: [3], trains: [S, A], mainRunning: true }, ['asks JOIN 3 on 60']],
  'one that asks nobody while both kinds are open': [{ ready: [2], trains: [S, A], mainRunning: true }, ['silent JOIN 2 on 50']],
  'a lone landing that asks holds back only its own kind': [{ ready: [2, 3], lone: [5] }, ['silent LAND_ALONE 2', 'asks WAIT_FOR 3 for 5']],
  'a lone landing that asks nobody holds back both': [{ ready: [2, 3], lone: [4] }, ['silent WAIT_FOR 2 for 4', 'asks WAIT_FOR 3 for 4']],
  'a landing turn': [{ ready: [2, 3], trains: [A], turn: { pr: 60 }, mainRunning: true }, ['silent WAIT_FOR 2 for 60', 'asks STACK_ONTO 3 on 60']],
  'nothing ready': [{ ready: [], trains: [S, A] }, ['silent NONE']],
};
test('each kind of ready pull request has its own plan, and one that asks nobody sees only trains that ask nobody', () => {
  const asking = new Set([3, 5, 60]);
  const said = ({ asks, route, board, later, tip, wait_for }) => [asks ? 'asks' : 'silent', route, (board.length ? board : later).join(','), ...(tip ? [`on ${tip.pr}`] : []), ...(wait_for ? [`for ${wait_for}`] : [])].filter(Boolean).join(' ');
  for (const [name, [state, expected]] of Object.entries(PLANS)) {
    assert.deepEqual(landingPlans({ branch: 'main', maxMembers: 9, asking, ...state }).map(said), expected, name);
  }
});

test('with no list there is one plan, and it is the route of today', () => {
  for (const [name, [{ turn, ...state }]] of Object.entries(PLANS)) {
    for (const nextTrain of [false, true]) {
      const given = { branch: 'main', maxMembers: 9, nextTrain, ...state };
      assert.deepEqual(landingPlans(given), [landingRoute(given)], name);
    }
  }
  assert.deepEqual(trainsOfKind([S, A], new Set(), true), [S, A], 'nothing asks, so an asking one goes behind any');
});

// The failure this prevents: with a list, a pull request a teammate failed called ready, so work of its kind waited for a train it cannot board.
test('with a list too, one that a teammate failed is not ready, and find names the review', t => {
  const w = world(t);
  const { result } = find(w, { ready: [2, 4], comments: { 4: [{ ...w.verdict(w.heads[4], 'FAIL')[0], user: { login: 'teammate', type: 'User' }, author_association: 'COLLABORATOR', created_at: '2026-12-01T00:00:00Z' }] } });
  assert.deepEqual([result.plans, result.ready], [undefined, ['#2']]);
  assert.deepEqual(result.skipped, [`#4: teammate failed it at ${w.heads[4].slice(0, 7)}, and no later review answers that, so get that answered first`]);
  assert.match(result.next.join('\n'), /^merge #2 alone at /);
});

// The failure this prevents: a step that tells the reader to take a pull request off a train that does not list it. Red
// before: with the marked one moved on, find saw nothing to ask at all.
test('a train whose member was built on a marked pull request is no train to take that one off', t => {
  const w = world(t), { f } = w;
  const lower = f.commitOn('pr-8', w.heads[2], { 'low.txt': 'low\n' });
  w.heads[2] = f.commitOn('pr-2', lower, { 'b.txt': 'built on it\n' });
  w.board(60, [2]);
  const moved = f.commitOn('pr-8', lower, { 'later.txt': 'x\n' });
  const said = body => {
    const edit = value => { value.pulls.push({ ...value.pulls[0], number: 8, title: 'Change 8', body, draft: true, head: { ...value.pulls[0].head, sha: moved, ref: 'pr-8' } }); value.comments[8] = []; };
    return find(w, { ready: [4], open: [60], edit }).result;
  };
  const marked = said('A change.\n\nAlways ask: Who can sign in\n');
  assert.doesNotMatch(JSON.stringify(marked), /take #8 out/);
  assert.match(marked.next.join('\n'), /^merge #4 alone at /, 'the train asks, so work that asks nobody stays off it');
  assert.match(said('A change.\n').next.join('\n'), /^stack #4 onto train #60 /m);
});

test('both kinds ready at once: find writes a manifest for each and says why they are apart', t => {
  const w = world(t);
  const { result, out, manifest } = find(w, { ready: [2, 3, 4, 5], moved: true });
  assert.deepEqual(manifest.members.map(entry => entry.pr), [2, 4]);
  const asks = read(out.replace(/\.json$/, '.asks.json'));
  assert.deepEqual(asks.members.map(entry => entry.pr), [3, 5]);
  assert.deepEqual(result.plans.map(({ kind, written, ready }) => [kind, written, ready]), [['asks nobody', true, ['#2', '#4']], ['asks the owner', true, ['#3', '#5']]]);
  assert.match(result.next[0], /^two plans: #3 asks the owner \(it touches "Who can sign in" on the always-ask list \(auth\/login\.ts\)\), #5 asks the owner .* and #2, #4 ask nobody, so they land apart: work the owner did not list never waits for their card$/);
  // One of each: neither waits for the other, and the one that asks nobody comes first.
  const alone = find(w, { ready: [2, 3] }).result;
  assert.equal(alone.written, false, JSON.stringify(alone));
  assert.match(alone.next[1], /^\(asks nobody\) merge #2 alone at /);
  assert.match(alone.next[2], /^\(asks the owner\) merge #3 alone at /);
  // One kind only: the same answer as without a list, and no second file.
  const one = find(w, { ready: [2, 4], moved: true });
  assert.deepEqual([one.result.plans, one.manifest.members.length, fs.existsSync(one.out.replace(/\.json$/, '.asks.json'))], [undefined, 2, false]);
  // Both kinds built by hand on one train is refused, naming the next step.
  const mixed = w.build('toolkit-train/mixed', w.manifest([2, 3]));
  assert.equal(mixed.ok, false);
  assert.match(mixed.problems[0], /^#3 asks the owner .* and #2 asks nobody, so they land apart: .*\. Run find again: it writes a manifest for each kind\./);
});

test('a member that changes kind changes its train, a train of both kinds says how to part them, and what cannot be read asks', t => {
  const w = world(t);
  w.board(50, [2, 4]);
  // As it is, it asks nobody; once a review marks #4 with a word on the list, the train asks for it.
  assert.equal(find(w, { ready: [3], open: [50] }).manifest.onto.pr, 50);
  const marked = { open: [50], comments: { 4: [{ ...w.verdict(w.heads[4])[0], body: `${w.verdict(w.heads[4])[0].body}\nAlways ask: Who can sign in`, created_at: '2026-12-01T00:00:00Z' }] } };
  const said = find(w, { ready: [], ...marked }).result.next.at(-1);
  assert.match(said, /^train #50 holds #4, which asks the owner, beside #2, which asks nobody\. So that #2 need not wait, take #4 out of the members in <train #50's manifest>, rebuild it \(node "[^"]+" build .*--replaces 50 .*\) and follow its steps, then run find again for #4$/);
  // The rebuild without it asks nobody, and one that asks nobody now lands beside the train that asks.
  assert.equal(w.build('toolkit-train/t50-r2', w.manifest([2]), marked, '--replaces', '50').ok, true);
  // A head this folder does not hold asks, and says what to do.
  const unread = find(w, { ready: [2], edit: value => { value.pulls[0].head.sha = 'f'.repeat(40); value.comments[2] = w.verdict('f'.repeat(40)).map(entry => ({ ...entry, body: value.comments[2][0].body.replace(w.heads[2], 'f'.repeat(40)) })); value.checks['f'.repeat(40)] = value.checks[w.heads[2]]; value.workflow_runs['f'.repeat(40)] = value.workflow_runs[w.heads[2]]; } }).result;
  assert.match(unread.asks[0], /^#2 asks the owner: its changes at ffffffffffff could not be read here: run git fetch origin, then find again$/, JSON.stringify(unread));
});
