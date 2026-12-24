### Fixed

- **A launch or an issue close in a document that a shell is given is refused in more shapes:** in the second document on a line (`3<<A sh <<B`, one that `xargs env` or a shell named in backticks reads, one read into a variable or written to a script), in a document behind a `${x%% #*}` or a comment mark in backticks, in one inside quoted backticks, in one inside backticks nested in backticks, behind `>|f`, `<#`, a `#` that is part of a word or an escaped quote in `$'...'`, and in a PowerShell here-string behind a comment glued to a word.
- **The second document on a line counts as commands again:** a command that writes a file from two documents on one line, the second of which names a launch or an issue close, is refused. Write it with one document per line.
- **A document whose marker goes on over a line continuation ends where the shell ends it:** an issue close after it is refused, whatever quotes the document holds.
- **A document that no command is seen to be given counts as commands**, as does one inside a `$(...)` nested more than eight deep.

### Changed

- **The reader of a typed merge approval is a module of its own**, with no change in what counts as one.
