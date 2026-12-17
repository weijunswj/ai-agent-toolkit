### Added

- **A quiet controller chat wakes when a session it started returns (Claude desktop app):** the app continues a chat by itself only once none of its sessions is working, so a ready builder could wait hours for the others. While sessions are at work, the turn-end check now asks the controller to run one waiter in the background (`node repo/scripts/toolkit-claude-session-waiter.cjs`). It ends when a session returns, which opens a turn with what came back and its next step. One waiter serves the whole chat, a newer one replaces an older one, and after 2 hours with no return it says which sessions are still at work. It replaces the per-session wake steps a gate launch used to print.

### Fixed

- **A question the open-questions list cannot keep is said:** a reply that asks the owner to choose in another shape (no number, no question mark, small letters, all on one line), or an end-of-turn box with fewer than two reply buttons, goes back to the controller once, with the shape that is kept and the command that keeps it.
- **A session still at work is not listed as a result:** when the app marks a turn as ended and the same turn goes on, the turn-end check now reads the session's transcript past that mark and counts it as at work, until it has been silent for 2 hours.
