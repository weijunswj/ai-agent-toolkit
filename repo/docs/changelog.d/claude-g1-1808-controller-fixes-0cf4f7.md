### Added

- **A fix round checks for siblings of each finding:** after a review that owes fixes, the gate rules now ask the builder to write in the pull request the rule each finding broke and to check the rest of the pull request against it before returning. The controller's rules, the Projects briefs and the turn-end check ask for it wherever a fix round is briefed.

### Changed

- **The turn-end check reports a failed GitHub read only when it keeps failing:** the owner sees the note once, after three turn ends in a row with a failed read, instead of at the first one. It now names the cause: timed out, the HTTP status, `gh` not signed in or no answer. The agent still reads it in any stop of that turn end, one for the reply format alone included.

### Fixed

- **Closing an old assignment no longer locks a builder that works on:** `programme.cjs gate-session --closed` leaves a chat open while it has live work under another assignment and says so, and recording a live assignment for a chat closed earlier opens it again unless a successor already holds its branch. Before, every later push from that chat was refused. When that work cannot be read, the chat stays open and the answer says what could not be read, instead of calling it at work. A chat with no live work is still closed and cannot push.
- **No close or archive is asked for a chat still at work:** the programme sweep raises no `CLOSE_DUE` for an old assignment while its chat has live work on the same task. For a chat that went on under another task the sweep still raises it, and the turn-end check leaves it out, as it does in its finished side sessions. Live work means the task's live assignment, an open pull request that could be that chat's own, or a UAT still owed on one; an assignment merely left open on record no longer hides a finished chat. The takeover list names such a chat for archive under each of its assignments, instead of also asking for a message to it.
- **The turn-end live read makes one GitHub call fewer:** the signed-in login comes with the read of the open pull requests, so the read finishes sooner inside its 8 seconds.
- **The turn-end live read asks GitHub for each comparison once:** checking whether a G2 PASS still stands after `main` was merged in no longer fetches the same comparison again for one pull request or for several that merged the same `main`. When the 8 seconds pass during those checks, everything read before them is still used, and only the pull requests left unfinished go unchecked: the agent reads one line naming them and why, the owner is told nothing, and they are no longer listed as owing a delta review. The merge train's `find` gains the same saving.
