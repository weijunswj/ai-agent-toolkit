### Fixed

- **Merge hold:** an API merge whose path is in a variable is refused whatever quote stands in a comment or a heredoc before it (`# land the PR's head`), after two backslashes before `$'...'`, and in PowerShell after a quoted value that ends in a backslash (`"C:\x\"`).
- **Merge hold:** the line after a comment that ends in a backslash, in an escaped backslash or in a mark that only another shell reads as a line continuation, is read as a command of its own, so a push or a merge there is seen.
- **Merge hold:** a merge behind a `cd` or a wrapper option that moves the folder is refused also when a line continuation cuts the word (`sudo --ch\` and `dir ../x` on the next line) or the option is shortened (`env --ch ../x`).
- **Merge hold:** a Claude or Codex launch is read past shortened and grouped wrapper options (`timeout --sig KILL 5`, `nice --adj 5`, `sudo --us me`, `timeout -vs KILL 5`, `env -vu X`, `time -ao f`), `sudo -r`, `-t` and `-c`, `doas -a`, and a group of several commands piped to a shell (`(cat; true) | sh`). An approved merge behind such an option that only sets a value is no longer refused as unread.
- **Merge hold:** a read-only `gh` command that names its repository first (`gh --repo o/r pr checks 5`) and is piped into `awk` or another text tool is no longer refused as a merge.
