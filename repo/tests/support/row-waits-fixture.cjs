'use strict';

// A programme with a task whose open rows wait, for programme-row-waits.test.cjs and its break table: what the board and
// the queue say of it (#1808 row 447).

const { MINUTE, TASK, row, world } = require('./row-checks-fixture.cjs');
const { sha } = require('./stale-findings-fixture.cjs');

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

// Task #30 with `rows` left and pull request 70, which names #30, #31 and #32 and was built by #31: { fx, at: what #31's gates do next }.
const THIRD = 32, INTO = '--queue-skip INT-TEST-1';
function shared({ rows = [row(2)], claims = '2' } = {}) {
  const fx = merged({ rows, tasks: [TASK, OTHER, THIRD] });
  fx.ok(`number --set ${THIRD}=3`, '--reason', 'the order');
  const gate = (role, id, more = '') => { fx.ok(`assign --issue ${OTHER} --role ${role} --assignment ${id} ${INTO}${more}`, ...(more ? ['--reason', 'next'] : [])); fx.ok(`gate-session --issue ${OTHER} --assignment ${id} --host codex-app --host-session chat-${id}`); };
  const returned = id => fx.ok(`return --issue ${OTHER} --record ret-${id} --assignment ${id} --at-head ${sha(70)}`);
  const reviewed = (word, verdict) => { fx.verdict(70, word); returned('g2-p'); fx.ok(`return --issue ${OTHER} --consume ret-g2-p --verdict ${verdict}`); fx.look(); };
  gate('G1', 'g1-p');
  fx.openPr(70, [OTHER, TASK, THIRD].map(issue => `Refs #${issue}`).join('\n') + `\n\nRows #${OTHER}: 1\nRows #${TASK}: ${claims}\nRows #${THIRD}: 1`);
  returned('g1-p');
  fx.look();
  return { fx, at: {
    'before its review': () => {},
    'in review': () => { gate('G2', 'g2-p', ' --supersede'); fx.look(); },
    'failed and back with its builder': () => { reviewed('FAIL', 'REOPEN'); gate('G1', 'g1-p2', ' --supersede --for-pr 70'); fx.look(); },
    'passed and waiting to merge': () => reviewed('PASS', 'ACCEPT') } };
}

module.exports = { DONE, OTHER, THIRD, merged, picks, queue, record, shared, shown, waitOn };
