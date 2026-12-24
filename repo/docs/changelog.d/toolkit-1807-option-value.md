### Fixed

- **A shell behind a wrapper's option value is seen again:** a launch or an issue close in a document (`<<A`) is refused when the shell that reads it stands behind a number with a blank before the `<<` (`timeout 5 <<A sh`), or behind a quoted value that holds an angle bracket (`xargs -I '<c>' sh`). The last releases let these through.
- **Two more shapes are refused:** a document of a shell on a line where `$'...'` opens behind an escaped `$`, and one in backticks inside quoted backticks. The Bridge doc names what is still not seen, such as a shell that only a substitution names.
- **Everyday PowerShell with a path that ends in a backslash passes again** in Codex and Claude's Terminal tab: `$p = "C:\a\"` before a here-string that names a launch or an issue close is no longer refused, where the lines around it are plain enough that neither PowerShell nor bash runs that text. Elsewhere the refusal stays.
- **A refusal says when it read a document's text as commands,** and what passes: give that one document a command of its own, such as one that saves it to a file.
