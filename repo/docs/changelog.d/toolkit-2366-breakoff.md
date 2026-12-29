### Fixed

- **A folder check that breaks off no longer lets the command run:** when the check of which folder a command reaches fails, runs out of memory or runs out of time, a command that may reach Toolkit's own folder is not run, in Claude Code and in Codex. The message says that the check failed, not the command, and that the same command may be run again. A plain command, whose programs and paths are all written out, still runs, and so does Toolkit's setup, which repairs the check. A GitHub read with a value, `xargs` or `sh -c` in it is held too while the check is broken; a plain one, such as `gh pr view 5 --json title`, runs.
- **Codex, slow computers:** the time that Toolkit's check may take now counts from the start of its process, so a late start no longer runs past Codex's own limit, where Codex would run the command unchecked.
- **Values that grow:** a line of some hundred characters whose value doubles again and again (`a=$a$a$a$a`) is refused as too long at once, instead of filling the memory.
- **Folder check, a long value in loops:** a long value in quotes inside two loops is read faster than before 3.357.23, which had made it slower.
