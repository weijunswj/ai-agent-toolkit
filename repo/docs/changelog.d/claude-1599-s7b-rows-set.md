### Added

- `programme.cjs rows` sets a task's rows once its scope is confirmed: ids, slices, text, waits and the record that set them, refused without a `SCOPE-CONFIRMED` record, and a later set keeps every id and needs a newer record. `update --patch` cannot change them.
- A task with rows set shows them as a table under DONE WHEN, with `<done> of <rows>`; the hand-written list they replace leaves the page only while it is unchanged since the rows were set, else the page is held and keeps every word.

### Changed

- While the sweep does not yet tick rows from GitHub facts, every row reads not started, and the DONE WHEN checkbox checks leave a task with rows out.
- Until then a real `rows` write is refused (`ROWS_NOT_YET`); `--dry-run` checks the rows and shows what it would write. Row text is screened for personal data and attribution lines.
