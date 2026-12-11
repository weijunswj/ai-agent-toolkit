### Added

- **A started task stays its lane's home through a real BLOCKED:** while a home waits on another task or pull request it lends its lane (`lane lent to #<n>` on the board). Under a lane cap, a start that fits only on that lent lane records whose lane it borrowed (`private.lane_borrow`, written only by `assign` and `reopen`). When the home unblocks it is the first pick again, and once the borrowed gate ends the borrower holds no lane and is the first pick for the next free lane (`Lane went back to #<home>`); its next start on a free lane drops the record. `show --queue` and the turn-end free-lane line read the same order. A home waiting only on CI, a review, a landing, a slot or the owner lends nothing, and with no lane cap nothing is borrowed.

### Changed

- **The programme graph leads each row with one plain state:** the Status cell now starts with `WORKING`, `BLOCKED`, `COMPLETED` or `RETIRED` (or `QUEUED` for a task not started), with any tag under `WORKING`: `WORKING · IN PROGRESS`, `WORKING · AWAITING SIGN-OFF`, `WORKING · LANE HELD`, `WORKING · PAUSED` and plain `BLOCKED` replace the `NOW · ...` words. Archive parts keep their group names, so no archive comment is posted again. An older Toolkit copy that redraws one row still writes the old words until the next full pass redraws the page.
