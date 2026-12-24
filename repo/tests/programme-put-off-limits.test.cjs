'use strict';

// The break list of #1808 rows 301, 302, 303 and 309: every place in the change that lets an answer through, ends one,
// takes two things as the same, or leaves a comment or a row unsaid, each with inputs that meet its condition as coded and
// must still be refused, kept or said. `right` was written before the run,
// save the two painter failures' own words (FAILED, NOT_DONE), taken from the run: undrawn and said either way. Run against an older source with A2A_SOURCE_ROOT.

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { HOUR, MINUTE, SCRIPTS, TASK, controller, fixture: plain, state } = require('./support/stale-findings-fixture.cjs');
const { RowPainter } = require(path.join(SCRIPTS, 'programme-row-paint.cjs'));
const { onePerNumber = list => list } = require(path.join(SCRIPTS, 'programme-own-prs.cjs'));

const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [ ] **1.** One\n- [ ] **2.** Two\n- [ ] **3.** Three\n\nNearest child: none, a new area.\n';
const said = run => { try { run(); return 'taken'; } catch (error) { return error.code !== 'FINDING_NEEDS_WORK' ? error.message : /could not be read/.test(error.message) ? 'unread' : 'refused'; } };
const blocked = (fx, blockers) => { fx.later(MINUTE); fx.patch(doc => { doc.blockers = blockers; }); fx.later(MINUTE); fx.pass(); };
const tick = (fx, ...rows) => { fx.later(MINUTE); const page = fx.github.issues.get(TASK); for (const row of rows) page.body = page.body.replace(`- [ ] **${row}.`, `- [x] **${row}.`); page.updated_at = fx.now(); };
const merged = (rows = '1') => { const fx = plain({ page: PAGE }); fx.openPr(60, `Refs #${TASK}${rows ? `\n\nRows #${TASK}: ${rows}` : ''}`); fx.merge(60); fx.id = fx.raised('ROWS_UNTICKED').id; return fx; };
const dispose = fx => said(() => fx.ok(`dispose --finding ${fx.id}`, '--reason', 'later'));
const put = (blockers, change = () => {}, fx = merged()) => { change(fx); blocked(fx, blockers); return dispose(fx); };
// A next step stale again after its first ack ran out, then one more ack.
const again = (blockers, change = () => {}) => {
  const fx = plain({ page: PAGE }); fx.openPr(60); fx.step('Controller: wait'); fx.verdict(60, 'FAIL');
  fx.id = fx.raised('NEXT_ACTION_STALE').id; fx.ok(`ack --finding ${fx.id}`, '--next', 'later'); fx.later(25 * HOUR);
  change(fx); blocked(fx, blockers); fx.raised('NEXT_ACTION_STALE');
  return said(() => fx.ok(`ack --finding ${fx.id}`, '--next', 'later'));
};
const uat = (fx, set) => fx.patch(doc => { doc.uat = { ...doc.uat, at_head: 'a'.repeat(40), ...set }; });
const failing = pattern => fx => { fx.later(MINUTE); fx.fails = (method, endpoint) => pattern.test(endpoint); };

// Two slices and the task's own job at work, slice api's step stale and answered with a dispose.
function slices(...happened) {
  const fx = plain(); for (const number of [60, 61, 62]) fx.openPr(number);
  fx.pass(); for (const [id, name] of [['g1-own'], ['g1-api', 'api'], ['g1-web', 'web']]) fx.gate(id, 'G1', name);
  fx.returned('g1-api', 60); fx.returned('g1-web', 61); fx.step('Executor: go on'); fx.pass();
  fx.verdict(60, 'FAIL'); fx.id = fx.raised('NEXT_ACTION_STALE').id; fx.ok(`dispose --finding ${fx.id}`, '--reason', 'known');
  const does = { set: name => { fx.later(MINUTE); fx.patch(doc => { doc.private.jobs.find(job => job.name === name).next_action = `Executor: ${name} at ${fx.now()}`; }); }, verdict: number => fx.verdict(number, 'FAIL'),
    same: name => { fx.later(MINUTE); fx.patch(doc => { const job = doc.private.jobs.find(item => item.name === name); job.next_action = `${job.next_action}`; }); },
    unread: () => { fx.fails = (method, endpoint, body) => /riskTiers/.test(body?.query || ''); fx.later(MINUTE); fx.pass(); fx.fails = () => false; } };
  for (const [what, value] of happened) does[what](value);
  return fx;
}
const left = (...happened) => { const fx = slices(...happened); fx.raised('NEXT_ACTION_STALE'); return fx.entry('NEXT_ACTION_STALE').state; };

const note = body => { const fx = merged(null); fx.later(MINUTE); fx.github.addComment(TASK, { body: `Task 30 rows\n---\nINT-TK421-7: PR #60\n\n${body}`, createdAt: fx.now() }); return (fx.raised('ROWS_UNTICKED')?.diagnostics.notes || []).map(entry => entry.why).join() || 'nothing'; };
const pr = (number, set) => ({ number, state: 'OPEN', merged_at: null, ...set });
const kept = (...entries) => onePerNumber(entries).map(entry => `${entry.number} ${entry.state} ${entry.body ?? '-'}`).join(', ');

// The painter with an older parent record than the page shows; `between` runs before it draws.
function painted(between = () => {}) {
  const fx = plain({ page: PAGE }); fx.pass();
  const older = fx.parent(), { transport } = fx.deps(), writer = { ...controller, epoch: older.fence.epoch };
  const newer = () => { fx.store.mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, outcomes: doc.outcomes.map(entry => (entry.issue === 31 ? { ...entry, order: 9 } : entry)) }) }); fx.later(MINUTE); fx.pass(); };
  newer(); fx.step('Executor: go on'); between(fx);
  const painter = new RowPainter({ transport, repository: 'acme/app', store: fx.store, writer, version: '9.9.9', now: fx.now, pause: () => {} });
  let result;
  // The command says a painter that stops: "Pages not drawn" (programme.cjs paint).
  try { result = painter.paintTask({ issue: TASK, child: fx.child(), parentDoc: older }); } catch (error) { result = { parent: { outcome: 'FAILED', detail: `the graph row of #30 was not drawn: ${error.code}` } }; }
  fx.fails = () => false;
  const shown = state.shownRevisions(fx.github.issues.get(421).body).parent;
  return `${result.parent.outcome}, ${shown.children.get(TASK) === fx.child().revision ? 'new row' : 'old row'}${['DONE', 'UNCHANGED'].includes(result.parent.outcome) || /the graph row of #30 was not drawn: ./.test(result.parent.detail) ? '' : ', unsaid'}`;
}

