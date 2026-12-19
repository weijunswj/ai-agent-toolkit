### Changed

- **One list by queue number:** the programme graph lists every open task in one list by queue number, lowest first, whatever its status, then the latest 10 completed. The In progress list, the native sub-issues, the owner waits and the archive parts follow the same order. Status words keep their meaning, and a free lane takes the same task as before.
- **Open rows archive last, from the end of the list:** a page too long for GitHub moves completed and retired rows out first, then open rows with the highest queue numbers, in one part linked as `More open tasks`.
- **A ready close takes no plain ack:** `ack` of `READY_TO_CLOSE` is refused and names the ways on: close the task, add the rows still owed, record what it waits on as a blocker, or hand the close to the owner with `ack --owner`. A handed-over close reads `Owner: OK to close` on the page and shows with the owner's steps until the task closes or another merge lands. A readable blocker that is not the owner's holds the finding back until it is met, and the close is not handed over while the task lists one or a note.
- **Plainer lanes line after a compaction:** it says `started tasks with rows left`, not `held tasks`, which read like On hold.

### Fixed

- **A status word from another release keeps its place:** drawing one row on a page another Toolkit release drew no longer moves a status it does not know below the finished rows or blanks its Queue #.
- **A pull request's STATUS line counts only its own reviews:** it no longer says an earlier head was reviewed because another pull request of the same task was, and a reviewed one no longer reads `none yet` on a task with many pull requests.
- **Docs match the board:** the skill, the delivery guide and the enforcement map say what reads `IN PROGRESS` and `NEXT UP` now, a quiet live gate and an agent test started in the last day included.
