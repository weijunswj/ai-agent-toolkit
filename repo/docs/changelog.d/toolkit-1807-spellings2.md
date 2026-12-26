### Fixed

- **A command that `watch` runs is judged like any other:** the merge check now refuses a push to the default branch, a session launch or an issue close given to `watch`, in quotes or as plain words. `watch git status` and searches that only name such a command pass, and a search under `watch` that was refused before now runs.
- **More ways to hand a shell its text are read:** a here-string piped into a shell, a shell started by `setsid`, `stdbuf`, `ionice`, `busybox` or `wsl`, the shells `rbash`, `ash` and `fish`, other spellings of the standard input file, a redirection or document written before the command, and what `env -S` splits. The forms that are still not read are named in the Bridge doc.
- **A folder in a PowerShell list or right after `-Path:`** gets the same answer as one written after a space when a command runs in Toolkit's managed checkout.
- **Push text saved to a file ties a build chat to that branch where the file may be run:** behind a short option such as `Out-File -v`, and in a `CMakeLists.txt`.
