'use strict';

// A next step that went stale (#1808 row 281), the facts a finding keeps (row 283) and why it opened again (row 284),
// through the real commands and refresh passes. Red on 3.343.4: a gate's return, a verdict and an opened pull request
// raised nothing, a stored finding held no fact, and a reopened one said nothing about it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Ajv2020 = require('ajv/dist/2020');
const { BELOW, HOUR, MINUTE, ROOT, SCRIPTS, TASK, fixture, state } = require('./support/stale-findings-fixture.cjs');
const facts = require(path.join(SCRIPTS, 'programme-finding-facts.cjs'));

const minute = at => `${new Date(at).toISOString().slice(0, 16)}Z`;

test('row 281, red-first: a pull request opened after the next step raises it with the event and its time, until the step is set', () => {
  const fx = fixture();
  fx.step('Executor: build it');
  assert.equal(fx.raised('NEXT_ACTION_STALE'), null, 'nothing happened after the step');
  fx.openPr(60);
  const opened = fx.now();
  const entry = fx.raised('NEXT_ACTION_STALE');
  assert.deepEqual([entry.diagnostics.event, entry.diagnostics.pr, minute(entry.diagnostics.at)], ['opened', 60, minute(opened)]);
  assert.match(state.findingText(entry), new RegExp(`before PR #60 was opened at ${minute(opened)}`));
  fx.step('Controller: review PR #60');
  assert.equal(fx.raised('NEXT_ACTION_STALE'), null);
});

test('row 281, red-first: a review verdict after the next step raises it', () => {
  const fx = fixture();
  fx.openPr(60);
  fx.step('Controller: wait for the review of PR #60');
  assert.equal(fx.raised('NEXT_ACTION_STALE'), null);
  fx.verdict(60, 'FAIL');
  const entry = fx.raised('NEXT_ACTION_STALE');
  assert.deepEqual([entry.diagnostics.event, entry.diagnostics.pr], ['verdict', 60]);
  fx.step('Executor: fix round on PR #60');
  assert.equal(fx.raised('NEXT_ACTION_STALE'), null);
});

test('row 281, red-first: a gate that returned after the next step raises it; the command that records a return sets the step with it', () => {
  const fx = fixture();
  fx.openPr(60);
  fx.pass();
  fx.gate('g1-a', 'G1');
  fx.returned('g1-a', 60);
  assert.ok(fx.child().gate.returns[0].at, 'the return keeps when it was recorded');
  assert.equal(fx.raised('NEXT_ACTION_STALE'), null, 'written by the same command');
  // The step as it stood before the return, as a hand write leaves it.
  const before = Date.parse(fx.child().gate.returns[0].at) - HOUR;
  const { doc, sha: blob } = fx.store.read('child', TASK);
  fx.store.write('child', TASK, { ...doc, private: { ...doc.private, next_action_at: new Date(before).toISOString() } }, { sha: blob, previous: doc });
  assert.equal(fx.raised('NEXT_ACTION_STALE')?.diagnostics.event, 'returned');
});

test('row 281: the same words written by the command that moved the gate count as set then', () => {
  const fx = fixture();
  fx.gate('g1-a', 'G1');
  const first = fx.child().private.next_action_at;
  const words = fx.child().next_action;
  fx.later(HOUR);
  fx.patch(doc => { doc.gate.state = 'ACTIVE'; });
  assert.equal(fx.child().next_action, words);
  assert.ok(Date.parse(fx.child().private.next_action_at) > Date.parse(first));
});

test('row 281, red-first: the same events on a slice raise it and name the slice; a slice step set after them stays quiet while the own job works', () => {
  const fx = fixture();
  fx.openPr(60, `Refs #${TASK}`);
  fx.pass();
  fx.gate('g1-own', 'G1');
  fx.gate('g1-api', 'G1', 'api');
  fx.returned('g1-api', 60);
  assert.ok(fx.job('api').next_action_at, 'a slice keeps when its own step was set');
  assert.equal(fx.raised('NEXT_ACTION_STALE'), null, 'the slice\'s step was written with its return');
  fx.verdict(60, 'PASS');
  const entry = fx.raised('NEXT_ACTION_STALE');
  assert.deepEqual([entry.diagnostics.event, entry.diagnostics.job], ['verdict', 'api']);
  assert.match(state.findingText(entry), /\(slice api\)/);
});

