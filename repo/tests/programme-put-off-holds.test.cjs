'use strict';

// Only a near wait that holds the very work a finding asks for puts that work off (#1808 row 301), and a finding names
// each pull request once, through the real commands and refresh passes. Run against an older source with A2A_SOURCE_ROOT.

const assert = require('node:assert/strict');
const test = require('node:test');
const { HOUR, MINUTE, TASK, fixture: plain } = require('./support/stale-findings-fixture.cjs');

// A page whose rows have numbers a blocker can hold them by.
const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [ ] **1.** One\n- [ ] **2.** Two\n- [ ] **3.** Three\n\nNearest child: none, a new area.\n';
const fixture = () => plain({ page: PAGE });
const said = run => { try { run(); return 'taken'; } catch (error) { assert.equal(error.code, 'FINDING_NEEDS_WORK', error.message); return error.message.replace(/^.*not met yet: (.*?)\. What clears it.*$/s, '$1'); } };
const tick = (fx, ...rows) => { fx.later(MINUTE); const page = fx.github.issues.get(TASK); for (const row of rows) page.body = page.body.replace(`- [ ] **${row}.`, `- [x] **${row}.`); page.updated_at = fx.now(); };
// The task's blockers as the document holds them, read by a pass too unless `pass` is false.
const blocked = (fx, blockers, pass = true) => { fx.later(MINUTE); fx.patch(doc => { doc.blockers = blockers; }); if (pass) { fx.later(MINUTE); fx.pass(); } };
const raise = (code, set) => { const fx = fixture(); set(fx); fx.id = fx.raised(code).id; return fx; };
// Unticked rows of a merged pull request, a stale board row, and a stale next step whose first ack ran out.
const unticked = (rows = '1') => raise('ROWS_UNTICKED', fx => { fx.openPr(60, `Refs #${TASK}${rows ? `\n\nRows #${TASK}: ${rows}` : ''}`); fx.merge(60); });
const board = () => raise('BOARD_ROW_STALE', fx => { fx.gate('g1-own', 'G1'); fx.openPr(60); fx.pass(); fx.patch(doc => { doc.uat = { ...doc.uat, state: 'PENDING', at_head: 'a'.repeat(40) }; doc.private.agent_uat = { state: 'STARTED', at_head: 'a'.repeat(40), evidence: 'evidence/uat/REPORT.md' }; }); fx.later(25 * HOUR); });
const step = () => { const fx = raise('NEXT_ACTION_STALE', it => { it.openPr(60); it.step('Controller: wait'); it.verdict(60, 'FAIL'); }); fx.ok(`ack --finding ${fx.id}`, '--next', 'later'); fx.later(25 * HOUR); fx.raised('NEXT_ACTION_STALE'); return fx; };
const dispose = fx => said(() => fx.ok(`dispose --finding ${fx.id}`, '--reason', 'later'));
const ack = fx => said(() => fx.ok(`ack --finding ${fx.id}`, '--next', 'later'));
const DONE = '#31 lands first';

test('row 301, red-first: a dispose of unticked rows is taken only for a blocker that holds the rows it names', () => {
  for (const [rows, blockers, right] of [
    ['1', [`task #31 holds row 3: ${DONE}`], 'its blocker "task #31" holds only row 3, and this finding asks for row 1'],
    ['1', [`task #31 holds the owner test: ${DONE}`], 'its blocker "task #31" holds only the owner test, and this finding asks for row 1'],
    ['1, 2', [`task #31 holds row 1: ${DONE}`], 'its blocker "task #31" holds only row 1, and this finding asks for rows 1, 2'],
    [null, [`task #31 holds row 1: ${DONE}`], 'its blocker "task #31" holds only row 1, and this finding asks for more than that'],
    // What does hold it.
    ['1', [`task #31 holds row 1: ${DONE}`], 'taken'],
    ['1, 2', [`task #31 holds row 1: ${DONE}`, `owner #31 after 2026-12-20 holds row 2: ${DONE}`], 'taken'],
    ['1', [`task #31 holds row 3: ${DONE}`, `task #31: ${DONE}`], 'taken'],
    [null, [`task #31 holds rows 1, 2, 3: ${DONE}`], 'taken'],
  ]) { const fx = unticked(rows); blocked(fx, blockers); assert.equal(dispose(fx), right, `${rows}: ${blockers.join(' + ')}`); }
});

test('row 301, red-first: a part held with the rest of the task free does not put the next step off, and all that is left does', () => {
  const settle = (fx, change) => { fx.patch(change); return fx; };
  for (const [what, set, blockers, right] of [
    ['one of three rows', () => {}, [`task #31 holds row 3: ${DONE}`], 'its blocker "task #31" holds only row 3, and this finding asks for more than that'],
    ['every row', () => {}, [`task #31 holds rows 1, 2, 3: ${DONE}`], 'taken'],
    ['the last open row', fx => tick(fx, 1, 2), [`task #31 holds row 3: ${DONE}`], 'taken'],
    ['every row but the agent owes its test', fx => settle(fx, doc => { doc.uat = { ...doc.uat, state: 'PENDING', at_head: 'a'.repeat(40) }; }), [`task #31 holds rows 1, 2, 3: ${DONE}`], 'its blocker "task #31" holds only rows 1, 2, 3, and this finding asks for more than that'],
    ['the owner test with rows open', () => {}, [`task #31 holds the owner test: ${DONE}`], 'its blocker "task #31" holds only the owner test, and this finding asks for more than that'],
    ['two parts of which one is met', fx => fx.github.addPr(70, { head: 'c'.repeat(40), body: 'x', branch: 'other/70', createdAt: fx.now(), merged: true, state: 'MERGED', mergedAt: fx.now() }), [`pr #70 holds rows 1, 2: ${DONE}`, `task #31 holds row 3: ${DONE}`], 'its blocker "pr #70" is met and its blocker "task #31" holds only row 3, and this finding asks for more than that'],
  ]) { const fx = step(); set(fx); blocked(fx, blockers); assert.equal(ack(fx), right, what); }
  const fresh = step(); blocked(fresh, [`task #31 holds rows 1, 2, 3: ${DONE}`], false);
  assert.match(ack(fresh), /which rows are open is not known here until the next refresh/, 'no pass has read the rows yet');
  const unnumbered = plain(); unnumbered.openPr(60, `Refs #${TASK}`); unnumbered.merge(60); unnumbered.id = unnumbered.raised('ROWS_UNTICKED').id;
  blocked(unnumbered, [`task #31 holds rows 1, 2, 3: ${DONE}`]);
  assert.match(dispose(unnumbered), /an open row has no number a blocker can name/);
});

test('row 301, red-first: a wait for a far-off day or release puts nothing off, and a near one does', () => {
  for (const [finding, answer] of [[board, dispose], [step, ack]]) for (const [wait, right] of [
    ['owner #31 after 2099-01-01', 'its blocker "owner #31 after 2099-01-01" waits for a day more than 24 hours away'],
    ['toolkit 9998.0.0', 'its blocker "toolkit 9998.0.0" waits for a release far past the installed 9.9.9'],
    ['toolkit 9.99.0', 'its blocker "toolkit 9.99.0" waits for a release far past the installed 9.9.9'],
    ['toolkit 11.0.0', 'its blocker "toolkit 11.0.0" waits for a release far past the installed 9.9.9'],
    ['toolkit 9.10.0', 'taken'], ['toolkit 10.0.0', 'taken'],
    ['today', 'taken'], ['tomorrow', 'taken'], ['in two days', 'its blocker "owner #31 after DAY" waits for a day more than 24 hours away'],
  ]) {
    const fx = finding(), ahead = ['today', 'tomorrow', 'in two days'].indexOf(wait);
    const day = new Date(fx.github.clock + ahead * 24 * HOUR).toISOString().slice(0, 10);
    blocked(fx, [`${ahead < 0 ? wait : `owner #31 after ${day}`}: ${DONE}`]);
    assert.equal(answer(fx), right.replace('DAY', day), wait);
  }
});

test('row 301, red-first: a blocker that could not be read is said as unread only where reading it could change the answer', () => {
  for (const [blocker, unread] of [['pr #70: first', true], ['pr #70 holds row 1: first', true], ['pr #70 holds row 3: first', false]]) {
    const fx = unticked(); blocked(fx, [blocker]);
    fx.fails = (method, endpoint) => /pulls\/70$/.test(endpoint);
    assert.match(dispose(fx), unread ? /could not be read.*run the command again/ : /holds only row 3, and this finding asks for row 1/, blocker);
  }
});

test('row 301, red-first: a pull request found by several links is named once, and none is left out for its copies', () => {
  const fx = fixture(), numbers = [60, 61, 62];
  for (const number of numbers) fx.openPr(number, `Refs #${TASK}`);
  for (const number of numbers) fx.merge(number);
  fx.github.issuePrLinks.set(TASK, { closing: numbers, timeline: [...numbers, ...numbers] });
  const { list, more } = fx.raised('ROWS_UNTICKED').diagnostics;
  assert.deepEqual([list.map(entry => `${entry.pr} ${entry.why}`), more], [numbers.map(number => `${number} unlined`), undefined]);
});

test('row 301, red-first: one pull request may still be named for two reasons', () => {
  const fx = fixture(); fx.openPr(60, `Refs #${TASK}\n\nRows #${TASK}: 1, 2`);
  const page = fx.github.issues.get(TASK); page.body = page.body.replace('**3.** Three', '**2.** Three');
  fx.merge(60); fx.github.issuePrLinks.set(TASK, { closing: [60], timeline: [60, 60] });
  assert.deepEqual(fx.raised('ROWS_UNTICKED').diagnostics.list.map(entry => `${entry.pr} ${entry.why}`), ['60 unticked', '60 shared']);
});
