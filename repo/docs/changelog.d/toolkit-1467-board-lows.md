### Fixed

- **Rows lines name rows past 99:** a pull request body, a record comment or a G2 verdict can name DONE WHEN row 100 to 999 (`Rows #1467: 101`), so a task page with more than 99 rows can have its later rows ticked when due.
- **The landing finder reads a pull request named in Refs as no task page:** `find` now reads a number a pull request body names the same way the sweep does, so row tags quoted in another pull request's body never decide whether a pull request lands.
- **A task waiting on its own open pull request is never the free-lane pick:** on hold or with every row ticked, it keeps its place in the pick order while that pull request is in CI or review.
- **A wait on another task's pull request blocks:** a pull request a task's page lists is its own only when no other unfinished task tracks it, so a wait on a shared pull request that another task tracks frees the lane instead of holding it.
- **A held row shows its note and goes stale when its own pull request merges:** a `NOW · LANE HELD` row waiting on its own pull request also shows any free-text note beside it (`Note: ...`), and `BOARD_ROW_STALE` names the row once that pull request merges.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** `Rows:` lines may name row ids from 100 to 999, which older copies read as a bad rows line.
