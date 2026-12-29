### Added

- **Two new statuses on the programme page:** `WAITING MERGE` is a finished and reviewed pull request with only its landing left, and `UNBLOCKED` is a started task whose blocker is gone. Neither holds a lane.
- **The page says what each open pull request waits for:** running, failed or missing checks, a draft, a conflict with main, the train it is in, or the owner's OK. `merge due` now shows only for one that can merge now.

### Changed

- **A lane is held only by work that moves:** a plan, build, fix round or review at work, checks that run, or a landing under way. Finished, parked, blocked and just unblocked work holds none, and a merge train holds one lane for all its members. Only `IN PROGRESS` rows show a lane count.
- **A lane that opens takes one task:** `WAITING MERGE` first, then `UNBLOCKED`, then new work, each by queue number. A new plan or build that passes a finished pull request is refused and told to land it first.
- **One landing for all finished work:** a lane that opens takes every finished pull request that can land together, up to 9, in one merge train. One that cannot join is named with its reason and keeps waiting.
- **The limit of 9 open pull requests is gone:** this computer's live lane cap alone decides how many builds run, so finished pull requests that wait for the owner no longer stop a new build. A ready pull request still holds the next build of its own task, and a merge train still takes at most 9.
- **`toolkit-merge-train.cjs ready` replaces `load`:** it lists the pull requests ready to land and the task each holds. `find` no longer prints a load line.
- **A task whose pull request a train threw out is offered again once it is held on purpose:** the turn-end check now agrees with the start check.
- **A build on a task completed before holds its lane:** the lane count left it out.
- **A freed task waits for a free lane, whatever it waited on:** the turn-end check no longer says that a task freed by its own pull request goes on in its own lane.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the page statuses `WAITING MERGE` and `UNBLOCKED` and counts lanes by the new rule. An older copy still reads every record, but it would draw the old statuses again and count finished pull requests as lanes.
