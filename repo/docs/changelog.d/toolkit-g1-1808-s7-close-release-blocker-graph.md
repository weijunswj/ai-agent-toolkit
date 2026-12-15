Title: closing a builder releases its branch; blocker graph checks

### Added

- **Blocker checks find wait loops and waits that can never clear:** every programme pass follows each task's `task #<n>` blockers through the graph of tasks and raises one finding per wait that can never clear, naming the tasks and the step that clears it: `BLOCKER_LOOP` (tasks waiting on each other, with the tasks stuck behind them), `BLOCKER_CLOSED` (a blocker naming a closed task), `BLOCKER_WHOLE_TASK` (a wait on the whole of a task that keeps gaining review rows, to narrow) and `BLOCKER_CHAIN_STUCK` (a chain ending at a task no lane holds and no build can start).

### Changed

- **Closing a builder's gate record releases its branch:** `programme.cjs gate-session --closed` for a G1 assignment now marks that builder chat closed in this computer's gate-chat records, so the next fix round's builder can push without the controller running `toolkit-gate-chats.cjs lost` by hand. An open or idle builder keeps its hold; G0 and G2 records are left as they were.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the finding codes `BLOCKER_LOOP`, `BLOCKER_CLOSED`, `BLOCKER_WHOLE_TASK` and `BLOCKER_CHAIN_STUCK`, which older copies do not know, and the gate-chat record state `closed`, which an older hook reads as a broken record.
