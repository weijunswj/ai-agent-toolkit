Title: Lanes and the queue order count what is really there

### Fixed

- **A pull request two tasks track no longer hides a lane:** each open pull request is one lane of the task whose build or review worked on it. A task with two open pull requests of its own holds two, and one waiting to land no longer hides the task's next build. Before, a shared pull request counted for the lower task number, whose own build then counted nowhere, so a start could go past the lane cap. The task's row names the pull request its lane is on.
- **The build slots count the same way:** a pull request another task's builder made no longer stands in for a build that has none yet.
- **A fix due on a shared pull request goes to the builder that made it.**

### Added

- **`--queue-no-chat` for a start that passes a task with no chat open:** `programme.cjs assign` and `reopen` no longer take "no chat is open yet" as a reason to pass a task ahead in the queue; they ask for its chat to be opened first. Where none can open before the lane would stand empty, `--queue-no-chat "<task>,<task>"` lets the start through, and each task named is owed the next free lane until its own next plan or build starts. The queue, the turn-end check and the start check all put it first.
- **A reason that covers only some of a task's open rows is asked for again.**
