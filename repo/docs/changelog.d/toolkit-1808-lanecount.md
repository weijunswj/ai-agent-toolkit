Title: Lanes and the queue order count what is really there

### Fixed

- **A pull request two tasks track no longer hides a lane:** each open pull request is one lane of the task whose build or review worked on it. A task with two open pull requests of its own holds two, and one waiting to land no longer hides the task's next build. Before, a shared pull request counted for the lower task number, whose own build then counted nowhere, so a start could go past the lane cap. The task's row names the pull request its lane is on.
- **A new builder of the same job stays on its pull request's lane** until a review of that passes or a new plan is assigned. After that, a start refused at the lane cap names the `--for-pr` command that makes it a fix round.
- **The build slots count the same way:** a pull request another task's builder made no longer stands in for a build that has none yet.
- **A fix due on a shared pull request goes to the builder that made it.**

### Added

- **`--queue-no-chat` for a start that passes a task with no chat open:** a missing chat is no longer a reason `programme.cjs assign` and `reopen` take to pass a task ahead in the queue; they ask for its chat to be opened first. Where none can open before the lane would stand empty, `--queue-no-chat "<task>,<task>"` lets the start through, and each task named is owed the next free lane until its own next plan or build starts and gets a chat. The queue, the turn-end check and the start check all put it first.
- **`--queue-full` takes fixed choices instead of free words:** `files <build or PR>`, `pr <n>`, `building <build or PR>`, `waits <release, day or number of pushes>` and `owner`, one or more for each task ahead, together covering its open rows. A build that is over or a pull request that is not open is asked about again. The refusal lists the choices with an example.
