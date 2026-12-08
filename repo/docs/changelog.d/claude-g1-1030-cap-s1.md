### Added

- **Ready PRs land before new builds, and past 8 open PRs new builds wait:** in every repository with Toolkit's GitHub governance on, `programme.cjs assign` and `reopen` refuse a new G1 build while a ready pull request waits to land (`LAND_FIRST`, naming each one and its `toolkit-merge-train.cjs find --pr <n>` step) or while open task work is at 8 (`OPEN_PR_CAP`, naming the count and what counts). Nothing is written, and there is no override or setting: land pull requests to go on. A ready pull request whose landing finding the controller disposed at its head holds nothing.
- **What counts toward the 8:** every open task pull request (drafts, ones waiting on the owner's merge and ones held on purpose included) plus each G1 build with no pull request yet. Merge trains, bots' pull requests (dependency updates included), the programme file update and shard timings branches, and forks never count.
- **Fix rounds always start:** `assign --for-pr <n>` (and `reopen --assignment <id> --for-pr <n>`, or `for-pr` in a holder order) names the open pull request a G1 fix round, main merge or CI fix works on; it must be the task's own open pull request from this repository. G0, G2 and a successor that supersedes a live G1 always start. A live read that fails refuses only the G1 build (`READ_FAILED`).

### Older copies must update

- **Copies before this release do not hold the open-PR cap:** they assign new G1 builds past `OPEN_PR_CAP` and beside a ready pull request (`LAND_FIRST`), and they refuse a holder order whose `assign` or `reopen` carries `for-pr`.
