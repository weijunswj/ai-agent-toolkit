'use strict';

// A finding whose condition still stands after its answer comes back (#1808 rows 392 and 393): when the event the answer
// names is there, or on its own after the days its code gives. A wait on a whole task ends only by the blocker itself or by
// the owner decision that names it, and an owner record or a test result brings its task's waiting rows back at once. Real
// refresh passes and commands over a fake GitHub; A2A_SOURCE_ROOT runs an older source.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { SCRIPTS, state, sha } = require('./support/stale-findings-fixture.cjs');
const { DAY, HOUR, MINUTE, TASK, controller, page, row, world } = require('./support/row-checks-fixture.cjs');

const OTHER = 31;
const WHOLE = 'BLOCKER_WHOLE_TASK';
const GAINING = page(row(1), row(2, '**PR 60 G2 L1 (wording, row):** three texts are out of date.'));

// Task #30 waiting on all of #31, whose page gains review rows.
function waiting(blockers = [`task #${OTHER}: the version of 30 December is live`]) {
  const fx = world();
  fx.github.issues.get(OTHER).body = GAINING;
  fx.patch(doc => { doc.blockers = blockers; });
  fx.look();
  assert.ok(fx.open(WHOLE), 'the wait on the whole task is raised');
  return fx;
}
const answer = (fx, code, reason) => fx.ok(`dispose --finding ${fx.open(code).id}`, '--reason', reason);
// An answer as an older Toolkit took it: any words.
function stored(fx, code, reason) {
  const { id } = fx.open(code);
  fx.store.mutate('parent', 421, { writer: controller, change: doc => {
    const entry = doc.attention.find(item => item.id === id);
    Object.assign(entry, { state: 'disposed', changed_at: fx.now() });
    delete entry.due;
    doc.private = { ...doc.private, attention_notes: { ...doc.private.attention_notes, [id]: reason } };
    return doc;
  } });
}
const decision = (fx, issue, text, extra = {}) => fx.github.addComment(issue, { body: `Order of work\n---\nINT-TK421-77 (OWNER-DECISION)\n\n${text}`, createdAt: fx.now(), ...extra });

test('red-first (row 392): a wait on a whole task is not ended by words, and the refusal says what ends it', () => {
  const fx = waiting();
  const refused = reason => fx.refuses('FINDING_REASON_UNCHECKED', /INT-TK421-/, `dispose --finding ${fx.open(WHOLE).id}`, '--reason', reason);
  refused('narrowed once the version is live');
  refused('the owner said so in INT-TK421-77');
  decision(fx, 421, 'The pricing page goes first.');
  refused('INT-TK421-77 says it');
  decision(fx, 421, `#${OTHER} closes whole before the pricing page.`, { association: 'NONE', author: 'passer' });
  refused('INT-TK421-77 says it');
  assert.throws(() => fx.ok(`ack --finding ${fx.open(WHOLE).id} --due ${new Date(fx.github.clock + 25 * HOUR).toISOString()}`, '--next', 'narrow it'), { code: 'USAGE' });
  fx.ok(`ack --finding ${fx.open(WHOLE).id}`, '--next', 'narrow it');
  fx.look(25 * HOUR);
  assert.equal(fx.open(WHOLE).state, 'new', 'and an acknowledgement holds a day');
});

test('red-first (row 392): an owner decision that names the awaited task ends it, and one row named instead clears it', () => {
  const fx = waiting();
  decision(fx, 421, `#${OTHER} closes whole before the pricing page.`);
  answer(fx, WHOLE, 'INT-TK421-77: the owner closes that task whole first');
  fx.look(40 * DAY);
  assert.equal(fx.open(WHOLE), null, 'a checked decision settles it for good');
  fx.patch(doc => { doc.blockers = [`task #${OTHER}: the version of 30 December is live`, 'task #421: the whole programme']; });
  fx.look();
  assert.equal(fx.open(WHOLE), null, 'the programme itself is no wait on a task');
  const narrow = waiting();
  narrow.patch(doc => { doc.blockers = [`task #${OTHER} row 1: the version of 30 December is live`]; });
  narrow.look();
  assert.equal(narrow.open(WHOLE), null);
});

test('red-first (row 392): an answer in words given before this rule comes back once, and a decision given before stays', () => {
  const fx = waiting();
  stored(fx, WHOLE, 'narrowed once the version of 30 December is live');
  fx.look();
  assert.equal(fx.open(WHOLE)?.state, 'new');
  const { changed_at: at } = fx.open(WHOLE);
  fx.look();
  assert.equal(fx.open(WHOLE).changed_at, at, 'it is raised once, not by every pass');
  const kept = waiting();
  decision(kept, 421, `#${OTHER} closes whole before the pricing page.`);
  stored(kept, WHOLE, 'owner order INT-TK421-77');
  kept.look(3 * DAY);
  assert.equal(kept.open(WHOLE), null);
});

