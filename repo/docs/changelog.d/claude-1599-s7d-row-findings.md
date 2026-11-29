### Added

- `ROWS_CLAIM` names a PR whose `Rows:` line claims a row the task does not have or dropped, or that merged claiming a row its newest G2 verdict does not list; a fixed line or a record line on the task clears it.
- `ROWS_EDITED` says once that a hand edit to a task's rows table was put back from the state.
- A holder order can set a task's rows with a `rows` write, so a controller without a shell can too.

### Changed

- A task with rows is ready to close only once every row is done, dropped or moved; the owner's close offer waits for every row but the owner's own test, and a task closed with rows left names them.
