'use strict';

// Work that cannot be put off again and again (#1808 row 285), through the real commands and refresh passes. Red on 3.344.0:
// every `ack` that ran out was followed by another, and ROWS_UNTICKED or BOARD_ROW_STALE took a `dispose` with any reason.

const assert = require('node:assert/strict');
const test = require('node:test');
const { BELOW, HOUR, MINUTE, READY, TASK, fixture, state } = require('./support/stale-findings-fixture.cjs');

const blocked = (fx, ...blockers) => { fx.later(MINUTE); fx.patch(doc => { doc.blockers = blockers; }); };
const refused = (fx, ...command) => { let error = null; try { fx.ok(...command); } catch (caught) { error = caught; } assert.ok(error, `${command[0]} went through`); return error; };
// Task #31 finished: every row ticked, so nothing opens it again.
// Closed as not planned unless `reason` says otherwise: a pass takes out the wait on a task closed as completed.
const closed31 = (fx, reason = 'not_planned') => { const issue = fx.github.issues.get(31); Object.assign(issue, { body: issue.body.replaceAll('- [ ]', '- [x]'), state: 'closed', closed_at: fx.now(), state_reason: reason, updated_at: fx.now() }); };
// A next step that went stale on a review verdict, and one whose acknowledgement ran out unanswered.
function stale(options) {
  const fx = fixture(options);
  fx.openPr(60);
  fx.step('Controller: wait for the review');
  fx.verdict(60, 'FAIL');
  fx.id = fx.raised('NEXT_ACTION_STALE').id;
  fx.ack = (next = 'I set it after lunch') => fx.ok(`ack --finding ${fx.id}`, '--next', next);
  return fx;
}
function ranOut(options) {
  const fx = stale(options);
  fx.ack();
  fx.later(25 * HOUR);
  assert.equal(fx.raised('NEXT_ACTION_STALE').state, 'new');
  return fx;
}
function unticked(options) {
  const fx = fixture(options);
  fx.openPr(60, `Refs #${TASK}\n\nRows #${TASK}: 1`);
  fx.merge(60);
  fx.id = fx.raised('ROWS_UNTICKED').id;
  return fx;
}

for (const [where, minToolkit] of [['', READY], [', and the same below the release that keeps facts', BELOW]]) {
  test(`row 285, red-first: a first ack on a stale next step is taken, a second in a row is refused with the work that clears it${where}`, () => {
    const fx = stale({ minToolkit });
    fx.ack();
    fx.ack('I set it after tea');
    assert.equal(fx.open('NEXT_ACTION_STALE').state, 'acknowledged', 'the same ack may still be put in other words');
    fx.later(25 * HOUR);
    fx.raised('NEXT_ACTION_STALE');
    const error = refused(fx, `ack --finding ${fx.id}`, '--next', 'tomorrow');
    assert.equal(error.code, 'FINDING_NEEDS_WORK');
    assert.match(error.message, new RegExp(`#${TASK} lists no blocker\\..*set the next step with update --patch, in new words`));
    assert.equal(fx.open('NEXT_ACTION_STALE').state, 'new', 'nothing was written');
    assert.equal(refused(fx, `ack --finding ${fx.id}`, '--next', 'tomorrow', '--owner').code, 'FINDING_NEEDS_WORK', 'nor handed to the owner');
  });
}

test('row 285, red-first: an ack that ran out is a second one before any pass has seen that it did', () => {
  const fx = stale();
  fx.ack();
  fx.later(25 * HOUR);
  assert.equal(fx.open('NEXT_ACTION_STALE').state, 'acknowledged');
  assert.equal(refused(fx, `ack --finding ${fx.id}`, '--next', 'tomorrow').code, 'FINDING_NEEDS_WORK');
});

