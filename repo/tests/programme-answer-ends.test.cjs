'use strict';

// No answer hides a step for good, and only a real owner record ends a wait for the owner (#1808 row 393, PR 2472 G2 M1 to
// M3): what an answer may wait for, that every code comes back when the words printed for it say so, and what counts as the
// owner's record. Real refresh passes and commands over a fake GitHub; A2A_SOURCE_ROOT runs an older source.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { SCRIPTS, sha, state } = require('./support/stale-findings-fixture.cjs');
const { CODE: ROWS, DAY, HOUR, MINUTE, TASK, controller, page, row, world } = require('./support/row-checks-fixture.cjs');

const OTHER = 31, WHOLE = 'BLOCKER_WHOLE_TASK';
const dispose = (fx, code, reason, issue = TASK) => fx.ok(`dispose --finding ${fx.open(code, issue).id}`, '--reason', reason).comes_back;
const say = (fx, body, issue = TASK) => { fx.later(MINUTE); return fx.github.addComment(issue, { body, createdAt: fx.now() }); };
// An answer as an older Toolkit took it: any words.
function stored(fx, code, reason) {
  const { id } = fx.open(code);
  fx.store.mutate('parent', 421, { writer: controller, change: doc => {
    Object.assign(doc.attention.find(item => item.id === id), { state: 'disposed', changed_at: fx.now() });
    doc.private = { ...doc.private, attention_notes: { ...doc.private.attention_notes, [id]: reason } };
    return doc;
  } });
}
// The review of task #30's pull request 60 is due; pull request 61 belongs to #31.
function review() {
  const fx = world();
  fx.openPr(60); fx.look(); fx.gate('g1-a', 'G1'); fx.returned('g1-a', 60); fx.look(3 * HOUR);
  fx.openPr(61, `Refs #${OTHER}`);
  assert.ok(fx.open('REVIEW_DUE'), 'the review is due');
  return fx;
}

// ---- what an answer may wait for (M1) ----

