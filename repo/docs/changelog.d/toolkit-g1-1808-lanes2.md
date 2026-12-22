### Added

- **A lane start asks whether a lower queue number can take one more lane:** a new plan or build is refused (`QUEUE_ORDER`) while any task ahead of it in the queue has open rows and is not blocked, on hold or waiting on the owner, even with work already running on it or a wait on its own pull request. One refusal names every such task in queue order with the command to run again. `assign` and `reopen` take `--queue-full "<task>=<why>; <task>=<why>"` to say why each can take no more lanes now; the refusal says how long the answers may be, the gate log keeps them and `show --queue` shows them. Reviews, fix rounds, successors and urgent work (queue 0) are never asked, and `--queue-skip` with the owner's decision record still passes. Holder orders take both options too.

### Fixed

- **A passed review is accepted on the pull request it names:** `return --consume` finds the pull request a return was made on by the head it names, read live from GitHub, whether it is open, merged on its own or carried to main by a merge train. A pull request opened, reviewed and landed between two passes was listed on no job, so its passed review was refused and its job kept counting as a build at work. Only the task's own pull request counts: its body names the task, and the controller's account or a bot opened it.
- **A merge train's review is accepted for a member no pass has listed yet:** the train still has to have really carried a pull request of the task.
- **A pass moves a task on from a merged pull request that has returns on it:** those returns no longer hold every write of the task, so its other open and merged pull requests are listed again.
- **A landed pull request holds no lane:** before a start is refused at the lane cap, each counted pull request is read live, and one merged or closed since the last pass gives its lane up. If that read fails, the refusal stands and says so.
- **A returned plan, or a build that landed long ago, holds no lane:** a new plan on that job no longer counts the old build again.
- **A build keeps its lane until its pull request merges or closes, listed by a pass or not:** also once its review passed, when a review or fix round is lost before it returns, and beside a new plan.
- **Governance advice at a full cap names what really frees a lane:** the turn-end check names the plan, or build with no pull request yet, with the highest queue number, and says to interrupt it, since stopping its chat alone frees nothing. When every lane is a pull request's, it says that no pause frees one, and what does.
