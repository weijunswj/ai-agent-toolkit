### Changed

- **Licence:** Toolkit is free to use for non-commercial purposes only, under the PolyForm Noncommercial License 1.0.0 in `LICENSE.md`. Parts from other projects keep their own licences.

### Fixed

- **Blocked work holds its lane:** a plan, build or review at work on a task another task blocks reads `WORKING · IN PROGRESS`, with its wait beside it, and counts as a lane on the page, at a start and in the turn-end check. With nobody at work the task reads `BLOCKED` and its idle pull request takes no lane, also when only the owner's test waits. A pull request that serves two tasks is one lane.
- **Waits on the owner's test:** a blocker on a whole task whose words are about the owner's test is refused with the form that holds only that test.