const OWN = {
  [`task #${OTHER}`]: /a whole task/, [`task #${TASK}`]: /the task this finding is about/, [`task #${TASK} row 2`]: /the task this finding is about/,
  'task #421': /the programme itself/, 'pr #60': /the pull request this finding is about/,
};
test('red-first (M1): an answer that waits for a whole task or for the finding\'s own work is refused, with what to write instead', () => {
  const fx = review();
  for (const [opening, why] of Object.entries(OWN)) {
    fx.refuses('FINDING_REASON_UNCHECKED', why, `dispose --finding ${fx.open('REVIEW_DUE').id}`, '--reason', `${opening}: it boards once that is done`);
    fx.refuses('FINDING_REASON_UNCHECKED', /"task #<another task> row <id>: ".*comes back the next day/, `dispose --finding ${fx.open('REVIEW_DUE').id}`, '--reason', `${opening}: it boards once that is done`);
  }
  assert.match(dispose(fx, 'REVIEW_DUE', `task #${OTHER} row 1: that one first`), /^once task #31 row 1 is there, or after 30 days at the latest$/, 'a row of another task is taken');
  assert.doesNotMatch(dispose(review(), 'REVIEW_DUE', `task #${OTHER} row 1`), /once task/, 'a wait alone is a blocker\'s form, and no reason');
});

test('red-first (M1): an answer stored in a form that is refused now comes back by its code\'s own days', () => {
  for (const opening of Object.keys(OWN)) {
    const fx = review();
    stored(fx, 'REVIEW_DUE', `${opening}: it boards once that is done`);
    fx.look(23 * HOUR);
    assert.equal(fx.open('REVIEW_DUE'), null, `${opening}: within its day`);
    fx.look(2 * HOUR);
    assert.equal(fx.open('REVIEW_DUE')?.state, 'new', opening);
  }
});

test('red-first (M1): whatever an answer waits for, it comes back after 30 days at the latest', () => {
  const waits = { 'toolkit 99.0.0: it carries the fix': null, [`owner #${OTHER} after 2036-01-01: their word`]: null, 'until 2036-01-01: much later': null,
    [`task #${OTHER} row 1: that one first`]: null, 'pr #61: that one first': (method, endpoint) => method === 'GET' && /\/pulls\/61$/.test(endpoint) };
  for (const [reason, unread] of Object.entries(waits)) {
    const fx = review();
    const printed = dispose(fx, 'REVIEW_DUE', reason);
    if (unread) fx.fails = unread;
    fx.look(29 * DAY);
    assert.equal(fx.open('REVIEW_DUE'), null, `${reason} stands until then`);
    fx.look(2 * DAY);
    assert.equal(fx.open('REVIEW_DUE')?.state, 'new', reason);
    assert.match(printed, /, or after 30 days at the latest$/);
  }
});

// ---- what is printed is what happens (M3) ----

// Findings a pass is made to see beside its own, in the fold of their own source, as a check that raises them would. The rest
// (the command, the stored answer, the pass that judges it and the parent it writes) is the real thing.
const seenToo = [];
const { folded } = state.Reconciler.prototype;
state.Reconciler.prototype.folded = function withSeen(folds, now) {
  const bySource = new Map(folds.map(fold => [fold.source, fold]));
  for (const finding of seenToo) {
    const source = state.FINDING_CODES[finding.code].source, fold = bySource.get(source) || { source, complete: false, seen: [] };
    const same = item => item.code === finding.code && (item.issue === finding.issue || finding.issue === undefined);
    bySource.set(source, { ...fold, seen: [...(fold.seen || []).filter(item => !same(item)), finding], hold: fold.hold });
  }
  return folded.call(this, seenToo.length ? [...bySource.values()] : folds, now);
};
test.afterEach(() => { seenToo.length = 0; });

const { RETURNS } = require(path.join(SCRIPTS, 'programme-answers.cjs')), { GovernanceStart } = require(path.join(SCRIPTS, 'programme-governance-start.cjs'));
const KINDS = { WAIT_AGED: '3d', CLOSING_COMMENT_MISSING: 'issue', GATE_LEFT_OPEN: 'g1-a' };
const SIZE = { projected_total: 100, threshold: 90, required_reduction: 11, largest_sections: [{ kind: 'hand_written', section: 1, size: 60 }], remainder: 40 };
const STOP = { cause: 'time_limit', phase: 'planning', done: 1, total: 9, started_at: '2026-12-20T00:00:00.000Z' };
const FACTS = { PASS_STOPPED: STOP, BODY_NEAR_LIMIT: SIZE, BODY_OVER_BUDGET: SIZE, BODY_TOO_LARGE: SIZE, ARCHIVE_COMMENT_UNTRUSTED: { reason: 'changed' }, ARCHIVE_SECTION_UNSAFE: { reason: 'two_markers' } };
const seeing = (code, extra = {}) => ({ code, issue: TASK, head: sha(60), ...(KINDS[code] ? { kind: KINDS[code] } : {}), ...(FACTS[code] ? { diagnostics: FACTS[code] } : {}), ...extra });
const listed = (fx, code) => state.openFindings(fx.parent().attention).some(entry => entry.code === code && [TASK, null].includes(entry.issue));
const DECIDED = `Order of work\n---\nINT-TK421-77 (OWNER-DECISION)\n\n#${OTHER} closes whole first, and #${TASK} stays open.`;

// By the words printed: how long the answer stands for certain, and what then happens. Each returns the finding as seen after it.
const HAPPENS = [
  [/^the next day, if it still stands/, 23 * HOUR, (fx, finding) => { fx.later(2 * HOUR); return finding; }],
  // Printed before PR 2472's first fix round.
  [/^each day the task still waits, as WAIT_AGED/, 23 * HOUR, (fx, finding) => { fx.later(2 * HOUR); return finding.code === 'WAIT_AGED' ? { ...finding, kind: '4d' } : finding; }],
  [/^after 30 days, if it still stands/, 29 * DAY, (fx, finding) => { fx.later(2 * DAY); return finding; }],
  [/^only with a new close or merge/, 90 * DAY, (fx, finding) => { fx.later(MINUTE); return { ...finding, fact_at: fx.now() }; }],
  [/^only with a new report$/, 90 * DAY, (fx, finding) => { seenToo.length = 0; fx.look(DAY); return { ...finding, since: fx.now(), ...(finding.code === 'PASS_STOPPED' ? { diagnostics: { ...STOP, started_at: fx.now() } } : {}) }; }],
  [/^as a new finding each day the task still waits/, 23 * HOUR, (fx, finding) => { fx.later(2 * HOUR); return { ...finding, kind: '4d' }; }],
  [/^once no blocker of the task holds this work/, 29 * DAY, (fx, finding) => { fx.patch(doc => { doc.blockers = []; }); return finding; }],
  [/^once the owner decision it names (?:no longer covers it$|is replaced or gone, or with a new merge$)/, 90 * DAY, (fx, finding) => { say(fx, 'Order of work\n---\nINT-TK421-78 (OWNER-DECISION) SUPERSEDES=INT-TK421-77\n\nNot so.', 421); return finding; }],
];
const REASONS = { [WHOLE]: () => 'INT-TK421-77: the owner says so', READY_TO_CLOSE: () => 'owner #421 after 2026-12-20: it stays open' };
for (const code of Object.keys(RETURNS)) test(`(M3) ${code} comes back when the words printed for its answer say so`, t => {
  const fx = world();
  // Disposed only on a task closed before governance was turned on, which this repository has no history of.
  if (code === 'CLOSED_ROWS_UNTICKED') t.mock.method(GovernanceStart.prototype, 'settlesTask', () => true);
  fx.openPr(61, `Refs #${OTHER}`);
  fx.patch(doc => { doc.blockers = code === WHOLE ? [`task #${OTHER}: first that one`] : ['pr #61: with that one']; });
  // A one-time report is seen by one pass alone.
  const once = finding => { seenToo.length = 0; seenToo.push(finding); fx.look(); if (/^only with a new report$/.test(printed || '')) seenToo.length = 0; };
  let printed = null;
  say(fx, DECIDED, 421);
  once(seeing(code));
  const { id } = state.openFindings(fx.parent().attention).find(entry => entry.code === code && [TASK, null].includes(entry.issue));
  printed = fx.ok(`dispose --finding ${id}`, '--reason', (REASONS[code] || (() => 'the owner knows'))()).comes_back;
  const [, stands, happens] = HAPPENS.find(([words]) => words.test(printed)) || assert.fail(`no known words: ${printed}`);
  if (/new report/.test(printed)) seenToo.length = 0;
  fx.look(stands - 10 * MINUTE);
  assert.equal(listed(fx, code), false, `still answered: ${printed}`);
  once(happens(fx, seeing(code)));
  assert.equal(listed(fx, code) || (/\bWAIT_AGED\b/.test(printed) && listed(fx, 'WAIT_AGED')), true, printed);
});

test('red-first (M3): a wait in plain words beside a readable blocker comes back the next day, though WAIT_AGED skips the task', () => {
  const fx = world();
  fx.openPr(61, `Refs #${OTHER}`);
  fx.patch(doc => { doc.blockers = ['the vendor has to answer', 'pr #61: with that one']; });
  fx.look();
  const printed = dispose(fx, 'BLOCKED_RECHECK', 'they are slow');
  fx.look(22 * HOUR);
  assert.equal(fx.open('BLOCKED_RECHECK'), null);
  fx.look(3 * HOUR);
  assert.equal(fx.open('WAIT_AGED'), null);
  assert.equal(fx.open('BLOCKED_RECHECK')?.state, 'new');
  assert.match(printed, /^the next day/);
});

// A freed task reads UNBLOCKED until a gate of it starts, whatever was answered, so its wait is named every day.
test('(M3) an answered UNBLOCKED is named again the next day and each day after, while its task reads UNBLOCKED or is on hold', () => {
  for (const [status, lifecycle] of [['UNBLOCKED', 'ACTIVE'], ['ON HOLD', 'HOLD']]) {
    const fx = world();
    fx.openPr(61, `Refs #${OTHER}`);
    fx.patch(doc => { doc.lifecycle = lifecycle; doc.blockers = ['pr #61: with that one']; });
    fx.look();
    fx.merge(61); fx.look();
    const shown = () => fx.github.issues.get(421).body.split('\n').find(line => /^\|.*#30\b/.test(line)) || '';
    assert.match(shown(), new RegExp(`\\b${status}\\b`));
    const printed = dispose(fx, 'UNBLOCKED', 'its lane comes free tomorrow');
    fx.look(22 * HOUR);
    assert.deepEqual([fx.open('UNBLOCKED'), fx.open('WAIT_AGED')], [null, null], `${status}: answered`);
    fx.look(3 * HOUR);
    for (let day = 1; day <= 4; day += 1, fx.look(DAY)) {
      const named = state.openFindings(fx.parent().attention).filter(entry => entry.issue === TASK && ['UNBLOCKED', 'WAIT_AGED'].includes(entry.code));
      assert.deepEqual(named.map(entry => entry.state), ['new'], `${status}, day ${day}: named once`);
      assert.match(shown(), new RegExp(`\\b${status}\\b`));
    }
    assert.match(printed, /^the next day, if it still stands, itself or as another finding on that wait \(WAIT_AGED\)/);
  }
});

test('red-first (M3): a ready close the owner kept open comes back once that decision is replaced or deleted, and stands while it is there', () => {
  const ends = { replaced: fx => say(fx, 'Order of work\n---\nINT-TK421-78 (OWNER-DECISION) SUPERSEDES=INT-TK421-77\n\nIt may close now.'), 'followed by another': fx => say(fx, 'Order of work\n---\nINT-TK421-78 (OWNER-DECISION)\n\nThe price stays.'),
    deleted: fx => { for (const [id, comment] of fx.github.comments) if (/INT-TK421-77/.test(comment.body)) fx.github.comments.delete(id); } };
  for (const [what, end] of Object.entries(ends)) {
    const fx = world();
    say(fx, 'Order of work\n---\nINT-TK421-77 (OWNER-DECISION)\n\nIt stays open.');
    seenToo.splice(0, seenToo.length, seeing('READY_TO_CLOSE'));
    fx.look();
    dispose(fx, 'READY_TO_CLOSE', `owner #${TASK} after 2026-12-20: it stays open`);
    fx.look(40 * DAY);
    assert.equal(fx.open('READY_TO_CLOSE'), null, 'the decision stands');
    end(fx); fx.look();
    assert.equal(Boolean(fx.open('READY_TO_CLOSE')), what !== 'followed by another', what);
  }
});

// The answer names one record; what happens to that one decides, whatever else was decided and wherever it was replaced (row 409).
const KEPT = { 'the ready close': ['READY_TO_CLOSE', id => `owner #421 after 2026-12-20: ${id} keeps it open`], 'the wait on a whole task': [WHOLE, id => `${id}: the owner closes that task whole first`] };
function kept(code, reason, { id = 'INT-TK421-77', on = 421, before = () => {}, named = id } = {}) {
  const fx = world();
  fx.github.issues.get(OTHER).body = page(row(1), row(2, '**PR 60 G2 L1 (wording, row):** three texts are out of date.'));
  fx.patch(doc => { doc.blockers = [`task #${OTHER}: first that one`]; });
  seenToo.splice(0, seenToo.length, seeing('READY_TO_CLOSE'));
  say(fx, `Order of work\n---\n${id} (OWNER-DECISION)\n\n#${OTHER} closes whole first, and #${TASK} stays open.`, on);
  before(fx); fx.look();
  fx.answer = () => dispose(fx, code, reason(named));
  return fx;
}
const instead = (id, old) => `Order of work\n---\n${id} (OWNER-DECISION) SUPERSEDES=${old}\n\n#${OTHER} and #${TASK} go as they come.`;
for (const [what, [code, reason]] of Object.entries(KEPT)) test(`red-first (row 409): ${what} comes back once the very record its answer names is replaced, wherever that stands`, () => {
  const back = (fx, change) => { fx.answer(); fx.look(3 * DAY); assert.equal(fx.open(code), null, 'the decision stands'); change(fx); fx.look(); return Boolean(fx.open(code)); };
  const later = fx => say(fx, `Order of work\n---\nINT-TK421-79 (OWNER-DECISION)\n\n#${OTHER} and #${TASK} are painted blue.`, 421);
  assert.equal(back(kept(code, reason, { before: later }), fx => say(fx, instead('INT-TK421-80', 'INT-TK421-77'), 421)), true, 'beside a newer record that nobody replaced');
  assert.equal(back(kept(code, reason, { before: later }), fx => say(fx, instead('INT-TK421-80', 'INT-TK421-79'), 421)), false, 'only the newer one, which it does not name');
  assert.equal(back(kept(code, reason), fx => say(fx, instead(`INT-TK${OTHER}-2`, 'INT-TK421-77'), OTHER)), true, 'on another task');
  const both = 'INT-TK421-77 and INT-TK421-79';
  assert.equal(back(kept(code, reason, { before: later, named: both }), fx => say(fx, instead('INT-TK421-80', 'INT-TK421-79'), 421)), true, 'the second of two it names');
  assert.equal(back(kept(code, reason, { before: fx => { later(fx); say(fx, instead('INT-TK421-80', 'INT-TK421-79'), 421); }, named: both }), () => {}), false, 'the second one, replaced before the answer');
  const unread = kept(code, reason, { before: fx => say(fx, instead(`INT-TK${OTHER}-2`, 'INT-TK421-77'), OTHER) });
  assert.throws(unread.answer, error => error.code === 'FINDING_REASON_UNCHECKED' && /INT-TK421-77 is named as replaced in /.test(error.message), 'replaced before the answer on a task that only a pass reads');
  if (code !== WHOLE) return;
  assert.equal(back(kept(code, reason, { id: `INT-TK${TASK}-4`, on: TASK }), fx => say(fx, instead('INT-TK421-80', `INT-TK${TASK}-4`), 421)), true, 'the task\'s own record, on the programme');
});
test('red-first (row 409): a ready close is not kept open by a record that was replaced before', () => {
  const fx = kept(...KEPT['the ready close'], { before: made => { say(made, instead('INT-TK421-80', 'INT-TK421-77'), 421); } });
  assert.throws(fx.answer, error => error.code === 'FINDING_REASON_UNCHECKED' && /no owner record INT-TK421-77 .* is not replaced/.test(error.message));
});

test('(row 409) a ready close answered without naming a record comes back with a replacement made after the answer, not before', () => {
  const again = fx => say(fx, `Order of work\n---\nINT-TK421-78 (OWNER-DECISION) SUPERSEDES=INT-TK421-77\n\n#${TASK} stays open for longer.`, 421);
  const fx = kept(...KEPT['the ready close'], { before: again, named: 'the owner' });
  fx.answer();
  for (const day of [1, 2, 3]) { fx.look(DAY); assert.equal(fx.open('READY_TO_CLOSE'), null, `day ${day}`); }
  say(fx, instead('INT-TK421-80', 'INT-TK421-78'), 421); fx.look();
  assert.ok(fx.open('READY_TO_CLOSE'), 'replaced since');
});
test('red-first (row 409): a ready close is not kept open by a decision that no longer stands, named or not', () => {
  const over = fx => say(fx, 'Order of work\n---\nINT-TK421-80 (OWNER-DECISION) SUPERSEDES=INT-TK421-77\n\nAll go as they come.', 421);
  assert.throws(kept(...KEPT['the ready close'], { before: over, named: 'the owner' }).answer, error => error.code === 'FINDING_REASON_UNCHECKED' && /and is not replaced/.test(error.message));
});

test('red-first (row 409): the command that refuses an answer on a replaced record says which comment it means and what to write', () => {
  const words = /INT-TK421-77 is named as replaced in https:\/\/\S+#issuecomment-\d+: name the record that stands, or if none does, post the owner's decision as a new record and name that one/;
  const asked = fx => say(fx, 'Order of work\n---\nINT-TK421-80 OWNER-DECISION WANTED: SUPERSEDES=INT-TK421-77', 421);
  for (const [code, reason] of Object.values(KEPT)) assert.throws(kept(code, reason, { before: asked }).answer, error => error.code === 'FINDING_REASON_UNCHECKED' && words.test(error.message), code);
  assert.throws(kept(...KEPT['the ready close'], { before: asked, named: 'the owner' }).answer, error => words.test(error.message), 'none named');
  assert.throws(kept(...KEPT['the ready close'], { named: 'INT-TK421-70' }).answer, error => !/is named as replaced/.test(error.message), 'one that nobody made');
});

// ---- five parts of the reader that no test held (row 429); each goes red when its part is taken out ----

const standing = (fx, change, code = 'READY_TO_CLOSE') => { fx.answer(); fx.look(3 * DAY); assert.equal(fx.open(code), null, 'the answer stands'); change(fx); fx.look(); return !fx.open(code); };
test('(row 429) the blank before a replaced ID goes with it, so a record that names one beside its kind ends the wait', () => {
  for (const [line, heard] of [['OWNER-DECISION SUPERSEDES=INT-TK421-70: the price stays.', true], ['(OWNER-DECISION) SUPERSEDES=INT-TK421-70. The price stays.', true], ['OWNER-DECISION the price stays. SUPERSEDES=INT-TK421-70', false]]) {
    const fx = world(); fx.look(); fx.patch(doc => { doc.blockers = [`owner #${TASK} after 2026-12-20: the price`]; }); fx.look();
    say(fx, `INT-TK421-77 ${line}`); fx.look();
    assert.equal(Boolean(fx.open('UNBLOCKED')), heard, line);
  }
});
test('(row 429) "and" between two replaced IDs replaces both', () => {
  for (const [list, stands] of [['INT-TK421-70 and INT-TK421-77', false], ['INT-TK421-70 and not INT-TK421-77', true]]) {
    assert.equal(standing(kept(...KEPT['the ready close']), fx => say(fx, instead('INT-TK421-80', list), 421)), stands, list);
  }
});
test('(row 429) an archive page that quotes an old record replaces nothing', () => {
  const quote = instead('INT-TK421-80', 'INT-TK421-77');
  for (const head of ['<!-- programme-page-archive key=rows-0123456789ab -->\n# Finished rows: 1', `<!-- programme-page-archive key=note-0123456789ab-1 -->\n# Archived notes: part 1 of 1`, '<!-- programme-page-archive key=graph-retired-1 -->\n# Programme graph: RETIRED']) {
    assert.equal(standing(kept(...KEPT['the ready close']), fx => say(fx, `${head}\n\n${quote}`, 421)), true, head);
  }
  assert.equal(standing(kept(...KEPT['the ready close']), fx => say(fx, `# Finished rows: 1\n\n${quote}`, 421)), false, 'one that is no archive page');
});
test('(row 429) a bare number behind a second record of another series is of that series', () => {
  for (const [named, replaced, stands] of [[`INT-TK421-77 and INT-TK${TASK}-2/3`, `INT-TK${TASK}-3`, false], [`INT-TK421-77 and INT-TK${TASK}-2/3`, 'INT-TK421-3', true], [`INT-TK421-77 and INT-TK${TASK}-2, row 3`, `INT-TK${TASK}-3`, true]]) {
    assert.equal(standing(kept(...KEPT['the ready close'], { named }), fx => say(fx, instead('INT-TK421-80', replaced), 421)), stands, `${named}; ${replaced}`);
  }
});
test('(row 429) a full stop behind a short ID is no part of it', () => {
  const [code] = KEPT['the ready close'], reason = named => `owner #421 after 2026-12-20: it stays open by ${named}`;
  for (const [named, stands] of [['INT-TK421-77 and -79.', false], ['INT-TK421-77 and 79...', false], ['INT-TK421-77 and -79.5', true]]) {
    assert.equal(standing(kept(code, reason, { named }), fx => say(fx, instead('INT-TK421-80', 'INT-TK421-79'), 421)), stands, named);
  }
});

test('an idle task that WAIT_AGED names the next day is not named twice', () => {
  const fx = world().leave();
  assert.equal(fx.entry('TASK_IDLE').state, 'disposed');
  fx.look(DAY + HOUR);
  const names = () => ['TASK_IDLE', 'WAIT_AGED'].filter(code => state.openFindings(fx.parent().attention).some(entry => entry.code === code && entry.issue === TASK));
  assert.equal(names().length, 1, names().join());
});

// Task #30 closed as completed with its one row done, and what a pass names of it an hour and a day later.
function closing() {
  const fx = world({ rows: [row(1, 'Thing 1', 'x')] }), issue = fx.github.issues.get(TASK);
  fx.shut = () => { fx.later(MINUTE); Object.assign(issue, { state: 'closed', state_reason: 'completed', closed_at: fx.now() }); fx.look(); fx.look(26 * HOUR); };
  fx.reopen = () => { fx.later(MINUTE); Object.assign(issue, { state: 'open', state_reason: 'reopened', closed_at: null }); fx.look(); fx.look(HOUR); };
  return fx;
}
test('red-first (M3): what is said of a closed task comes back with a new close, and not before', () => {
  const fx = closing();
  fx.openPr(60, `Refs #${TASK}\n\nRows: 1`); fx.look(); fx.merge(60); fx.look();
  fx.shut();
  const codes = ['CLOSED_WITHOUT_ACCEPTANCE', 'CLOSING_COMMENT_MISSING', 'COMPLETED_PR_MISSING', 'FREEZE_HELD'].filter(code => fx.open(code));
  assert.ok(codes.includes('CLOSING_COMMENT_MISSING'), codes.join());
  for (const code of codes) assert.match(dispose(fx, code, 'the owner knows'), /^only with a new close or merge/);
  fx.look(90 * DAY);
  assert.deepEqual(codes.filter(code => fx.open(code)), []);
  fx.reopen(); fx.shut();
  assert.deepEqual(codes.filter(code => fx.open(code)), codes);
});

test('(row 408) an answer about a pull request without a task comes back once it is merged or closed, and not before', () => {
  for (const how of ['merged', 'closed']) {
    const fx = world(), code = 'PR_WITHOUT_TASK';
    fx.openPr(900, 'No task.'); fx.look();
    assert.match(dispose(fx, code, 'the owner knows', 900), /^only with a new close or merge/);
    fx.look(DAY);
    assert.equal(fx.open(code, 900), null, 'still open');
    const at = { closedAt: fx.now(), closed_at: fx.now(), updated_at: fx.now() };
    if (how === 'merged') fx.merge(900, at); else Object.assign(fx.github.prs.get(900), { state: 'CLOSED', ...at });
    fx.look();
    assert.equal(fx.open(code, 900)?.state, 'new', how);
  }
});

test('(M3) an answered stop of a pass stays answered when it is reported again, and the next stop is named at once', t => {
  const fx = world();
  const cut = (stop = STOP) => {
    // The time runs out in planning, once the state is read.
    const cutHere = t.mock.method(state.Reconciler.prototype, 'diffParentLifecycle', function stopped() { this.pass.stopped = stop; throw Object.assign(new Error('cut'), { code: 'PASS_STOPPED' }); });
    try { fx.pass(); } finally { cutHere.mock.restore(); }
  };
  fx.look(); cut();
  const printed = dispose(fx, 'PASS_STOPPED', 'this computer was busy', 421);
  fx.later(3 * DAY); cut();
  assert.equal(fx.open('PASS_STOPPED', 421), null);
  cut({ ...STOP, started_at: fx.now() });
  assert.equal(fx.open('PASS_STOPPED', 421)?.state, 'new');
  assert.match(printed, /^only with a new report/);
});

// ---- the owner's record (M2) ----

const ID = 'INT-TK421-77';
// Under a topic with a colon, which is no valid tag, and under one that is.
const NO_RECORD = {
  'the controller\'s request': `Still waiting for the OWNER-DECISION on this (${ID} left it open).`,
  'a question': `${ID} OWNER-DECISION: does #${OTHER} close whole first?`,
  'a question in brackets': `Should there be an OWNER-DECISION that #${OTHER} closes whole first? See ${ID}.`,
  'a quote': `> ${ID} (OWNER-DECISION)\n>\n> #${OTHER} closes whole first.`,
  'a review that names one': `PASS, read against OWNER-DECISION ${ID}: #${OTHER} closes whole first.`,
  'a withdrawal': `Not an OWNER-DECISION after all: ${ID} is withdrawn, so #${OTHER} does not close first.`,
  'a sentence that starts with the ID': `${ID} OWNER-DECISION still has to be made for #${OTHER}.`,
  'a verdict under the same ID': `${ID} (G2-VERDICT). The OWNER-DECISION on #${OTHER} stands.`,
  // Row 407: whatever stands between the kind and its colon, no list of words needed.
  'a request in a word no list held': `${ID} OWNER-DECISION AWAITED: does #${OTHER} close whole first.`,
  'a request behind the brackets': `${ID} (OWNER-DECISION) TBC: #${OTHER} closes whole first.`,
  'a question with more behind it': `${ID} OWNER-DECISION: does #${OTHER} close whole first? The vendor asks.`,
  'nothing but a quoted question': `${ID} OWNER-DECISION: "does #${OTHER} close whole first?"`,
};
const RECORDS = {
  'the kind in brackets': `${ID} (OWNER-DECISION)\n\n#${OTHER} closes whole first.`,
  'the kind and a scope in brackets, text behind': `${ID} (OWNER-DECISION, SCOPE). #${OTHER} closes whole first.`,
  'the kind and a colon': `${ID} OWNER-DECISION: #${OTHER} closes whole first.`,
  'in bold': `**${ID} (OWNER-DECISION).** #${OTHER} closes whole first.`,
  'the question it answers, in quotes': `${ID} OWNER-DECISION: "Does #${OTHER} close whole first?" Yes, it does.`,
  'a replaced record named behind the kind': `${ID} (OWNER-DECISION) SUPERSEDES=INT-TK421-70\n\n#${OTHER} closes whole first.`,
  'a replaced record named beside the ID': `${ID} SUPERSEDES=INT-TK421-70 OWNER-DECISION: #${OTHER} closes whole first.`,
  'the scope confirmed': `${ID} SCOPE-CONFIRMED: #${OTHER} closes whole first.`,
};
const TOPICS = { 'a topic with a colon': 'Owner decision: order of work', 'a valid topic': 'Order of work' };
// What a comment ends on a programme where #30 waits for the owner, its rows wait on a person and it waits on all of #31.
function ends(body) {
  const fx = world();
  fx.github.issues.get(OTHER).body = page(row(1), row(2, '**PR 60 G2 L1 (wording, row):** three texts are out of date.'));
  fx.look(); fx.confirm('1-3', 'person');
  fx.patch(doc => { doc.blockers = [`owner #${TASK} after 2026-12-20: the owner sets the price`]; });
  fx.look();
  say(fx, body); say(fx, body, 421);
  fx.look();
  const ended = [fx.open('UNBLOCKED') && 'wait', fx.open(ROWS) && 'rows'];
  fx.patch(doc => { doc.blockers = [`task #${OTHER}: the new version is live`]; });
  fx.look();
  try { dispose(fx, WHOLE, `${ID}: the owner closes that task whole first`); ended.push('whole'); } catch (error) { assert.equal(error.code, 'FINDING_REASON_UNCHECKED'); }
  return ended.filter(Boolean).join(' ');
}
for (const [under, topic] of Object.entries(TOPICS)) {
  for (const [what, text] of Object.entries(NO_RECORD)) test(`red-first (M2): ${what} under ${under} is no owner record`, () => assert.equal(ends(`${topic}\n---\n${text}`), ''));
  for (const [what, text] of Object.entries(RECORDS)) test(`an owner record under ${under} counts: ${what}`, () => assert.equal(ends(`${topic}\n---\n${text}`), 'wait rows whole'));
}
for (const [what, gap] of Object.entries({ 'a blank line': '\n\n---\n\n', 'more of them, some with spaces': '\n\n \n\n---\n', 'Windows line ends': '\r\n\r\n---\r\n\r\n' })) {
  test(`red-first (row 406): an owner record is read with ${what} between its topic and the ---`, () => {
    for (const topic of Object.values(TOPICS)) assert.equal(ends(`${topic}${gap}${RECORDS['the kind and a colon']}`), 'wait rows whole', topic);
  });
}
test('red-first (M2): a record with no topic counts by its own first line, and one that only names another there does not', () => {
  assert.equal(ends(`${ID} OWNER-DECISION: #${OTHER} closes whole first.\n---\n- owner`), 'wait rows whole');
  assert.equal(ends(`About ${ID} OWNER-DECISION: #${OTHER} closes whole first.\n---\n- controller`), '');
});

test('red-first (M2): the ID is read from the record\'s own line, never from its topic', () => {
  const fx = world();
  fx.github.issues.get(OTHER).body = page(row(1), row(2, '**PR 60 G2 L1 (wording, row):** three texts are out of date.'));
  fx.patch(doc => { doc.blockers = [`task #${OTHER}: the new version is live`]; });
  fx.look();
  say(fx, `Follows INT-TK421-76: order\n---\n${ID} (OWNER-DECISION)\n\n#${OTHER} closes whole first.`, 421);
  fx.refuses('FINDING_REASON_UNCHECKED', /INT-TK421-76/, `dispose --finding ${fx.open(WHOLE).id}`, '--reason', 'INT-TK421-76: the owner closes that task whole first');
  dispose(fx, WHOLE, `${ID}: the owner closes that task whole first`);
});

// ---- a record that comes while the one before it is acknowledged (M4) ----

test('red-first (M4): a record newer than the acknowledgement brings the rows back as new, an older one does not', () => {
  const fx = world();
  fx.look(); fx.confirm('1-3', 'person');
  say(fx, `Order of work\n---\n${ID} (OWNER-DECISION)\n\nNot yet.`);
  fx.look();
  fx.ok(`ack --finding ${fx.open(ROWS).id}`, '--next', 'ask again');
  fx.look();
  assert.equal(fx.open(ROWS).state, 'acknowledged', 'the record it answered');
  say(fx, 'Order of work\n---\nINT-TK421-78 (OWNER-DECISION)\n\nYes.');
  assert.equal(fx.look(), '1-3|');
  assert.equal(fx.open(ROWS).state, 'new');
  const { changed_at: at } = fx.open(ROWS);
  fx.look();
  assert.equal(fx.open(ROWS).changed_at, at, 'once');
});

test('red-first (M2): a record of the task\'s own series counts on that task, and on no other', () => {
  const own = `INT-TK${TASK}-4 OWNER-DECISION: #${OTHER} closes whole first.`;
  const fx = world();
  fx.github.issues.get(OTHER).body = page(row(1), row(2, '**PR 60 G2 L1 (wording, row):** three texts are out of date.'));
  fx.patch(doc => { doc.blockers = [`task #${OTHER}: the new version is live`]; });
  fx.look();
  const answer = [`dispose --finding ${fx.open(WHOLE).id}`, '--reason', `INT-TK${TASK}-4: the owner closes that task whole first`];
  say(fx, own, 421); say(fx, own, OTHER);
  fx.refuses('FINDING_REASON_UNCHECKED', /INT-TK30-4/, ...answer);
  say(fx, own);
  fx.ok(...answer);
  fx.look(3 * DAY);
  assert.equal(fx.open(WHOLE), null);
});

// ---- parts no test saw (L1) ----

test('an event that can never come brings the answer back at once', () => {
  const fx = review();
  dispose(fx, 'REVIEW_DUE', 'pr #61: that one first');
  fx.later(MINUTE);
  Object.assign(fx.github.prs.get(61), { state: 'CLOSED', closedAt: fx.now(), updated_at: fx.now() });
  fx.look(HOUR);
  assert.equal(fx.open('REVIEW_DUE')?.state, 'new');
});

test('of rows checked at different times only those checked before the record come back', () => {
  const fx = world();
  fx.look(); fx.confirm('1', 'person');
  say(fx, `Order of work\n---\n${ID} (OWNER-DECISION)\n\nYes.`);
  fx.confirm('2-3', 'person');
  assert.equal(fx.look(), '1|');
});

test('an awaited task that is closed need not be named by the decision', () => {
  const fx = world();
  for (const issue of [OTHER, 32]) { if (issue === 32) fx.github.addIssue(32, { body: page(row(1)) }); fx.github.issues.get(issue).body = page(row(1), row(2, '**PR 60 G2 L1 (wording, row):** three texts are out of date.')); }
  fx.patch(doc => { doc.blockers = [`task #${OTHER}: the new version is live`, 'task #32: the page is live']; });
  fx.look();
  say(fx, `Order of work\n---\n${ID} (OWNER-DECISION)\n\n#${OTHER} closes whole first.`, 421);
  const answer = [`dispose --finding ${fx.open(WHOLE).id}`, '--reason', `${ID}: the owner closes that task whole first`];
  fx.refuses('FINDING_REASON_UNCHECKED', /#32/, ...answer);
  fx.later(MINUTE);
  Object.assign(fx.github.issues.get(32), { state: 'closed', state_reason: 'completed', closed_at: fx.now() });
  fx.ok(...answer);
});
