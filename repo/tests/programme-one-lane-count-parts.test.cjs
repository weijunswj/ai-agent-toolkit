'use strict';

// One test for each part of the one count of free lanes that no other test holds (#1808 rows 473, 478, 479 and 490): each turns red when
// its part is taken out. Beside them, whose a finished pull request stays in the queue, and that a waiting start counts once.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { TASKS: [A, B, , D, E], MINUTE, head, world, finished, train, midPass, step, later } = require('./support/lane-steps.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');
const { MINUTE: ROW_MINUTE, TASK, load, row } = require('./support/row-checks-fixture.cjs');
const { shared, shown } = require('./support/row-waits-fixture.cjs');

const LISTED = /\/pulls\?state=open/;
const at = (live, ...acts) => { const w = world(9); later(NOW - w.github.clock)(w); for (const act of acts) act(w); w.cached(); w.lanes(live); return w; };
const told = text => [Number(/- (\d+) lanes? free/.exec(text)?.[1] ?? 0), ...[...(/lanes are taken: (.*?) \(a task that waits/.exec(text)?.[1] ?? '').matchAll(/#(\d+)/g)].map(match => Number(match[1]))];
const turnEnd = (t, w, ...starts) => { const chat = new LaneChat(t, w); for (const start of starts) chat.waits(...start); return chat; };
const waits = (issue, gate = 'G0', id = `${gate.toLowerCase()}-${issue}-x`, title = `${gate} #${issue}`, ...lines) => [title, gate, id, ...lines];
const lands = w => w.ok('show --queue').queue.landing?.prs.map(({ pr }) => pr) ?? [];

test('row 478: a finished pull request stays its maker\'s in the queue, whoever else tracks it', () => {
  const names = w => { w.github.prs.get(140).body = `Refs #${A}\nRefs #${B}\nUAT: NOT_REQUIRED (tests cover it)`; w.pass(B, 140, []); };
  const second = w => { w.gate(A, 'G1', 'g1-150'); w.pr(150, [A]); w.back(A, 'g1-150', head(150)); w.pass(A, 150, [140]); };
  const passed = w => { w.reviewed(A, 150, 'PASS'); w.pass(A, 150, [140]); };
  for (const [what, acts, prs] of [['it builds another one now', [second], [140]], ['it finished both', [second, passed], [140, 150]]]) {
    assert.deepEqual(lands(at(3, finished(A, 140), ...acts, names)), prs, what);
    assert.deepEqual(lands(at(3, finished(A, 140), ...acts)), prs, `twin: ${what}, and nobody else tracks it`);
  }
});

test('row 479: waiting starts are counted by what they start, not by their titles', t => {
  const free = (...starts) => told(turnEnd(t, at(4), ...starts).lanes())[0];
  assert.equal(free(waits(E), waits(E, 'G0', `g0-${E}-x`, 'another title')), 3, 'one assignment under two titles is one start');
  assert.equal(free(waits(E), waits(E, 'G0', `g0-${E}-y`, 'another title')), 2, 'two assignments of one task are two');
  assert.equal(free(waits(E), waits(E, 'G0', `g0-${E}-x`, 'another title'), waits(D)), 2, 'and another start beside it');
});
