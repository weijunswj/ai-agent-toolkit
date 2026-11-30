### Added

- `programme.cjs rows --issue <n> --rebuild` sets back the rows a task page shows when its state lost them (a lost or emptied store): from the ROWS block, or from the table of a frozen page that was reopened, with the record its count line links. A block edited by hand is refused, and a frozen table counts only under its own intact mark.
- A refresh never draws away rows that a page shows and the state does not hold: it leaves the page as it is (a reopened frozen page stays unthawed) and raises `ROWS_LOST` until the rows are rebuilt.

### Changed

- Frozen pages are read by Toolkit 3.219.0 and later, so a repository whose binding sets `min_toolkit` to 3.219.0 or above now freezes a task page a day after the task closes.
