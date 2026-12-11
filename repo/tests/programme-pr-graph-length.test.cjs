'use strict';

// PR GRAPH truth and length (#1326, folded into #1599 as slice 4). A task's PR GRAPH lists only PRs
// that claim the task (Closes, Fixes, Resolves, Completes or Refs, or the tracked PR), never one that
// only mentions it; it shows the open PRs, the tracked PR with its gate and owed UAT, the last three
// finished PRs, then the count of earlier ones with their numbers in a fold. A task page's budget
// counts what a reader sees. The fixture is shaped like #759: about 80 finished PRs, 10 rows drawn on
// main, its hand-written text about 2,000 characters (synthetic words, not the page's).
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
// The status a read of the board shows for one task (the board facts give a live-state gate a checkpoint now).
const { boardFactsOf } = require('./support/board-facts.cjs');
const bandOf = (parent, outcome, doc) => state.statusCell(outcome, doc, boardFactsOf(state, parent, new Map([[outcome.issue, doc]]), { now: '2026-12-01T00:00:00.000Z' }));
const layout = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-page-layout.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const SHA = 'a'.repeat(40);
const sha = n => n.toString(16).padStart(40, '0');

function child759() {
  const outcome = { issue: 759, label: 'Task 759', class: 'COMMITTED', parent: 421, order: 1 };
  const doc = state.newChild({ repository: 'example.test/app', outcome });
  doc.lifecycle = 'DONE';
  doc.prs = Array.from({ length: 80 }, (_, i) => ({ number: 1000 + i, state: 'MERGED', merge_sha: sha(i + 1) }));
  doc.pr = { ...doc.pr, number: 1079, state: 'MERGED', head: sha(80) };
  const titles = new Map(doc.prs.map(pr => [pr.number, `Harness-native piece ${pr.number}: one more slice of the work`]));
  return { outcome, doc, titles };
}
const HAND = `# TASK\n\n## WHY\n\n### PROBLEM\n\n${'The harness-native work spans many slices and pages. '.repeat(21)}\n\n### FIX\n\n${'Each slice lands on its own. '.repeat(10)}\n\n### IF WE SKIP\n\nNothing ships.\n\n## DONE WHEN\n\n${Array.from({ length: 10 }, (_, i) => `- [x] Finished row ${i + 1} of the harness-native work`).join('\n')}\n`;
const page = ({ outcome, doc, titles }) => {
  const blocks = [['NAV', state.renderNavBlockBody([421, 759], null)], ['STATE', state.renderChildBlockBody(doc, outcome, titles)], ['TRACE', state.renderTraceBlockBody(759, [], 'example.test/app', null)]];
  return layout.layoutTaskPage(HAND, blocks, '3.213.12').body;
};

