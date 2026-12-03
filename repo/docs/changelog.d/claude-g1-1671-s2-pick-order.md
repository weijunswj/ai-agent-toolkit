### Changed

- A free lane takes paused work first: `programme.cjs show --queue` prints the pick order, every `NOW · PAUSED` task first (those whose prerequisites are met first), then the queue in work order, and names the next pick. The merge-wait check names that same task.
- A queued task waiting on another keeps its priority place, marked with what it waits on, and the pick skips it until that clears, instead of sinking below every ready task.
- Every started task's blockers are rechecked on each pass, a gate at work or not, so free text comes back for a hand recheck each day.
- `TASK_IDLE` and `TASK_MERGED_OPEN` name the task's band and reason, such as a gate quiet since its last checkpoint.

### Added

- `BLOCKER_DEAD` (work queue): a `pr #n:` blocker whose pull request was closed unmerged.
- `WAIT_AGED` (work queue): a task awaiting sign-off or paused with nothing changing for a day, or in progress with a gate quiet for a day, named again each further day. It leaves a task alone only while an open idle or blocker finding already says why it waits; a disposed one never hides it.
- `BLOCKER_DEAD` and `WAIT_AGED` are raised only once the binding's `min_toolkit` reaches the release whose Toolkit reads them, since older copies refuse a parent that holds them.
