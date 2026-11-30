### Changed

- The programme graph's NOW bands tell the truth. A task reads `NOW · IN PROGRESS` only while a gate session for it is live, or while an owner step or the agent's UAT step is due with no blocker. A gate whose session was recorded closed, or that was interrupted, no longer reads as work in progress.
- A task that has started (a gate ran, its PR is open or a row is ticked) never goes back to `QUEUED`. With no live gate it reads the new `NOW · BLOCKED`, after `NOW · CLOSE CHECK`, with what it waits on, or `Unrecorded: ...` until the controller records a blocker. `QUEUED` is kept for tasks never started.
- A queued task that is blocked (it lists a blocker, or waits for a started or blocked task) sorts after every ready task, so the first `QUEUED` row is the next task a free lane takes. `show --queue` says why.
- `TASK_IDLE` and `TASK_MERGED_OPEN` read live gate sessions, raise for a started task with no recorded wait, and ask the controller to record a blocker instead of setting the task back to planned.
- A work-queue finding's next step is checked to stay within 300 characters.
