'use strict';

// What the board says of a task whose open rows wait (#1808 row 447). A row the controller had confirmed as waiting on a
// person, a reply, a date or a live step still counted as left to build, so a task with nothing to build read NEXT UP
// and was a free lane's pick. Real commands and refresh passes over a store and a GitHub of their own.

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CODE, DAY, HOUR, MINUTE, TASK, load, row, world } = require('./support/row-checks-fixture.cjs');
const { inUse } = require('./support/lane-work.cjs');
const { sha } = require('./support/stale-findings-fixture.cjs');
const { DONE, OTHER, THIRD, merged, picks, queue, record, shared, shown, waitOn } = require('./support/row-waits-fixture.cjs');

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

// ---- "can this task move?" has one answer, the board's, and every finding takes it ----

// The stuck ends of blocker chains a pass names: #31 waits on the task.
const stuckEnds = fx => { fx.later(MINUTE); return fx.pass().findings.filter(({ code }) => code === 'BLOCKER_CHAIN_STUCK').map(({ issue }) => issue); };
const behind = fx => { fx.patch(doc => { doc.blockers = [`task #${TASK}: its schema lands first`]; }, OTHER); fx.look(); return fx; };
const fresh = () => { const fx = world(); fx.patch(doc => { doc.lifecycle = 'PLANNED'; }); return behind(fx); };

test('red-first (#1808 row 447): a task whose rows all wait is no stuck end of a chain, started or not, whatever they wait on', () => {
  for (const [waits, due] of [['person'], ['reply'], ['live'], ['date', '2027-01-15']]) for (const [what, make, rows] of [['never started', fresh, '1-3'], ['started', () => behind(merged()), '2-3']]) {
    const fx = make();
    fx.confirm(rows, waits, 'the owner knows', TASK, due);
    assert.deepEqual(stuckEnds(fx), [], `${what}, ${waits}`);
    assert.match(shown(fx), /^BLOCKED/, `${what}, ${waits}`);
  }
});

test('red-first (#1808 row 447): a pass over one task draws it, and keeps its answers, by the rows it has just read', t => {
  const fx = waitOn(merged()), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'row-waits-')), file = path.join(dir, 'row.md');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(file, 'The page of the shop\n');
  fx.ok(`row-write --issue ${TASK} --tick 2`);
  fx.ok(`row-write --issue ${TASK} --add`, '--file', file);
  fx.ok(`reconcile --issue ${TASK} --apply`);
  assert.equal(shown(fx), 'NEXT UP: Merged; 1 of 4 rows left to build');
  assert.equal(picks(fx).next, TASK);
});

test('red-first (#1808 rows 447 and 486): a merged task whose rows all wait is not asked for its next slice until a wait ends', () => {
  const asked = (fx, ms) => { fx.look(ms); return ['TASK_MERGED_OPEN', 'TASK_IDLE'].filter(code => fx.open(code)); };
  const fx = waitOn(merged());
  assert.deepEqual([asked(fx, 2 * HOUR), asked(fx, 26 * HOUR)], [[], []]);
  assert.ok(fx.open(CODE), 'the waits themselves are asked about each day');
  for (const [waits, due] of [['person'], ['reply'], ['live'], ['date', '2027-01-15']]) {
    const one = merged();
    one.confirm('2-3', waits, 'the owner knows', TASK, due);
    assert.deepEqual([asked(one, 2 * HOUR), asked(one, 26 * HOUR)], [[], []], waits);
  }
  assert.deepEqual(asked(fx, 30 * DAY), ['TASK_MERGED_OPEN'], 'the day came');
  assert.deepEqual(asked(waitOn(merged({ rows: [row(2), row(3), row(4)] })), 2 * HOUR), ['TASK_MERGED_OPEN'], 'one row is left to build');
});

