### Changed

- **Unchecked pushes are refused in Claude Code too:** when the credential check cannot check a `git push` or `gh pr create` (git missing or failing, more than 30 seconds, an unreadable setting, no base branch on origin, the check itself missing, throwing or never finishing, or the attribution guard that runs it failing to load), Claude Code now refuses it with the cause and the way through, as Codex already did, instead of letting it run with a note.
- **A hung push check no longer lets the push through:** the check runs in its own node process with a time limit, so a check that never finishes is stopped and the push refused on both hosts before the host's own 60-second limit.
- **Unreadable hook input in governed work:** the Claude Code shell hook refuses input that is not JSON inside governed work, where it could be a push, as the Codex hook does; elsewhere it still passes.
- **Hook pack stall rows:** each hook keeps the timeout its host gives it on a stall row, so a hook that times its own check can answer.

### Added

- **Closed-issue check for known-bad hook-pack rows:** `toolkit-hook-pack.cjs check-issues` reads each issue a known-bad row names and fails when it is closed, is a pull request or cannot be read; CI's `issue-closure` job runs it on every event with the job's own token.
