### Fixed

- **A landing whose path starts in a variable waits for the owner:** `P=repos/o/a/pulls; gh api -X PUT "$P/5/merge"` and the same for a branch's ref passed the merge check, since it only read a path whose start was written out. Any stretch of a landing's path may now be filled in, on Claude Code and Codex. A read, and a call that cannot be a landing, such as `"$P/5/comments"`, still pass.
- **A renamed GitHub command-line tool is caught by its own settings:** `GH_HOST`, `GH_TOKEN` or `--hostname github.com` beside a filled-in write counts as pointing at GitHub, and so does PowerShell's spaced `$R = 'repos'`.
- **More spellings of a Claude or Codex launch are read:** a launch whose prompt mentions merge is now also refused when the name is written `c\laude` or `$'claude'`, when it stands behind `coproc`, PowerShell's `.` or `start` with a title, and when `echo` or `printf` pipes it to a shell.
- **A broken merge check refuses more landings and fewer reads:** while the merge check cannot load, the hooks' short check now also refuses a branch write whose path is filled in by `$@`, `$*` or `find -exec`. It no longer refuses a plain `gh` read on the line after an `xargs` line, or a `heads` folder beside a GitHub API read.
- **Bridge doc:** the list of what the merge check misses matches what it does.
