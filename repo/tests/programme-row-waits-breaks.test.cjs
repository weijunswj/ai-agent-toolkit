'use strict';

// Row 447's break list: every place where a wait on record takes something out of a programme's work, with inputs that
// meet that place's condition as it is written and must still be built, asked or shown. Each runs the real commands and
// passes over a store and a GitHub of its own: [input, what the code before this change said (`same` as now), run, answer].

const assert = require('node:assert/strict');
const test = require('node:test');
const { DAY, MINUTE, TASK, controller, row } = require('./support/row-checks-fixture.cjs');
const { DONE, OTHER, merged, picks, record, shown, waitOn } = require('./support/row-waits-fixture.cjs');

const LEFT = n => `NEXT UP: Merged; ${n} of 3 rows left to build`;
const stored = (fx, change) => fx.store.mutate('parent', 421, { writer: controller, change: doc => { change(doc.private.row_checks); return doc; } });
const unread = body => body.replace('F.\n', 'F.\rG.\n');
const after = (change, options) => { const fx = waitOn(merged(options)); change(fx); fx.look(); return shown(fx); };
const words = (fx, text, waits) => fx.ok(`row-write --issue ${TASK} --waits ${waits}`, '--confirm', text, '--reason', 'x');

const BREAKS = {
  'a row with a wait is not left to build': [
    ['plain: it was answered again, as work to build', 'counts every waiting row as left to build', () => after(fx => fx.confirm('2', 'build')), LEFT(1)],
    ['a second row has the same number', 'counts every waiting row as left to build', () => { const fx = merged({ rows: [row(2, 'Ask them'), row(2, 'The page of the shop')] }); words(fx, 'ask them', 'person'); fx.look(); return shown(fx); }, LEFT(1)],
    ['a box of its own is open inside it', 'counts every waiting row as left to build', () => after(fx => fx.body(DONE, row(2), '  - [ ] The page of the shop', row(3))), /^NEXT UP: Merged; 1 of 4 rows left to build/],
    ['its answer does not read', 'same', () => after(fx => stored(fx, checks => { checks[TASK] = 'x'; })), LEFT(2)],
    ['its answer is dated ahead, by a clock that was wrong', 'same', () => after(fx => stored(fx, checks => { for (const group of checks[TASK]) group.at = '2027-01-01T00:00:00.000Z'; })), LEFT(2)],
    ['it waits on a date, and no day reads in its answer', 'counts every waiting row as left to build', () => after(fx => stored(fx, checks => { for (const group of checks[TASK]) if (group.waits === 'date') group.note = 'soon'; })), LEFT(1)],
  ],
  'a task whose rows all wait is BLOCKED and no pick': [
    ['a second task beside it', 'counts every waiting row as left to build', () => { const fx = waitOn(merged()); return picks(fx).next; }, OTHER],
    ['a pull request of one of its slices is open', 'same', () => after(fx => { fx.openPr(61, `Refs #${TASK}`, { isDraft: true }); }), /^(?!BLOCKED).*PR #61/],
    ['its gate returned and nobody took it in', 'same', () => after(fx => { fx.gate('g1-b', 'G1'); fx.openPr(61); fx.look(); fx.returned('g1-b', 61); }), /G1 returned|PR #61/],
    ['the owner owes its test', 'same', () => after(fx => fx.patch(doc => { doc.uat = { state: 'PENDING', at_head: doc.pr.head }; doc.private.agent_uat = { state: 'PASSED', at_head: doc.pr.head, evidence: 'evidence/uat/REPORT.md' }; })), /Owner: UAT on PR #60 owed/],
    ['its chat went quiet', 'same', () => after(fx => { fx.gate('g1-b', 'G1'); fx.later(4 * 60 * MINUTE); }), /quiet since/],
    ['a prerequisite of it is not met either', 'same', () => after(fx => fx.patch(doc => { doc.blockers = [`task #${OTHER}: its schema lands first`]; })), `BLOCKED: Blocked: task #${OTHER}: its schema lands first`],
  ],
  'a wait stands until it ends': [
    ['the day came and no refresh ran since', 'same', () => { const fx = waitOn(merged(), '2026-12-22'); fx.later(3 * DAY); return picks(fx).next; }, TASK],
    ['a second record, after the row was answered again', 'counts every waiting row as left to build', () => { const fx = waitOn(merged()); record(fx); fx.look(); fx.confirm('2', 'person'); fx.look(); const again = shown(fx); record(fx); fx.look(); return [again.split(':')[0], shown(fx)].join(' then '); }, `BLOCKED then ${LEFT(1)}`],
    ['the other row\'s wait ended as well', 'same', () => after(fx => { record(fx); fx.body(DONE, row(2), row(3, 'The page of the shop')); }), LEFT(2)],
    ['its page could not be read, so it may hold other rows', 'same', () => { const fx = waitOn(merged()); const issue = fx.github.issues.get(TASK); issue.body = unread(issue.body); fx.look(); return `${shown(fx)} | ${fx.said()}`; }, /^NEXT UP: .* \| .*its page could not be read/],
  ],
  'a pass draws the checks it found': [
    ['a row is answered while the pass runs', 'counts every waiting row as left to build', () => {
      const fx = waitOn(merged());
      fx.body(DONE, row(2), row(3, 'The page of the shop'));
      let done = false;
      fx.github.intercept(call => { if (!done && call.method === 'PUT' && /parent-421/.test(call.path)) { done = true; fx.confirm('3', 'live'); } return undefined; });
      fx.later(MINUTE); fx.pass(); fx.github.intercept(() => undefined);
      fx.look();
      return shown(fx);
    }, 'BLOCKED: Blocked: row 2 waits on a person; row 3 waits on a live step'],
    ['a second pass with nothing new writes nothing more', 'same', () => { const fx = waitOn(merged()); fx.body(DONE, row(2), row(3), row(4)); fx.look(); const at = fx.parent().revision; fx.look(); return fx.parent().revision - at; }, 0],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, before, run, expected] of inputs) test(`BREAKS (#1808 row 447) ${place}: ${what} (before: ${before})`, () => {
  const got = run();
  if (expected instanceof RegExp) assert.match(String(got), expected); else assert.equal(got, expected);
});
