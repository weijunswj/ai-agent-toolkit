### Added

- **A DONE WHEN row keeps its number for good:** a task page now shows each row's number before its text (`**12.**`), and that number is what a pull request's `Rows #<n>:` line names. Adding, removing or moving rows never changes it, and the number of a row that left the page is not used again. It used to be the row's place on the page, so a row added or removed above it made a `Rows` line name another row.
- **Pages get their numbers by themselves:** the first `row-write` change on a page gives each row its present place as its number, so a `Rows` line that was right stays right. `row-write --number` does only that, a task filed with `file` has them from the start, and a page with no numbers is read by place as before. A page close to its 60,000 characters gets none until it is shorter.
- **Name a row by its number:** `row-write --tick 12`, `--untick`, `--reword` and `--move` take it in place of words, and `--add` answers with the numbers of the new rows.

### Fixed

- **A pull request for two tasks no longer mixes up their rows:** the review's rows are read for each task from that task's own `Rows #<task>:` line, so row 5 of one task never settles row 5 of the other.
- **Row edits say less that is wrong:** `row-write` names a like row of another edit only when it is still on the page, and no longer says it is done when putting an edit back left both its own row and a newer wording of it there.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** task pages get row numbers only after that (`ROW_NUMBERS_READERS_SINCE`). An older copy counts rows by their place, so on a numbered page it can take a `Rows` line for another row.
