### Changed

- Finished-task tidy-up comes with governance: wherever the merged programme file has governance enabled, the sweep unlinks finished tasks from the parent and reopens or completes the parent as its native tree says, with no option. Governance off or a version 1 programme file allows neither.
- The `parent_lifecycle` and `detach_finished_children` programme file keys are retired: a file that still carries them stays valid, nothing reads them, and the next programme file change drops them.

### Fixed

- A pass that reopens or completes the parent, or could not read the parent's native tree, no longer unlinks finished tasks in the same pass. The unlinks moved the tree the parent write was planned against, so the write stayed unconfirmed for two passes, and once every task was unlinked a finished parent never completed.
- A finished task is unlinked before its page freezes: an unlink still to land, or one a pass held back, holds the freeze, so a failed unlink or a pass that ran out of time never leaves a frozen task under its parent.
