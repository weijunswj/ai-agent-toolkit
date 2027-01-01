'use strict';

// What the board says of a task whose open rows wait (#1808 row 447). A row the controller had confirmed as waiting on a
// person, a reply, a date or a live step still counted as left to build, so a task with nothing to build read NEXT UP
// and was a free lane's pick. Real commands and refresh passes over a store and a GitHub of their own.

const assert = require('node:assert/strict');
const test = require('node:test');
const { CODE, DAY, HOUR, TASK, row, world } = require('./support/row-checks-fixture.cjs');
const { DONE, OTHER, merged, picks, queue, record, shown, waitOn } = require('./support/row-waits-fixture.cjs');

test('red-first (#1808 row 447): a task whose open rows all wait reads BLOCKED with its waits, is no pick and holds no lane', () => {
  const fx = merged();
  assert.equal(shown(fx), 'NEXT UP: Merged; 2 of 3 rows left to build');
  assert.deepEqual(picks(fx), { next: TASK, waits: false, more: false });
  waitOn(fx);
  assert.equal(shown(fx), 'BLOCKED: Blocked: row 2 waits on a person; row 3 waits on a date, 2027-01-15');
  assert.deepEqual(picks(fx), { next: OTHER, waits: true, more: false });
  assert.deepEqual(queue(fx).lanes.cycles, []);
  assert.doesNotMatch([...fx.github.issues.values()].map(issue => issue.body).join('\n'), /Sam Example|the shop opens/, 'the reason stays private');
});

test('red-first (#1808 row 447): with one row left to build the task reads as before, with the count of those rows', () => {
  const fx = merged({ rows: [row(2), row(3), row(4)] });
  waitOn(fx);
  assert.equal(shown(fx), 'NEXT UP: Merged; 1 of 4 rows left to build');
  assert.equal(picks(fx).next, TASK);
});

test('red-first (#1808 row 447): a wait that ends makes its row work again at the next pass, by itself', () => {
  const day = waitOn(merged(), '2026-12-22');
  day.look(HOUR);
  assert.match(shown(day), /^BLOCKED/);
  day.look(2 * DAY);
  assert.equal(shown(day), 'NEXT UP: Merged; 1 of 3 rows left to build');
  assert.equal(picks(day).next, TASK);
  const heard = waitOn(merged());
  record(heard);
  heard.look();
  assert.equal(shown(heard), 'NEXT UP: Merged; 1 of 3 rows left to build');
  assert.equal(picks(heard).next, TASK);
  for (const [what, rows] of [['a new row', [row(2), row(3), row(4)]], ['a reworded one', [row(2), row(3, 'The page of the shop')]]]) {
    const fx = waitOn(merged());
    fx.body(DONE, ...rows);
    fx.look();
    assert.match(shown(fx), /^NEXT UP: Merged; 1 of \d rows left to build$/, what);
  }
});

test('red-first (#1808 row 447): a wait on somebody older than a day is asked again, and the task stays BLOCKED meanwhile', () => {
  const fx = waitOn(merged());
  assert.equal(fx.look(DAY + HOUR), '2|');
  assert.ok(fx.open(CODE));
  assert.match(shown(fx), /^BLOCKED: Blocked: row 2 waits on a person; /);
});

test('red-first (#1808 row 447): a task never started, one set back to its rows by a stopped build, and one with a met blocker too', () => {
  const fresh = world();
  fresh.patch(doc => { doc.lifecycle = 'PLANNED'; });
  fresh.confirm('1-3', 'reply');
  fresh.look();
  assert.equal(shown(fresh), 'BLOCKED: Not started, rows 1-3 wait on a reply');
  const stopped = merged();
  stopped.gate('g1-b', 'G1');
  stopped.ok(`interrupt --issue ${TASK}`, '--reason', 'stopped');
  stopped.look();
  assert.match(shown(stopped), /^NEXT UP: G1 interrupted/);
  waitOn(stopped);
  assert.match(shown(stopped), /^BLOCKED: Blocked: row 2 waits on a person; row 3 waits on a date, 2027-01-15; G1 interrupted/);
  const met = merged();
  met.openPr(70, `Refs #${OTHER}`);
  met.patch(doc => { doc.blockers = ['pr #70: its schema lands first']; });
  met.look();
  met.merge(70);
  met.look();
  assert.match(shown(met), /^UNBLOCKED: Ready: /);
  waitOn(met);
  assert.match(shown(met), /^BLOCKED: Blocked: row 2 waits on a person; .*; Ready: .* met/);
  assert.equal(picks(met).next, OTHER);
});

test('red-first (#1808 row 447): rows set by the controller, the owner\'s own test among them, and a row a blocker holds', () => {
  const set = merged();
  const items = [{ id: 1, slice: 'S1', text: 'One' }, { id: 2, slice: 'S2', text: 'Two' }, { id: 3, slice: 'You', text: 'Try it' }];
  set.patch(doc => { doc.private = { ...doc.private, rows: { record: '1', set_at: set.now(), taken: null, plan: null, items } }; });
  set.look();
  const page = set.github.issues.get(TASK);
  page.body = page.body.replace(/^- \[.\] .*\n/gm, '');
  set.confirm('1-2', 'live');
  set.look();
  assert.equal(shown(set), 'BLOCKED: Blocked: rows 1-2 wait on a live step; row 3 is the owner\'s test');
  const held = merged();
  held.patch(doc => { doc.blockers = [`task #${OTHER} holds row 2: needs it`]; });
  held.confirm('3', 'live');
  held.look();
  assert.match(shown(held), /^BLOCKED: Blocked: row 3 waits on a live step; row 2 waits on /);
});

test('red-first (#1808 row 447): rows a merged pull request still owes ticks for stay named beside the waits', () => {
  const fx = world();
  fx.openPr(60); fx.look(); fx.merge(60); fx.body(DONE, row(2), row(3)); fx.look();
  assert.equal(shown(fx), 'NEXT UP: Merged; 2 of 3 rows not ticked');
  waitOn(fx);
  assert.equal(shown(fx), 'BLOCKED: Blocked: row 2 waits on a person; row 3 waits on a date, 2027-01-15; Merged; 2 of 3 rows not ticked');
});

// ---- twins: what must stay as it is ----

test('twins: work on the task, its open pull request and its hold are said as before, whatever its rows wait on', () => {
  const gate = waitOn(merged());
  gate.gate('g1-b', 'G1');
  gate.look();
  assert.match(shown(gate), /^WORKING · IN PROGRESS/);
  const pr = waitOn(merged());
  pr.openPr(61);
  pr.look();
  assert.doesNotMatch(shown(pr), /^BLOCKED|waits on a person/);
  const hold = waitOn(merged());
  hold.patch(doc => { doc.lifecycle = 'HOLD'; });
  hold.look();
  assert.equal(shown(hold), 'ON HOLD: On hold');
});

test('twins: a row waiting to be built, one nobody answered and every other task read as before', () => {
  const fx = merged();
  fx.confirm('2-3', 'build');
  fx.look();
  assert.equal(shown(fx), 'NEXT UP: Merged; 2 of 3 rows left to build');
  waitOn(fx);
  assert.equal(shown(fx, OTHER), 'NEXT UP: Nobody on it');
});
