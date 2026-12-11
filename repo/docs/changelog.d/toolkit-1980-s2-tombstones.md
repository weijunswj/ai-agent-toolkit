### Added

- **Memory tidy checks the notes it removed again:** each backup now records the notes its run removed, with the evidence each removal cited. `check`, `apply` and the new read-only `recheck` (any session; `--all` for every memory folder on this computer) check that each removed note is still gone, still in its backup and still covered by the Toolkit text its removal quoted. A quote that moved to another current Toolkit file still covers its note; one left only in history does not. A note whose cover is gone, whose missing path is back, whose backup copy is gone or whose run stopped part-way is named, and a lost cover or a returned path comes with the offer to put it back.
- **Put one note back:** the new `restore-note --backup <folder> --note <file>` puts back just that note and its MEMORY.md line from the backup, on the owner's yes, leaving later edits in the folder as they are. It refuses gate sessions and never writes over a different note of that name.
- **After an update:** a session start that moves the Toolkit checkout adds one line to its update notice when a note memory tidy removed on this computer needs a look (at most 200 records read, local files only).

### Changed

- **Read quotes:** a quote may now start or end at any letter or digit edge in any script, such as right after a dash or slash, and a cut inside an accented word counts as mid-word. A quote that only repeats the note's MEMORY.md line no longer shows the note was opened, and each refusal names its own reason (not in the body, mid-word, or only text that loads without the note).
- **Missing paths:** in a repository that has its own folder of the same name, a Toolkit path this release lacks is no longer flagged or accepted as evidence, since it may be the repository's own path (Toolkit's own checkout still flags it).
- **Works around ties:** any further issue on a tie's clause (a second issue after a semicolon or in brackets, or a bare number after "and") now counts as unread instead of being read as one tie.
- **Tests:** the memory tidy tests are split into three files, so each stays inside its time budget.
