### Fixed

- **A path typed in other capital or small letters no longer leaves a text behind:** on Windows and macOS a store `save` or `move` could skip a changed or new file when the path, the folder or Git had it in different letters, and still say done. Both steps now ask the same question first, stop, and give the path to type.
- **A `move` stops for a file Git was told not to look at:** its last change stayed out of the store while the move said done. The move is now also checked before any file moves, so a refused one leaves the folder as it was. A target folder that is really a file gives a plain line, where it crashed before.
- **A save or a move sends its own files only:** what another chat staged in the same checkout meanwhile stays staged and unsent. An edit they stage to the same file stops the step, and it is still there.
- **A kept copy fits on Windows:** when a race keeps our text beside the store's and its path would be too long, the copy gets a shorter name that still ends as the file does. Before, the checkout could no longer follow the store. Where no name fits, the step stops before it sends and names the setting that helps.
- **`sync` keeps a note written on a conflict's marker line:** it cancelled the half-done merge and the note was gone.
- **A stop always gives its cause:** when Git dies without a word the line gives its exit code or signal, also for the check after a send. A full or shut disk is no longer blamed on another Git program, and a temp folder that cannot be written stops the step before anything is done.
- **Mail addresses whose host starts with a number stay hidden:** they read as a file version and were shown in a store step's reason.
