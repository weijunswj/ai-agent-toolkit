'use strict';

// The 24-hour catch-all net stays complete (#1467 S4, owner INT-TK421-1492 and -1493): every finding code
// is in the stale-work net, or its row says why not (`net_exempt`). On 2 Dec 2026 47 codes that ask the
// controller to act were outside the net, so 72 missing closing stories and about 150 other findings
// stayed open with nothing calling them out. A code added later without a net decision fails here.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');

const HOUR = 3600 * 1000;

test('every finding code is in the net or names why it is not', () => {
  const outside = Object.entries(state.FINDING_CODES)
    .filter(([code, row]) => !state.NET_CODES.has(code) && !(typeof row.net_exempt === 'string' && row.net_exempt.trim().length >= 10))
    .map(([code]) => code);
  assert.deepEqual(outside, [], `finding codes outside the 24-hour net with no net_exempt reason: ${outside.join(', ')}`);
});

test('the table check refuses a net_exempt that is empty or sits on a net member', () => {
  const row = { source: 'reconcile', next_action: 'Controller: do the thing' };
  assert.deepEqual(state.findingCodeProblems({ A_CODE: { ...row, net_exempt: 'the sweep clears it within the same pass' } }), []);
  for (const [why, extra] of [
    ['an empty reason', { net_exempt: '' }],
    ['a reason that is not text', { net_exempt: true }],
    ['a net member', { net: true, net_exempt: 'the sweep clears it within the same pass' }],
    ['a catch-all member', { catch_all: true, net_exempt: 'the sweep clears it within the same pass' }],
  ]) assert.equal(state.findingCodeProblems({ A_CODE: { ...row, ...extra } }).length, 1, why);
  assert.deepEqual(state.findingCodeProblems(state.FINDING_CODES), [], 'the shipped table is clean');
});

// Catch-all members wait 24 hours before the net calls them out; the earlier members keep their 4 hours,
// and the at-once members stay at once.
test('netCallout: a catch-all member at 23 h no, at 24 h yes; a net member keeps 4 h', () => {
  const now = Date.parse('2026-12-03T12:00:00.000Z');
  const at = ms => new Date(ms).toISOString();
  const mk = (code, issue, ageHours) => ({ id: state.findingId(state.FINDING_CODES[code].source, code, issue, null), source: state.FINDING_CODES[code].source, code, issue,
    head: null, state: 'new', first_seen: at(now - ageHours * HOUR), changed_at: at(now - ageHours * HOUR) });
  const CASES = [
    // [code, age in hours, called out]
    ['CLOSING_COMMENT_MISSING', 23, false],
    ['CLOSING_COMMENT_MISSING', 24, true],
    ['CHECKS_RED', 23.9, false],
    ['CHECKS_RED', 30, true],
    ['TASK_IDLE', 3.9, false],
    ['TASK_IDLE', 4, true],
    ['BOT_PR_OPEN', 0, true],
  ];
  for (const [code, age, out] of CASES) {
    assert.equal(state.netCallout([mk(code, 7, age)], now).count, out ? 1 : 0, `${code} new for ${age} h`);
  }
  for (const code of ['CLOSING_COMMENT_MISSING', 'CHECKS_RED', 'ATTENTION_FULL', 'PASS_STOPPED']) assert.equal(state.FINDING_CODES[code].catch_all, true, `${code} is a catch-all member`);
});
