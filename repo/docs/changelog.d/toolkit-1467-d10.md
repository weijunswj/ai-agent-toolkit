### Fixed

- **Text after a comment's closing line is read:** when a comment runs over several lines, the text the page shows after its `-->` on the closing line is now read by both readers, as it already was on a one-line comment. In the limits section it is an entry that never holds, as is any entry holding a comment's `-->`, so an approval written after a comment that began earlier in a paragraph never holds either; under DONE WHEN or ROWS a checkbox written there counts as an unticked row.
- **Empty comments hide nothing:** `<!-->` and `<!--->` are whole comments, so the lines after them are read as page text instead of being skipped up to the next `-->`.
- **Progress and the close step check the limit's record:** an accepted known limit whose owner record does not hold (a mistyped record ID, a record that is not the owner's) now counts as an open row in the task's Progress count, and the board no longer says `Controller: close it` for that task. Both now agree with `LIMIT_NOT_HOLDING` and the ready-to-close check.

### Changed

- **Size caps sit just under real harness limits:** the combined Codex instruction check now caps at 95% of Codex's 65,536-byte limit, and a new check keeps the user CLAUDE.md (a realistic own section plus the Toolkit global block) and root AGENTS.md under 95% of the 40,000 characters at which Claude Code starts its startup size warning.
