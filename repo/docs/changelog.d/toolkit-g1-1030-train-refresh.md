Title: Merge trains keep up with main

### Added

- **A rebuilt merge train closes the pull request it replaces:** `toolkit-merge-train.cjs close-replaced` closes the old train pull request with a comment naming the new one, once the new one is open and holds every member at the same or a newer reviewed head, or the reason one was left out is recorded. It closes nothing but the open train of the signed-in account that the rebuild named, never a member or a train the new one stacks on, and leaves the branch.

### Changed

- **A merge train with its version bump takes a newer main:** when another landing gets in first, `catchup` reverts the bump, merges main in and bumps once again, so the same pull request goes on with every member at its reviewed head. A conflict is refused, and `land` and `join` name this step instead of a rebuild.
- **A merge train that needs a new head takes joiners:** a train that still owes its catch-up with main, or that GitHub blocks though its listed checks passed, no longer sends the next ready pull request to one more train.

### Fixed

- **A merge train GitHub blocks no longer reads as ready:** `find` and `land` read GitHub's own answer beside the repository's listed checks, so a check only GitHub requires counts too, and `land` names the way out.
- **A merge train step that fails part way can be run again:** `build`, `join`, `catchup` and `eject` now change the train's branch and its manifest together or not at all.
