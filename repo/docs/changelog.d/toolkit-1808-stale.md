### Added

- **A next step that went stale is found when a gate moves:** the stale next action finding used to look only at the last merge and close. It now also comes up when a gate returned, a review verdict was posted or a pull request opened after the step was set, on the task's own job or any slice, and it names the event and its time. A step set after the event, or by the command that recorded it, stays quiet, and a read that failed never clears it.
- **A merged slice whose review was never accepted no longer stays on the board:** a refresh pass retires the gate where its pull request merged, every chat of it is closed and the newest verdict at the merged head is a PASS. Anything less raises one finding, `GATE_LEFT_OPEN`, that names the slice, the assignment, the pull request and the reason. A gate still at work, an open pull request or an unread verdict is never retired, and a next step that is the owner's keeps its words.
- **The attention list shows what a finding was raised for:** `attention`, `trace <n>`, the handover file and the turn-end status print the facts of `ROWS_UNTICKED`, `BOARD_ROW_STALE`, `NEXT_ACTION_STALE` and `GATE_LEFT_OPEN`: which rows of which merged pull request, which board fact, which event and when. The turn-end status now lists the two stale board findings too. New facts alone reopen no answered finding.
- **A reopened finding says why its clock started again:** it names what opened it (the pull request and its merge time, a close, new blockers or its condition coming back) and how often it was answered before. One that nobody answered, that drops out of a pass and is back within a day, keeps its earlier clock.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the readers gate `FINDING_FACTS_READERS_SINCE` and what waits for it, all of which older copies refuse:
  - The finding code `GATE_LEFT_OPEN`, with the facts `pr`, `job` and `why` (`no_verdict`, `failed`, `other_head`, `unread`, `unproven`, `open_pr` or `return_waiting`).
  - Facts in the `diagnostics` of `ROWS_UNTICKED` (`list` of `pr`, `why` as `unlined`, `unticked` or `shared`, `rows` and `more`), of `BOARD_ROW_STALE` (`list` of `why` as `blocked_task_closed`, `blocked_pr_merged`, `own_pr_merged`, `blocker_met`, `issue_closed`, `pr_merged`, `pr_closed` or `uat_no_result`, `number` and `at`) and of `NEXT_ACTION_STALE` (`set_at`, `at`, `pr`, `job` and `event` as `merge`, `close`, `returned`, `verdict` or `opened`).
  - The finding key `history`, also on a kept answer: `answered`, `since` and `reopened` with its `why` (`merge`, `close`, `blockers`, `event` or `back`), `at` and `pr`.
  - The gate return key `at` and the slice key `next_action_at`.
