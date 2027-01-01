'use strict';

// Two steps that ask for the last free lane at the same moment, through the real commands on a store of its own (#1808 row 458): one
// takes it and the other waits, whichever is saved first.
// The failure it prevents: a start and a landing step each judged the lanes, then took one a minute later, so both took the same one.

const assert = require('node:assert/strict');
const test = require('node:test');
const { LaneWorld, head } = require('./support/lane-world.cjs');

const [A, B, C, D, E] = [250, 260, 270, 280, 290];
const world = live => { const w = new LaneWorld({ tasks: [A, B, C, D, E] }); w.lanes(live); return w; };
const said = ({ error }) => (error ? `${error.code}` : 'starts');
const plan = (w, issue, id = `g0-${issue}`) => w.start(issue, 'G0', id);
// The first request that makes a write starts: for a start that takes a lane, the store commit it is saved in.
const writes = call => ['PUT', 'POST', 'PATCH', 'DELETE'].includes(call.method) && call.path !== 'graphql';
const live = call => /toolkitMarker/.test(JSON.stringify(call.body ?? ''));
// Runs `act` once, when the first request `at` matches goes out.
const during = (w, at, act) => { const seen = { said: null }; let done = false; w.github.intercept(call => { if (!done && at(call)) { done = true; seen.said = act(); } return undefined; }); return seen; };
// A commit to the store from elsewhere: a builder's journal, or, for `issue`, that task's own document.
let journals = 0;
const journal = w => w.github.putFile(`state/acme/app/journal/issue-999/other--${++journals}.json`, { at: journals });
const elsewhere = (w, issue, next_action) => w.change(issue, doc => ({ ...doc, next_action }));
const counted = (w, run) => { const calls = [], real = w.github.request; w.github.request = function request(method, path, body, ...rest) { calls.push(`${method} ${path}`); return real.call(this, method, path, body, ...rest); }; try { return { out: run(), calls }; } finally { w.github.request = real; } };

// [the limit, when the second one runs, what it does, the first one, what each says, the lanes then in use]
const PAIRS = {
  'two plans, the second from end to end before the first is saved': [1, writes, w => said(plan(w, B)), w => plan(w, A), ['LANE_CAP', 'starts']],
  'two lanes free: both start': [2, writes, w => said(plan(w, B)), w => plan(w, A), ['starts', 'starts']],
  'a build of another task takes it meanwhile': [1, writes, w => said(w.start(B, 'G1', 'g1-b')), w => plan(w, A), ['LANE_CAP', 'starts']],
  'the lane went during the live read, which had said it was free': [1, live, w => said(plan(w, B)), w => plan(w, A), ['LANE_CAP', 'starts'], w => { w.built(D, 180); w.passed(D, 180); w.pass(D, 180, [], new Map([[180, { checks: 'RUNNING', owner: true }]])); w.onGitHub(180, { owner: true }); }],
};
for (const [name, [limit, at, second, first, [one, two], before = () => {}]] of Object.entries(PAIRS)) test(`red-first: ${name}`, () => {
  const w = world(9);
  before(w);
  w.lanes(limit);
  const other = during(w, at, () => second(w));
  const { error } = first(w);
  assert.deepEqual([said({ error }), other.said], [one, two], error?.message);
  assert.ok(w.cycles().filter(text => / G\d$/.test(text)).length <= limit, w.cycles().join(', '));
  // In the words it would get a moment later.
  if (error) assert.equal(error.message, plan(w, A).error.message);
});

test('a refused second start left nothing in its task', () => {
  const w = world(1), before = w.child(A);
  during(w, writes, () => plan(w, B));
  assert.equal(said(plan(w, A)), 'LANE_CAP');
  assert.deepEqual(w.child(A), before);
});

test('its own task changed meanwhile: the start is saved on what stands there now, or refused as before', () => {
  const w = world(1);
  during(w, writes, () => { elsewhere(w, B, 'said meanwhile'); w.change(A, doc => ({ ...doc, blockers: [] , next_actions_seen: undefined })); });
  assert.equal(said(plan(w, A)), 'starts');
  assert.equal(w.child(B).next_action, 'said meanwhile');
  const other = world(9);
  during(other, writes, () => plan(other, A, 'g0-other'));
  assert.equal(said(plan(other, A, 'g0-mine')), 'STATE_CONFLICT');
  assert.equal(other.child(A).gate.assignment.id, 'g0-other');
});

