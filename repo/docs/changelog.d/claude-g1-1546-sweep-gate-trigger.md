### Fixed

- The programme sweep gate starts on pull requests again. GitHub now blocks `pull_request_target` by default on public repositories, so every pull request's gate run failed at start and only the hourly start and the run after each merge kept the board current. The gate now uses `pull_request` and skips a pull request from a fork before a runner starts; it still checks out only its own script from main. Its script still treats `pull_request_target` as pull request activity for gate copies not yet refreshed.

### Added

- The daily governance check also reads the recent runs of the Toolkit's own cloud workflows in a governed repository. When GitHub stopped the newest run for an event before any job started, each session start there carries one line naming the workflow, the event, since when and the run, for the agent to read GitHub's reason and fix it at the root. The line ends when that event starts again, or when the workflow's file no longer triggers on it or is gone.
- A test fails when any workflow the Toolkit runs or ships uses `pull_request_target`.
