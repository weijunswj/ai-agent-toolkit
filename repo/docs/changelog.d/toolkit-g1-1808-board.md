### Added

- **Lanes on the board:** each row of the programme graph that is in progress counts the lanes on it now, such as `WORKING · IN PROGRESS · 2 lanes`, and names each one, a slice whose pull request only waits to land included. It is the lane cap's own count, so the page adds up to the lanes in use; the cap itself never shows on it.
- **A finished build nobody was told of is named:** when all checks of a builder's pull request have been finished for 15 minutes and its chat neither is at work nor has handed over, the controller's turn end names it once and the session waiter wakes the controller.
- **Quiet since:** a row in progress with no work for 3 hours ends with "quiet since" and the time, whatever its next step, unless it waits on the owner or a running check. A slice gone quiet says so beside whatever else its task waits on.

### Changed

- **Quiet after 3 hours, not a day:** one limit, read by every part of Toolkit that calls a build quiet. A chat that handed over, is parked, waits for the owner or stopped at a usage limit is not called quiet, and the board says which it is.
- **No separate sign-off status:** a task with only its sign-off left reads `WORKING · IN PROGRESS · 0 lanes` with what is due, in place of `AWAITING SIGN-OFF`.
- **"Blocked" only on a blocked task:** a task never started reads `QUEUED` with "Not started, waits on ..." instead of "Blocked: ...".
- **An open pull request says its step:** "Checks running" or "Fix due" where its checks or its review say so.

### Fixed

- **A blocked task takes no lane:** work on a task that another open task blocks is left out of the lane count, the start check, the queue list and the turn end, and counts again once unblocked. Nothing running is stopped, and no gate of such a task is named to interrupt for governance work.
- **Organisation repositories say what is due:** the cloud sweep's board reads the verdict a pull request's own author wrote, so it says "Merge due" or "Fix due" there too. Another account's verdict still counts for nothing, and landing findings stay held.
- **No internal codes on the board:** a verdict that could not be read is said in plain words.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the readers gate `CHAT_STOP_READERS_SINCE` and the gate session key `stopped` with its reasons, which older copies refuse.
