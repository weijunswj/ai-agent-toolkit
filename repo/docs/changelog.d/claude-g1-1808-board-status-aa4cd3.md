### Changed

- **The programme board says what each started task is doing:** `WORKING · IN PROGRESS` now covers a task whose own pull request is open in checks, review or landing (its row reads `PR #<n> open: checks or review` when nothing else is due), as well as a session at work. `WORKING · NEXT UP` replaces `WORKING · LANE HELD` for started work with nothing running, and `WORKING · ON HOLD` replaces `WORKING · PAUSED`, used only for a task on hold or set back to planned.
- **Page order:** in progress, next up, awaiting sign-off, blocked, queued, then on hold, each by queue number. A free slot never takes a task on hold.
- **Blocked tasks show a due merge:** a `BLOCKED` row whose own pull request has a passing review at its head adds `Merge due: PR #<n>`.
- **CURRENT names only open pull requests:** the In progress list leaves out a merged or closed pull request beside new work, lists tasks whose pull request is open, and does not name the same pull request twice.
