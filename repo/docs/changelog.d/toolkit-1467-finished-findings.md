### Fixed

- **Findings about finished work clear by themselves:** on any pass, complete or not, `CHILD_ADDED`, `STALE_ASSIGNMENT` and `JOURNAL_ERROR` on a closed task resolve, and so does `BODY_OVER_BUDGET` on a closed task or a merged or closed PR. A closed task's page is no longer checked against its budget. Before, each needed a hand dispose.
- **A merged slice is no state conflict:** an open task whose PR merged while DONE WHEN rows are still open no longer raises `CHILD_STATE_CONFLICT`, since more slices follow. A merged PR with every row done and no accepted completion still raises it, as do the document-versus-issue mismatches.
- **The status read draws the board's cell:** `programme.cjs status` now reads the open PRs' G2 verdicts as the board does, so a PASS listing fixes reads Fix due there too, not a plain Merge due.
