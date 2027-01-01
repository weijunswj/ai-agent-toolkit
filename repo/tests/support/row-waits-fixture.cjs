'use strict';

// A programme with a task whose open rows wait, for programme-row-waits.test.cjs and its break table: what the board and
// the queue say of it (#1808 row 447).

const { MINUTE, TASK, row, world } = require('./row-checks-fixture.cjs');

const OTHER = 31;
const DONE = row(1, 'Thing 1', 'x');
// [status, waiting on] of a task's row on the programme page.
const shown = (fx, issue = TASK) => {
  const cells = fx.github.issues.get(421).body.split('\n').find(line => line.includes(`|#${issue}|`)).split('|').slice(3, 5);
  return [cells[0], cells[1].replace(/^Progress: \d+\/\d+, /, '')].join(': ');
};
// The queue: what a free lane takes next, and whether it may take the task beside that.
const queue = fx => JSON.parse(fx.prints('show --queue', '--json'));
const picks = fx => { const { queue: { next, rows } } = queue(fx); return { next: next?.issue ?? next, waits: rows.find(entry => entry.issue === TASK).waits, more: rows.find(entry => entry.issue === TASK).more }; };
// Task #30 first in the queue with row 1 built and merged, and `rows` left.
function merged({ rows = [row(2), row(3)], ...options } = {}) {
  const fx = world(options);
  fx.ok(`number --set ${TASK}=1,${OTHER}=2`, '--reason', 'the order');
  fx.openPr(60, `Refs #${TASK}\n\nRows #${TASK}: 1`);
  fx.look();
  fx.merge(60);
  fx.body(DONE, ...rows);
  fx.look();
  return fx;
}
const record = fx => { fx.later(MINUTE); fx.github.addComment(TASK, { body: 'Owner decision: the price stays\n---\nINT-TK421-78 (OWNER-DECISION, SCOPE)\n\nThe price stays.', createdAt: fx.now() }); };
const waitOn = (fx, day = '2027-01-15') => { fx.confirm('2', 'person', 'Sam Example signs it'); fx.confirm('3', 'date', 'the shop opens', TASK, day); fx.look(); return fx; };

module.exports = { DONE, OTHER, merged, picks, queue, record, shown, waitOn };
