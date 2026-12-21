### Fixed

- **A stopped pull request body run leaves no file behind:** `toolkit-gate-post.cjs body` now makes its `--out` file only as the checked body is written, not before the body pre-flight runs, so a run stopped during the pre-flight (most of a run) leaves nothing and the same command runs again.
- **An empty `--out` file is named for what it is:** when the file at `--out` is empty, as a run stopped between making the file and filling it leaves it, the refusal says so and to delete it or name a new file.
