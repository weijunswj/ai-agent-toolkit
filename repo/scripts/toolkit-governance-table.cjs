'use strict';

// The one governance settings table (owner decision INT-TK421-1511): What | Description | Status |
// Recommended | Other options, the owner's choices first, then the MANDATORY rows. Status is one word
// (ON, OFF, UPDATED, OUT OF DATE, NOT SET UP or NOT AVAILABLE), with the value or the reason after
// " - ". A part that could not be read here has no status of its own: its row shows what Toolkit's own
// records hold, then "not read just now" and why (INT-TK421-1527). `toolkit governance`, setup's last step
// (toolkit-governance-summary.cjs) and the setup pull request (toolkit-governance-proposal.cjs) all
// draw it from here, so the three never differ.
//
// It loads nothing: the hooks load the proposal module, which loads this one, so it stays plain data
// and string building.

const cell = text => String(text || '').replace(/\r?\n/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

// Each row's name and description, the same in every repository (the owner's words for governance,
// auto-merge, store, permissions and the App). The permissions row names the app it checked.
const ROWS = Object.freeze({
  governance: ['Governance', 'Turns governance on'],
  'task-auto-merge': ['Auto-merge', 'PRs, merge trains, dependabot'],
  store: ['Transport Store', 'To store evidence and data'],
  permissions: ['Permissions', app => `Update ${app} permissions`],
  app: ['GitHub App', 'For repo automation'],
  protection: ['Branch protection and rulesets', 'Set up with governance, as the visibility allows'],
  security: ['Security settings', 'Set up with governance, as the plan allows'],
  lanes: ['Live lanes', 'Tasks worked at once'],
  parent: ['Parent issue', 'Tracks every task as a sub-issue'],
  checks: ['Required checks', 'Every pull request passes these first'],
  workflows: ['Cloud workflows', 'Keep records in step from GitHub'],
  guards: ['Guards', 'Check every pull request and push'],
  'controller-tasks': ['Controller tasks', "Fixes for this repository's CI, for your controller"],
  copies: ['Toolkit instruction copies', 'Left by an older setup'],
  'done-when': ['Task DONE WHEN rows', 'Progress rows on each open task'],
});
// The row keys, which the switch registry names (repo/contracts/toolkit-switches.json).
const DOES = Object.freeze(Object.fromEntries(Object.entries(ROWS).map(([key, [, description]]) => [key, description])));
const NAME = Object.freeze(Object.fromEntries(Object.entries(ROWS).map(([key, [name]]) => [key, name])));
const TABLE_HEADER = '| What | Description | Status | Recommended | Other options |';
const MANDATORY = 'A. MANDATORY';
const status = (word, detail) => (detail ? `${word} - ${detail}` : word);
// A row: [what, description, status, recommended, other options]. The owner's choices keep what is
// set now as A; the rest are MANDATORY.
const choiceRow = (key, on, detail) => [NAME[key], DOES[key], status(on ? 'ON' : 'OFF', detail), 'A. CURRENT', on ? 'B. OFF' : 'B. ON'];
const mandatoryRow = (key, statusText, other = '-', description = DOES[key]) => [NAME[key], description, statusText, MANDATORY, other];

// The table's lines: owner choices first, then the MANDATORY rows, each group in the order given.
function tableLines(rows) {
  const ordered = [...rows.filter(row => row[3] !== MANDATORY), ...rows.filter(row => row[3] === MANDATORY)];
  return [TABLE_HEADER, '|---|---|---|---|---|', ...ordered.map(row => `| ${row.map(cell).join(' | ')} |`)];
}

// `task` is { auto_merge, merge_train, dependency } (dependency_updates.auto_merge, where read). The
// detail names a part the one answer does not cover yet, so ON or OFF is never wider than the file.
function autoMergeRow(task) {
  const on = task.auto_merge === 'after-gates';
  const behind = [
    on && task.merge_train === 'off' ? 'merge trains off' : '',
    task.dependency === undefined || (task.dependency === 'patch-minor') === on ? '' : `Dependabot ${on ? 'off' : 'on'}`,
  ].filter(Boolean).join(', ');
  return choiceRow('task-auto-merge', on, behind || null);
}

// The rows the setup pull request sets, from its programme file: the owner's choices and the store.
// `binding` is the proposed version 2 programme file.
function proposalTable(binding) {
  const on = binding?.governance !== 'disabled';
  const rows = [choiceRow('governance', on)];
  if (on) {
    rows.push(autoMergeRow({ ...(binding?.task_prs || {}), dependency: binding?.dependency_updates?.auto_merge === 'patch-minor' ? 'patch-minor' : 'off' }));
    if (binding?.store?.repository) rows.push(mandatoryRow('store', status('ON', binding.store.repository), 'B. Change Location'));
  }
  return tableLines(rows);
}

module.exports = Object.freeze({ DOES, NAME, TABLE_HEADER, MANDATORY, cell, status, choiceRow, mandatoryRow, tableLines, autoMergeRow, proposalTable });
