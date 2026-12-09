### Fixed

- **A plain git read still runs while a check is broken:** when Toolkit's shell reader or governance check cannot load inside a repository, Claude Code and Codex now let `git status`, `git log`, `git diff`, `git show` and `git rev-parse` run when written as plain words, so the agent can see what is wrong. Every other call is held as before, and so is that read if its own small reader cannot load.
- **Broken merge checks read spelled words:** when the merge check fails, or cannot load at all, its fallback screens now also read the call without quotes and escapes, so `git pu"sh" origin main` or `gh pr me\rge 7` is refused like the plain spelling.
