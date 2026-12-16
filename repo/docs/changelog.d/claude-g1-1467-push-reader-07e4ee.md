### Changed

- **Push checks read a closed set of commands:** the force-push, evidence-store push and credential checks now read pushes and new pull requests with one new reader (`repo/scripts/toolkit-push-reader.cjs`), and the default-branch check judges its reading too. It reads a small stated set of command shapes exactly as the shell passes them, and refuses any other line that names a push or `gh pr create`, with the reason and the plain form to use. Before, a shape the checks did not recognise went out unchecked.
- **Newly refused, with a plain form that works:** a push in backticks or `$(...)`, a branch the line works out (use `git push origin HEAD`), a push inside a loop, group, `bash -c`, `xargs` or another program, a push after a change to git settings or remotes in the same line, and push text written into a git alias or hook setting. On Codex, which does not name the shell, a line must read the same in bash and in PowerShell, so a push beside a here-document is refused there, and so is `gh pr create` beside one or with `\"` in its body (use `--body-file`).

### Fixed

- **Pushes that went out unchecked:** a push after a here-document whose text holds an apostrophe, a push inside backticks, a push whose branch came from a variable set twice, a push whose program word is worked out when the line runs, a push word with a carriage return in it, which Git Bash drops, and a push after `Push-Location` in the Bash tool, which has no such command.
- **Windows hook tests:** the push family of the hook pack has a Windows CI job of its own, since together with the merge sequences it reached the time budget.
