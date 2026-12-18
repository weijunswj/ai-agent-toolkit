### Fixed

- **A refused pull request body leaves no file behind:** `toolkit-pr-body.cjs` and `toolkit-gate-post.cjs body` leave nothing new at `--out` when a check refuses the body, so the same command runs again on the fixed draft instead of stopping on "already exists". A refused body leaves a file that was there before as it was. With `--json`, a refused body's `out` is null.
- **An edit command with no repository to name refuses before it writes:** `toolkit-gate-post.cjs body --pr` in a folder with no github.com origin left its file behind too.

### Changed

- **Verdicts on pull requests of several tasks stay read line by line:** new tests hold the row ticking and the verdict writer's read-back to each task's own Rows line.
