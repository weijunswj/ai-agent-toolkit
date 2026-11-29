### Added

- Blocked tasks are rechecked on every sweep pass. A blocker that starts with `task #<n>:`, `pr #<n>:`, `toolkit <x.y.z>:` or `owner #<n> after <YYYY-MM-DD>:` raises the work-queue finding `UNBLOCKED` once what it names is true (the task closed, the PR merged, the version released, the owner's record posted), so the controller resumes the task in the next free lane. A blocker written as free text raises `BLOCKED_RECHECK`, which comes back each day for a hand recheck.
- `programme.cjs status --turn-end` is the controller's turn-end read: each `NOW · BLOCKED` task's blockers checked live, with a `toolkit` blocker checked against the Toolkit copy the app loads for a new chat, and the open findings it must answer. It writes nothing.
