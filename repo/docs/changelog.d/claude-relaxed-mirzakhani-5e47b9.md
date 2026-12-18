### Fixed

- **A refused pull request body leaves no file behind:** `toolkit-pr-body.cjs` and `toolkit-gate-post.cjs body` write `--out` only once every check passes, so the same command runs again on the fixed draft instead of stopping on "already exists". A file that was there before is never touched. With `--json`, a refused body's `out` is null.
- **An edit command with no repository to name refuses before it writes:** `toolkit-gate-post.cjs body --pr` in a folder with no github.com origin left its file behind too.

### Changed

- **Verdicts on pull requests of several tasks stay read line by line:** new tests hold the row ticking and the verdict writer's read-back to each task's own Rows line.
