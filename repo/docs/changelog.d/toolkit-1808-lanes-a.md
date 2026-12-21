### Added

- **Starts keep the queue order:** `programme.cjs assign` and `reopen` refuse a new plan or build while a task with a lower queue number can start with nothing at work on it (`QUEUE_ORDER`), and name that task. Reviews, fix rounds, repeated orders and a successor of a same-role gate still at work never wait; `--supersede` over a returned gate or another role's gate does not get a start past the queue. Where the owner ordered a start ahead of the queue, `--queue-skip <the owner's decision record ID>` lets it through, and the gate log keeps that ID.

### Changed

- **Free lanes follow the queue number alone:** a task already at work keeps its place in the pick and takes another conflict-free slice beside its running one, as many as it has, before the next task. No lane goes back to a task of its own: after each pull request the next free lane goes to the top of the queue again.
- **Plain fill instructions:** the turn-end owed check, the takeover start list and `show --queue` say to fill free lanes from the lowest queue number that can start, a task at work first for another slice, then the next task. At the lane cap, the refusal names where the next free lane goes.
