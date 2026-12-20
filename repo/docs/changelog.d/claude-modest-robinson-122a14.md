### Added

- **Separate pieces of one task run side by side:** `programme.cjs assign --slice <name>` gives a piece of a task its own assignment, gate chats, returns, review verdicts and pull request beside the task's own job. Before, a second live assignment on one task was refused, so a merge train's shared-file review could not be recorded while the task's fix round was at work without replacing the builder's. One slice's return, verdict, interrupt or close never touches another's, and two never share an assignment, a return ID or a pull request (`PR_HELD`).
- **Every count and page reads each slice:** each live slice takes one lane and each build one build slot, the board row names each slice with what it is doing, a takeover and the handover file list each one, and a task closes only once all of them ended.
- **No guessing between two jobs:** `interrupt`, `reopen` and `assign --supersede` act without `--slice` only when one job alone can take them, else they refuse with `SLICE_UNNAMED` and the names to pick from. The turn-end reminder that a moved pull request needs a recheck no longer takes a review that names another pull request as that recheck.

### Older copies must update

- **Governed repositories raise min_toolkit to this release before a slice is written:** a task with a slice stores `jobs` in its private part and the key `job` on that slice's gate sessions, which older copies refuse. `assign --slice` waits for `PARALLEL_JOBS_READERS_SINCE`; a task without a slice is stored as before.
