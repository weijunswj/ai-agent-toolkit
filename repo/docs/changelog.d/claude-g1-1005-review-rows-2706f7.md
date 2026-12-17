### Fixed

- **Long commands on a broken hook:** when the Codex hook cannot start, or a shell call or merge check cannot be read, the fallback screens now read a command in time that grows with its length. A very long command of `git` or `gh` words used to outlast the hook's time limit, and Codex then ran it.
- **Braces inside quoted `$(...)`:** Codex's quick screen now counts brace expansions inside a double-quoted `$(...)` or backtick span, so a command too costly to read is refused when a check never finishes loading.
- **One gate chat per job:** saving evidence under another plan is refused also when the path uses backslashes or names the plan's folder with no last slash.
- **`gh pr new` in the turn-end check:** a session that opens its pull request with `gh pr new` now counts as having done work, as with `gh pr create`.
- **Windows hook tests:** three families of the hook pack that passed 80% of their time budget are split: the merge rows with two or three steps join the merge sequences, and the PowerShell closure rows and the governance rows for a session start or a message are families of their own, in one new Windows job.
