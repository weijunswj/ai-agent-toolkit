### Changed

- The programme board works every task's status out at render time from what sessions really do, in the owner's bands: `NOW · IN PROGRESS` while a session is at work (a checkpoint in the last 24 hours, a launch in the last 24 hours with no checkpoint yet, or a just-returned gate whose session is still open within 6 hours), `NOW · AWAITING SIGN-OFF` once every row is done and only the owner's UAT, a release, an owner step or the close is left, `NOW · BLOCKED` for a readable prerequisite not yet met or a decision the owner owes, and `NOW · PAUSED` with its reason for every other started task. `NOW · AGENT UAT` and `NOW · CLOSE CHECK` are gone, and no band is stored.
- A checkpoint is a gate's checkpoint journal, the controller's new `gate-session --seen` stamp, or, on a host that writes no journal (Codex, Claude Code cloud, Projects threads), the gate's recorded launch.
- The board never moves a task out of `NOW · IN PROGRESS` by itself: a gate with no checkpoint for a day stays there as `<gate> quiet since <time>, controller to confirm`, keeps its lane and raises `TASK_IDLE` at once, until the controller records it still working (`gate-session --seen`), paused or blocked.
- Bands sort in that order with the most recently updated row first inside each; the queue keeps its work order. A queued task shows the unfinished task it waits on.
- A finished task's leftover gate no longer counts as live work or a lane, and no longer hides a task from `TASK_IDLE`.
- `Ready: <prerequisites> met` counts only for the blockers the `UNBLOCKED` finding was raised for: a write that changes a task's blockers stamps when (a patch cannot set it), and the next full pass raises the finding again once the new ones are met. A resolved `UNBLOCKED` comes back whenever the blockers read met again.
- `programme.cjs status` and its turn-end read use the same rule, so they always agree with the board.

### Added

- Readers first: a finding or kept answer with a code this Toolkit does not know is read when well formed, shown by its code, and never resolved or rewritten here, nor dropped except by the kept answers' 400 cap; a refused state document says a newer Toolkit may have written it and to refresh Toolkit. New finding codes and keys switch on only once the binding's `min_toolkit` reaches the release with these readers.
- Readers for keys later releases write: `private.agent_uat.at`, several gate sessions on one assignment, a gate session's `seen_at`, `private.worked_at`, and the parent's `private.promises`.
