'use strict';

// A programme whose task #30 has open rows, for the tests of the rows with no check on record (programme-row-checks.cjs).

const assert = require('node:assert/strict');
const path = require('node:path');
const { HOUR, MINUTE, SCRIPTS, TASK, controller, fixture } = require('./stale-findings-fixture.cjs');
const load = name => require(path.join(SCRIPTS, name));
const CODE = 'ROWS_UNCHECKED';
const DAY = 24 * HOUR;

const page = (...rows) => `# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n${rows.join('\n')}\n\nNearest child: none, a new area.\n`;
const row = (number, text = `Thing ${number}`, box = ' ') => `- [${box}] **${number}.** ${text}`;
const THREE = page(row(1), row(2), row(3));

// A programme whose tasks are a month old, as GitHub dates them, with `rows` on task #30.
function world({ rows = [row(1), row(2), row(3)], ...options } = {}) {
  const fx = fixture({ page: THREE, ...options });
  fx.body = (...next) => { fx.later(MINUTE); fx.github.issues.get(TASK).body = page(...next); };
  fx.github.issues.get(TASK).body = page(...rows);
  // The rows the finding names after a pass: [first, rest] as text, null with no finding.
  fx.look = (ms = MINUTE, issue = TASK) => {
    fx.later(ms);
    const report = fx.pass();
    assert.deepEqual(report.errors || [], []);
    const entry = fx.open(CODE, issue);
    const text = runs => (runs || []).map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(',');
    return entry ? `${text(entry.diagnostics?.first)}|${text(entry.diagnostics?.rest)}` : null;
  };
  fx.confirm = (rows, waits, reason = 'the owner knows', issue = TASK, due = null) => fx.ok(`row-write --issue ${issue} --confirm ${rows} --waits ${waits}${due ? ` --due ${due}` : ''}`, '--reason', reason);
  fx.refuses = (code, words, ...args) => {
    const before = JSON.stringify(fx.parent());
    assert.throws(() => fx.ok(...args), error => { assert.equal(error.code, code, error.message); assert.match(error.message, words); return true; });
    assert.equal(JSON.stringify(fx.parent()), before, 'nothing was written');
  };
  // The task left alone: on hold with its TASK_IDLE disposed of, or, with `uat`, waiting for the owner's test of a merged
  // pull request, as WAIT_AGED reads them. fx.names: what a refresh then names of its wait.
  fx.leave = ({ uat = false } = {}) => {
    if (uat) { fx.openPr(60); fx.look(); fx.merge(60); fx.look(); }
    fx.patch(doc => {
      doc.lifecycle = uat ? 'WAITING_OWNER' : 'HOLD';
      if (uat) { doc.uat = { state: 'PENDING', at_head: doc.pr.head }; doc.private.agent_uat = { state: 'PASSED', at_head: doc.pr.head, evidence: 'evidence/uat/REPORT.md' }; }
    });
    fx.look(); fx.look(DAY + HOUR);
    if (!uat) { fx.ok(`dispose --finding ${fx.open('TASK_IDLE').id}`, '--reason', 'on hold on purpose'); fx.look(); }
    return fx;
  };
  fx.named = () => ['WAIT_AGED', CODE].filter(code => (fx.parent().attention || []).some(entry => entry.code === code && entry.issue === TASK && entry.state === 'new')).join(' ');
  fx.names = (ms = MINUTE) => { fx.look(ms); return fx.named(); };
  fx.said = () => load('programme-finding-facts.cjs').factsText(fx.open(CODE));
  return fx;
}

module.exports = { CODE, DAY, HOUR, MINUTE, TASK, THREE, controller, load, page, row, world };
