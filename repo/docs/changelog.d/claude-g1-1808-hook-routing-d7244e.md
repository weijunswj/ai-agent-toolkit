Title: Hook notes reach whoever can act on them

### Added

- **Waits can be recorded:** `toolkit-owed-check-hook.cjs wait <ref> --because "<reason>"` holds a listed entry back for 24 hours, or until it changes.

### Changed

- **Only your own steps reach you (Claude Code):** every other note a Toolkit hook makes (a check that could not run, a failed read, slow CI) now goes to the agent or the controller chat with the step to take. A note never loosens a refusal.
- **A list passed over goes back:** when the controller's turn-end list shows something for the first time and the reply does nothing about it and records no wait, the reply is sent back once. One turn is stopped at most three times, and passed-over entries go back at most once an hour.

### Fixed

- **Turn-end checks on a busy computer:** a GitHub read that runs out of time is named as that, not as a GitHub fault, a used-up GitHub request limit is not told as a sign-in problem, and the list still comes out from the last good answer. After one such read no other starts for 15 minutes, and the check has 60 seconds instead of 30.
- **A turn-end check the app cut off is made up:** the next turn end lists what the missed one would have, and says so.
- **Builders waiting on CI are not finished work:** a side session that is waiting on its own background job, or already working on a newer message, is no longer listed as a result to act on. One paused for 2 hours is.
- **The right builder for each open pull request:** each is listed once, with its newest builder, also when more than one task names the pull request.
