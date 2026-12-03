### Changed

- Finished-task tidy-up comes with governance: wherever the merged programme file has governance enabled, the sweep unlinks finished tasks from the parent and reopens or completes the parent as its native tree says, with no option. Governance off or a version 1 programme file allows neither.
- The `parent_lifecycle` and `detach_finished_children` programme file keys are retired: a file that still carries them stays valid, nothing reads them, and the next programme file change drops them.

### Fixed

- A pass that reopens or completes the parent no longer unlinks finished tasks in the same pass. The unlinks moved the tree the parent write was planned against, so the write stayed unconfirmed for two passes, and once every task was unlinked a finished parent never completed.
- Unlinking a finished task no longer holds its page freeze for a pass: the unlink changes the parent's list, never the task's page.
