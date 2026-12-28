### Changed

- **Licence:** Toolkit is free to use for non-commercial purposes only, under the PolyForm Noncommercial License 1.0.0 in `LICENSE.md`. Parts from other projects keep their own licences.
- **The page names pull requests, not slices:** a task in progress reads `PR #<n> - G1 fix / PR #<m> - merge due`, one entry for each lane it counts, or `new plan - G0` and `new build - G1` before there is a pull request. A short note says why a lane is stuck or since when it is quiet. The graph, CURRENT and `status` use the same words.

### Fixed

- **Blocked work holds its lane:** a plan, build or review at work on a task another task blocks reads `WORKING · IN PROGRESS`, with its wait beside it, and counts as a lane on the page, at a start and in the turn-end check. With nobody at work the task reads `BLOCKED` and its idle pull request takes no lane, also when only the owner's test waits; once a review of it has passed, that wait never takes its lane, whatever its newest commit is. A chat gone quiet on a blocked task is raised for the controller like any other. A pull request that serves two tasks is one lane.
- **The next step is the right one:** `merge due` shows only while the checks are green, and a failed or running check is named instead. After a failed review the page says `G1 fix due` until a builder is on it. A review refused at the lane limit because its task is blocked says so.
- **Waits on the owner's test:** a blocker on a whole task whose words are about the owner's test is refused with the form that holds only that test.
