### Added

- **A fix round checks for siblings of each finding:** after a review that owes fixes, the gate rules now ask the builder to write in the pull request the rule each finding broke and to check the rest of the pull request against it before returning. The controller's rules, the Projects briefs and the turn-end check ask for it wherever a fix round is briefed.

### Changed

- **The turn-end check reports a failed GitHub read only when it keeps failing:** the owner sees the note once, after three turn ends in a row with a failed read, instead of at the first one. It now names the cause: timed out, the HTTP status, `gh` not signed in or no answer. The agent still reads it in any stop of that turn end.

### Fixed

- **Closing an old assignment no longer locks a builder that works on:** `programme.cjs gate-session --closed` leaves a chat open while it works under another live assignment and says so, and recording a live assignment for a chat closed earlier opens it again unless a successor already holds its branch. Before, every later push from that chat was refused. A chat with no live assignment is still closed and cannot push.
- **No close or archive is asked for a chat still at work:** the programme sweep raises no `CLOSE_DUE` for an old assignment whose chat carries on under a newer one, and the turn-end check leaves that chat out of its closes and its finished side sessions.
- **The turn-end live read makes one GitHub call fewer:** the signed-in login comes with the read of the open pull requests, so the read finishes sooner inside its 8 seconds.
