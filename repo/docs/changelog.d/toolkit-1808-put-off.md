### Added

- **Work that is due can no longer be put off day after day:** `ack` on a stale next step used to be taken again each time the last one ran out, and unticked rows or a stale board row could be disposed of with any reason. A second `ack` in a row, or such a `dispose`, is now refused unless the task lists a blocker that is read as not met yet. The refusal names the work that clears the finding. A blocker that could not be read is said as unread, and the same command can be run again.
- **A stale next step that was set and went stale again is a new finding:** it no longer keeps the answer given for the earlier step, also when no refresh ran in between.
- **The rows check says when it passed over a comment:** a comment with a rows line that did not count for a merged pull request is named in the unticked rows finding with its link and the one reason: its author, made before the merge, no record ID, more than one pull request, the pull request not named as `PR #<n>` (or none named at all), or a rows line that does not read. None of its words are shown, and a counted record after it hides the note. Comments that could not be read are said as unread.

### Fixed

- **Reconciler guide:** a merge train opened while a builder is at work stays quiet while its members are open at their reviewed heads, and comes up only once a member has moved on.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the readers gate `NOT_COUNTED_READERS_SINCE` and what waits for it in the `diagnostics` of `ROWS_UNTICKED`, which older copies refuse: `notes` (`pr`, `url` and `why` as `author`, `early`, `untagged`, `several`, `unnamed` or `unreadable`) and `comments` (`unread`).
