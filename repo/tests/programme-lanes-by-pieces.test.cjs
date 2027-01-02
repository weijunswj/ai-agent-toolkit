'use strict';

// How many lanes are in use is how many pieces of work move, whoever they are of (#1808 rows 479, 490 and 497), and every place that counts, caps or frees
// lanes says the same number. Each world below is made by the real commands (support/lane-world.cjs), its right answer written first: the fewest pieces that can be moving.
// The failures it prevents: two slices whose pull requests nobody could be named for, and two reviews of one pull request, held one lane for two pieces, so a start went past the limit.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { lanesDrawn } = require('../../skills/github-program-reconciler/scripts/programme-lane-cycles.cjs');
const { TakeoverWork } = require('../../skills/github-program-reconciler/scripts/programme-takeover-work.cjs');
const { LaneWorld, REPOSITORY, head } = require('./support/lane-world.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');

const MINUTE = 60000, [LOWER, A, B, C, FREE] = [240, 250, 260, 270, 280];
const later = w => { w.github.clock += MINUTE; };
const go = (w, issue, role, id, options) => { later(w); w.gate(issue, role, id, options); w.launched(issue, id); };
const build = (w, slice, issue = A) => go(w, issue, 'G1', `g1-${slice ?? issue}`, slice ? { slice } : {});
const review = (w, slice, issue = A) => go(w, issue, 'G2', `g2-${slice}`, { slice });
const stop = (w, slice, issue = A) => w.ok(`interrupt --issue ${issue}${slice ? ` --slice ${slice}` : ''} --reason ended`);
const shut = (w, slice) => w.ok(`gate-session --issue ${A} --assignment g1-${slice} --closed`);
const opens = (w, number, names = [A], run = true) => { later(w); w.pr(number, names); if (run) w.checking.add(number); };
const pushed = (w, number) => { later(w); w.pr(number, [A], 2); };
const unread = (w, number) => w.change(A, doc => ({ ...doc, private: { ...doc.private, open_prs: doc.private.open_prs.map(({ opened, ...entry }) => (entry.pr === number ? entry : { ...entry, opened })) } }));

