'use strict';

// How many lanes are free, and for which task, has one answer: a start, `show --queue`, a dry run and the turn end of the
// controller's chat give the same one (#1808 rows 473, 476, 478 and 479). Each test drives the real commands on a programme of
// its own (support/lane-world.cjs) and the real turn end on the files they keep (support/lane-turn-end.cjs).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { TASKS: [A, B, C, D, E], HOUR, world: made, finished, later, step, plan, inTurn, during, isWrite, refused, update } = require('./support/lane-steps.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { inUse, jobAt, workOf } = require('./support/lane-work.cjs');
const { REPOSITORY } = require('./support/lane-world.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');

// A programme at the time of the chat's fixture, its picture read once.
const world = (live, ...all) => { const w = made(live, w => later(NOW - w.github.clock)(w), ...all); w.cached(); return w; };
// What a turn end of a new chat says of the lanes, with `waiting` starts ([title, gate, assignment, ...lines]).
const turnEnd = (t, w, ...waiting) => { const chat = new LaneChat(t, w); for (const start of waiting) chat.waits(...start); return chat.lanes(); };
// Its free lanes and the tasks it names to start: [1, 250, 260].
const told = text => (text ? [Number(/(\d+) lanes? free/.exec(text)?.[1]), ...[...(/lanes are taken: (.*?) \(a task that waits/.exec(text)?.[1] ?? '').matchAll(/#(\d+)/g)].map(match => Number(match[1]))] : []);
const queue = w => { const { lanes, queue: { next } } = w.ok('show --queue'); return [lanes.cycles.length, next]; };
const attentionFile = w => cache.cacheFile(REPOSITORY, { attentionDir: w.attentionDir });
const patch = (w, issue, value) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lane-patch-')), 'patch.json');
  fs.writeFileSync(file, JSON.stringify(value));
  try { w.ok(`update --issue ${issue} --patch`, file); } finally { fs.rmSync(path.dirname(file), { recursive: true, force: true }); }
};

test('row 479: a start that waits for the owner takes a free lane, whether or not its task is a pick', t => {
  assert.deepEqual(told(turnEnd(t, world(2))), [2, A, B], 'nothing waits');
  // #290 is the fifth in the queue, so no pick of two lanes.
  const text = turnEnd(t, world(2), [`G0 #${E}`, 'G0', `g0-${E}-x`]);
  assert.deepEqual(told(text), [1, A]);
  assert.match(text, new RegExp(`1 lane free \\(0 in use and 1 for a start that waits, cap 2\\).*; #${E} already waits to start at the owner's next message`));
  assert.deepEqual(told(turnEnd(t, world(3), [`G0 #${B}`, 'G0', `g0-${B}-x`])), [2, A, C], 'one that is a pick');
});

test('row 479: with every free lane taken by a start that waits, the turn end names no task', t => {
  assert.equal(turnEnd(t, world(1), [`G0 #${E}`, 'G0', `g0-${E}-x`]), '');
  assert.equal(turnEnd(t, world(2), [`G0 #${D}`, 'G0', `g0-${D}-x`], [`G0 #${E}`, 'G0', `g0-${E}-x`]), '');
});

test('row 479 twin: a start that the controller let go frees its lane again', t => {
  const w = world(1), chat = new LaneChat(t, w).waits(`G0 #${E}`, 'G0', `g0-${E}-x`);
  assert.equal(chat.lanes(), '');
  chat.letGo();
  assert.deepEqual(told(chat.lanes()), [1, A]);
});

test('row 479: a recorded wait holds while the free lanes and the waiting starts are the same, and ends once a lane is free', t => {
  const w = world(3), chat = new LaneChat(t, w).waits(`G0 #${E}`, 'G0', `g0-${E}-x`);
  assert.deepEqual(told(chat.lanes()), [2, A, B]);
  assert.match(chat.wait(), /^Saved: /);
  assert.equal(chat.lanes(), '', 'the same picture');
  patch(w, A, { lifecycle: 'HOLD' });
  w.cached();
  assert.equal(chat.lanes(), '', 'other picks, as many free lanes');
  w.lanes(4);
  assert.deepEqual(told(chat.lanes()), [3, B, C, D], 'a newly free lane is always told');
});

test('row 479: a start made while a pass reads the tasks still holds its lane after the pass saved its picture', t => {
  const w = world(2);
  // The pass has its tasks before it reads the open pull requests, and saves what it then knew over the start.
  const seen = during(w, call => /app\/pulls\?state=open/.test(call.path), () => plan(w, A));
  w.cached();
  assert.equal(seen.said, 'starts');
  assert.deepEqual(told(turnEnd(t, w)), [1, A, B], '#250 only for another slice beside that plan');
});

test('row 479: a picture older than a start that this computer recorded counts that start', t => {
  const w = world(2), before = fs.readFileSync(attentionFile(w), 'utf8');
  w.gate(A, 'G0', `g0-${A}-x`);
  w.launched(A, `g0-${A}-x`);
  fs.writeFileSync(attentionFile(w), before);
  assert.deepEqual(told(turnEnd(t, w)).slice(0, 1), [1]);
});

test('row 479: each start and each end counts at the next turn end, with no pass between', t => {
  const w = world(2);
  w.gate(A, 'G0', 'g0-a');
  assert.deepEqual(told(turnEnd(t, w)).slice(0, 1), [1]);
  w.gate(B, 'G0', 'g0-b');
  assert.equal(turnEnd(t, w), '');
  w.ok(`interrupt --issue ${A} --reason ended`);
  assert.deepEqual(told(turnEnd(t, w)).slice(0, 1), [1]);
});

test('row 473: a landing step holds its lane for the start, the queue and the turn end alike', t => {
  for (const [live, next] of [[1, null], [2, B], [3, B]]) {
    const w = world(live, finished(A, 140));
    assert.equal(step(w, 140), 'goes on');
    assert.deepEqual(queue(w), [1, next], `the queue with ${live} lanes`);
    assert.deepEqual(told(turnEnd(t, w)), live === 1 ? [] : live === 2 ? [1, B] : [2, B, C], `the turn end with ${live} lanes`);
    assert.equal(inTurn(w, B, ['--queue-full', `${A}=pr #140`]).error?.code, live === 1 ? 'LANE_CAP' : undefined, `a start with ${live} lanes`);
  }
});

test('row 473: a landing with no task that was refused keeps the next lane, for the queue and the turn end too', t => {
  const w = world(1, update(77), refused(77));
  w.cached();
  assert.deepEqual(queue(w), [0, null]);
  assert.match(turnEnd(t, w), /: land PR #77\b/);
  assert.equal(inTurn(w, A).error?.code, 'LANE_CAP');
});

test('row 473 twin: lanes that could not be read are a note, never "none free"', t => {
  const w = world(2), chat = new LaneChat(t, w);
  chat.fx.deps.liveLanes = () => null;
  assert.match(JSON.stringify(chat.end().output), /free lanes were not checked/);
});

test('row 478: a pull request that another unfinished task made does not block the task that only tracks it', () => {
  const w = world(9);
  w.built(A, 140, { names: [A, B] });
  w.pass(B, 140);
  patch(w, B, { blockers: [`task #${D} holds the owner test: the owner's test needs its page`] });
  assert.ok(!/BLOCKED/.test(w.cells(B).join('|')), w.cells(B).join('|'));
  assert.ok(w.cached().picks.some(pick => pick.issue === B), 'it stays a pick');
});

test('row 478 twin: its own idle pull request still does', () => {
  const w = world(9);
  w.built(B, 150);
  w.change(B, doc => { doc.gate.state = 'RETIRED'; return doc; });
  patch(w, B, { blockers: [`task #${D} holds the owner test: the owner's test needs its page`] });
  assert.match(w.cells(B).join('|'), /BLOCKED/);
});

test('row 476: a dry run judges each step on what the steps before it left', () => {
  const w = world(1), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-order-')), file = path.join(dir, 'order.json');
  const assign = issue => ({ command: 'assign', issue, role: 'G0', assignment: `g0-o${issue}`, 'queue-skip': 'INT-TEST-1' });
  const run = (...extra) => {
    let output = '';
    try { cli.main(['run-order', '--order', file, '--session', 'controller-1', ...extra, '--json'], w.deps(text => { output += text; })); } catch (error) { return error.code; }
    return JSON.parse(output).ops.map(op => op.code ?? op.status);
  };
  const order = id => fs.writeFileSync(file, JSON.stringify({ schema: 'toolkit.programme-holder-order.v1', order_id: id, parent_issue: 421, holder_session: 'controller-1', epoch: w.parent().fence.epoch,
    expires_at: new Date(w.github.clock + HOUR).toISOString(), record: 'INT-TEST-1', ops: [assign(A), assign(B)] }));
  try {
    order('o-1');
    const from = w.github.calls.length;
    assert.deepEqual(run('--dry-run'), ['WOULD_RUN', 'LANE_CAP'], 'one lane');
    assert.equal(w.github.calls.slice(from).filter(isWrite).length, 0);
    w.lanes(2);
    order('o-2');
    assert.deepEqual(run('--dry-run'), ['WOULD_RUN', 'WOULD_RUN'], 'two lanes');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('row 479: the file keeps the facts that the lanes are counted from, which every place counts anew, and is refused whole when one is malformed', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-lane-count-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const deps = { attentionDir: dir, now: () => new Date(NOW).toISOString() };
  let n = 0;
  const write = part => { const name = `acme/app${n += 1}`; cache.writeCache(name, { complete: true, net: [], lanes: { picks: [], chores: { items: [], count: 0 }, ...part } }, deps); const { lanes, lanes_unknown: unknown } = cache.readCache(name, deps); return lanes ? [inUse(lanes), lanes.work, lanes.prs, lanes.patched] : unknown; };
  const HEAD = '30'.padEnd(40, 'a'), pull = { pr: 30, opened: 5, known: true, moves: 'checks', train: null, landing: false }, job = jobAt('g1-3', { built: [30], own: [30], build: { since: 1, working: true } });
  const lane = workOf(3, { heads: [[HEAD, 30]], jobs: [job], pulls: [pull] }), alone = workOf(9, { jobs: [jobAt('g0-9', { plan: true })] }), patched = [{ issue: 3, at: deps.now() }];
  const bare = { ...lane, issue: 6, tracks: 30, jobs: [] }, aboard = workOf(6, { tracks: 60, pulls: [{ ...pull, pr: 60, moves: null, train: { pr: 30, moves: 'checks' } }] });
  // One lane a pull request that runs and the job on it, and none for a member of a train that has one, nor for one that another page calls landed.
  for (const [work, lanes] of [[[], 0], [[lane, alone], 2], [[lane, bare], 1], [[bare], 1], [[lane, aboard], 1], [[{ ...lane, held: true }, { ...alone, held: [30] }], 2], [[bare, { ...alone, landed: [30] }], 1], [[bare, { ...alone, closed: [30] }], 2], [[{ ...lane, jobs: [{ ...job, built: [HEAD], own: [HEAD] }] }], 1]]) assert.deepEqual(write({ work, prs: [30, 60], patched }), [lanes, work, [30, 60], patched], JSON.stringify(work));
  const many = Array.from({ length: 2001 }, (_, at) => at + 1);
  assert.deepEqual(write({ work: [lane], prs: many.slice(1) })[2], many.slice(1), 'hundreds of open pull requests');
  assert.equal(write({ work: [lane], prs: many }), 'MALFORMED', 'more than it holds');
  const jobs = change => [{ ...lane, jobs: [{ ...job, ...change }] }], pulls = change => [{ ...lane, pulls: [{ ...pull, ...change }] }];
  for (const bad of [lane, 'x', [null], [lane, lane], [{ ...lane, issue: 'x' }], [{ ...lane, tracks: '30' }], [{ ...lane, held: 'x' }], [{ ...lane, held: false }], ...['heads', 'landed', 'closed', 'jobs', 'pulls'].flatMap(part => [null, {}, ['x'], [null], [[30, HEAD]]].map(said => [{ ...lane, [part]: said }])),
    jobs({ assignment: 7 }), ...['built', 'seen', 'own', 'reads'].flatMap(part => [jobs({ [part]: 30 }), jobs({ [part]: ['30'] })]), jobs({ moves: 'gate' }), jobs({ plan: null }), jobs({ build: 7 }), jobs({ build: { since: 'x', working: true } }), jobs({ build: { since: 1 } }),
    pulls({ pr: '30' }), pulls({ opened: 'x' }), pulls({ known: 1 }), pulls({ moves: 'x' }), pulls({ landing: null }), pulls({ train: 30 }), pulls({ train: { pr: 30, moves: 'x' } })]) assert.equal(write({ work: bad }), 'MALFORMED', JSON.stringify(bad));
  for (const bad of [{ prs: ['30'] }, { prs: 30 }, { patched: [{ issue: 3 }] }, { patched: [{ issue: 3, at: 'now' }] }]) assert.equal(write(bad), 'MALFORMED', JSON.stringify(bad));
});
