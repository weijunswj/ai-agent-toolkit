'use strict';

// The one governance settings table (INT-TK421-1511, -1738): # | What | Description | Status | Recommended |
// Other options. Every row has one fixed number (Governance 1, the rest 1.1, 1.2 ...), kept when another row
// is hidden, so the owner can name a row by it ("change 1.7"). Status starts with one word, read live: ON,
// OFF, UPDATED, OUT OF DATE, NOT SET UP, NOT AVAILABLE, "2 OF 4 ON", or NOT READ where it could not be read,
// with the value or the reason after " - ". Recommended says CURRENT where the row is fine and what to do
// where it is not. `toolkit governance`, setup's last step (toolkit-governance-summary.cjs) and the setup
// pull request (toolkit-governance-proposal.cjs) all draw it from here, so the three never differ.
//
// It loads nothing: the hooks load the proposal module, which loads this one, so it stays plain data
// and string building.

const cell = text => String(text || '').replace(/\r?\n/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

// Each row's number, name and description, the same in every repository (the owner's words for governance,
// auto-merge, store, permissions, the App and live lanes). The permissions row names the app it checked, and
// the lanes row the open pull request cap, which the caller passes from its one home (landing-route.cjs).
const ROWS = Object.freeze({
  governance: ['1', 'Governance', 'Turns governance on'],
  'task-auto-merge': ['1.1', 'Auto-merge', 'PRs, merge trains, dependabot'],
  store: ['1.2', 'Transport Store', 'To store evidence and data'],
  permissions: ['1.3', 'Permissions', app => `Update ${app} permissions`],
  app: ['1.4', 'GitHub App', 'For repo automation'],
  protection: ['1.5', 'Branch protection and rulesets', 'Set up with governance, as the visibility allows'],
  security: ['1.6', 'Security settings', 'Set up with governance, as the plan allows'],
  lanes: ['1.7', 'Live lanes', cap => `Max tasks holding a lane at once, start to close (open PRs are capped at ${cap})`],
  parent: ['1.8', 'Parent issue', 'Tracks every task as a sub-issue'],
  checks: ['1.9', 'Required checks', 'Every pull request passes these first'],
  workflows: ['1.10', 'Cloud workflows', 'Keep records in step from GitHub'],
  guards: ['1.11', 'Guards', 'Check every pull request and push'],
  'controller-tasks': ['1.12', 'Controller tasks', "Fixes for this repository's CI, for your controller"],
  copies: ['1.13', 'Toolkit instruction copies', 'Left by an older setup'],
  'done-when': ['1.14', 'Task DONE WHEN rows', 'Progress rows on each open task'],
});
const column = index => Object.freeze(Object.fromEntries(Object.entries(ROWS).map(([key, row]) => [key, row[index]])));
// The row keys, which the switch registry names (repo/contracts/toolkit-switches.json).
const NUMBER = column(0);
const NAME = column(1);
const DOES = column(2);
const TABLE_HEADER = '| # | What | Description | Status | Recommended | Other options |';
const NOT_READ = 'NOT READ';
const CURRENT = 'A. CURRENT';
const status = (word, detail) => (detail ? `${word} - ${detail}` : word);
const wordOf = text => String(text).split(' - ')[0];

// What a row's status asks for. `behind` marks a row whose word alone reads fine but which is not what was
// chosen, such as auto-merge ON with merge trains off.
function recommended(statusText, behind = false) {
  const word = wordOf(statusText);
  if (word === NOT_READ) return 'A. CHECK AGAIN';
  if (word === 'NOT SET UP') return 'A. SET UP';
  return behind || word === 'OUT OF DATE' || /^\d+ OF \d+ ON$/.test(word) ? 'A. UPDATE' : CURRENT;
}

// One row: { key, number, what, description, status, recommended, other }. `does` fills a description that
// names something read here.
function tableRow(key, statusText, { other = '-', does = null, behind = false } = {}) {
  const description = typeof DOES[key] === 'function' ? DOES[key](does) : DOES[key];
  return { key, number: NUMBER[key], what: NAME[key], description, status: statusText, recommended: recommended(statusText, behind), other };
}
const outdated = row => row.recommended !== CURRENT;
// An on or off choice, with the other choice beside it.
const choiceRow = (key, on, { detail = null, word = on ? 'ON' : 'OFF', behind = false } = {}) => tableRow(key, status(word, detail), { other: on ? 'B. OFF' : 'B. ON', behind });

// The table's lines, in number order.
function tableLines(rows) {
  const at = row => Number(row.number.split('.')[1] || 0);
  return [TABLE_HEADER, '|---|---|---|---|---|---|', ...[...rows].sort((a, b) => at(a) - at(b))
    .map(row => `| ${[row.number, row.what, row.description, row.status, row.recommended, row.other].map(cell).join(' | ')} |`)];
}

// `task` is { auto_merge, merge_train, dependency } (dependency_updates.auto_merge, where read), the saved
// choice; `live` is what GitHub says about it (toolkit-governance-summary.cjs settingsRows autoMerge):
// { state: 'on' | 'off' | 'free' | 'unread', why, allowed, unread }, or null in the setup pull request, which sets
// the choice before anything is live. Saved and live that differ are said, never ON
// (INT-TK421-1738: this row read ON from the saved choice alone while GitHub did not allow auto-merge).
function autoMergeRow(task, live = null) {
  const on = task.auto_merge === 'after-gates';
  const behind = [
    on && task.merge_train === 'off' ? 'merge trains off' : '',
    task.dependency === undefined || (task.dependency === 'patch-minor') === on ? '' : `Dependabot ${on ? 'off' : 'on'}`,
  ].filter(Boolean).join(', ');
  const row = (word, detail, isBehind = false) => choiceRow('task-auto-merge', on, { word, detail, behind: isBehind });
  // Only a choice that is on, Dependabot included, needs anything of GitHub.
  if (on && live && task.dependency !== 'off') {
    const chosen = `chosen ON${behind ? `, ${behind}` : ''}`;
    if (live.state === 'unread') return row(NOT_READ, `${chosen}; ${live.why}`);
    if (live.state === 'off') return row('OUT OF DATE', `${chosen}, but ${live.why}${live.unread ? '; whether GitHub runs its workflow was not read' : ''}`);
    if (live.state === 'free') return row('ON', [behind, 'GitHub Free has no auto-merge for Dependabot here'].filter(Boolean).join('; '), Boolean(behind));
  }
  if (!on && !behind && live?.allowed === true) return row('OFF', 'GitHub still allows auto-merge, and Toolkit does not use it');
  return row(undefined, behind || null, Boolean(behind));
}

// The rows the setup pull request sets, from its programme file: the owner's choices and the store.
// `binding` is the proposed version 2 programme file.
function proposalTable(binding) {
  const on = binding?.governance !== 'disabled';
  const rows = [choiceRow('governance', on)];
  if (on) {
    rows.push(autoMergeRow({ ...(binding?.task_prs || {}), dependency: binding?.dependency_updates?.auto_merge === 'patch-minor' ? 'patch-minor' : 'off' }));
    if (binding?.store?.repository) rows.push(tableRow('store', status('ON', binding.store.repository), { other: 'B. Change Location' }));
  }
  return tableLines(rows);
}

module.exports = Object.freeze({ DOES, NAME, NUMBER, TABLE_HEADER, NOT_READ, CURRENT, cell, status, wordOf, outdated, tableRow, choiceRow, tableLines, autoMergeRow, proposalTable });
