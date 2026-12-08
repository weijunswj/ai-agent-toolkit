### Changed

- **Required checks pinned to GitHub Actions:** the governance check now counts a required check as pinned only when it is pinned to GitHub Actions; a check pinned to another app is drift, like an unpinned one. Toolkit's ruleset is offered to fix a wrong pin only when that pin is in its own ruleset.
- **Setup confirms every required check:** after Toolkit adds or updates its default-branch ruleset, it says "read back" only when that ruleset holds every required check from the programme file, each pinned to GitHub Actions. A write that drops a check, or pins one to another app, is reported as written, not confirmed, and is tried again.

### Added

- **One run per commit (P7):** the governance check now flags a required check whose workflow can run twice on the same commit: a push to every or another branch, a tag push, both pull request events (each starts a run for the same commit), a manual, scheduled or chained run, or any other trigger beside pull requests, the merge queue and pushes to the default branch. `push: branches: [main]`, the form Toolkit's templates ship, is accepted in every repository. It is a workflow fix for the repository's controller (filed as a task, never a step by hand), and it does not hold back Toolkit's ruleset. An older plain-text workflow edited by hand, which the refresh leaves as it is, is named here.
