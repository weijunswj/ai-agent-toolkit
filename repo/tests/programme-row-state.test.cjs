'use strict';

// A DONE WHEN row's state is a function of GitHub facts only (the #1540 plan 5.2 and its closure
// matrix R6 to R30): its claiming PRs, their newest trusted G2 verdict, reverts and record comments.
// One table row per matrix row, over the pure function; the sweep feeds it in the next slice.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const rows = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-rows.cjs'));
const { revertsOf } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/issue-closure.cjs'));
const carry = require(path.join(ROOT, 'repo/scripts/toolkit-review-carry.cjs'));

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const ROUTE = 'Route: host-verified opus-5.5/high pin=owner-claude/REVIEW';
const verdict = (word, rowsLine, { head = SHA, at = '2026-12-02T00:00:00Z', who = 'OWNER', extra = '' } = {}) => ({ author_association: who, created_at: at,
  body: `Toolkit-G2: ${word} ${head} tier=RISKY\n${ROUTE}\n${rowsLine ? `${rowsLine}\n` : ''}${extra}---\nevidence/g2/REPORT.md` });
const { asked } = require('./support/writer-permissions.cjs');
const read = comments => rows.newestVerdict(asked(comments), { carryFloor: carry.carryFloor });
const PASS5 = read([verdict('PASS', 'Rows: 5')]);
const pr = (fields = {}) => ({ number: 22, state: 'MERGED', merged_at: '2026-12-02T01:00:00Z', kind: 'done', verdict: PASS5, reverts: [], ...fields });

// [matrix row, facts, expected state]
const MATRIX = [
  ['R6 an open PR claims it whole', { prs: [pr({ state: 'OPEN', merged_at: null, verdict: null })] }, 'in work'],
  ['R6 a draft PR claims part of it', { prs: [pr({ state: 'DRAFT', merged_at: null, kind: 'part', verdict: null })] }, 'in work'],
  ['R7 the claiming PR closed unmerged', { prs: [pr({ state: 'CLOSED', merged_at: null })] }, 'not started'],
  ['R8 merged with a PASS that lists the row', { prs: [pr()] }, 'done'],
  ['R9 merged with a PASS at an earlier head (the bump came after)', { prs: [pr({ verdict: read([verdict('PASS', 'Rows: 5', { head: OLD })]) })] }, 'done'],
  ['R10 merged on a FAIL with Carry: body-only, the row listed', { prs: [pr({ verdict: read([verdict('FAIL', 'Rows: 5', { extra: 'Carry: body-only uat=NOT_REQUIRED\n' })]) })] }, 'done'],
  ['R10 a FAIL without Carry does not agree', { prs: [pr({ verdict: read([verdict('FAIL', 'Rows: 5')]) })] }, 'in work'],
  ['R11 merged, the PASS lists other rows', { prs: [pr({ verdict: read([verdict('PASS', 'Rows: 4')]) })] }, 'in work'],
  ['R11 merged, the PASS lists the row only in part', { prs: [pr({ verdict: read([verdict('PASS', 'Rows: 5 (part)')]) })] }, 'in work'],
  ['R12 merged with no verdict (LIGHT)', { prs: [pr({ verdict: null })] }, 'in work'],
  ['R12 then a record line finishes it', { prs: [pr({ verdict: null })], records: [{ at: '2026-12-03T00:00:00Z', owner: false, kind: 'done' }] }, 'done'],
  ['R13 merged as part', { prs: [pr({ kind: 'part' })] }, 'in work'],
  ['R14 done, then a new open PR claims it (a fix round)', { prs: [pr(), pr({ number: 30, state: 'OPEN', merged_at: null, verdict: null })] }, 'in work'],
  ['R15 the newest verdict turned FAIL after the merge', { prs: [pr({ verdict: read([verdict('PASS', 'Rows: 5'), verdict('FAIL', 'Rows: 5', { at: '2026-12-03T00:00:00Z' })]) })] }, 'in work'],
  ['R16 a revert PR (Reverts #22) merged after it', { prs: [pr(), pr({ number: 31, merged_at: '2026-12-04T00:00:00Z', kind: null, verdict: null, reverts: [22] })] }, 'not started'],
  ['R17 a PR claiming it (undo) merged after it', { prs: [pr(), pr({ number: 32, merged_at: '2026-12-04T00:00:00Z', kind: 'undo', verdict: null })] }, 'not started'],
  ['R18 undone, then a later PR merges done and agreed', { prs: [pr(), pr({ number: 32, merged_at: '2026-12-04T00:00:00Z', kind: 'undo', verdict: null }), pr({ number: 33, merged_at: '2026-12-05T00:00:00Z' })] }, 'done'],
  ['R19 the verdict was edited to drop the row', { prs: [pr({ verdict: read([{ ...verdict('PASS', 'Rows: none'), updated_at: '2026-12-03T00:00:00Z' }]) })] }, 'in work'],
  ['R24 the only verdict is by an account that cannot write here', { prs: [pr({ verdict: read([verdict('PASS', 'Rows: 5', { who: 'NONE' })]) })] }, 'in work'],
  ['R25 an owner test row claimed by a merged PR with an agreeing PASS', { owner: true, prs: [pr()] }, 'in work'],
  ['R26 an owner test row and a record without OWNER-', { owner: true, prs: [pr()], records: [{ at: '2026-12-03T00:00:00Z', owner: false, kind: 'done' }] }, 'in work'],
  ['R27 an owner test row and a record with OWNER-', { owner: true, records: [{ at: '2026-12-03T00:00:00Z', owner: true, kind: 'done' }] }, 'done'],
  ['R28 a record drops it', { prs: [pr()], records: [{ at: '2026-12-03T00:00:00Z', owner: false, kind: 'dropped' }] }, 'dropped'],
  ['R28 a later record takes the drop back (undo)', { prs: [pr()], records: [{ at: '2026-12-03T00:00:00Z', owner: false, kind: 'dropped' }, { at: '2026-12-04T00:00:00Z', owner: false, kind: 'undo' }] }, 'not started'],
  ['a record moves it to another task', { records: [{ at: '2026-12-03T00:00:00Z', owner: false, kind: 'moved', to: 1256 }] }, 'moved'],
  ['nothing claims it', {}, 'not started'],
];
for (const [name, facts, expected] of MATRIX) test(`row state ${name}: ${expected}`, () => {
  assert.equal(rows.rowState(5, facts).state, expected);
  assert.equal(rows.rowState(5, structuredClone(facts)).state, expected, 'the same facts give the same state');
});

