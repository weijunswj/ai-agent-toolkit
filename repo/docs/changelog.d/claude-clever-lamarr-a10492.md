### Fixed

- **Codex quick screen skips heredoc bodies:** a heredoc body (or a PowerShell here-string) holding a quote mark or a closing bracket no longer hides the brace expansions after it, since the shell reader takes the body out before it reads words. Such a command is now refused when a check behind the screen never finishes loading. The screen keeps its old reading, so it only adds flags.
