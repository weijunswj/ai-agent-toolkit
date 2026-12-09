### Added

- **No lane cap:** the controller settings can say there is no live-lane cap: `toolkit-controller-settings.cjs set --here --live-lanes uncapped --owner-said "<the owner's words>"`. With it, the turn-end lane-hop check and the queue's lane-hop line stay quiet, `show` and the governance table say "no cap", and a merge waiting for the owner always names the next pick for a free lane. New builds still wait while the open task pull requests are at their cap.
- **Closed tasks with rows left reopen:** the programme refresh reopens a task closed as completed while a DONE WHEN row is still unticked and no merged pull request's `Rows:` line settled it whole (for a task with rows set, a row not done, moved or dropped), with one comment naming those rows; the task its last-row pull request closed stays closed, and rows under a ROWS heading reopen nothing, once per close and at most 10 tasks a pass. It starts once the programme file's `min_toolkit` reaches this release.

### Changed

- **Gate starts check the lane cap first:** `programme.cjs assign` and `reopen` run one start check with two layers. First the lane cap: a G0, G1 or G2 start that would take the lanes in use past this computer's live lanes is refused (`LANE_CAP`); a task's builder and reviewer share one lane, and with no lane cap or no settings file nothing is held. Then the open-PR cap, unchanged: it counts G1 and G2 work (an open task pull request keeps its slot through review and fix rounds, plus builds with no pull request yet) with G0 outside, and its fix-round and successor exceptions never get around the lane cap.
- **Closing words wait for the last row:** the issue closure check (the hook, the merge hold and the `issue-closure` CI job) refuses `Closes #n` and the other closing words while task n keeps an unticked DONE WHEN row that the pull request's own `Rows:` line does not settle, and asks for `Refs #n` instead. A merge train carries each member's `Rows:` lines (`toolkit-merge-train.cjs find` copies them), one `Rows #<task>:` line per task, so a train carrying a task's last-row pull request passes as that pull request does.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the effect kind `reopen_child`, which older copies refuse in the parent's pending effects, behind the readers gate `CHILD_REOPEN_READERS_SINCE`.
