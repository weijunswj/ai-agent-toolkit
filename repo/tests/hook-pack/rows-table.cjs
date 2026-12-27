'use strict';

// The hook pack's `fixture.issue_closure` kinds `rows-table-*` (toolkit-hook-pack.cjs): issue 1 has rows set,
// and its drawn ROWS table shows row 1 done and row 2 as the kind names it. A kind whose row 2 is still open
// on GitHub must keep a closing word waiting; a kind whose row 2 is dropped must not. With `finished-parent` issue 1 is a
// programme parent as Toolkit draws it: its table's numbers are tasks, never pull requests.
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
const KINDS = Object.freeze([...Object.keys(ROW_2), 'finished-parent']);

const page = kind => kind === 'finished-parent' ? PARENT : ['## DONE WHEN', '', '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS v2 toolkit=3.270.2 sha256=a371a0d93a6b -->', '| Row | What | PRs |', '|---|---|---|',
  '| \u2705 1 | **S1** the first row |  |', ROW_2[kind], '', '1 of 1 \u00b7 rows set', '<!-- AI-AGENT-TOOLKIT:programme-state:END ROWS -->', ''].join('\n');

module.exports = Object.freeze({ KINDS, page });