test('red-first: a #759-shaped page is over its 4,000 budget on main and under it now, with every PR number still on the page', () => {
  const body = page(child759());
  assert.ok(HAND.length > 1800 && HAND.length < 2200, `the hand-written text is #759-sized (${HAND.length})`);
  assert.equal(state.pageBudgetFinding(759, body, state.PAGE_BUDGETS.child, { seen: true }), null, `the page reads ${body.length} raw characters`);
  for (let n = 1000; n < 1080; n += 1) assert.match(body, new RegExp(`#${n}\\b`), `#${n} is still on the page`);
  assert.match(body, /^<details><summary>Earlier: 77 PRs<\/summary>$/m);
  assert.equal((body.match(/^\|`[^\n]*\|#\d+\|MERGED/gm) || []).length, 3, 'three finished rows');
});

test('the same state renders the same bytes twice', () => {
  assert.equal(page(child759()), page(child759()));
});

test('open, tracked and UAT-owed segments and the hidden status lines are unchanged', () => {
  const { outcome, doc, titles } = child759();
  doc.lifecycle = 'ACTIVE';
  doc.prs.push({ number: 2000, state: 'OPEN', merge_sha: null });
  doc.pr = { ...doc.pr, number: 2000, state: 'OPEN', head: SHA };
  doc.uat = { state: 'PENDING', at_head: SHA };
  Object.assign(doc.gate, { role: 'G2', state: 'ACTIVE' });
  const body = state.renderChildBlockBody(doc, outcome, titles);
  assert.match(body, /^\|-\|#2000\|OPEN · G2 ACTIVE · Agent UAT owed\|-\|$/m, 'the open tracked PR leads with its gate and owed UAT');
  assert.match(body, /^<!-- State revision \d+ \(issue-759\.json\) -->$/m);
  assert.match(body, /^<!-- Task status: IN PROGRESS · UAT: PENDING -->$/m, 'the closure guard still reads the UAT segment');
});

test('the seen count leaves out marker lines, one-line comments and hand-written folds below AGENT CONTEXT; a fold above it counts', () => {
  const trace = state.renderBlock(state.renderTraceBlockBody(9, [], 'example.test/app', null), '3.213.12', 'TRACE');
  const notes = `<details><summary>Notes (5,000 characters)</summary>\n\n${'n'.repeat(5000)}\n\n</details>\n`;
  const under = `# TASK\n\nShort.\n\n${trace}\n\n${notes}`;
  assert.equal(state.pageBudgetFinding(9, under, 4000, { seen: true }), null, 'a fold of notes below AGENT CONTEXT does not count');
  assert.ok(state.pageBudgetFinding(9, under, 4000), 'the raw count would flag it');
  const above = `# TASK\n\n${notes}\n${trace}\n`;
  assert.ok(state.pageBudgetFinding(9, above, 4000, { seen: true }), 'a fold inside TASK counts, so a page cannot hide its task');
  const markers = `${'<!-- a hidden line -->\n'.repeat(250)}# TASK\n\nShort.\n`;
  assert.equal(state.pageBudgetFinding(9, markers, 4000, { seen: true }), null, 'hidden one-line comments do not count');
});

// Two tasks on one programme: a PR that only mentions #3 (a timeline cross-reference) must not join
// #3's PR GRAPH; a PR whose body says Refs for both joins both (the 19 Nov #1325 case).
function fixture() {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'] };
  const outcomes = [2, 3].map((issue, i) => ({ issue, label: `Task ${issue}`, class: 'COMMITTED', parent: 1, order: i + 1 }));
  github.addIssue(1);
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 1 });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => '2026-12-02T00:00:00Z' });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  for (const outcome of outcomes) {
    const doc = state.newChild({ repository: binding.repository, outcome });
    doc.lifecycle = 'ACTIVE';
    store.write('child', outcome.issue, doc, { sha: null, previous: null });
  }
  const pass = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.55.1', now: () => '2026-12-02T00:00:00Z' }).run({ apply: true });
  return { github, store, pass, prs: n => (store.read('child', n).doc.prs || []).map(pr => pr.number).sort((a, b) => a - b) };
}

test('red-first: a PR that only mentions a task is not in its PR GRAPH; a PR whose body says Refs for two tasks is in both', () => {
  const f = fixture();
  f.github.addPr(40, { head: SHA, body: 'Refs #2\n\nSee #3 for the background.', merged: true, mergedAt: '2026-12-01T00:00:00Z' });
  f.github.addPr(41, { head: SHA, body: 'Refs #2. Refs #3', merged: true, mergedAt: '2026-12-01T01:00:00Z' });
  f.github.issuePrLinks.set(2, { timeline: [40, 41] });
  f.github.issuePrLinks.set(3, { timeline: [40, 41] });
  f.pass();
  assert.deepEqual(f.prs(2), [40, 41]);
  assert.deepEqual(f.prs(3), [41], 'the mention-only PR #40 is not #3\'s');
  assert.notEqual(bandOf(f.store.read('parent', 1).doc, f.store.read('parent', 1).doc.outcomes[1], f.store.read('child', 3).doc), 'WORKING · IN PROGRESS', 'a related PR never makes #3 read in progress');
});
