### Fixed

- **Ready to close reads the task page:** a task with no rows set is no longer reported ready to close while its page still has an unticked DONE WHEN row; once every row there is ticked it is reported as before.
- **Unblocked within one sweep:** a started task blocked on `task #n` or `pr #n` is read by the next sweep after that issue or pull request changes, so it is reported unblocked within one pass instead of on its rotation turn up to twelve passes later.
- **The sign-off cell says what the close waits on:** a task awaiting sign-off with nothing owed reads `Kept open: <reason>` when it is kept open on purpose, else `Controller: close it`, instead of `Close: every row done`.
- **Builders of stacked pull requests:** the turn-end check knows the builder of every open pull request a task has, not only the one it tracks, so a fix owed on a stacked pull request names who owes it. A task whose tracked pull request merged or closed now follows its newest open pull request, the top of a stack, where it used to keep the old one while two were open.

### Added

- **The board checks itself:** each sweep compares every NOW row with what it already read and raises a `BOARD_ROW_STALE` work-queue finding when the row contradicts it: blocked on a task that closed or a pull request that merged, `Controller: close it` while the newest merged pull request still owes the owner's test, or a row older than its issue's close or its pull request's merge.