const TABLE = {
  'a blocker holds the work (holdsWork, programme-blockers.cjs)': [
    ['a part, and a whole one that is met', () => put([`task #31 holds row 3: x`, 'pr #70: x'], fx => fx.github.addPr(70, { head: 'c'.repeat(40), body: 'x', branch: 'other/70', createdAt: fx.now(), merged: true, state: 'MERGED', mergedAt: fx.now() })), 'refused'],
    ['the rows of a first pull request, and not of a second', () => put(['task #31 holds row 1: x'], fx => { fx.openPr(61, `Refs #${TASK}\n\nRows #${TASK}: 2`); fx.merge(61); fx.raised('ROWS_UNTICKED'); }), 'refused'],
    ['the row, beside a second pull request with no rows line', () => put(['task #31 holds row 1: x'], fx => { fx.openPr(61); fx.merge(61); fx.raised('ROWS_UNTICKED'); }), 'refused'],
    ['a part that is its lane\'s own wait', () => put(['task #31 holds row 1: build slots are full']), 'refused'],
    ['the row, but its read failed', () => { const fx = merged(); blocked(fx, ['pr #70 holds row 1: x']); failing(/pulls\/70$/)(fx); return dispose(fx); }, 'unread'],
    ['every open row, and the agent owes its test', () => again(['task #31 holds rows 1, 2, 3: x'], fx => uat(fx, { state: 'PENDING' })), 'refused'],
    ['two of three open rows', () => again(['task #31 holds rows 1, 2: x']), 'refused'],
    ['every row held by two, one of them far off', () => again(['task #31 holds rows 1, 2: x', 'owner #31 after 2099-01-01 holds row 3: x']), 'refused'],
    ['the owner test with every row ticked and that test done', () => again(['task #31 holds the owner test: x'], fx => { tick(fx, 1, 2, 3); uat(fx, { state: 'PASSED' }); }), 'refused'],
    ['the owner test with every row ticked and the agent\'s owed', () => again(['task #31 holds the owner test: x'], fx => { tick(fx, 1, 2, 3); uat(fx, { state: 'PENDING' }); }), 'refused'],
    ['the owner test, all that is left', () => again(['task #31 holds the owner test: x'], fx => { tick(fx, 1, 2, 3); uat(fx, { state: 'PENDING' }); fx.patch(doc => { doc.private.agent_uat = { state: 'PASSED', at_head: 'a'.repeat(40), evidence: 'evidence/uat/REPORT.md' }; }); }), 'taken'],
    ['the owner test for unticked rows', () => put(['task #31 holds the owner test: x']), 'refused'],
  ],
  'a wait is near (farOff, programme-blockers.cjs)': [
    ['eleven minor releases on', () => put(['toolkit 9.20.0: x']), 'refused'], ['eleven patches on', () => put(['toolkit 9.9.20: x']), 'refused'],
    ['far into the next major', () => put(['toolkit 10.11.0: x']), 'refused'], ['a far patch of the next minor', () => put(['toolkit 9.10.4000: x']), 'refused'],
    ['ten minor releases on', () => put(['toolkit 9.19.0: x']), 'taken'],
    ['a far day that holds the very row', () => put(['owner #31 after 2098-01-01 holds row 1: x']), 'refused'],
    ['a far day whose read failed', () => { const fx = merged(); blocked(fx, ['owner #31 after 2098-01-01: x']); failing(/issues\/31\/comments/)(fx); return dispose(fx); }, 'refused'],
  ],
  'copies of one pull request become one (onePerNumber, programme-own-prs.cjs)': [
    ['merged, then an older open copy', () => kept(pr(60, { state: 'MERGED', body: 'a' }), pr(60, { body: 'a' })), '60 MERGED a'],
    ['open, then merged', () => kept(pr(60, { body: 'a' }), pr(60, { state: 'MERGED', body: 'a' })), '60 MERGED a'],
    ['merged with no body read, then open with one', () => kept(pr(60, { state: 'MERGED' }), pr(60, { body: 'a' })), '60 MERGED a'],
    ['closed, then opened again', () => kept(pr(60, { state: 'CLOSED', body: 'a' }), pr(60, { body: 'b' })), '60 OPEN b'],
    ['two numbers', () => kept(pr(60, { body: 'a' }), pr(61, { body: 'a' }), pr(60, { body: 'a' })), '60 OPEN a, 61 OPEN a'],
  ],
  'an answer is ended (wasClear, programme-drift.cjs)': [
    ['the stale step was written again in the same words, then more went stale', () => left(['same', 'api'], ['verdict', 60]), 'disposed'],
    ['only the other slice was set, twice', () => left(['set', 'web'], ['verdict', 61], ['set', 'web'], ['verdict', 61]), 'disposed'],
    ['set, while the other was stale since before it, and that one is set after a new verdict', () => left(['verdict', 61], ['set', 'api'], ['verdict', 60], ['set', 'web']), 'disposed'],
    ['set and stale again, first seen by a pass that could not read the verdicts', () => left(['set', 'api'], ['verdict', 60], ['unread']), 'new'],
    ['the same verdict seen by that pass, with no step set', () => left(['verdict', 60], ['unread']), 'disposed'],
    ['set, then the other stale and seen by that pass', () => left(['set', 'api'], ['verdict', 61], ['unread']), 'new'],
  ],
  'a comment is passed over with no word (drawsRowsLine, programme-rows.cjs)': [
    ['bold and italic', () => note(`***Rows #${TASK}:*** 1`), 'unreadable'], ['underscores', () => note(`__Rows #${TASK}: none__`), 'unreadable'], ['a plus list', () => note(`+ Rows #${TASK}: none`), 'unreadable'],
    ['a space as a character reference', () => note(`Rows&nbsp;#${TASK}: none`), 'unreadable'], ['an escaped hash', () => note(`Rows \\#${TASK}: none`), 'unreadable'],
    ['a plain line a rule under it draws as a heading, which counts', () => note(`Rows #${TASK}: none\n---`), 'nothing'], ['a quote in a list', () => note(`- > Rows #${TASK}: none`), 'unreadable'],
    ['a marked line behind one for another task', () => note(`**Rows #31:** 1\n\n**Rows #${TASK}:** 1`), 'unreadable'], ['inserted text', () => note(`<ins>Rows #${TASK}: none</ins>`), 'unreadable'],
    ['a row of a table under its head', () => note(`| a | b |\n|---|---|\n| x | Rows #${TASK}: 1 |`), 'unreadable'],
    // The other way round: a person sees no rows line for this task there.
    ['another task alone', () => note('**Rows #31:** 1'), 'nothing'], ['hidden', () => note(`Text <!-- Rows #${TASK}: 1 --> goes on`), 'nothing'], ['prose', () => note(`**Rows** are ticked by hand on #${TASK}: soon`), 'nothing'],
  ],
  'a row is left undrawn (parentFor, rowPlan, programme-row-paint.cjs)': [
    ['the page shows a newer parent record', () => painted(), 'DONE, new row'],
    ['and the record cannot be read again', () => painted(fx => { fx.fails = (method, endpoint) => /state\/acme\/app\/.*421/.test(endpoint); }), 'FAILED, old row'],
    ['and another session holds it', () => painted(fx => { const { doc, sha } = fx.store.read('parent', 421); fx.store.write('parent', 421, { ...doc, fence: { ...doc.fence, epoch: doc.fence.epoch + 1, holder_session: 'controller-2' } }, { sha, previous: doc }); }), 'NOT_DRAWN, old row'],
    ['and the page cannot be edited', () => painted(fx => { fx.fails = method => method === 'PATCH'; }), 'NOT_DONE, old row'],
  ],
};
test('every place has at least four inputs', () => { for (const inputs of Object.values(TABLE)) assert.ok(inputs.length >= 4); });
for (const [place, inputs] of Object.entries(TABLE)) for (const [what, run, right] of inputs) test(`${place}: ${what}`, () => assert.equal(run(), right));
