### Changed

- **A lane is one pull request's cycle:** the lane cap now counts pull request cycles, not gate chats. A G0 plan holds a lane until it returns; a build holds one from its G1 assignment through CI, its reviews, fix rounds and the owner's merge until its pull request merges or closes. A review, fix round or successor inside a cycle takes no lane, and a pull request two tasks track is one cycle. A finished build's review no longer waits for a free lane or holds one back from the next plan or build.
- **Lane counts say what they count:** the start refusal and `show --queue` list each running cycle and read `N lanes in use, cap C`; over a lowered cap every running cycle goes on and no new one starts until fewer run.
- **The cloud start check uses the default cap:** where no controller settings are kept, as in the cloud sweep, a start is held to Toolkit's default of 9 lanes, and the refusal says so.
- **Only work in progress reads WORKING:** the board's statuses are now `WORKING · IN PROGRESS`, `NEXT UP`, `AWAITING SIGN-OFF`, `ON HOLD`, `BLOCKED`, `QUEUED`, `COMPLETED` and `RETIRED`.
- **A planned task that merged work started reads NEXT UP:** "Set back to planned" (`ON HOLD`) is only for a planned task a gate worked on before, or one with no merged work behind it.

### Removed

- **Lane homes and borrowed lanes:** a blocked task no longer lends its lane and no start records a borrowed lane; the next pass drops any `private.lane_borrow` an older copy left. The free-lane pick goes by queue number alone, as before.
- **The no-cap wording:** the guidance no longer describes a `--live-lanes uncapped` setting; the lane cap is always 1 to 9.