const WORLDS = {
  'a plan at work in a slice, a stopped build and one at work, 140 runs': [2, w => { build(w, 'a'); build(w, 'b'); opens(w, 140); stop(w, 'a'); go(w, A, 'G0', 'g0-p', { slice: 'p' }); w.pass(A, 140); }],
  'a review at work on a build back at an unread head, and another build at work': [2, w => { build(w, 'a'); build(w, 'b'); opens(w, 140); w.pass(A, 140); w.back(A, 'g1-a', head(999)); go(w, A, 'G2', 'g2-a', { slice: 'a', over: true }); }],
  'two reviews at work in two slices, both of the tracked 140, its checks done': [2, w => { opens(w, 140, [A], false); w.pass(A, 140); review(w, 'a'); review(w, 'b'); w.pass(A, 140); }],
  '140 opened at a time not read before a slice was stopped, 141 since the next one began': [2, w => { build(w, 'a'); opens(w, 140); w.pass(A, 140); stop(w, 'a'); build(w, 'b'); opens(w, 141); w.pass(A, 141, [140]); unread(w, 140); }],
  'a stopped build on each of two tasks, which both track 140': [1, w => { build(w, 'a'); build(w, null, B); opens(w, 140, [A, B]); w.pass(A, 140); w.pass(B, 140); stop(w, 'a'); stop(w, null, B); }],
  'one build at work on #250 and two on #260, 140 names both': [3, w => { build(w, 'a'); build(w, 'b', B); build(w, 'c', B); opens(w, 140, [A, B]); w.pass(A, 140); w.pass(B, 140); }],
  'a stopped build on each of two tasks, one of them on hold': [1, w => { build(w, 'a'); build(w, null, B); opens(w, 140, [A, B]); w.pass(A, 140); w.pass(B, 140); stop(w, 'a'); stop(w, null, B); w.change(A, doc => ({ ...doc, lifecycle: 'HOLD' })); }],
  'two builds at work, and a task with a lower number that only tracks 140': [2, w => { build(w, 'a'); build(w, 'b'); opens(w, 140, [A, LOWER]); w.pass(A, 140); w.pass(LOWER, 140); }],
  'three tasks name 140: a build at work, a stopped one and one that tracks it': [1, w => { build(w, null, C); build(w, 'a'); opens(w, 140, [A, B, C]); for (const issue of [A, B, C]) w.pass(issue, 140); stop(w, null, C); }],
  'four slices, two at work and two stopped, 140 and 141 run': [2, w => { for (const slice of ['a', 'b', 'c', 'd']) build(w, slice); opens(w, 140); opens(w, 141); w.pass(A, 141, [140]); stop(w, 'a'); stop(w, 'c'); }],
  'a draft by the one build at work, its checks run': [1, w => { build(w, 'a'); opens(w, 140); w.pass(A, 140, [], new Map([[140, { draft: true, checks: 'RUNNING' }]])); }],
  'one that waits for the owner and one at work': [1, w => { build(w, 'a'); build(w, 'b'); opens(w, 140); w.pass(A, 140); w.change(A, doc => ({ ...doc, private: { ...doc.private, jobs: doc.private.jobs.map(job => (job.name === 'a' ? { ...job, gate: { ...job.gate, state: 'WAITING_OWNER' } } : job)) } })); }],
  'two whose chats are both closed, and #260 tracks their 140 too': [1, w => { build(w, 'a'); build(w, 'b'); opens(w, 140, [A, B]); w.pass(A, 140); w.pass(B, 140); shut(w, 'a'); shut(w, 'b'); }],
  'two whose chats are both closed (row 497)': [1, w => { build(w, 'a'); build(w, 'b'); opens(w, 140); w.pass(A, 140); shut(w, 'a'); shut(w, 'b'); }],
  'a stopped slice left 140, which #260 tracks, and the one at work opened 141': [2, w => { build(w, 'left'); build(w, 'right'); opens(w, 140, [A, B]); opens(w, 141); stop(w, 'left'); w.pass(A, 141, [140]); w.pass(B, 140); }],
  'the same, and no other task knows of 140': [2, w => { build(w, 'left'); build(w, 'right'); opens(w, 140); opens(w, 141); stop(w, 'left'); w.pass(A, 141, [140]); }],
  'a build at work with 140 open, and a review slice back at a head no pass has read': [2, w => { build(w, 'b'); opens(w, 140, [A], false); w.pass(A, 140); review(w, 'r'); w.back(A, 'g2-r', head(998)); }],
  // The record looks the same as where main was brought into the stopped slice's own, which is two pieces; `--for-pr` tells them apart.
  'the 140 of a stopped slice handed to another with no --for-pr, which pushed': [2, w => { build(w, 'a'); opens(w, 140); w.pass(A, 140); stop(w, 'a'); build(w, 'b'); pushed(w, 140); w.pass(A, 140); }],
  'the same with --for-pr': [1, w => { build(w, 'a'); opens(w, 140); w.pass(A, 140); stop(w, 'a'); go(w, A, 'G1', 'g1-b', { slice: 'b', fix: 140 }); pushed(w, 140); w.pass(A, 140); }],
  'the chat of the build was recorded only after it had opened 140': [1, w => { w.gate(A, 'G1', 'g1-a', { slice: 'a' }); opens(w, 140); later(w); w.launched(A, 'g1-a'); w.pass(A, 140); }],
  // One of the two may have made the member, and then his gate at work holds the train's lane.
  'the train 150 is built with 140 aboard, which one of two at work may have made': [2, w => { build(w, 'a'); build(w, 'b'); opens(w, 140, [A], false); w.pass(A, 140, [], new Map([[140, { train: { pr: 150, checks: 'RUNNING', owner: false, pushed: w.now() } }]])); }],
  'a train is built with 140 aboard, which nobody at work can have made': [2, w => { build(w, 'a'); opens(w, 140, [A], false); stop(w, 'a'); build(w, 'b'); w.pass(A, 140, [], new Map([[140, { train: { pr: 150, checks: 'RUNNING', owner: false, pushed: w.now() } }]])); }],
  'a stopped build on #260 and one at work on #250, 140 and 141 run': [2, w => { build(w, null, B); build(w, 'a'); opens(w, 140, [A, B]); opens(w, 141); w.pass(B, 140); w.pass(A, 141, [140]); stop(w, null, B); }],
  'a review at work on #260, which tracks the 140 that #250 fixes': [2, w => { later(w); w.built(A, 140, { names: [A, B] }); w.reviewed(A, 140, 'FAIL'); w.pass(B, 140); review(w, 'train', B); go(w, A, 'G1', 'g1-fix', { fix: 140, over: true }); w.pass(A, 140); }],
  'one build at work with two open since it began, both running': [2, w => { build(w, 'a'); opens(w, 140); opens(w, 141); w.pass(A, 141, [140]); }],
  'one build at work, and 140 that only the page lists, opened before it began': [1, w => { opens(w, 140); build(w, 'a'); opens(w, 141); w.pass(A, 141, [140]); }],
};

