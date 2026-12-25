### Added

- **Open rows nobody checked are listed:** an open DONE WHEN row that no open pull request or gate at work covers, and that has no check on record in the last 7 days, is now listed for the controller, one entry per task. Until now a row settled by an email, an owner decision or a live step stayed open with no word. Rows that wait on a person, a reply, a date or a live step come first.
- **`row-write --confirm`:** confirms several rows as still open with one reason. A row that waits to be built is then left out until it is reworded; any other comes back after 7 days. A controller takeover lists every such task once, with the rows waiting to be built as a count. A page or list that could not be read is said as unread, and so is a task no refresh has looked at yet.

### Fixed

- **An owner test nobody could read stays owed:** the programme page no longer says "Controller: close it" while the owner's test, its result or the task's merged pull requests have not been read. A controller command on the task no longer turns an owed test into a close, and the newest merged pull request is the one judged.
- **Accounts left unread are asked about first:** when a refresh runs out of requests before it knows who may write here, the next refresh starts with those accounts, so running it again helps.
- **A decision that is left out is said:** a decision by someone who has left, or whose account is gone, is now named as left out on the task page and in the handover file, where it used to drop out with no word.

### Older copies must update

- **Governed repositories raise min_toolkit to this release before open rows are listed:** it adds the finding code `ROWS_UNCHECKED` and the readers gate `ROW_CHECKS_READERS_SINCE`, and the schema fields `uncheckedFacts`, `rowRuns`, `diagnostics`, `first`, `rest`, `more`, `loose`, `gate` (always `true`), `unread`, `page` and `prs` that go with it.