test('row 285: a second ack is taken while a blocker the task lists is not met yet, and the third is checked afresh', () => {
  const fx = ranOut();
  blocked(fx, 'words nobody can check', 'task #31: its page comes first');
  fx.ack('wait for #31');
  assert.equal(fx.open('NEXT_ACTION_STALE').state, 'acknowledged');
  fx.later(25 * HOUR);
  closed31(fx);
  fx.raised('NEXT_ACTION_STALE');
  assert.match(refused(fx, `ack --finding ${fx.id}`, '--next', 'wait more').message, /its blocker "task #31" is met and a blocker of it in free words names nothing a check can read here/);
});

test('row 285, red-first: a step that was set and went stale again starts afresh, while the earlier ack still ran and after it', () => {
  for (const wait of [HOUR, 25 * HOUR]) {
    const fx = stale();
    fx.ack();
    fx.step('Executor: fix round');
    assert.equal(fx.raised('NEXT_ACTION_STALE'), null);
    fx.later(wait);
    fx.verdict(60, 'PASS');
    const entry = fx.raised('NEXT_ACTION_STALE');
    assert.deepEqual([entry.state, entry.due], ['new', undefined], `${wait / HOUR} h later`);
    fx.ack('land it');
    assert.equal(fx.open('NEXT_ACTION_STALE').state, 'acknowledged');
  }
});

test('row 285, red-first: the same when no pass ran between the new step and what made it stale, for an acknowledged and a disposed one', () => {
  for (const [minToolkit, answer] of [[READY, 'ack'], [BELOW, 'ack'], [READY, 'dispose'], [BELOW, 'dispose']]) {
    const fx = stale({ minToolkit });
    if (answer === 'ack') fx.ack(); else fx.ok(`dispose --finding ${fx.id}`, '--reason', 'the review is still running');
    fx.step('Executor: fix round');
    fx.verdict(60, 'PASS');
    const entry = fx.raised('NEXT_ACTION_STALE');
    assert.deepEqual([entry?.state, entry?.due], ['new', undefined], `${answer} at ${minToolkit}`);
  }
});

test('row 285: a disposed one the list dropped starts afresh too once its step was set and went stale again, and not before', () => {
  const fx = stale();
  fx.ok(`dispose --finding ${fx.id}`, '--reason', 'known');
  const { doc, sha: blob } = fx.store.read('parent', 421);
  const entry = doc.attention.find(item => item.id === fx.id);
  const { [fx.id]: note, ...notes } = doc.private.attention_notes;
  fx.store.write('parent', 421, { ...doc, attention: doc.attention.filter(item => item !== entry), private: { ...doc.private, attention_notes: notes,
    attention_kept: { [fx.id]: { code: entry.code, issue: TASK, answer: 'disposed', at: entry.changed_at, note } } } }, { sha: blob, previous: doc });
  fx.verdict(60, 'PASS');
  assert.equal(fx.raised('NEXT_ACTION_STALE'), null, 'the same step: its answer stands');
  fx.step('Executor: fix round');
  fx.verdict(60, 'FAIL');
  assert.equal(fx.raised('NEXT_ACTION_STALE')?.state, 'new');
});

