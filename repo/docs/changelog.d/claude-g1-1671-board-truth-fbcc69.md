### Changed

- The programme board works every task's status out at render time from what sessions really do, in the owner's bands: `NOW · IN PROGRESS` only while a session is at work (a checkpoint journal in the last 24 hours, a launch in the last hour, or a just-returned gate whose session is still open within 6 hours), `NOW · AWAITING SIGN-OFF` once every row is done and only the owner's UAT, a release, an owner step or the close is left, `NOW · BLOCKED` for a readable prerequisite not yet met or a decision the owner owes, and `NOW · PAUSED` with its reason for every other started task. `NOW · AGENT UAT` and `NOW · CLOSE CHECK` are gone, and no band is stored.
- Bands sort in that order with the most recently updated row first inside each; the queue keeps its work order. A queued task shows the unfinished task it waits on.
- A finished task's leftover gate, and a gate whose session has not checkpointed for a day, no longer count as live work or a lane, and no longer hide a task from `TASK_IDLE`.
- `programme.cjs status` and its turn-end read use the same rule, so they always agree with the board.

### Added

- Readers for keys later releases write: `private.agent_uat.at`, several gate sessions on one assignment, `private.worked_at`, and the parent's `private.promises`.
