### Added

- Rows are ticked when due. In a governed repository a pull request names the DONE WHEN rows it settles for each task it links, in one line: `Rows: 5, 6 (part)`, `Rows #<task>: ...` when it names several tasks, or `Rows: none`. `toolkit-pr-body.cjs` refuses a body without it, and a G2 verdict comment names the rows it agrees are delivered on its third line.

### Changed

- `ROWS_UNTICKED` now means a pull request that names the task merged with no rows line for it, raised on the sweep pass that sees the merge (PRs merged from 1 Dec 2026). A record comment on the task, from an account that can write here, that names the PR and says `Rows #<task>: ...` settles it, and `status --turn-end` lists it until then. It no longer counts checkbox ticks.
- The pass finds a task's pull requests by every closing word GitHub reads (close, closed, fix, fixed, resolve, resolved and the rest), as well as Refs and Completes, and by `owner/repo#n` for this repository.
