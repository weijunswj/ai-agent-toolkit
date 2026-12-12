### Added

- **Toolkit's tests run in their own workflow, Toolkit Tests:** `.github/workflows/toolkit-tests.yml` runs the test files in legs on Linux and Windows, and its `tests-gate` job proves each system ran every test file exactly once with no failure, no unclaimed test and no file over its time budget. Its `tests` job, the check to make required, fails unless the `tests-gate` job passed. The workflow is rendered (`node repo/scripts/toolkit-tests-workflow.cjs --write`) from one template, `repo/contracts/ci/toolkit-tests.yml`, and the repository's test config; `--check` fails on any difference except a Dependabot pin update, so a narrowed command, a masked exit code, a matrix edit or a leg that ignores its leg cannot slip in.
- **One test config, `.github/toolkit-tests.json`:** it replaces the shard manifest and holds the runner pieces Toolkit binds, the unclaimed-test ignores, the legs, budgets and measured times, a `setup` switch (each leg runs the repository's `.github/actions/toolkit-test-setup` action) and the Linux legs' service containers and secret names. Its reader is default-deny, and no value it accepts can carry a quote, an expression or a line break into the workflow. The legs reach the workflow through its route job, so adding or moving a leg needs no new render.

### Changed

- **Validate keeps the repository checks:** the clock-ahead run, the hook pack, the closure check and the gate's command list stay in `validate.yml`, whose `gate` job now checks only the jobs left there (`run-tests.cjs --verify-jobs gate`). The required `validate` job also waits for the Toolkit Tests run on the same commit and fails unless its `tests` job passed, so a failed test still fails the required check until the owner makes `tests` a required check of its own.
- **Light runs on a title or body edit work in both workflows:** each reuses its own earlier run's results only when that run tested the same code; Validate now names its tested commit through the clock-ahead summary it uploads.
- **Unclaimed-test ignores for a line in a file name its tool:** an ignore for a finding read from a file's content (a dependency, a jest key, a package.json script, a CI line) now answers it only when it names that finding's tool (`script:<name>` for a script), and each such finding prints its ignore key, so an ignore for one tool's line never hides a later, different test step in the same file.
- **The timing refresh, the spread measurement and the CI check-up read the new config and Toolkit Tests runs.**

### Tests

- **Drift guards for both workflows:** every narrowing and masking case runs against the rendered Toolkit Tests workflow and against `validate.yml`, also after a Dependabot update of each pinned action; new tests cover the render (services, setup, secrets and a governed copy's pinned Toolkit checkout), the config reader's hostile inputs, the setup action guard, the route's leg lists, the Toolkit Tests result read and the light route for both workflows.
