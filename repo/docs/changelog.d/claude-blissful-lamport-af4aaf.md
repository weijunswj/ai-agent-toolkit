### Added

- **A controller takeover has one list of steps.** The claim now says "Takeover claimed, not done yet" and lists nine steps in one order: queue numbers, open gate chats, orientation, findings, cloud sweep, CI check-up, memory tidy, governance table, ready merges. `programme.cjs takeover-steps` shows them and marks each done, or skipped with a reason; only the last mark says "Takeover done".
- **New plans and builds start last.** While a step is open, a new plan or build is refused (`TAKEOVER_OPEN`) with the steps left and the command. Reviews, fix rounds, a plan or build that replaces one of the same kind still at work, a task with queue number 0 and a start you ordered go on. A gate assigned before the claim can still be launched, and a Toolkit copy older than this release does not know the steps.
- **The chat that took over is told what is left (Claude Code).** Its turn end names the open steps, again after each mark and once an hour, until none is left, and so does the note after a compaction. A claim the app cut off at its time limit counts too. The chat it replaced, a chat that ran the claim for another controller and other chats are not stopped.

### Changed

- **One ending for a takeover.** The takeover playbook's "The ending" is the only place that says how a takeover message ends; the typed command and the how-to guide point there.
- **Permissions:** `programme.cjs takeover-steps` has its own permission line, so each computer shows one missing line until its Toolkit permissions are next added.

### Fixed

- **The governance check lists only cloud jobs that are here.** A scheduled job is listed only when its workflow files are on the default branch, and one whose copy has a finding says so. A job with only part of its files there is named as not running.