// A dry run of one start.
function rehearsed(w) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-pieces-')), file = path.join(dir, 'order.json');
  let output = '';
  fs.writeFileSync(file, JSON.stringify({ schema: 'toolkit.programme-holder-order.v1', order_id: `o-${w.live}`, parent_issue: 421, holder_session: 'controller-1', epoch: w.parent().fence.epoch,
    expires_at: new Date(w.github.clock + 60 * MINUTE).toISOString(), record: 'INT-TEST-1', ops: [{ command: 'assign', issue: FREE, role: 'G0', assignment: 'g0-dry', 'queue-skip': 'INT-TEST-1' }] }));
  try { cli.main(['run-order', '--order', file, '--session', 'controller-1', '--dry-run', '--json'], w.deps(text => { output += text; })); return JSON.parse(output).ops.map(op => op.code ?? op.status).join(); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// The same record with every list of it the other way round.
const turned = doc => { const next = structuredClone(doc); for (const list of [next.prs, next.private.open_prs, next.private.pr_heads, next.private.jobs]) list?.reverse(); return next; };
// The same record with the checks of pull request `number` running.
const running = (docs, number, now) => new Map([...docs].map(([issue, doc]) => { const next = structuredClone(doc); for (const entry of next.private.open_prs || []) if (entry.pr === number) Object.assign(entry, { checks: 'RUNNING', pushed: now }); return [issue, next]; }));

for (const [name, [right, act]] of Object.entries(WORLDS)) test(`rows 479, 490 and 497: ${name}: ${right} ${right === 1 ? 'piece moves' : 'pieces move'}, and every place says so`, t => {
  const w = new LaneWorld({ tasks: [LOWER, A, B, C, FREE] });
  w.github.clock = NOW; act(w);
  const parent = w.parent(), docs = w.docs(), facts = w.board(docs), lanes = map => state.liveCycles(parent, map, w.board(map));
  const kept = lanes(docs), waits = state.waitingCycles(parent, docs, facts), shown = list => list.map(({ issue, slice, role, pr, moves }) => [issue, slice, role, pr, moves].join()).sort();
  assert.equal(kept.length, right, shown(kept).join(' '));
  assert.deepEqual(shown(lanes(new Map([...docs].map(([issue, doc]) => [issue, turned(doc)])))), shown(kept), 'in the other order');
  assert.equal(new Set([...kept, ...waits].map(({ pr }) => pr).filter(Boolean)).size, [...kept, ...waits].filter(({ pr }) => pr).length, 'each pull request once');
  // The board: each row its own lanes, the numbers it names among them.
  const rows = w.tasks.map(issue => ({ cells: w.cells(issue), own: facts.cyclesOn(issue).filter(cycle => cycle.moves) }));
  assert.equal(rows.reduce((sum, { own }) => sum + own.length, 0), right, 'byTask');
  assert.equal(w.tasks.reduce((sum, issue) => sum + w.row(issue)[0], 0), right, 'board');
  for (const { cells, own } of rows) assert.deepEqual(lanesDrawn(cells[3], cells[4])?.sort(), own.map(({ pr }) => pr).filter(Boolean).sort(), `${cells[4]}: drawn`);
  // Whether the landing of each open one holds a lane already: where its checks would add none. One that a page only lists is no task's work, so its landing asks for a lane.
  const theirs = new Set([...kept, ...waits].map(({ pr }) => pr));
  for (const number of new Set([...docs.values()].flatMap(doc => [...state.jobsOf(doc).open]))) if (!facts.cyclesOn(A).some(cycle => cycle.pr === number && (cycle.shares || cycle.train))) assert.equal(state.landingHolds(parent, docs, facts, [number]), theirs.has(number) && lanes(running(docs, number, w.now())).length === right, `the landing of ${number}`);
  // What this computer keeps, the queue, a dry run, a start, the turn end and a takeover, at a full cap and with one lane more.
  const kinds = () => ({ cached: w.cached().in_use, queue: w.ok('show --queue').lanes.cycles.length, dry: rehearsed(w), end: /(\d+) lanes? free/.exec(new LaneChat(t, w).lanes())?.[1] ?? '0',
    takeover: new TakeoverWork({ store: w.store, transport: w.github, repository: REPOSITORY, binding: w.binding, now: w.now() }).read(w.parent(), { lanes: w.live }).slots.free });
  w.lanes(right);
  assert.deepEqual(kinds(), { cached: right, queue: right, dry: 'LANE_CAP', end: '0', takeover: 0 }, 'at a full cap');
  assert.equal(w.start(FREE, 'G0', 'g0-full').error?.code, 'LANE_CAP');
  w.lanes(right + 1);
  assert.deepEqual(kinds(), { cached: right, queue: right, dry: 'WOULD_RUN', end: '1', takeover: 1 }, 'with one lane more');
  // Whether the end of a chat frees its lane, as the turn end is told: so it does once it ended.
  const [chat] = w.cached().working ?? [], of = chat && docs.get(chat.issue), at = of && of.private.gate_sessions.find(entry => entry.session === chat.session && !entry.closed_at);
  if (at) { stop(w, at.job ?? null, chat.issue); assert.equal(w.cycles().length, right - (chat.frees === false ? 0 : 1), 'freed'); }
  assert.equal(w.start(FREE, 'G0', 'g0-room').error, null);
});
