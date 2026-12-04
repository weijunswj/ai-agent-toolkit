### Fixed

- **A started agent UAT cannot go stale unseen:** the sweep's board self-check (`BOARD_ROW_STALE`) now names a task whose agent UAT was recorded started more than 24 hours ago with no result, or with no start time recorded, so the controller records the result, restarts it or disposes it with the reason. Before, such a row read "UAT owed, started" for days with no finding.
