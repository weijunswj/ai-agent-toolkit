'use strict';

// The mark a landing step leaves on this computer, so the next step or start sees the lane it took before its push does (#1808 rows
// 458 and 459), through the real commands and the question every landing step asks, on a store of its own.
// The failure it prevents: a landing step let through and a start in the minutes before its push both took the last free lane.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const { bumpLanding } = require('../scripts/bump-version.cjs');
const { TASKS: [A, B, C, D, E], MINUTE, HOUR, head, world, finished, update, reviewed, pushed, train: aboard, closed, later, setAside, asks, step, started, plan, inTurn, folder, marks, rewrite, refused, during, ofParent, cutOff } = require('./support/lane-steps.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');

const two = [finished(A, 140), finished(B, 150)];

test('red-first: a landing step let through, then a start before its push: the start waits, in words that name the landing and its end', () => {
  const w = world(1, ...two);
  assert.equal(step(w, 140), 'goes on');
  const { error } = w.start(C, 'G0', 'g0-c');
  assert.equal(error?.code, 'LANE_CAP');
  assert.match(error.message, /every lane is in use \(1 of 1: PR #140 \(a landing step from (\d\d:\d\d) UTC, counted until its push, or until (\d\d:\d\d) UTC if none comes\)\)/);
  const [from, until] = [...error.message.matchAll(/(\d\d):(\d\d) UTC/g)].map(([, hours, minutes]) => hours * 60 + Number(minutes));
  assert.equal((until - from + 1440) % 1440, 30, 'when its mark ends');
  assert.match(error.message, /wait for one of them to end or stop/, 'and a way on');
});

test('red-first: two landing steps, nothing pushed between them: the second waits, and goes on once the first landed', () => {
  const w = world(1, ...two);
  assert.equal(step(w, 140), 'goes on');
  assert.match(asks(w, 150).refuse, /1 of 1: PR #140 \(a landing step/);
  w.merged(140);
  assert.equal(step(w, 150), 'goes on');
});

test('red-first: two landing steps in the same moment: only the later one waits', () => {
  const w = world(1, ...two);
  const other = during(w, ofParent, () => { later(1000)(w); return step(w, 150); });
  assert.deepEqual([step(w, 140), other.said], ['goes on', 'waits']);
});

test('red-first: a landing step while a start reads GitHub: the start sees it before it writes', () => {
  const w = world(1, ...two), before = w.child(C);
  // The board was read; the next branch read is the start's own, right before its save.
  let board = false;
  w.github.intercept(call => { board ||= /stateSnapshot/.test(JSON.stringify(call.body ?? '')); return undefined; });
  const landing = during(w, call => board && /\/branches\//.test(call.path), () => step(w, 140));
  assert.deepEqual([plan(w, C), landing.said], ['LANE_CAP', 'goes on']);
  assert.deepEqual(w.child(C), before);
});

// [how the board stands, what happened after the step of PR #140 was let through, the plan's answer]
const ENDS = {
  'pushed to, its checks run: they hold the lane': [pushed(A, 140), 'LANE_CAP'],
  'pushed to and its checks done, seven hours ago': [w => { pushed(A, 140, { checks: 'GREEN' })(w); w.onGitHub(140, { checks: 'GREEN', owner: true }); later(7 * HOUR)(w); }, 'starts'],
  'pushed to and only the owner\'s OK left': [w => { pushed(A, 140, { checks: 'GREEN' })(w); w.onGitHub(140, { checks: 'GREEN', owner: true }); }, 'starts'],
  'merged': [w => w.merged(140), 'starts'],
  'closed': [w => { w.github.prs.get(140).state = 'CLOSED'; }, 'starts'],
  'its command stopped, 29 minutes ago': [w => later(27 * MINUTE)(w), 'LANE_CAP'],
  'its command stopped, over 30 minutes ago': [w => later(31 * MINUTE)(w), 'starts'],
  'this computer\'s clock went back an hour': [w => later(-61 * MINUTE)(w), 'starts'],
  'this computer\'s clock went back five minutes': [w => later(-5 * MINUTE)(w), 'LANE_CAP'],
  'GitHub cannot be read': [w => w.unread(), 'LANE_CAP'],
};
for (const [name, [after, answer]] of Object.entries(ENDS)) test(`a landing step was let through, then ${name}: a plan ${answer === 'starts' ? 'starts' : 'waits'}`, () => {
  const w = world(1, finished(A, 140, { owner: true }));
  assert.equal(step(w, 140), 'goes on');
  after(w);
  assert.equal(plan(w, B), answer);
});

test('one landing is one lane: steps of the same pull request, and a train beside one of its members', () => {
  const w = world(2, ...two, finished(C, 160));
  for (const prs of [[140], [140], [140, 150], [150]]) assert.equal(step(w, ...prs), 'goes on', prs.join());
  assert.equal(plan(w, D, 'g0-d'), 'starts', 'the second lane is free');
  assert.equal(step(w, 160), 'waits');
  assert.equal(step(w, 150, 140), 'goes on', 'the landing that has a lane goes on in it');
});

test('a mark beside a live cycle of the same pull request adds nothing', () => {
  const w = world(2, ...two);
  assert.equal(step(w, 140), 'goes on');
  assert.equal(started(w.reopen(A, 'G1', 'g1-fix', { fix: 140 })), 'starts');
  assert.equal(plan(w, C), 'starts');
  assert.equal(plan(w, D, 'g0-d'), 'LANE_CAP');
});

test('a mark that cannot be written or read never stops a landing nor makes a start wait, and that is said', () => {
  const w = world(1, ...two);
  fs.mkdirSync(path.dirname(folder(w)), { recursive: true });
  fs.writeFileSync(folder(w), 'a file where the folder should be');
  assert.match(step(w, 140), /^goes on and says: 1 note .* This step could not be noted on this computer/);
  assert.match(plan(w, C), /^starts and says: 1 note of landing steps on this computer could not be read/);
  const cut = world(1, ...two);
  assert.equal(step(cut, 140), 'goes on');
  rewrite(cut, marks(cut)[0], '{ "key"');
  assert.match(step(cut, 150), /^goes on and says: 1 note of landing steps on this computer could not be read/);
  assert.match(plan(cut, C), /^LANE_CAP/, 'the step just let through counts all the same');
});

// A step cut off while it was judged: its request to GitHub never came back and the command was stopped there.
for (const [minutes, answer] of [[1, 'LANE_CAP'], [5, 'LANE_CAP'], [7, 'starts'], [31, 'starts']]) test(`a landing step stopped while it was judged, then a plan ${minutes} minutes later: ${answer === 'starts' ? 'it starts' : 'it waits'}, and the step run again goes on`, () => {
  const cut = w => { cutOff(140)(w); later(minutes * MINUTE)(w); };
  const w = world(1, ...two); cut(w);
  assert.equal(plan(w, C), answer);
  const again = world(1, ...two); cut(again);
  assert.equal(step(again, 140), 'goes on', 'never behind its own mark');
});

// Each command that ends with nothing to push after its landing was let through: [run it with `lane`, how it ended].
const members = f => ({ members: [140, 150].map(number => f.member(number, head(number))) });
const ENDED = {
  'a train that cannot be built': (t, lane) => { const f = fixture(t); return train.run(['build', '--manifest', f.manifestFile(members(f)), '--branch', 'toolkit-train/one', '--main', 'main', '--live', f.noTrains, '--out', path.join(f.root, 'train.json')], f.repo, { ...f.opts, lane }); },
  'a member that cannot join': (t, lane) => { const f = fixture(t); return train.run(['join', '--add', f.manifestFile(members(f)), '--manifest', f.manifestFile(members(f)), '--main', 'main', '--live', f.noTrains], f.repo, { ...f.opts, lane }); },
  'a version with nothing to bump': (t, lane) => { const f = fixture(t); return bumpLanding({ next: 'from-notes', base: 'main', workspace: f.repo }, () => lane([140, 150])); },
};
for (const [what, run] of Object.entries(ENDED)) test(`red-first: ${what}: its landing gives the lane back at once, and goes on when run again`, t => {
  const w = world(1, ...two), let_through = [];
  const lane = prs => { const said = cli.landingLane('.', prs, w.deps()); let_through.push(!said?.refuse && marks(w).length); return said; };
  let ended; try { ended = run(t, lane); } catch (error) { ended = { ok: false, reason: error.message }; }
  assert.deepEqual(let_through, [1], 'let through, with its mark');
  assert.equal(ended.ok, false);
  assert.deepEqual(marks(w), []);
  assert.equal(step(w, 140), 'goes on');
  assert.equal(plan(w, C), 'LANE_CAP');
});

test('a step that ends takes back its own mark, not that of the step before it, whose push is still to come', () => {
  const w = world(1, ...two);
  assert.equal(step(w, 140, 150), 'goes on');
  for (const prs of [[140, 150], [150]]) asks(w, ...prs).ended();
  assert.equal(plan(w, C), 'LANE_CAP');
  assert.equal(step(w, 140, 150), 'goes on');
});

test('a look leaves no mark, and another repository\'s mark counts nothing here', () => {
  const w = world(1, ...two);
  w.ok('show --queue');
  plan(w, C);
  assert.deepEqual(marks(w), []);
  const other = world(1, ...two);
  assert.equal(step(other, 140), 'goes on');
  const [file] = marks(other), kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  rewrite(other, file, JSON.stringify(kept));
  assert.equal(plan(other, C), 'LANE_CAP');
  rewrite(other, file, JSON.stringify({ ...kept, value: { ...kept.value, repository: 'acme/other' } }));
  assert.equal(plan(other, C), 'starts');
});

test('of two landing steps that are both still being judged, the earlier one goes on', () => {
  const w = world(1, ...two);
  // #150 asks five seconds later and is stopped while it is judged, so only its first mark stands when #140 counts.
  during(w, ofParent, () => { later(5000)(w); cutOff(150)(w); });
  assert.equal(step(w, 140), 'goes on');
});

test('the next step of a landing goes on in the lane its last one took, though every other lane is in use', () => {
  const w = world(2, ...two);
  assert.equal(step(w, 140), 'goes on');
  w.gate(C, 'G0', 'g0-c');
  w.lanes(1);
  assert.equal(step(w, 140), 'goes on');
  assert.equal(step(w, 150), 'waits', 'another landing does not');
});

test('a mark dated more than a day ahead of this computer\'s clock is no longer used', () => {
  const w = world(1, update(77), refused(77));
  assert.equal(started(inTurn(w)), 'LANE_CAP');
  later(-25 * HOUR)(w);
  assert.equal(started(inTurn(w)), 'starts');
});

// A pull request without a task (a dependency update) that is finished: it has no queue number, so its place is its mark's.
const busy = w => w.gate(D, 'G0', 'g0-d');
const after140 = ['--queue-full', `${A}=pr #140`];
const freed = w => w.ok(`interrupt --issue ${D} --reason ended`);

test('red-first: a finished pull request without a task waits for a lane, one frees: new work leaves it to it', () => {
  const w = world(1, update(77), busy);
  assert.match(asks(w, 77).refuse, /When a lane frees, it goes to this landing first, PR #77 \(no task, so after the numbered landings; it waits since \d\d:\d\d UTC, until a step of it is pushed, it closes, waits only for the owner, is a draft or is set aside, or a day after its step last ran\)\./);
  freed(w);
  const { error } = inTurn(w);
  assert.equal(error?.code, 'LANE_CAP');
  assert.match(error.message, /kept for finished work, which lands before new work starts: PR #77 \(no task, .* a day after its step last ran\)\. Give it its next step first/);
  assert.equal(step(w, 77), 'goes on');
});

test('the line: the numbered landings, then the one without a task, then new work', () => {
  const w = world(1, finished(A, 140, { behind: true }), update(77), busy);
  for (const number of [77, 140]) assert.match(asks(w, number).refuse, /When a lane frees, it goes to (?:this landing first, |the landing of )PR #140 of #250/, `#${number}`);
  freed(w);
  assert.match(inTurn(w, B, after140).error.message, /PR #140 of #250.*, then PR #77 \(no task/);
  w.lanes(2);
  assert.equal(started(inTurn(w, B, after140)), 'LANE_CAP', 'a lane kept for each');
  w.lanes(3);
  assert.equal(started(inTurn(w, B, after140)), 'starts', 'and the third is free');
});

// [what became of #77 after its step was refused and the lane freed, the plan's answer]
const PLACE = {
  'nothing': [() => {}, 'LANE_CAP'],
  'merged': [w => { w.github.prs.get(77).state = 'MERGED'; }, 'starts'],
  'closed': [w => { w.github.prs.get(77).state = 'CLOSED'; }, 'starts'],
  'a draft now, and nothing else open': [w => w.onGitHub(77, { draft: true }), 'starts'],
  'nobody asked again for a day': [w => later(25 * HOUR)(w), 'starts'],
  'asked again within the day': [w => { later(20 * HOUR)(w); w.lanes(9); w.gate(D, 'G0', 'g0-d2'); w.lanes(1); step(w, 77); freed(w); later(20 * HOUR)(w); }, 'LANE_CAP'],
  'asked again and cut off': [w => { cutOff(77)(w); later(31 * MINUTE)(w); }, 'LANE_CAP'],
  'held on purpose at its head': [w => setAside(77)(w), 'starts'],
  'held on purpose, then pushed to': [w => { setAside(77)(w); w.pr(77, [], 2); }, 'LANE_CAP'],
  'a task took it over, whose build holds one of two lanes': [w => { w.lanes(9); w.built(E, 77); w.lanes(2); }, 'starts'],
  'another lane is free': [w => w.lanes(2), 'starts'],
  'GitHub cannot be read': [w => w.unread(), 'LANE_CAP'],
};
// A place lives as long as its pull request needs a lane. How the landing of #77 and #78, both without a task, can go on:
// [the lanes, what happens, a plan's answer]
const DONE = { checks: 'GREEN', owner: true };
const goes = (...prs) => w => { assert.equal(step(w, ...prs), 'goes on'); later(MINUTE)(w); };
const own = (number, facts) => w => { pushed(null, number, facts)(w); later(MINUTE)(w); };
const WAYS = {
  'red-first: refused alone, then aboard a train that was pushed, its checks running': [1, [refused(77), goes(77, 78), aboard(900, [77, 78])], 'starts'],
  'red-first: the same, only the owner\'s OK left': [1, [refused(77), goes(77, 78), aboard(900, [77, 78], DONE)], 'starts'],
  'red-first: the same, ten hours on': [1, [refused(77), goes(77, 78), aboard(900, [77, 78], DONE), later(10 * HOUR)], 'starts'],
  'red-first: the same with a numbered one, only the owner\'s OK left': [1, [finished(A, 140), refused(77), goes(77, 140), aboard(900, [77, 140], DONE)], 'starts'],
  'red-first: the same with a numbered one, whose train\'s checks run in one of two lanes': [2, [finished(A, 140), refused(77), goes(77, 140), aboard(900, [77, 140])], 'starts'],
  'a later step of its train is refused': [1, [aboard(900, [77, 78], DONE), later(MINUTE), refused(77, 78)], 'LANE_CAP'],
  'a later step of its train is refused, each aboard reviewed': [1, [reviewed(77), reviewed(78), aboard(900, [77, 78], DONE), later(MINUTE), refused(77, 78)], 'LANE_CAP'],
  'refused alone, and later a step of its train too': [1, [refused(77), aboard(900, [77, 78], DONE), later(MINUTE), refused(77, 78)], 'LANE_CAP'],
  'its train is rebuilt under a new number': [1, [aboard(900, [77, 78], DONE), later(MINUTE), refused(77, 78), goes(77, 78), closed(900), aboard(901, [77, 78], DONE)], 'starts'],
  'its train goes on without it': [1, [refused(77), goes(77, 78), aboard(900, [77, 78], DONE), later(MINUTE), aboard(900, [78], DONE), w => w.onGitHub(77)], 'LANE_CAP'],
  'its train is closed': [1, [refused(77), aboard(900, [77, 78], DONE), closed(900)], 'LANE_CAP'],
  'red-first: its train is a draft': [1, [aboard(900, [77, 78], DONE), later(MINUTE), refused(77, 78), w => w.onGitHub(900, { draft: true })], 'starts'],
  'its train was a draft and is ready again': [1, [aboard(900, [77, 78], DONE), later(MINUTE), refused(77, 78), w => { w.onGitHub(900, { draft: true }); w.onGitHub(900); }], 'LANE_CAP'],
  'red-first: refused as two, it landed alone and the other is a draft': [1, [refused(77, 78), goes(77), own(77, DONE), w => w.onGitHub(78, { draft: true })], 'starts'],
  'refused as two, it landed alone and the other still waits': [1, [refused(77, 78), goes(77), own(77, DONE)], 'LANE_CAP'],
  'red-first: refused as two, it is on its way alone in one of two lanes': [2, [refused(77, 78), goes(77)], 'LANE_CAP'],
  'red-first: refused alone and as two: one landing, one of two lanes': [2, [refused(77), refused(77, 78)], 'starts'],
  'red-first: let through, and that step ended with nothing to push': [1, [refused(77), w => asks(w, 77).ended()], 'LANE_CAP'],
  'let through with another one, and that step ended with nothing to push': [1, [refused(77), w => asks(w, 77, 78).ended()], 'LANE_CAP'],
  'red-first: let through, and nobody pushed': [1, [refused(77), goes(77), later(31 * MINUTE)], 'LANE_CAP'],
  'let through, and on its way in one of two lanes': [2, [refused(77), goes(77)], 'starts'],
  'red-first: only the owner\'s OK is left': [1, [reviewed(77), refused(77), w => w.onGitHub(77, { owner: true })], 'starts'],
  'only the owner\'s OK was left, and its checks failed since': [1, [reviewed(77), refused(77), w => w.onGitHub(77, { owner: true, checks: 'RED' })], 'LANE_CAP'],
  'the owner\'s OK is left, and a review of its head too': [1, [refused(77), w => w.onGitHub(77, { owner: true })], 'LANE_CAP'],
  'let through and pushed': [1, [refused(77), goes(77), own(77, DONE), later(HOUR)], 'starts'],
  'let through and pushed, and nobody pushed a later step': [1, [refused(77), goes(77), own(77, DONE), later(HOUR), goes(77), later(31 * MINUTE)], 'starts'],
  'let through and pushed, and a later step was cut off': [1, [refused(77), goes(77), own(77, DONE), later(HOUR), cutOff(77), later(7 * MINUTE)], 'starts'],
  'let through and pushed, and a later step is refused': [1, [refused(77), goes(77), own(77, DONE), later(HOUR), refused(77)], 'LANE_CAP'],
  'red-first: let through twice, and nobody pushed': [1, [refused(77), goes(77), later(31 * MINUTE), goes(77), later(31 * MINUTE)], 'LANE_CAP'],
  'let through and pushed, and a later step ended with nothing to push': [1, [refused(77), goes(77), own(77, DONE), later(HOUR), w => asks(w, 77).ended()], 'starts'],
  'repaired on its branch, with no step': [1, [refused(77), own(77, { checks: 'GREEN' })], 'LANE_CAP'],
  'a draft, and ready again': [1, [refused(77), w => { w.onGitHub(77, { draft: true }); w.onGitHub(77); }], 'LANE_CAP'],
  'merged by hand': [1, [refused(77), w => w.merged(77)], 'starts'],
  'red-first: refused with a numbered one that is a draft now': [1, [finished(A, 140), refused(77, 140), w => w.onGitHub(140, { draft: true })], 'LANE_CAP'],
  'red-first: refused with a numbered one that landed alone': [1, [finished(A, 140), refused(77, 140), w => w.merged(140)], 'LANE_CAP'],
  'refused with a numbered one: one landing, one of two lanes': [2, [finished(A, 140), refused(77, 140)], 'starts'],
};
const others = ['--queue-full', [A, B, C, D].map(issue => `${issue}=owner`).join('; ')];
for (const [name, [live, happens, answer]] of Object.entries(WAYS)) test(`the place of a refused landing: ${name}: a plan ${answer === 'starts' ? 'starts' : 'leaves it the lane'}`, () => {
  const w = world(9, update(77), update(78), ...happens);
  w.lanes(live);
  assert.equal(started(inTurn(w, E, others)), answer);
});

// [what waits, whether the refusal offers a fix round, whether it says what to do for one without a task]
for (const [what, stands, fix, none] of [['one without a task', [update(77), refused(77)], false, true], ['a numbered one', [finished(A, 140, { behind: true })], true, false], ['both', [finished(A, 140, { behind: true }), update(77), refused(77)], true, true]]) test(`red-first: the way on that a refused plan names is open: ${what}`, () => {
  const { error } = inTurn(world(1, ...stands), B, after140);
  assert.equal(error.code, 'LANE_CAP');
  assert.deepEqual([/takes a fix round \(--for-pr <n>\)/.test(error.message), /No fix round takes one without a task: repair it on its own branch and run its landing step again, or make it a draft\./.test(error.message)], [fix, none], error.message);
});

test('one without a task that is red: repaired on its branch and run again it lands, and as a draft it holds nothing up', () => {
  const red = () => world(1, update(77), refused(77), w => w.onGitHub(77, { checks: 'RED' }));
  const repaired = red(); own(77, { checks: 'GREEN' })(repaired);
  assert.equal(step(repaired, 77), 'goes on');
  own(77, { ...DONE, turn: 3 })(repaired);
  assert.equal(started(inTurn(repaired)), 'starts');
  const draft = red(); draft.onGitHub(77, { draft: true, checks: 'RED' });
  assert.equal(started(inTurn(draft)), 'starts');
});

for (const [name, [after, answer]] of Object.entries(PLACE)) test(`a pull request without a task waits, then ${name}: a plan ${answer === 'starts' ? 'starts' : 'leaves it the lane'}`, () => {
  const w = world(1, update(77), busy);
  assert.equal(step(w, 77), 'waits');
  freed(w);
  after(w);
  assert.match(started(inTurn(w)), new RegExp(`^${answer}`));
});