test('row 281: with no gate of the task\'s own at work its step speaks for the whole task, so a slice\'s return raises it', () => {
  const fx = fixture();
  fx.openPr(60);
  fx.pass();
  fx.step('Controller: start the api slice');
  fx.gate('g1-api', 'G1', 'api');
  fx.returned('g1-api', 60);
  assert.deepEqual((({ event, job }) => [event, job])(fx.raised('NEXT_ACTION_STALE').diagnostics), ['returned', 'api']);
});

// A read that failed is its own answer: an open finding stands, and nothing is said to be up to date.
for (const [what, fails] of [
  ['the open pull request list', (method, endpoint, body) => /pulls\?state=open/.test(endpoint) || /pullRequests\(/.test(body?.query || '')],
  ['the verdicts', (method, endpoint, body) => /files\(first:100\)/.test(body?.query || '')],
  ['the signed-in login', (method, endpoint, body) => endpoint === 'user' || /viewer/.test(body?.query || '')],
]) test(`row 281: a pass that could not read ${what} keeps the open finding and its facts`, () => {
  const fx = fixture();
  fx.openPr(60);
  fx.step('Controller: wait for the review of PR #60');
  fx.pass();
  fx.verdict(60, 'FAIL');
  const before = fx.raised('NEXT_ACTION_STALE');
  fx.fails = fails;
  fx.later(MINUTE);
  try { fx.pass(); } catch (error) { assert.ok(error.code, error.stack); }
  const after = fx.open('NEXT_ACTION_STALE');
  assert.deepEqual([after?.state, after?.diagnostics], ['new', before.diagnostics]);
});

test('row 281: a verdict whose pull request closed since still leaves the old step stale', () => {
  const fx = fixture();
  fx.openPr(60);
  fx.step('Controller: wait for the review of PR #60');
  fx.verdict(60, 'FAIL');
  assert.ok(fx.raised('NEXT_ACTION_STALE'));
  fx.github.prs.get(60).state = 'CLOSED';
  assert.equal(fx.raised('NEXT_ACTION_STALE')?.diagnostics.event, 'verdict');
  fx.step('Controller: start again without PR #60');
  assert.equal(fx.raised('NEXT_ACTION_STALE'), null);
});

const settled = (fx, number, rows) => { fx.openPr(number, `Refs #${TASK}\n\nRows: ${rows}`); fx.merge(number); };

test('row 283, red-first: ROWS_UNTICKED keeps its pull requests and rows, and attention, trace and the turn-end line print them', () => {
  const fx = fixture();
  settled(fx, 60, '1, 2');
  const entry = fx.raised('ROWS_UNTICKED');
  assert.deepEqual(entry.diagnostics, { list: [{ pr: 60, why: 'unticked', rows: [1, 2] }] });
  const line = /merged PR #60 settled rows 1, 2 still unticked on the page/;
  assert.match(fx.prints('attention'), line);
  const listed = JSON.parse(fx.prints('attention --json')).findings.find(item => item.code === 'ROWS_UNTICKED');
  assert.match(listed.raised_for, line);
  assert.match(fx.prints(`trace ${TASK}`, ...[]), line);
  assert.match(fx.prints('status --turn-end'), /^- ROWS_UNTICKED #30: merged PR #60 settled rows 1, 2/m);
  // A pass that could not read the task's pull requests carries the facts too.
  fx.fails = (method, endpoint, body) => /pulls\?state=/.test(endpoint) || /pullRequests\(/.test(body?.query || '');
  fx.later(MINUTE);
  fx.pass();
  assert.deepEqual(fx.open('ROWS_UNTICKED')?.diagnostics, entry.diagnostics);
});

test('row 283: trace says a store it could not read, never that a task has no finding', () => {
  const fx = fixture();
  assert.match(fx.prints(`trace ${TASK}`), /^Open findings on #30: none\.$/m);
  fx.fails = (method, endpoint) => /state-store/.test(endpoint);
  const out = fx.prints(`trace ${TASK}`);
  assert.match(out, /^Open findings on #30: not read \([A-Z_]+\)\.$/m);
  assert.doesNotMatch(out, /none\.$/m);
});

test('row 283: a change of facts alone reopens no answered finding, and the new facts are kept', () => {
  const fx = fixture();
  fx.openPr(60);
  fx.step('Controller: wait');
  fx.verdict(60, 'FAIL');
  const { id } = fx.raised('NEXT_ACTION_STALE');
  fx.ok(`ack --finding ${id}`, '--next', 'I set the step after the call');
  fx.verdict(60, 'PASS');
  const entry = fx.raised('NEXT_ACTION_STALE');
  assert.equal(entry.state, 'acknowledged');
  assert.equal(minute(entry.diagnostics.at), minute(fx.github.clock - MINUTE));
});

// A blocker still ahead, so the task's unticked rows may be disposed of (row 285).
const held = fx => fx.patch(doc => { doc.blockers = ['task #31: its page comes first']; });

test('row 283: below the release whose readers know them, nothing new is stored, and a lowered binding takes them out again', () => {
  const fx = fixture({ minToolkit: BELOW });
  settled(fx, 60, '1');
  fx.gate('g1-api', 'G1', 'api');
  const entry = fx.raised('ROWS_UNTICKED');
  assert.deepEqual([entry.diagnostics, entry.history, fx.job('api').next_action_at], [undefined, undefined, undefined]);
  held(fx);
  fx.ok(`dispose --finding ${entry.id}`, '--reason', 'answered');
  assert.equal(fx.entry('ROWS_UNTICKED').history, undefined);
  const list = state.foldList([{ ...entry, diagnostics: { list: [{ pr: 60, why: 'unlined' }] }, history: { answered: 1 } }], { source: 'reconcile', seen: [], complete: false, now: fx.now() });
  assert.deepEqual([list[0].diagnostics, list[0].history], [undefined, undefined]);
});

test('row 283: facts hold fixed fields only and are cut to a bound that says what was left out', () => {
  const many = facts.bounded(Array.from({ length: 14 }, (_, at) => ({ pr: at + 1, why: 'unticked', rows: Array.from({ length: 25 }, (_, row) => row + 1) })));
  assert.deepEqual([many.list.length, many.more, many.list[0].rows.length, many.list[0].more], [facts.FACTS_LIMIT, 4, facts.ROWS_LIMIT, 5]);
  assert.equal(facts.factsValid('ROWS_UNTICKED', many), true);
  assert.match(facts.factsText({ code: 'ROWS_UNTICKED', diagnostics: many }), /and 5 more still unticked.*; and 4 more$/);
  for (const [code, value] of [
    ['ROWS_UNTICKED', { list: [{ pr: 60, why: 'unticked', rows: [1], text: 'words from the page' }] }],
    ['ROWS_UNTICKED', { list: [] }], ['ROWS_UNTICKED', { list: [{ pr: 60, why: 'unticked' }] }],
    ['BOARD_ROW_STALE', { list: [{ why: 'the row says so' }] }], ['NEXT_ACTION_STALE', { set_at: 'yesterday', event: 'close', at: '2026-12-20T00:00:00Z' }],
    ['NEXT_ACTION_STALE', { set_at: '2026-12-20T00:00:00Z', event: 'merge', at: '2026-12-20T00:00:00Z' }], ['GATE_LEFT_OPEN', { pr: 60, why: 'no_verdict', job: 'two words' }],
    ['LAND_DUE', { list: [{ pr: 60, why: 'unlined' }] }],
  ]) assert.equal(facts.factsValid(code, value), false, `${code} ${JSON.stringify(value)}`);
});

test('row 284, red-first: a merge that opens an answered finding again is named with its time, and the answers are counted', () => {
  const fx = fixture();
  settled(fx, 60, '1');
  const { id, first_seen: first } = fx.raised('ROWS_UNTICKED');
  held(fx);
  fx.ok(`dispose --finding ${id}`, '--reason', 'ticked on the next page write');
  fx.later(30 * HOUR);
  settled(fx, 61, '2');
  const merged = fx.now();
  const once = fx.raised('ROWS_UNTICKED');
  assert.deepEqual([once.history.answered, once.history.reopened.why, once.history.reopened.pr, minute(once.history.reopened.at)], [1, 'merge', 61, minute(merged)]);
  assert.equal(once.first_seen, first);
  assert.ok(Date.parse(once.changed_at) >= Date.parse(merged), 'its age counts from the reopening');
  assert.match(fx.prints('attention'), new RegExp(`opened again by the merge of PR #61 at ${minute(merged)}; answered once before`));
  fx.ok(`dispose --finding ${id}`, '--reason', 'again');
  fx.later(HOUR);
  settled(fx, 62, '3');
  assert.equal(fx.raised('ROWS_UNTICKED').history.answered, 2);
});

const stepped = () => {
  const fx = fixture();
  fx.openPr(60);
  fx.step('Controller: wait');
  fx.verdict(60, 'FAIL');
  return { fx, first: fx.raised('NEXT_ACTION_STALE') };
};
const fold = (fx, entry, seen, extra = {}) => state.foldList([entry], { source: 'reconcile', seen, complete: true, now: fx.now(), facts: true, ...extra })[0];

test('row 284, red-first: an unanswered finding that drops out of one pass and is back within a day keeps its earlier clock; later or for another cause it starts afresh', () => {
  const { fx, first } = stepped();
  const seen = [{ code: 'NEXT_ACTION_STALE', issue: TASK, diagnostics: first.diagnostics }];
  fx.later(5 * HOUR);
  const gone = fold(fx, first, []);
  assert.equal(gone.state, 'resolved');
  fx.later(HOUR);
  const back = fold(fx, gone, seen);
  assert.deepEqual([back.state, back.changed_at, back.history], ['new', first.changed_at, undefined]);
  const other = fold(fx, gone, [{ ...seen[0], diagnostics: { ...first.diagnostics, set_at: fx.now(), at: fx.now() } }]);
  assert.deepEqual([other.changed_at, other.history.reopened.why], [fx.now(), 'back'], 'another step went stale');
  fx.later(25 * HOUR);
  const late = fold(fx, gone, seen);
  assert.deepEqual([late.changed_at, late.history.answered], [fx.now(), undefined]);
  assert.match(facts.raisedFor(late), /never answered before/);
});

test('row 284: an answered finding that flickers starts afresh, and an acknowledgement that ran out says so', () => {
  const { fx, first } = stepped();
  fx.ok(`ack --finding ${first.id}`, '--next', 'after lunch');
  const acked = fx.open('NEXT_ACTION_STALE');
  assert.equal(acked.history.answered, 1);
  // A restated step is the same answer.
  fx.ok(`ack --finding ${first.id}`, '--next', 'after tea');
  assert.equal(fx.open('NEXT_ACTION_STALE').history.answered, 1);
  fx.later(25 * HOUR);
  const missed = fx.raised('NEXT_ACTION_STALE');
  assert.equal(missed.state, 'new');
  assert.match(facts.raisedFor(missed), new RegExp(`opened again by its acknowledgement, which ran out at ${minute(acked.due)}; answered once before`));
  const gone = fold(fx, { ...acked, state: 'disposed', due: undefined, code: 'BOARD_ROW_STALE', diagnostics: undefined, id: state.findingId('reconcile', 'BOARD_ROW_STALE', TASK) }, []);
  assert.deepEqual([gone.state, gone.history], ['resolved', { answered: 1 }], 'no clock to go back to');
});

test('row 284: an answer kept off the list keeps its count', () => {
  const { fx, first } = stepped();
  const answered = { ...first, state: 'disposed', changed_at: fx.now(), history: { answered: 3 } };
  const doc = { ...fx.parent(), attention: [], private: { ...fx.parent().private, attention_kept: { [first.id]: { code: first.code, issue: TASK, answer: 'disposed', at: fx.now(), history: answered.history } } } };
  assert.deepEqual(state.validateParent(doc), []);
  assert.equal(state.attentionEntries(doc)[0].history.answered, 3);
});

test('rows 281, 283 and 284: the published schemas and the checks that run agree on every new key', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const schema = file => ajv.compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/programme-state', file), 'utf8')));
  const [parentFits, childFits] = [schema('parent-state-v1.schema.json'), schema('child-state-v2.schema.json')];
  const { fx } = stepped();
  settled(fx, 61, '1');
  fx.gate('g1-api', 'G1', 'api');
  fx.returned('g1-api', 60);
  fx.pass();
  const child = fx.child(), parent = fx.parent();
  assert.ok(child.private.jobs[0].next_action_at && child.private.jobs[0].gate.returns[0].at);
  assert.deepEqual([state.validateChild(child), childFits(child)], [[], true], JSON.stringify(childFits.errors));
  const late = { ...child, gate: child.private.jobs[0].gate };
  late.gate.returns[0].at = 'later';
  assert.equal(childFits(late) && !state.validateChild(late).length, false);
  const at = '2026-12-20T00:00:00.000Z';
  const entry = (code, extra) => ({ id: state.findingId('reconcile', code, 31, null, extra.kind), source: 'reconcile', code, issue: 31, head: null, state: 'new', first_seen: at, changed_at: at, ...extra });
  for (const [fits, code, extra] of [
    [true, 'ROWS_UNTICKED', { diagnostics: { list: [{ pr: 60, why: 'unlined' }, { pr: 61, why: 'shared', rows: [2], more: 1 }], more: 3 } }],
    [true, 'BOARD_ROW_STALE', { diagnostics: { list: [{ why: 'issue_closed', at }, { why: 'pr_merged', number: 60 }] } }],
    [true, 'NEXT_ACTION_STALE', { diagnostics: { set_at: at, event: 'returned', at, job: 'api' }, history: { answered: 2, reopened: { why: 'merge', at, pr: 60 } } }],
    [true, 'GATE_LEFT_OPEN', { kind: 'g2-a', diagnostics: { pr: 60, why: 'unread', job: 'api' }, history: { since: at } }],
    [false, 'GATE_LEFT_OPEN', { diagnostics: { pr: 60, why: 'unread' } }],
    [false, 'GATE_LEFT_OPEN', { kind: 'g2-a', diagnostics: { pr: 60, why: 'it says so' } }],
    [false, 'ROWS_UNTICKED', { diagnostics: { list: [{ pr: 60, why: 'unticked', rows: [1], text: 'words' }] } }],
    [false, 'BOARD_ROW_STALE', { diagnostics: { list: [] } }],
    [false, 'NEXT_ACTION_STALE', { diagnostics: { set_at: at, event: 'opened', at, pr: 60, title: 'words' } }],
    [false, 'NEXT_ACTION_STALE', { history: { answered: 0 } }],
    [false, 'NEXT_ACTION_STALE', { history: { reopened: { why: 'he said so', at } } }],
  ]) {
    const doc = { ...parent, attention: [entry(code, extra)] };
    assert.deepEqual([state.validateParent(doc).length === 0, parentFits(doc)], [fits, fits], `${code} ${JSON.stringify(extra)} ${JSON.stringify([state.validateParent(doc), parentFits.errors])}`);
  }
});
