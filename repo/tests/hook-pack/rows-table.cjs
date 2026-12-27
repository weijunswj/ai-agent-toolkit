'use strict';

// The hook pack's `fixture.issue_closure` kinds `rows-table-*` (toolkit-hook-pack.cjs): issue 1 has rows set,
// and its drawn ROWS table shows row 1 done and row 2 as the kind names it. A kind whose row 2 is still open
// on GitHub must keep a closing word waiting; a kind whose row 2 is dropped must not. With `finished-parent` issue 1 is a
// programme parent as Toolkit draws it: its table's numbers are tasks, never pull requests. With `uat-on-page` merged pull request
// 30 owes the owner's test and the task's page records its UAT as passed at the head of 30; with `uat-on-page-edited` somebody wrote
// that into the block by hand, so its hash no longer matches, and with `uat-on-page-failed` the owner failed the test after it.
const HEAD = '3'.repeat(40), MERGED = '2026-11-12T10:00:00Z';
const ROW_2 = Object.freeze({
  // Struck in two parts, so open on GitHub.
  'rows-table-split-strike': '| \u2b1c 2 | ~~**S2** the second~~ row ~~left~~ |  |',
  // Hidden in a summary-like line holding pipes, so open.
  'rows-table-summary-pipe': '9 of 9 | \u2b1c 2 | **S2** the second row |',
  // Struck to an escaped end, so not struck at all.
  'rows-table-escaped-strike': '| \u2b1c 2 | ~~**S2** the second row\\~~ |  |',
  // Dropped whole.
  'rows-table-settled': '| \u2b1c 2 | ~~**S2** the second row~~ |  |',
  // Dropped whole, with tildes in its own text, as the sweep escapes them.
  'rows-table-settled-tilde': '| \u2b1c 2 | ~~**S2** the new flag, not \\~\\~old\\~\\~~~ |  |',
});
const PARENT = ['<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.270.2 sha256=a371a0d93a6b -->', '| Task | Child # | Status | Waiting on | Last Updated (SGT) | Queue # |', '|---|---|---|---|---|---|',
  '|The task|#2|DONE|-|2026-11-13 18:00|-|', '<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->', ''].join('\n');
const TASK = ['<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.270.2 sha256=68b7a11271bd -->', `<!-- Task status: IN PROGRESS \u00b7 UAT: PASSED at ${HEAD.slice(0, 7)} -->`, '# PR GRAPH', '', '| PR Task | PR # | Status | Merged SHA |', '|---|---|---|---|',
  `|The change|#30|MERGED|[4444444](https://github.com/toolkit-test-fixture/fixture/commit/${'4'.repeat(40)})|`, '<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->', ''].join('\n');
const PAGES = Object.freeze({ 'finished-parent': PARENT, 'uat-on-page': TASK, 'uat-on-page-edited': TASK.replace(/sha256=[0-9a-f]+/, 'sha256=000000000000'), 'uat-on-page-failed': TASK });
const KINDS = Object.freeze([...Object.keys(ROW_2), ...Object.keys(PAGES)]);
const FAILED = { id: 7000000002, user: { login: 'fixture-owner', type: 'User' }, author_association: 'OWNER', body: 'OWNER-UAT-RESULT: PR #30 FAILED\n---\nIt broke.', created_at: '2026-11-13T10:00:00Z', updated_at: '2026-11-13T10:00:00Z' };

// What GitHub answers beside the page itself. A task's number is no pull request.
const reads = (kind, repository) => ({ [`repos/${repository}/pulls/2`]: { fixtureStatus: 404 },
  ...(/^uat-on-page/.test(kind) ? {
    [`repos/${repository}/issues/1/timeline?per_page=100&page=1`]: [{ event: 'cross-referenced', source: { issue: { number: 30, body: 'Refs #1\n\nUAT: OWNER_TEST_NEEDED (try it)', repository_url: `https://api.github.com/repos/${repository}`, pull_request: { merged_at: MERGED } } } }],
    [`repos/${repository}/issues/1/comments?since=${MERGED}&per_page=100&page=1`]: kind === 'uat-on-page-failed' ? [FAILED] : [],
    [`repos/${repository}/commits/${HEAD.slice(0, 7)}/pulls`]: [{ number: 30, body: 'Refs #1', head: { sha: HEAD } }],
  } : {}) });

const page = kind => PAGES[kind] ?? ['## DONE WHEN', '', '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS v2 toolkit=3.270.2 sha256=a371a0d93a6b -->', '| Row | What | PRs |', '|---|---|---|',
  '| \u2705 1 | **S1** the first row |  |', ROW_2[kind], '', '1 of 1 \u00b7 rows set', '<!-- AI-AGENT-TOOLKIT:programme-state:END ROWS -->', ''].join('\n');

module.exports = Object.freeze({ KINDS, page, reads });