test('the newest trusted verdict: any head, edits count from their time, non-writers and non-verdicts ignored, its rows line read', () => {
  const comments = [verdict('PASS', 'Rows: 5', { at: '2026-12-01T00:00:00Z' }), { author_association: 'OWNER', created_at: '2026-12-05T00:00:00Z', body: 'Thanks, merging.' },
    verdict('FAIL', 'Rows: 5', { at: '2026-12-06T00:00:00Z', who: 'CONTRIBUTOR' }), verdict('PASS', 'Rows: 5, 6 (part)', { head: OLD, at: '2026-12-02T00:00:00Z' })];
  const found = read(comments);
  assert.deepEqual([found.verdict, found.carry, found.rows.items], ['PASS', null, [{ id: 5, kind: 'done' }, { id: 6, kind: 'part' }]]);
  assert.equal(read([verdict('PASS', null)]).rows, null, 'a verdict with no rows line agrees to no row');
  assert.equal(read([verdict('PASS', 'Rows: five')]).rows, null);
  assert.equal(read([]), null);
});

test('R21, R29: record lines are read per row and task, only from comments with a record ID; OWNER- marks an owner record', () => {
  const entries = [
    { record: 'TEST-1', created_at: '2026-12-03T00:00:00Z', text: 'TEST-1 GATE-RECORD: rows for PR #22\n\nRows #2: 4, 7 (dropped)\nRows #9: 1\n' },
    { record: 'TEST-2', created_at: '2026-12-04T00:00:00Z', text: 'TEST-2 OWNER-DECISION: the owner test passed\n\nRows: 8\n' },
    { record: null, created_at: '2026-12-05T00:00:00Z', text: 'Rows #2: 5\n' },
    { record: 'TEST-3', created_at: '2026-12-05T00:00:00Z', text: 'TEST-3 GATE-RECORD: moved\n\n- Rows #2: 6\n' },
  ];
  const byRow = rows.rowRecords(entries, 2);
  assert.deepEqual([...byRow.keys()].sort((a, b) => a - b), [4, 7, 8]);
  assert.deepEqual(byRow.get(7), [{ at: '2026-12-03T00:00:00Z', owner: false, kind: 'dropped' }]);
  assert.deepEqual(byRow.get(8), [{ at: '2026-12-04T00:00:00Z', owner: true, kind: 'done' }]);
  assert.ok(!byRow.has(5), 'an untagged comment holds no record');
  assert.ok(!byRow.has(6), 'a rows line inside a list is not read');
});

test('R16: GitHub\'s own revert words name the reverted PR in this repository only', () => {
  assert.deepEqual(revertsOf('Reverts #22\n\nThis reverts commit abc.', 'acme/app'), [22]);
  assert.deepEqual(revertsOf('Reverts acme/app#22\nReverts other/app#23', 'acme/app'), [22]);
  assert.deepEqual(revertsOf('This reverts #22 by hand', 'acme/app'), []);
});