test('red-first (row 392): the finding says to add a row where the awaited step has none, with both commands', () => {
  const fx = waiting();
  fx.later(MINUTE);
  const [found] = fx.pass().findings.filter(finding => finding.code === WHOLE);
  for (const words of [/no row/, /row-write --issue 31 --add/, /task #31 row <id>: /, /update --issue 30 --patch/]) assert.match(found.detail, words);
});

// A review owed at a head: a finding on the work queue whose condition stands until somebody acts.
function review() {
  const fx = world();
  fx.openPr(60);
  fx.look();
  fx.gate('g1-a', 'G1');
  fx.returned('g1-a', 60);
  fx.look(3 * HOUR);
  assert.ok(fx.open('REVIEW_DUE'), 'the review is due');
  return fx;
}

test('red-first (row 393): an answer that names no event comes back a day later while the work still waits', () => {
  const fx = review();
  answer(fx, 'REVIEW_DUE', 'it boards once the other one is on main');
  fx.look(23 * HOUR);
  assert.equal(fx.open('REVIEW_DUE'), null);
  fx.look(2 * HOUR);
  assert.equal(fx.open('REVIEW_DUE')?.state, 'new');
  assert.match(fx.prints('attention'), /answered once before/);
});

test('red-first (row 393): an answer that names an event stays until that event is there, and then comes back', () => {
  const fx = review();
  fx.openPr(61, `Refs #${OTHER}`);
  const said = answer(fx, 'REVIEW_DUE', 'pr #61: it boards once that is on main');
  assert.match(said.comes_back, /pr #61/);
  fx.look(3 * DAY);
  assert.equal(fx.open('REVIEW_DUE'), null, 'the event is not there');
  fx.merge(61);
  fx.look();
  assert.equal(fx.open('REVIEW_DUE')?.state, 'new');
  const dated = review();
  answer(dated, 'REVIEW_DUE', `until ${new Date(dated.github.clock + 3 * DAY).toISOString().slice(0, 10)}: the reviewer is back that day`);
  dated.look(DAY + HOUR);
  assert.equal(dated.open('REVIEW_DUE'), null);
  dated.look(2 * DAY);
  assert.equal(dated.open('REVIEW_DUE')?.state, 'new');
});

test('red-first (row 393): an event that could not be read brings nothing back; one that can never come does', () => {
  const fx = review();
  fx.openPr(61, `Refs #${OTHER}`);
  answer(fx, 'REVIEW_DUE', 'pr #61: it boards once that is on main');
  fx.later(DAY);
  fx.fails = (method, endpoint) => method === 'GET' && /\/pulls\/61$/.test(endpoint);
  fx.pass();
  assert.equal(fx.open('REVIEW_DUE'), null);
  fx.fails = () => false;
  Object.assign(fx.github.prs.get(61), { state: 'CLOSED', closedAt: fx.now(), updated_at: fx.now() });
  fx.look();
  assert.equal(fx.open('REVIEW_DUE')?.state, 'new', 'closed unmerged: what the answer waits for never comes');
});

test('red-first (row 393): an answer cannot wait for what is there already, is nowhere or could not be read', () => {
  const fx = review();
  const refused = (words, reason) => fx.refuses('FINDING_REASON_UNCHECKED', words, `dispose --finding ${fx.open('REVIEW_DUE').id}`, '--reason', reason);
  fx.openPr(61, `Refs #${OTHER}`);
  fx.merge(61);
  refused(/is there already/, 'pr #61: it boards once that is on main');
  refused(/never/, 'pr #999: it boards once that is on main');
  refused(/is there already/, 'until 2026-12-01: later');
  refused(/no day/, 'until 2026-02-31: later');
  fx.openPr(62, `Refs #${OTHER}`);
  fx.fails = (method, endpoint) => method === 'GET' && /\/pulls\/62$/.test(endpoint);
  refused(/could not be read/, 'pr #62: it boards once that is on main');
});

test('red-first (row 393): an answer about a page stays a month, and one that settles past work stays for good', () => {
  const fx = world();
  fx.github.issues.get(TASK).body = page(row(1), row(2, 'x '.repeat(4500)));
  fx.look();
  answer(fx, 'BODY_OVER_BUDGET', 'the rows are all needed');
  fx.look(29 * DAY);
  assert.equal(fx.open('BODY_OVER_BUDGET'), null);
  fx.look(2 * DAY);
  assert.equal(fx.open('BODY_OVER_BUDGET')?.state, 'new');
});

test('red-first (row 393): every code that takes a dispose says what brings its answer back, and no other code does', () => {
  const { RETURNS } = require(path.join(SCRIPTS, 'programme-answers.cjs'));
  const disposable = Object.entries(state.FINDING_CODES).filter(([, rule]) => rule.no_dispose !== true || rule.dispose_before_governance).map(([code]) => code);
  assert.deepEqual(Object.keys(RETURNS).sort(), disposable.sort());
});

// ---- rows that wait on a person, a reply or a live step ----

const NEWS = {
  'an owner record': (fx, issue = TASK, extra = {}) => decision(fx, issue, 'The price stays.', extra),
  'an owner record under a topic with a colon': fx => fx.github.addComment(TASK, { body: 'Owner decision: the price stays\n---\nINT-TK421-78 (OWNER-DECISION, SCOPE)\n\nThe price stays.', createdAt: fx.now() }),
  'the result of the owner\'s test': fx => fx.github.addComment(TASK, { body: 'OWNER-UAT-RESULT: PR #60 PASSED\n---\nIt works.', createdAt: fx.now() }),
};
for (const [what, post] of Object.entries(NEWS)) test(`red-first (row 392): ${what} brings the rows that wait on somebody back in the next pass`, () => {
  const fx = world();
  fx.look();
  fx.confirm('1', 'person'); fx.confirm('2', 'live'); fx.confirm('3', 'build');
  assert.equal(fx.look(), null);
  fx.later(MINUTE);
  post(fx);
  assert.equal(fx.look(), '1-2|', 'the row that waits to be built is none of its business');
  assert.equal(fx.look(), '1-2|', 'and they stay until somebody answers');
  fx.confirm('1-2', 'reply');
  assert.equal(fx.look(), null, 'an answer given after it stands its day');
  assert.equal(fx.look(DAY + HOUR), '1-2|');
});

test('the turn-end check of this computer gets the rows that wait on somebody, with no word of theirs', () => {
  const fx = world();
  fx.look();
  fx.confirm('1', 'person', 'the owner is away'); fx.confirm('3', 'build');
  const { rowWaits, rowWaitsValid } = require(path.join(SCRIPTS, 'programme-row-checks.cjs'));
  const held = rowWaits(fx.parent());
  assert.deepEqual(Object.values(held).map(groups => groups.map(group => [Object.keys(group), group.waits, group.rows.map(([id]) => id)])), [[[['at', 'waits', 'rows'], 'person', [1]]]]);
  assert.equal(rowWaitsValid(held), true);
});

test('(row 408) the turn-end check is told of the record a pass has heard, so it names those rows for a newer one only', () => {
  const { rowWaits, rowsHeard } = require(path.join(SCRIPTS, 'programme-row-checks.cjs')), fx = world();
  const turnEnd = () => rowsHeard({ issue: TASK, stored: rowWaits(fx.parent())[TASK], page: { body: fx.github.issues.get(TASK).body, created_at: '2026-11-20T00:00:00Z' },
    comments: fx.github.commentsOf(TASK), whole: true, binding: fx.binding, now: fx.now(), pageRows: require(path.join(SCRIPTS, 'programme-rows.cjs')) });
  fx.look(); fx.confirm('1', 'person'); fx.later(MINUTE);
  NEWS['an owner record'](fx);
  assert.deepEqual(turnEnd()?.rows, [1], 'before the pass');
  fx.look();
  assert.equal(turnEnd(), null, 'the pass has named them');
  fx.later(MINUTE); NEWS['an owner record'](fx);
  assert.deepEqual(turnEnd()?.rows, [1], 'a newer one');
});

test('red-first (row 392): what no record is, stands on another task or was there before brings nothing back', () => {
  const quiet = {
    'an ordinary comment': fx => fx.github.addComment(TASK, { body: 'The owner decision is still open.', createdAt: fx.now() }),
    'a record of an account that cannot write here': fx => NEWS['an owner record'](fx, TASK, { association: 'NONE', author: 'passer' }),
    'a record on another task': fx => NEWS['an owner record'](fx, OTHER),
    'a record quoted in a comment': fx => fx.github.addComment(TASK, { body: '> Order of work\n> ---\n> INT-TK421-77 (OWNER-DECISION)', createdAt: fx.now() }),
  };
  for (const [what, post] of Object.entries(quiet)) {
    const fx = world();
    fx.look(); fx.confirm('1-3', 'person'); fx.later(MINUTE); post(fx);
    assert.equal(fx.look(), null, what);
  }
  const before = world();
  before.look(); NEWS['an owner record'](before); before.later(MINUTE); before.confirm('1-3', 'person');
  assert.equal(before.look(), null, 'a record older than the check');
});
