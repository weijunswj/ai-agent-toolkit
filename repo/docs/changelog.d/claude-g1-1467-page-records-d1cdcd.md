### Added

- **`programme.cjs row-write`:** the one way a controller adds, ticks, unticks, rewords or moves a DONE WHEN row of an open task page. GitHub's issue edit replaces the whole page and takes no version to compare, so two edits a second apart could drop each other's rows and leave a task reading as all done. The command reads the page just before it writes, checks GitHub's own edit list after, puts back any edit it replaced with both changes on the page, and reads the page once more. An edit it cannot show it kept, such as one that may have been made from an older page, is named in an error, never called kept. The same command again finishes a run that was cut off. A holder order carries it too, and the controller rules say to use it instead of `gh issue edit`.

### Fixed

- **One reader of what GitHub shows:** task page rows, accepted known limits, review finding tags and the `Agent UAT:` and `UAT:` lines of a pull request body are now read by one reader of GitHub's own page rules (`github-page.cjs`), checked against GitHub's rendering. Before, each had its own rules, so a row after a code fence, comment or heading in an unusual place could be skipped or counted while hidden.
- **A page that cannot be read for certain is never all done:** a comment that never ends, an unclosed tag or the like counts as one open row, in `status` too, and the command, the sweep and the review checks name the line.
- **Agent UAT lines in quotes:** a line GitHub shows inside a quote, a footnote, code or other HTML no longer passes (the owner's `UAT:` line the same), and a visible `Agent UAT: FAILED` line in a bullet, heading, table or bold text now counts.
- **Whole-page writes put back an edit made at that moment:** `shape`, `mark-archive` and `done-when-rows --apply` no longer drop an edit that lands between their last read and their write.
- **A review verdict written and posted in one command is read:** the check that keeps a review chat to one verdict read the body file before the same command wrote it, so a second verdict for another head went through. It now reads what the command writes, and refuses when an earlier part may write the file in a way it cannot read.
