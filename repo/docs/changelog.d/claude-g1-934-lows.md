### Fixed

- **Store push through a worktree's git folder:** the shell hook now refuses a raw `git push` to a bound evidence store when `--git-dir` or `GIT_DIR` names a linked worktree's own git folder (`.git/worktrees/<name>`); it reads the main repository's remotes through that folder's `commondir`.
- **New-session line on Codex:** when a Codex setup run removes the retired Toolkit helper files, the closing "Start a new session" line now names Codex, as Claude Code's install check already did for its own.
- **Merge train wording:** a RISKY member's recorded owner OK is the owner's typed merge OK or a tap on the merge card.
