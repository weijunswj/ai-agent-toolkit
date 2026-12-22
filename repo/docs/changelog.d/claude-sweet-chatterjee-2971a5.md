### Fixed

- **Merge hold:** a pull request merge through the API whose path is in a variable is refused even when an option value beside it holds a pipe or a semicolon the shell keeps in the word: in quotes, after a backslash or in `$'...'` (`gh api -X PUT --jq '.[] | .x' "$P/5/merge"`).
- **Merge hold:** a merge behind a wrapper option that moves the folder (`env -C`, `sudo -D`, `sudo -R` and their long forms) is refused like one after `cd`, unless the repository is named.
- **Merge hold:** a Claude or Codex launch is read past long wrapper options whose value is the next word (`timeout --signal KILL 5`, `sudo --user me`, `nice --adjustment 5`), the options of `bun run`, `npx`, `npm exec` and `yarn dlx` (`-p x`), a `start` folder glued to `/d` with a blank in it, any number of `cmd` options glued together, and printed text piped on past `tee >(...)`, a `{ ...; }` group, `. /dev/stdin` or a `cmd` that runs nothing of its own.
- **Closing check:** a long run of one repeated `gh api` option (`-H a -H a ...`) is read in step with its length.
- **Task auto-merge:** a held Python package is found however its name is spelt (`typing_extensions` for `typing-extensions`), and a held name written with string escapes in a dependency file (`"\u0061corn"`) is read as the name it stands for.
