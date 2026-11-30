### Added

- **A pending owner merge holds nothing:** while a ready pull request waits only for the owner's merge card, the sweep raises `MERGE_WAIT_IDLE` for a task that waits on it with no live gate (start its gate stacked on that pull request's branch, retargeted to main once it lands) and, while fewer gate sessions are at work than the controller settings' live lanes (a builder and its reviewer on one task count as two), for the next unblocked queued task. It is called out at once and takes an acknowledgement of up to 24 hours for a deliberate pause. The merge train's land route and this check decide "waits for the owner" with one shared rule.
- **Controller rules:** the principles and roles pages say a pending owner merge holds no lane and dependants stack on its branch.
