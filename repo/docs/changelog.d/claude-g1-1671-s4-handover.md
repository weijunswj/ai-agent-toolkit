### Changed

- A task's handover file now follows its state: assigning, reopening, interrupting or sending back a gate, consuming a return, keep-open and other updates rewrite it after their state write, and the hourly sweep rewrites any open task's file that is missing or out of step (five a pass), keeping its plan and evidence links. A failed rewrite never undoes the state write; the command says so and the sweep heals it.
- After a controller takeover, the next complete sweep rewrites the parent's handover file with the new holder.

### Added

- `HANDOVER_STALE`: an open task's handover file the sweep has not been able to bring in step for two hours or more.
