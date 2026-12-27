'use strict';

// The break list of the open rows with no check on record (#1808 row 299): every place that leaves a row out, takes two rows as
// one or says none, and since row 361 every place that leaves a row out until a date or a wait to its rows alone, each with inputs that meet its condition as coded and must still be listed, refused or said. `expected`
// was written before the run. A2A_SOURCE_ROOT runs an older source.

const assert = require('node:assert/strict');
const test = require('node:test');
const { CODE, DAY, HOUR, MINUTE, TASK, THREE, controller, load, page, row, world } = require('./support/row-checks-fixture.cjs');

const said = run => { try { return run(); } catch (error) { return error.code || `${error.name}: ${error.message}`; } };
const BUILD = 'Refs #30\n\nRows #30: ';
// What a pass lists after `act`, on a task whose three rows are listed.
const after = (act, { rows, ms } = {}) => { const fx = world(rows ? { rows } : {}); act(fx); return fx.look(ms); };
const confirmed = (act, options = {}) => after(fx => { fx.look(); fx.confirm('1-3', options.waits || 'build'); act(fx); }, options);
const takeover = act => { const fx = world(); fx.look(); act(fx); return load('programme-row-checks.cjs').takeoverLines(fx.parent(), fx.binding, 'x').map(line => line.replace(/ \(x .*$/, '')).join(' / '); };
const dated = act => { const fx = world(); fx.look(); fx.confirm('1-3', 'date', 'the shop opens', TASK, '2026-12-24'); return act(fx); };
const stored = (fx, change) => fx.store.mutate('parent', 421, { writer: controller, change: doc => { doc.private.row_checks[TASK] = doc.private.row_checks[TASK].map(change); return doc; } });
const ON_THEM = row(1, 'Owner test: the page on the phone.');
// What is named of a task's wait once `act` changed something, and with `again` a day after that with the other findings of a wait disposed of.
const again = fx => { fx.look(DAY + HOUR); for (const code of ['TASK_IDLE', 'BLOCKED_RECHECK']) if (fx.open(code)) fx.ok(`dispose --finding ${fx.open(code).id}`, '--reason', 'x'); };
const waits = (rows, act = () => {}, then = () => {}) => { const fx = world({ rows }); fx.look(); fx.leave(); act(fx); then(fx); return fx.names(); };
const setRows = fx => fx.patch(doc => { doc.private = { ...doc.private, rows: { record: '1', set_at: fx.now(), taken: null, plan: null, items: [{ id: 1, slice: 'S1', text: 'One' }, { id: 2, slice: 'S2', text: 'Two' }] } }; });
const BREAKS = {
  'a row an open pull request names is left out': [
    ['it names the rows of another task', () => after(fx => fx.openPr(60, 'Refs #30, #31\n\nRows #31: 1-3')), '|1-3'],
    ['two name it and one closes unmerged', () => after(fx => { fx.openPr(60, `${BUILD}1`); fx.openPr(61, `${BUILD}2`); Object.assign(fx.github.prs.get(60), { state: 'CLOSED', closedAt: fx.now(), updated_at: fx.now() }); }), '|1,3'],
    ['it builds one and takes another back', () => after(fx => fx.openPr(60, `${BUILD}1, 2 (undo)`)), '|2-3'],
    ['its rows line stands in a code block', () => after(fx => fx.openPr(60, 'Refs #30\n\n```\nRows #30: 1-3\n```')), '|1-3'],
    ['it merged with the row still open', () => after(fx => { fx.openPr(60, `${BUILD}1`); fx.look(); fx.merge(60); }), '|1-3'],
  ],
  'a row a gate at work names is left out': [
    ['its step says which rows it does not build', () => after(fx => { fx.gate('g1-a', 'G1'); fx.step('Builder: build it. Rows: 1 and 3 are for later.'); }), '|1-3'],
    ['its step names the rows of another task', () => after(fx => { fx.gate('g1-a', 'G1'); fx.step('Builder: build it. Rows #31: 1, 2.'); }), '|1-3'],
    ['its step takes one back', () => after(fx => { fx.gate('g1-a', 'G1'); fx.step('Builder: build it. Rows: 1, 2 (undo).'); }), '|2-3'],
    ['no gate is at work and the step names rows', () => after(fx => fx.step('Builder: build it. Rows: 1-3.')), '|1-3'],
  ],
  'a row confirmed as waiting to be built is left out': [
    ['it is ticked and a new row has its words', () => confirmed(fx => fx.body(row(1, 'Thing 1', 'x'), row(2), row(3), row(4, 'Thing 1')), { ms: 0 }) ?? after(fx => { fx.look(); fx.confirm('1-3', 'build'); fx.body(row(1, 'Thing 1', 'x'), row(2), row(3), row(4, 'Thing 1')); fx.look(); }, { ms: 8 * DAY }), '|4'],
    ['two rows swap their words', () => confirmed(fx => { fx.body(row(1, 'Thing 2'), row(2, 'Thing 1'), row(3)); fx.look(); }, { ms: 8 * DAY }), '|1-2'],
    ['one word changes', () => confirmed(fx => { fx.body(row(1), row(2), row(3, 'Thing 3 now')); fx.look(); }, { ms: 8 * DAY }), '|3'],
    ['a second row is added behind it', () => confirmed(fx => { fx.body(row(1), row(2), row(3), '- [ ] By hand'); fx.look(); }, { ms: 8 * DAY }), '|'],
    ['it was ticked and is opened again', () => confirmed(fx => { fx.ok(`row-write --issue ${TASK} --tick 2`); fx.look(); fx.ok(`row-write --issue ${TASK} --untick 2`); fx.look(); }, { ms: 8 * DAY }), '|2'],
  ],
  'a row checked in the last day is left out': [
    ['the check is dated days ahead', () => { const { TaskChecks } = load('programme-row-checks.cjs'); const checks = at => new TaskChecks({ rows: [{ id: 1, text: 'a' }], stored: [{ at, waits: 'date', rows: [[1, 'ca978112ca1b']] }], now: '2026-12-20T00:00:00Z' }).facts(); return JSON.stringify([checks('2026-12-23T00:00:00Z'), checks('2026-12-19T01:00:00Z')]); }, '[{"first":[[1,1]]},{}]'],
    ['the check has no date that reads', () => after(fx => { fx.look(); fx.confirm('1-3', 'reply'); fx.store.mutate('parent', 421, { writer: controller, change: doc => { doc.private.row_checks[TASK][0].at = 'yesterday'; return doc; } }); }), '|1-3'],
    ['only one of them was', () => after(fx => { fx.look(); fx.confirm('1', 'reply'); fx.look(13 * HOUR); fx.confirm('2', 'reply'); }, { ms: 13 * HOUR }), '1|3'],
    ['it is reworded over and over', () => after(fx => { fx.look(); for (const text of ['a', 'b', 'c']) { fx.body(row(1), row(2), row(3, text)); fx.look(2 * DAY); } }, { ms: 8 * DAY }), '|1-3'],
  ],
  'a row confirmed with a date is left out until it (row 361)': [
    ['plain: the day has come', () => dated(fx => fx.look(Date.parse('2026-12-24T00:00:00Z') - Date.parse(fx.now()))), '1-3|'],
    ['a second row beside it has none', () => dated(fx => { fx.body(row(1), row(2), row(3), row(4)); fx.look(); return fx.look(DAY); }), '|4'],
    ['it is reworded to wait for another thing', () => dated(fx => { fx.body(row(1), row(2), row(3, 'The vendor confirms the price by email.')); fx.look(); return fx.look(DAY); }), '3|'],
    ['its note names no day of the calendar', () => dated(fx => { stored(fx, group => ({ ...group, note: 'until 2027-02-31: x' })); return fx.look(DAY); }), '1-3|'],
    ['its note names a day further on', () => dated(fx => { stored(fx, group => ({ ...group, note: 'ask again, not until 2027-02-01: x' })); return fx.look(DAY); }), '1-3|'],
    ['it was given another answer since', () => dated(fx => { fx.confirm('1', 'reply', 'until 2027-02-01: x'); return fx.look(DAY); }), '1|'],
    ['the check is dated years ahead', () => dated(fx => { stored(fx, group => ({ ...group, at: '2031-01-01T00:00:00.000Z' })); return fx.look(); }), '1-3|'],
    ['its page could not be read that day', () => dated(fx => { const issue = fx.github.issues.get(TASK); issue.body = issue.body.replace('F.\n', 'F.\rG.\n'); fx.look(5 * DAY); return fx.said(); }), /its page could not be read for certain/],
  ],
  'a wait is left to its rows (row 361)': [
    ['plain: nothing of it is in a row', () => waits([row(1, 'The page of the shop')]), 'WAIT_AGED ROWS_UNCHECKED'],
    ['a second thing to build beside the wait', () => waits([ON_THEM, row(2, 'The page of the shop')]), 'WAIT_AGED ROWS_UNCHECKED'],
    ['a second row with no number, to build', () => waits([ON_THEM, '- [ ] The page of the shop']), 'WAIT_AGED ROWS_UNCHECKED'],
    ['a row nobody was told of yet', () => waits([ON_THEM], fx => fx.body(ON_THEM, row(2, 'The vendor confirms the price by email.'))), 'WAIT_AGED ROWS_UNCHECKED'],
    ['a row an open pull request builds', () => { const { TaskChecks } = load('programme-row-checks.cjs'); const checks = new TaskChecks({ rows: [{ id: 1, text: 'Owner test: the page.' }, { id: 2, text: 'Owner test: the phone.' }], stored: undefined, created: '2026-11-01T00:00:00Z', now: '2026-12-20T00:00:00Z' }); return [new Set([2]), new Set()].map(covered => checks.sayTheWait(covered)).join(); }, 'false,true'],
    ['a blocker on one of its rows', () => waits([ON_THEM], fx => fx.patch(doc => { doc.blockers = ['task #31 closes, holds row 1']; }), again), 'WAIT_AGED ROWS_UNCHECKED'],
    ['a gate that was stopped', () => waits([ON_THEM], fx => { fx.patch(doc => { doc.lifecycle = 'ACTIVE'; }); fx.gate('g1-a', 'G1'); fx.ok(`interrupt --issue ${TASK}`, '--reason', 'stopped'); }, again), 'WAIT_AGED ROWS_UNCHECKED'],
    ['its page could not be read', () => waits([ON_THEM], fx => { const issue = fx.github.issues.get(TASK); issue.body = issue.body.replace('F.\n', 'F.\rG.\n'); }), 'WAIT_AGED ROWS_UNCHECKED'],
    ['the open pull requests could not all be read', () => { const { RowCheckPass } = load('programme-row-checks.cjs'); return RowCheckPass.judge({ parent: { parent_issue: 421, outcomes: [{ issue: TASK }], attention: [] }, docs: new Map(), now: '2026-12-20T00:00:00Z', binding: { min_toolkit: '9.9.9', repository: 'acme/app' }, account: { known: true }, pageRows: load('programme-rows.cjs'), observed: { issues: new Map([[TASK, { state: 'open', body: page(ON_THEM), created_at: '2026-11-01T00:00:00Z' }]]), prGraph: { openListed: [], openComplete: false, openReferences: new Map() } } }).namesWait(TASK, {}); }, false],
  ],
  'a task is not looked at': [
    ['it was closed and is open again', () => after(fx => { fx.look(); Object.assign(fx.github.issues.get(TASK), { state: 'closed', state_reason: 'not_planned' }); fx.look(); fx.github.issues.get(TASK).state = 'open'; }), '|1-3'],
    ['its document says it is done and its page is open', () => after(fx => fx.patch(doc => { doc.lifecycle = 'DONE'; doc.completed_at = fx.now(); })), '|1-3'],
    ['its rows are set and one was added by hand', () => { const fx = world(); setRows(fx); fx.pass(); const issue = fx.github.issues.get(TASK); issue.body = issue.body.replace(/^- \[ \] .*(?:\n- \[ \] .*)*$/m, '- [ ] By hand'); fx.look(); fx.look(8 * DAY); return fx.said(); }, /: 1-2; 1 with no number of its own$/],
    ['its rows are set and its page cannot be read', () => { const fx = world(); setRows(fx); fx.pass(); const issue = fx.github.issues.get(TASK); issue.body = issue.body.replace('F.\n', 'F.\rG.\n'); fx.look(); return fx.said(); }, /1-2; its page could not be read/],
  ],
  'a confirm ends the finding': [
    ['a second row with no number is still due', () => { const fx = world({ rows: ['- [ ] **1.** One', '  - [ ] First inside', '  - [ ] Second inside'] }); fx.look(); fx.confirm('1', 'build'); fx.ok(`row-write --issue ${TASK} --waits build`, '--confirm', 'first inside', '--reason', 'x'); fx.ok(`row-write --issue ${TASK} --waits build`, '--confirm', 'first inside', '--reason', 'again'); return fx.said(); }, '1 open row with no check on record in the last day: 1 with no number of its own'],
    ['the page read failed', () => { const fx = world(); fx.look(); fx.github.intercept(call => (call.method === 'GET' && /\/issues\/30$/.test(call.path) ? { status: 502, json: {} } : undefined)); const got = said(() => fx.confirm('1-3', 'build')); fx.github.intercept(() => undefined); return `${got} ${Boolean(fx.open(CODE))}`; }, 'ROW_REFUSED true'],
    ['the other task', () => { const fx = world(); fx.look(); fx.confirm('1-3', 'build'); return Boolean(fx.open(CODE, 31)); }, true],
    ['the page changed since the pass', () => { const fx = world(); fx.look(); fx.body(row(1), row(2), row(3), row(4)); fx.confirm('1-3', 'build'); return fx.look(8 * DAY); }, '|4'],
  ],
  'rows are picked': [
    ['a range the wrong way round', () => { const fx = world(); fx.look(); return fx.confirm('3-1', 'build'); }, 'ROW_REFUSED'],
    ['a range with no end', () => { const fx = world(); fx.look(); return fx.ok(`row-write --issue ${TASK} --waits build`, '--confirm', '2-', '--reason', 'x'); }, 'ROW_REFUSED'],
    ['one of the list is not open', () => { const fx = world({ rows: [row(1), row(2, 'Done', 'x')] }); fx.look(); return fx.confirm('1,2', 'build'); }, 'ROW_REFUSED'],
    ['words that are one row and part of another', () => { const fx = world({ rows: [row(1, 'Save'), row(2, 'Save twice')] }); fx.look(); return fx.ok(`row-write --issue ${TASK} --waits build`, '--confirm', 'save', '--reason', 'x').confirmed.map(entry => entry.row).join(); }, '1'],
    ['the page read failed', () => { const fx = world(); fx.look(); fx.github.intercept(call => (call.method === 'GET' && /\/issues\/30$/.test(call.path) ? { status: 502, json: {} } : undefined)); return fx.confirm('1', 'build'); }, 'ROW_REFUSED'],
  ],
  'a takeover says none, or a count': [
    ['a finding put off by an ack', () => takeover(fx => fx.ok(`ack --finding ${fx.open(CODE).id}`, '--next', 'later')), /on 2 tasks; .* - #30: 3 open rows/],
    ['one task answered, another not', () => takeover(fx => fx.confirm('1-3', 'build', 'x', 31)), /on 1 task; .* - #30: 3 open rows .*Rows confirmed as waiting to be built, not listed: 3 \(#31: 3\)/],
    ['the page was unread at the last pass', () => takeover(fx => { fx.confirm('1-3', 'build'); fx.github.issues.get(TASK).body = THREE.replace('F.\n', 'F.\rG.\n'); fx.later(MINUTE); fx.pass(); }), /- #30: its page could not be read/],
    ['stored checks that do not read', () => takeover(fx => { fx.confirm('1-3', 'build'); fx.store.mutate('parent', 421, { writer: controller, change: doc => { doc.private.row_checks[TASK] = 'x'; return doc; } }); }), /checks on record of #30 do not read/],
  ],
  'a row is as old as something else': [
    ['every row was ticked and confirmed before', () => { const fx = world({ rows: [row(1)] }); fx.look(); fx.confirm('1', 'person'); fx.body(row(1, 'Thing 1', 'x')); fx.look(30 * DAY); fx.body(row(1, 'Thing 1', 'x'), row(2)); return [fx.look(), fx.look(7 * DAY)].join(' then '); }, ' then |2'],
    ['the page could not be read in between', () => { const fx = world({ rows: [row(1, 'Thing 1', 'x')] }); fx.look(); fx.later(30 * DAY); const issue = fx.github.issues.get(TASK), whole = issue.body; issue.body = whole.replace('F.\n', 'F.\rG.\n'); fx.look(); fx.body(row(1, 'Thing 1', 'x'), row(2)); return [fx.look(), fx.look(7 * DAY)].join(' then '); }, ' then |2'],
    ['a second row is added with the first one still open', () => { const fx = world({ rows: [row(1)] }); fx.look(); fx.later(30 * DAY); fx.body(row(1), row(2)); return [fx.look(), fx.look(7 * DAY)].join(' then '); }, '|1 then |1-2'],
    ['the task was closed with every row ticked, and opened again with a new one', () => { const fx = world({ rows: [row(1, 'Thing 1', 'x')] }); fx.look(); const issue = fx.github.issues.get(TASK); Object.assign(issue, { state: 'closed', state_reason: 'not_planned' }); fx.look(30 * DAY); issue.state = 'open'; fx.body(row(1, 'Thing 1', 'x'), row(2)); return [fx.look(), fx.look(7 * DAY)].join(' then '); }, ' then |2'],
  ],
  'a takeover says none of a task nothing looked at': [
    ['a task came into the programme since the last refresh', () => { const { takeoverLines } = load('programme-row-checks.cjs'); const fx = world({ rows: [row(1, 'Thing 1', 'x')] }); fx.look(); const parent = fx.parent(); return takeoverLines({ ...parent, outcomes: [...parent.outcomes, { issue: 99 }] }, fx.binding, 'x').at(-1); }, 'Not looked at yet: 1 task (#99); the next complete refresh does'],
    ['more tasks than a line names', () => { const { takeoverLines } = load('programme-row-checks.cjs'); const outcomes = Array.from({ length: 12 }, (_, at) => ({ issue: at + 1 })); return takeoverLines({ outcomes, attention: [], private: { row_checks: { 1: [] } } }, { min_toolkit: '9.9.9' }, 'x').at(-1); }, 'Not looked at yet: 11 tasks (#2, #3, #4, #5, #6, #7, #8, #9, #10, #11 and 1 more); the next complete refresh does'],
    ['its page could not be read at the only refresh', () => takeover(fx => { const issue = fx.github.issues.get(TASK); issue.body = issue.body.replace('F.\n', 'F.\rG.\n'); fx.look(); }), /- #30: .*its page could not be read for certain/],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, run, expected] of inputs) test(`BREAKS ${place}: ${what}`, () => {
  const got = said(run);
  if (expected instanceof RegExp) assert.match(String(got), expected); else assert.equal(got, expected);
});
