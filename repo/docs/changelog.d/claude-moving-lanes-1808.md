### Added

- **Two new statuses on the programme page:** `WAITING MERGE` is a finished and reviewed pull request with only its landing left, and `UNBLOCKED` is a started task whose blocker is gone, or whose returned build or failed review waited 6 hours for its next step. Neither holds a lane.
- **The page says what each open pull request waits for:** running, failed or missing checks, a draft, a conflict with main, the train it is in, or the owner's OK. `merge due` now shows only where the last refresh read that it can merge: its `UAT:` line, its agent test line, no version number of its own and not thrown out of a train too. Otherwise the page names what is missing. It can still show for one whose review ran on another route than the pinned one, or that another account opened.

### Changed

- **A lane is held only by work that moves:** a plan, build, fix round or review at work, checks that run, or a landing under way. Finished, parked, blocked and just unblocked work holds none, and a merge train holds one lane for all its members. Only `IN PROGRESS` rows show a lane count.
- **A lane that opens takes one task:** `WAITING MERGE` first, then `UNBLOCKED`, then new work, each by queue number. A new plan or build that passes a finished pull request is refused and told to land it first.
- **`QUEUED` is gone from the page:** a task never started reads `NEXT UP`, or `BLOCKED` while something holds it.
- **A task reads `IN PROGRESS` while it lands:** from the first push of its landing until it merges, also each member of a merge train. With only the owner's OK left, or after 6 hours with no push outside a train, it reads `WAITING MERGE` again and gives its lane back. One that lands by itself and brings its own version number, or whose review is older than its last push, holds its lane for those 6 hours also while it waits only for the owner.
- **Landings come first with or without a merge train:** with trains off or not read, each finished pull request is landed by itself, by queue number, before other work.
- **One landing for all finished work:** a lane that opens takes every finished pull request that can land together, up to 9, in one merge train. One that cannot join is named with its reason and keeps waiting: also a draft that clashes with main or waits for the owner.
- **The limit of 9 open pull requests is gone:** this computer's live lane cap alone decides how many builds run, so finished pull requests that wait for the owner no longer stop a new build. A ready pull request still holds the next build of its own task, and a merge train still takes at most 9.
- **`toolkit-merge-train.cjs ready` replaces `load`:** it lists the pull requests ready to land and the task each holds. `find` no longer prints a load line.
- **A task whose pull request a train threw out is offered again once it is held on purpose:** the turn-end check now agrees with the start check.
- **What the board offers can be started:** the page, the next pick, the start check, the to-do list and the turn-end check now ask one rule what holds a task. A finished pull request beside a note in plain words is landed, and a task that a start is refused for is always named by the pick.
- **Full lanes that a refresh would free say so:** where checks nobody has read hold a lane, the refusal gives the command to run.
- **A blocker that is over is always named:** a task that still lists a closed task or a merged pull request beside a note or another blocker gets `BOARD_ROW_STALE` whatever its row shows, also with a build at work or on hold. It never reads `UNBLOCKED` while a note in plain words is left to read.
- **A build on a task completed before holds its lane:** the lane count left it out.
- **A freed task waits for a free lane, whatever it waited on:** the turn-end check no longer says that a task freed by its own pull request goes on in its own lane.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the page statuses `WAITING MERGE` and `UNBLOCKED` and counts lanes by the new rule. An older copy still reads every record, but it would draw the old statuses again and count finished pull requests as lanes.
