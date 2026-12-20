### Fixed

- **Every merge in a command has its closing words read:** a merge behind `cmd /c` or `cmd //c` was found twice and stood in for a second merge the check could not see, such as one behind `$x =` or `stdbuf`, which then ran with its closing words unread. Each approved merge must now be found by itself, or the command is refused and the approval is kept.
- **More ways to start Claude or Codex are read:** a launch whose prompt mentions merge is now also refused behind `cmd /r`, `cmd /q/c` and other options written together, `yarn claude`, `bun x claude`, a wrapper behind another program (`setsid sudo claude`, `find . -exec timeout 5 claude`), `start "" /d"C:/x y"`, the second shell `tee` writes to, and `bash /dev/stdin`.
- **What stands behind `cmd` keeps its pipe:** `echo "claude -p merge" | cmd /c more | bash` is now read through to the last shell.
- **Argument lists that start `cmd` are read in their quotes first:** a quote mark inside one word no longer hides the command after it.
- **A merge through `gh api` with its method in a variable is read past the options beside it:** `O="-X PUT"; gh api $O -H "Accept: x" "$P/5/merge"` is refused like the same call with the method written out.
- **Shells inside one another are read faster:** four `cmd //c` inside one another, with a quoted word and a later `/c` in each, took 10 to 20 seconds at 128 KB; each text is now read once, so it takes about a third of that.