test('row 285, red-first: a dispose of unticked rows is refused while the page still shows them, and the work ends it', () => {
  const fx = unticked();
  const error = refused(fx, `dispose --finding ${fx.id}`, '--reason', 'later');
  assert.equal(error.code, 'FINDING_NEEDS_WORK');
  assert.match(error.message, /lists no blocker\. What clears it \(raised for: merged PR #60 settled row 1 still unticked on the page\): Controller: check each named row.*then tick it/);
  assert.match(refused(fx, `ack --finding ${fx.id}`, '--next', 'later').message, /only by its work/, 'an ack never names the dispose that is refused too');
  const page = fx.github.issues.get(TASK);
  page.body = page.body.replace('- [ ] 1.', '- [x] 1.');
  page.updated_at = fx.now();
  assert.equal(fx.raised('ROWS_UNTICKED'), null);
});

test('row 285: a dispose of unticked rows is taken while a listed blocker is not met yet, answers that merge, and a later merge needs its own', () => {
  const fx = unticked();
  blocked(fx, 'task #31: the page is redrawn there');
  fx.ok(`dispose --finding ${fx.id}`, '--reason', 'ticked with #31');
  assert.equal(fx.raised('ROWS_UNTICKED'), null);
  fx.openPr(61, `Refs #${TASK}\n\nRows #${TASK}: 2`);
  fx.merge(61);
  assert.equal(fx.raised('ROWS_UNTICKED').state, 'new');
  blocked(fx);
  assert.equal(refused(fx, `dispose --finding ${fx.id}`, '--reason', 'again').code, 'FINDING_NEEDS_WORK');
});

test('row 285, red-first: a dispose of a stale board row is refused while the row still contradicts the facts', () => {
  const fx = fixture();
  fx.openPr(60);
  fx.pass();
  fx.patch(doc => { doc.blockers = ['task #31: its page comes first', 'words nobody can check']; });
  closed31(fx);
  const entry = fx.raised('BOARD_ROW_STALE');
  assert.ok(entry, 'the row says blocked on a task that closed');
  const error = refused(fx, `dispose --finding ${entry.id}`, '--reason', 'later');
  assert.match(error.message, /its blocker "task #31" is met and a blocker of it in free words names nothing a check can read here.*fix the state it is drawn from/);
  blocked(fx, 'pr #70: the reader comes first');
  fx.github.addPr(70, { head: 'b'.repeat(40), body: 'x', branch: 'other/70', createdAt: fx.now() });
  fx.ok(`dispose --finding ${entry.id}`, '--reason', 'waits for the reader');
});

// A blocker that is over, and that the pass leaves to the controller, is told whatever the row reads, as long as something beside it
// keeps UNBLOCKED from saying so: the failure it prevents is a row that moves on while the task still lists the closed task, and
// nobody is told to take it out. One the pass takes out itself leaves nothing to tell.
const WORDS = 'words nobody can check', CLOSED = 'task #31: its page comes first', MERGED = 'pr #70: the reader comes first';
const merged70 = fx => { fx.github.addPr(70, { head: 'b'.repeat(40), body: 'x', branch: 'other/70', createdAt: fx.now() }); fx.merge(70); };
const ROWS = {
  'nobody is on it': () => {},
  'its checks run': fx => { fx.openPr(60); fx.pass(); },
  'a build is at work': fx => fx.gate('g1-own', 'G1'),
  'its build returned': fx => { fx.gate('g1-own', 'G1'); fx.openPr(60); fx.pass(); fx.returned('g1-own', 60); fx.close('g1-own'); },
  'its review passed': fx => { fx.openPr(60); fx.verdict(60, 'PASS'); fx.pass(); },
  'its review failed': fx => { fx.openPr(60); fx.verdict(60, 'FAIL'); fx.pass(); },
  'it is on hold': fx => fx.patch(doc => { doc.lifecycle = 'HOLD'; }),
  'its pull request merged': fx => { fx.openPr(60); fx.pass(); fx.merge(60); fx.pass(); },
};
const LISTS = [
  ['a closed task and plain words', [CLOSED, WORDS], 31],
  ['a merged pull request and plain words', [MERGED, WORDS], null],
  ['a closed task and a release not out yet', [CLOSED, 'toolkit 99.0.0: the fix ships there'], 31],
  ['a closed task alone', [CLOSED], null],
  ['plain words alone', [WORDS], null],
];
for (const [row, set] of Object.entries(ROWS)) for (const [what, blockers, over] of LISTS) test(`a board row where ${row}, listing ${what}, ${over ? 'is told, and a dispose is refused' : 'raises no stale row'}`, () => {
  const fx = fixture();
  set(fx);
  fx.later(MINUTE);
  fx.patch(doc => { doc.blockers = blockers; });
  if (blockers.includes(CLOSED)) closed31(fx);
  if (blockers.includes(MERGED)) merged70(fx);
  const entry = fx.raised('BOARD_ROW_STALE');
  if (!over) return assert.deepEqual([entry, fx.child().blockers.includes(MERGED)], [null, false]);
  assert.ok(entry?.diagnostics.list.some(({ why, number }) => number === over && ['blocked_task_closed', 'blocker_met'].includes(why)), JSON.stringify(entry?.diagnostics ?? 'nothing raised'));
  if (blockers.includes(WORDS)) assert.equal(refused(fx, `dispose --finding ${entry.id}`, '--reason', 'later').code, 'FINDING_NEEDS_WORK');
});

test('row 285, red-first: a blocker that could not be read is said as unread, never as met or absent, and the same command then works', () => {
  const fx = ranOut();
  blocked(fx, 'pr #70: the reader comes first');
  fx.github.addPr(70, { head: 'b'.repeat(40), body: 'x', branch: 'other/70', createdAt: fx.now() });
  fx.fails = (method, endpoint) => /pulls\/70$/.test(endpoint);
  const error = refused(fx, `ack --finding ${fx.id}`, '--next', 'wait for the reader');
  assert.match(error.message, /its blocker "pr #70" could not be read, which says neither that it is met nor that it holds, so nothing was written: run the command again/);
  assert.doesNotMatch(error.message, /lists no blocker\b|" is met\b/);
  fx.fails = () => false;
  fx.ack('wait for the reader');
  assert.equal(fx.open('NEXT_ACTION_STALE').state, 'acknowledged');
});

test('row 285: every kind of blocker is read as the sweep reads it, and only one that is not met yet counts', () => {
  const { putOffProblem, recheck } = require('../../skills/github-program-reconciler/scripts/programme-blockers.cjs');
  const facts = { issue: n => ({ 1: { state: 'open' }, 2: { state: 'closed' }, 3: null })[n], pr: n => ({ 1: { merged: false, closed: false }, 2: { merged: true }, 3: { merged: false, closed: true } })[n],
    version: () => '3.0.0', ownerSince: n => ({ 1: false, 2: true })[n], row: n => ({ 1: { state: 'open' }, 2: { state: 'ticked' }, 3: { state: 'gone' }, 4: { state: 'unsure' } })[n] };
  const compare = (a, b) => Math.sign(Number(a[0]) - Number(b[0]));
  const answer = entries => putOffProblem({ code: 'BOARD_ROW_STALE', issue: TASK }, entries, { now: Date.parse('2026-12-20T00:00:00Z') });
  const problem = (...blockers) => answer(recheck(blockers, facts, compare, { issue: TASK, parent: 421 }).entries);
  for (const text of ['task #1: x', 'task #1 row 5: x', 'pr #1: x', 'toolkit 4.0.0: x', 'owner #1 after 2026-12-20: x']) assert.equal(problem('pr #2: x', text), null, text);
  for (const text of ['task #2: x', 'task #2 row 5: x', 'pr #2: x', 'toolkit 2.0.0: x', 'owner #2 after 2026-12-20: x']) assert.match(problem(text), /is met$/, text);
  for (const text of ['task #3: x', 'task #3 row 5: x', 'pr #3: x']) assert.match(problem(text), /can never be met$/, text);
  for (const text of ['task #30: x', 'task #421: x', 'pr #1: build slots are full']) assert.match(problem(text), /its lane's own wait$/, text);
  for (const text of ['task #9: x', 'pr #9: x', 'owner #9 after 2026-12-20: x']) assert.match(problem('pr #2: x', text), /could not be read.*run the command again$/, text);
  assert.match(problem('task #4 row 5: x'), /names nothing a check can read here$/);
  assert.equal(problem(), `#${TASK} lists no blocker`);
  assert.match(answer(null), /could not be read, so nothing was written/);
});

test('row 285: a refused answer changes nothing, and a task with no stored state lists no blocker, which no new read changes', () => {
  const fx = unticked();
  const doc = structuredClone(fx.parent());
  assert.throws(() => state.answerFinding(doc, { id: fx.id, state: 'disposed', reason: 'later', now: fx.now(), readChild: () => null }), { code: 'FINDING_NEEDS_WORK', message: /not met yet: #30 lists no blocker\./ });
  assert.deepEqual(doc, fx.parent());
});
