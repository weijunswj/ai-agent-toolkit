### Fixed

- **The closing check notices a body file that a shell of the same command writes:** `sh -c '...' > body.md; gh pr edit 5 --body-file body.md` was read with the file as it stood before, and passed. It is refused as `... > body.md; gh pr edit ...` always was. A log beside the body file (`> body.md.log`) stops nothing, and an approved merge still counts. A gate chat's verdict file is read the same way.
- **A Codex list of words that starts `ash`, `fish` or `rbash` hides no close behind the script's own name:** the first word behind the script was read as a program, so `echo`, `cat` or `git` there hid the rest.
- **A shell anywhere in a `>( )` counts as reading what is written there:** `echo '...' | tee >(ls; sh)` passed the launch check and the closing check, as did `tee >(xargs env)`, `> >(ls; sh)` and a group's output into `> >(sh)`. Logging into `>(tee log)` passes as before.