test('red-first (#1808 row 447): a prerequisite that lands frees no task whose own rows all wait', () => {
  const waits = fx => load('programme-state.cjs').prerequisiteWaits(fx.parent(), new Map([TASK, OTHER].map(issue => [issue, fx.child(issue)])), { now: fx.now() }).map(({ issue }) => issue);
  const fx = world();
  fx.patch(doc => { doc.lifecycle = 'PLANNED'; doc.blockers = [`task #${OTHER}: its schema lands first`]; });
  fx.look();
  assert.deepEqual(waits(fx), [TASK]);
  fx.confirm('1-3', 'person');
  assert.deepEqual(waits(fx), []);
  fx.confirm('1', 'build');
  assert.deepEqual(waits(fx), [TASK]);
});

// A chat at work on a task whose open rows all wait, for its live step or its plan. The failure it prevents: the list of freed tasks asked for
// the task's status, which needs the chat's journal, so the commands wrote and then ended as failed, and the turn end kept an old list.
for (const [what, { role = 'G1', slice = null, planned = false }] of Object.entries({ 'never started': { role: 'G0', planned: true }, started: {}, 'on a slice': { slice: 'api' } })) test(`red-first (#1808 row 447): a chat is started on a task whose rows all wait and returns, and the turn end's list moves on: ${what}`, () => {
  const fx = planned ? world() : merged();
  if (planned) fx.patch(doc => { doc.lifecycle = 'PLANNED'; });
  fx.look();
  fx.confirm(planned ? '1-3' : '2-3', 'live');
  fx.prints('attention', '--json');
  const held = () => load('programme-attention-cache.cjs').readCache('acme/app', { attentionDir: fx.deps().attentionDir, now: fx.now });
  const asks = (command, lanes) => { const was = held().as_of; fx.later(MINUTE); assert.doesNotMatch(fx.prints(command), /unknown \(/); assert.notEqual(held().as_of, was, command); assert.equal(inUse(held().lanes), lanes, command); };
  const assign = () => fx.ok(`assign --issue ${TASK} --role ${role} --assignment a-1${slice ? ` --slice ${slice}` : ''}`).outcome;
  assert.deepEqual([assign(), assign()], ['WRITTEN', 'NOOP']);
  assert.equal(fx.ok(`gate-session --issue ${TASK} --assignment a-1 --host codex-app --host-session chat-of-a-1`).outcome, 'WRITTEN');
  asks('attention', 1);
  asks('attention --refresh', 1);
  fx.later(4 * HOUR);
  asks('attention --refresh', 1);
  assert.deepEqual(held().lanes.chores.items, [{ issue: TASK, kind: 'quiet' }]);
  if (!planned) fx.openPr(61);
  const back = () => fx.ok(`return --issue ${TASK} --record ret-1 --assignment a-1${planned ? '' : ` --at-head ${sha(61)}`}`).outcome;
  assert.deepEqual([back(), back()], ['WRITTEN', 'NOOP']);
  asks('attention', planned ? 0 : 1);
  asks('attention --refresh', planned ? 0 : 1);
  assert.equal(held().lanes.chores.items[0].kind, 'returned');
});

test('red-first (#1808 row 447): a row whose own blocker is met is work again, and its task a pick, in the pass that finds it met', () => {
  const fx = merged();
  fx.openPr(70, `Refs #${OTHER}`);
  fx.patch(doc => { doc.blockers = ['pr #70 holds row 2: needs it']; });
  fx.confirm('3', 'live');
  fx.look();
  assert.deepEqual([shown(fx), picks(fx).next], ['BLOCKED: Blocked: row 3 waits on a live step; row 2 waits on pr #70', OTHER]);
  fx.merge(70);
  fx.look();
  assert.match(shown(fx), /^UNBLOCKED: Merged; 1 of 3 rows left to build; row 2 is ready: pr #70 met/);
  assert.equal(picks(fx).next, TASK);
});

test('red-first (#1808 row 447): a task at work is offered for a second slice only while a row is left to build', () => {
  for (const [rows, more, next] of [[[row(2), row(3)], false, OTHER], [[row(2), row(3), row(4)], true, TASK]]) {
    const fx = waitOn(merged({ rows }));
    fx.gate('g1-b', 'G1', 'api');
    fx.look();
    assert.deepEqual(picks(fx), { next, waits: false, more });
  }
});

test('red-first (#1808 row 447): beside the waits stand the controller\'s note and a lane\'s own wait, and an open pull request of the task comes first', () => {
  const beside = (text, pr = false) => { const fx = waitOn(merged()); if (pr) { fx.openPr(61); fx.look(); } fx.patch(doc => { doc.blockers = text ? [text] : []; }); fx.look(pr ? 4 * DAY : MINUTE); return shown(fx); };
  const NOTE = 'Note: Ask the shop about the sign (replace with a readable blocker)';
  const WAITS = 'BLOCKED: Blocked: row 2 waits on a person; row 3 waits on a date, 2027-01-15';
  assert.equal(beside('Ask the shop about the sign'), `${WAITS}; ${NOTE}`);
  assert.equal(beside('waits for a free lane'), WAITS);
  assert.match(beside(null, true), /^(?!BLOCKED).*PR #61/);
  assert.equal(beside('Ask the shop about the sign', true), `NEXT UP: PR #61 - checks not started; ${NOTE}`);
  // The same before any pass has looked at that wait.
  const written = waitOn(merged());
  written.patch(doc => { doc.blockers = ['waits for a free lane']; });
  assert.equal(picks(written).next, OTHER);
});

test('red-first (#1808 row 447): a row given other words is work to build before any pass has read them', () => {
  const fx = merged(), items = ['One', 'Two', 'Three'].map((text, i) => ({ id: i + 1, slice: `S${i + 1}`, text }));
  fx.patch(doc => { doc.private = { ...doc.private, rows: { record: '1', set_at: fx.now(), taken: null, plan: null, items } }; });
  fx.look();
  const page = fx.github.issues.get(TASK);
  page.body = page.body.replace(/^- \[.\] .*\n/gm, '');
  fx.confirm('1-3', 'live');
  fx.look();
  assert.equal(picks(fx).next, OTHER);
  fx.patch(doc => { doc.private.rows.items[1].text = 'The page of the shop'; });
  assert.equal(picks(fx).next, TASK);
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

const WAITS = 'BLOCKED: Blocked: row 2 waits for PR #70 of #31';

test('red-first (#1808 row 490): rows that another task\'s open pull request settles wait for it, whatever its step is, and name whose it is', () => {
  for (const steps of [['before its review'], ['in review'], ['in review', 'failed and back with its builder'], ['in review', 'passed and waiting to merge']]) {
    const { fx, at } = shared();
    for (const step of steps) at[step]();
    assert.equal(shown(fx), WAITS, steps.at(-1));
    assert.notEqual(picks(fx).next, TASK, steps.at(-1));
    assert.equal(picks(fx).waits, true, steps.at(-1));
    assert.match(shown(fx, OTHER), /#70/, `${steps.at(-1)}: its own task tells the step`);
    assert.doesNotMatch(shown(fx, THIRD), /#70/, `${steps.at(-1)}: two rows of it are left, so it is not held`);
  }
});

test('red-first (#1808 row 490): the row is work again once that pull request closes, and a task with more to build stays a pick', () => {
  const closed = shared().fx;
  closed.later(MINUTE); Object.assign(closed.github.prs.get(70), { state: 'CLOSED' }); closed.look();
  assert.equal(shown(closed), 'NEXT UP: Merged; 1 of 2 rows left to build');
  assert.equal(picks(closed).next, TASK);
  const more = shared({ rows: [row(2), row(3)] }).fx;
  assert.equal(shown(more), 'NEXT UP: Merged; 1 of 3 rows left to build');
  assert.equal(picks(more).next, TASK);
  const part = shared({ claims: '2 (part)' }).fx;
  assert.equal(shown(part), 'NEXT UP: Merged; 1 of 2 rows left to build', 'a part of a row leaves the rest of it to build');
  const person = shared({ rows: [row(2), row(3)] }).fx;
  person.confirm('3', 'person', 'Sam Example signs it'); person.look();
  assert.equal(shown(person), 'BLOCKED: Blocked: row 2 waits for PR #70 of #31; row 3 waits on a person');
  person.confirm('2', 'build'); // The answer leaves what settles the row as it was, before the next pass too.
  assert.match(shown(person), /^BLOCKED/); assert.equal(picks(person).waits, true);
});
