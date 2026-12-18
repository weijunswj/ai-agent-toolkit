### Fixed

- **Codex quick screen reads comments:** a `#` comment holding a quote mark or a closing bracket no longer hides the brace expansions after it, also when it follows a line continuation, so such a command is still refused when a check behind the screen never finishes loading. The screen also keeps its old reading, so it only adds flags.
