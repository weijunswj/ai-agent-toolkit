### Fixed

- **Evidence store, moves:** a `move` names in `left_out` every file at the old or the new place that the store does not have there, such as one written in the instant before the files moved, or one put beside a move that was stopped. A move that was stopped or refused, edited and stopped again now finishes when it is run again.
- **Evidence store, saves:** a `save` goes on when another program keeps writing a log in the named folder: it saves the text of a moment ago and names the file in `left_out`. A link, or a file in a folder named `.git`, still stops the save, now with a step that works. A save that stopped leaves nothing staged, also when Git has the folder in other capital or small letters, and a save the check refuses no longer blocks the next one.
- **Evidence store, stops:** a step that stops for staged or changed files names them and the command to use, and no longer crashes when the change is gone by the time it looks.
- **Evidence store, half-done merges:** what somebody stages in the instant before `sync` cancels a half-done merge stays staged and is named.
- **Evidence store, reasons:** a name such as `someone@2x.zip` at the end of a path is hidden in Git's error text, since a mail host can look the same.
