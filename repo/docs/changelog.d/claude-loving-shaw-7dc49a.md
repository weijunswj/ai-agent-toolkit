Title: Blockers on one row, and checked closes

### Added

- **Blockers on one row:** a blocker can wait for a single DONE WHEN row of another task, `task #<n> row 5: ...` (its number or its bold label). It clears when that row is ticked, and a renamed, removed, dropped or moved row says it can never be met. `update` refuses a whole-task blocker whose words name one row, and gives the row form to write. It also refuses a blocker on a task that does not exist.
- **Blockers that hold only a part:** any blocker can name what it holds, `... holds rows 5, 6: ...` or `... holds the owner test: ...`. The rest of the task keeps its place in the pick order, its line says which part waits, and a held owner test stays off the owner's list until the blocker is removed. A task that waits for the whole of another open task still reads BLOCKED as a whole.
- **FIX items at the close:** a task that is ready to close now quotes each item of its FIX part, so work named only there is checked against the rows. The closing story of such a task needs a line that starts `FIX checked:`.

### Changed

- **Keeping a finished task open:** the ready-to-close reminder is dismissed only with the owner's own recorded decision that the task stays open, which Toolkit reads on GitHub. A decision recorded on the programme's parent counts only when it names the task.

### Fixed

- **Due closes in sight:** a blocker that can never be met, one on something that does not exist included, no longer hides a task that is ready to close.
- **Reviews that came back:** a pull request's STATUS line counts a review that was returned but not recorded yet, so it no longer reads `none yet` after a push.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the readers gate `BLOCKER_PARTS_READERS_SINCE`, the row and part forms of a blocker and the private field `open_rows`. Older copies take those blockers for free text. Nothing writes them until min_toolkit is this release.
