### Added

- **A change put off by the programme sweep's one-hour wait now gets its own catch-up start.** GitHub runs the hourly start many hours late, so such a change could wait most of a day. The sweep gate now asks for one start of itself, which waits on its runner until just over an hour after the last sweep and then decides as the hourly start does, so the change reaches the sweep in about 65 minutes at most. One waits at a time, it never asks for another, and it holds up no pull request's check. Governed repositories get it with their next Toolkit files refresh (cloud workflow layout 2); until then their gate keeps working and says so in a notice.

### Changed

- **Required checks that wait for other jobs always run, so a cancelled run cannot pass them.** GitHub counts a skipped required check as passed. The Validate workflow's `validate` job and the Toolkit Tests workflow's `tests` job now run with `if: ${{ always() }}`, check results only and have a 5-minute timeout. Waiting for the Toolkit Tests result moved from `validate` into a new `tests-result` job it needs, because cancelling a run does not stop a running `always()` job. That job names the jobs it needs in its own condition, so a title or body edit, whose run skips the test jobs, does not skip it as well. The sharding playbook, the secure CI/CD prompt, the CI check-up's advice and the governance check's fix all name this shape.
- **The CI check-up says what a skipped required check really does.** Its `speed.edits` row said such a check never passes; GitHub counts it as passed. It also raises a job with no condition of its own anywhere after a job that an edit skips, not only right after it, and gives the condition to add.
- **`actions/setup-node` is 7.2.0 in every workflow and workflow template.**
- **The validation strategy lists the personal data guard, its push scan and sweep, and the plain-text check.**
