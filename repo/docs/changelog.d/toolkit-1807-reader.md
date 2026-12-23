### Fixed

- **The merge hold reads more of a shell command as the shell does:** a session launch whose text holds the letters merge, or an API merge, is now refused where one of these stood before it and hid it:
  - A quote or a comment mark in a `${...}`, in a command inside one, or in an index that holds an index.
  - `${ command; }`, `${x~y}`, a `case`, and a PowerShell comment glued to a value or right before `&`.
  - Two documents opened on one line, or a PowerShell here-string with more behind it.
- **Text piped to a group is read as a script for each shell in it:** `echo ... | (true; sh)`, a loop that runs each line it reads, and text printed in a loop, an `if` or a `case` that is piped to a shell.
- **The second document on a line is read as a document:** its text no longer counts as commands, and a pull request body given that way is checked for closing words.
- **One reader says where a document in a command starts and ends:** a launch or an issue close after one is no longer hidden by a shift (`1<<B`), brackets, a backtick span, a marker with quotes or signs in it, a here-string with more glued to it, or a `<<` that PowerShell takes as text. Where the reader cannot tell, the text counts as commands.
- **A document given to a shell inside a group is read as its script:** `{ sh <<A; }`, and one whose group is piped to a shell further down.
- **Text a PowerShell loop only prints starts nothing:** `% { $_ }` passes, and `% { & $_ }` is still refused.
- **Long runs of one escape character, and many documents in one backtick span, are read in step with their length.**
- **Known gaps named:** a launch given to a shell by `xargs -I{} sh -c '{}'` or by a function that reads its input, and a gh call built by trimming a document's text.
