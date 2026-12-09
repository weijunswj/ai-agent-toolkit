### Programme

- **Accepted known limits on task pages:** a finding the owner parks instead of fixing goes in a new `## ACCEPTED KNOWN LIMITS` section, right after DONE WHEN. Each entry names the owner's record comment on that task and the doc line that writes the limit down. An entry that holds never blocks closing the task and is never a DONE WHEN row. Entries may be bullets, numbered items or a paragraph that names a review finding, an owner record or a doc line; one with an HTML comment never holds. One with no owner record, a record on another issue or a record that is not the owner's counts as an open row: the sweep holds READY_TO_CLOSE and OWNER_OK_CLOSE for it, raises CLOSED_ROWS_UNTICKED on a task closed with it, and counts it in the Progress total.
- **A parked finding lands its pull request:** the landing read (`find`, LAND_DUE and the board) counts a review finding parked as an accepted known limit as handled, as it does a row.
- **Page layout keeps the section in place:** the page layout reads ACCEPTED KNOWN LIMITS as its own part after DONE WHEN, so a task with rows set no longer holds its page when a limit is added, and a section written lower down moves up to its place.

### Rules

- **Long waits in the background:** the global rules now say to run long waits (CI watches, builds, slow record writes) in the background where the host supports it, so a user message sent mid-turn is not held.
- **No Toolkit byte caps on always-loaded text:** the per-file caps on the global rules, governed rules, root AGENTS.md and the controller files, and the census startup-text budget, are gone. The check that the user and repository instruction files fit Codex's raised limit stays.
