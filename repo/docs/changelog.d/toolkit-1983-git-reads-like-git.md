### Fixed

- **The governance read of a git config now matches git:** where Toolkit cannot place a config line itself (a lone carriage return, two section headers on one line, a value comment ending in a backslash, a bare key ending in a backslash), it asks git once and uses git's own reading of the origin, so an origin git reads is never dropped (governance off) and a file git refuses is an ERROR, never read.
- **A damaged HEAD is judged as git judges it:** an upper-case object id, text after the id, a second line or a NUL after the ref no longer read as a damaged repository; only a HEAD git cannot open is an ERROR.
- **Setup and refresh in a repository git cannot read name the file:** `toolkit governance` setup and refresh say which file git cannot read and that `git status` names it, as status and session start do.
- **The session-start Toolkit note in a damaged repository:** it says to restore the damaged file before refreshing the Toolkit checks with repository-agent-rules, a step that needs git.
- **Windows session-start test:** the first Windows PowerShell start on a cold CI runner is paid once before the timed cases, and each case reports how long it and its node process took.
