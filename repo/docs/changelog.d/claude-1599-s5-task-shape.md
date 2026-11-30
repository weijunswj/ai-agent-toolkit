### Added

- `programme.cjs file --title <text> --file <spec>` files a task in the one fixed page shape: `# TASK` with WHY (PROBLEM, FIX, IF WE SKIP) and DONE WHEN with its rows, `Not planned yet.` until a plan is set, and a `Nearest child:` line, with no PLAN part. It refuses a missing part, closing words, a secret, personal data or an open task of the same title, links the new issue under the parent and reads both back. `--out` gives a cloud session the checked page for its connector; `--dry-run` prints it.

### Changed

- The sweep raises `PAGE_SHAPE` for an open task page that lacks a fixed part or says `Not written yet.`, for tasks opened from 1 Dec 2026. It replaces `CHILD_NO_NEAREST`: an older task is still flagged only for a missing `Nearest child:` line in its first week, and a stored `CHILD_NO_NEAREST` finding still reads.