// The store gets another commit after every `every`-th request, as on an evening with a sweep, builders' journals and evidence at once.
for (const [every, tries] of [[9, 'at once'], [7, 'at once'], [6, 'within its tries'], [5, 'gives up']]) test(`a store that gets a commit after every ${every} requests: a start ${tries}`, () => {
  const w = world(1), before = w.github.commitRows.filter(row => row.files.includes(`state/acme/app/issue-${A}.json`)).length;
  let calls = 0, busy = false;
  w.github.intercept(call => { if (!busy && call.path !== 'user' && (calls += 1) % every === 0) { busy = true; journal(w); busy = false; } return undefined; });
  const { out, calls: made } = counted(w, () => plan(w, A));
  const saves = made.filter(call => /git\/refs/.test(call)).length;
  assert.ok(saves <= 8, `${saves} tries`);
  assert.equal(w.github.commitRows.filter(row => row.files.includes(`state/acme/app/issue-${A}.json`)).length - before, out.error ? 0 : 1, 'saved once or not at all');
  if (tries === 'gives up') {
    assert.equal(said(out), 'STATE_BRANCH_BUSY');
    assert.match(out.error.message, /nothing was written\. Run the same line again\./);
    assert.equal(w.child(A).gate?.assignment ?? null, null);
  } else assert.equal(said(out), 'starts', out.error?.message);
});

test('red-first: a start whose save got no reply says to run the same line again, which saves nothing twice', () => {
  const file = `state/acme/app/issue-${A}.json`, w = world(1), before = w.github.commitRows.filter(row => row.files.includes(file)).length;
  let moves = 0, down = false;
  // The branch was moved, its reply was lost, and from then on GitHub answers nothing.
  w.github.intercept(call => { if (down) return { status: 502, json: { message: 'Bad gateway' } }; if (!/git\/refs/.test(call.path) || moves++) return undefined; w.github.request(call.method, call.path, call.body); down = true; return { status: 502, json: { message: 'Bad gateway' } }; });
  const { error } = plan(w, A);
  assert.equal(error.code, 'GH_FAILED');
  assert.match(error.message, /Whether this start was saved is not known\. Run the same line again: nothing is saved twice\.$/);
  assert.doesNotMatch(error.message, /refresh/);
  w.github.hooks.length = 0;
  assert.equal(said(plan(w, A)), 'starts');
  assert.equal(w.github.commitRows.filter(row => row.files.includes(file)).length - before, 1);
});

test('a start is only said to be saved when its file reads back as written', () => {
  const w = world(1);
  let saved = false;
  const real = w.github.request;
  w.github.request = function request(method, path, ...rest) {
    const answer = real.call(this, method, path, ...rest);
    if (/git\/refs/.test(path)) saved = true;
    if (!saved || !path.includes(`issue-${A}.json`) || !answer.json?.content) return answer;
    const doc = JSON.parse(Buffer.from(answer.json.content, 'base64').toString('utf8'));
    const other = Buffer.from(JSON.stringify({ ...doc, next_action: 'something else' }));
    return { ...answer, json: { ...answer.json, size: other.length, content: other.toString('base64') } };
  };
  assert.equal(said(plan(w, A)), 'STATE_READBACK_MISMATCH');
});

test('what a start asks GitHub for: the reads stay as they were, and only a start that takes a lane is a commit', () => {
  const w = world(1);
  const kinds = calls => ({ commits: calls.filter(call => /git\/refs/.test(call)).length, files: calls.filter(call => call.startsWith('PUT') && /issue-\d+\.json/.test(call)).length, boards: calls.length });
  const first = counted(w, () => w.start(A, 'G1', 'g1-a'));
  assert.equal(said(first.out), 'starts');
  assert.deepEqual([kinds(first.calls).commits, kinds(first.calls).files], [1, 0]);
  const over = counted(w, () => w.start(A, 'G1', 'g1-a2', { over: true }));
  assert.equal(said(over.out), 'starts');
  assert.deepEqual([kinds(over.calls).commits, kinds(over.calls).files], [0, 1], 'a successor in the same lane takes none');
});
void head; void E;
