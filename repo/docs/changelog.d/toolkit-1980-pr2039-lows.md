### Fixed

- **Memory tidy checks short quotes the same way twice:** when it checks removed notes again, a quote under 8 words still covers its note only as a whole line of rule text, as it did when the note was removed. Text that now sits inside a longer line, mid-sentence in another file or in a heading counts as lost.
- **A reused note name no longer needs a look on its own:** when a new note takes a removed note's file name, the removed note is still checked like any other. It is named only when its Toolkit text is gone or its missing path is back, and then the line gives its backup copy to compare with the new note by hand, since `restore-note` never writes over another note. Before, it was named after every check and every Toolkit update, and nothing could clear it.
- **The 200-note limit is named plainly:** `preview` and `apply` refuse picks that would remove more than 200 notes from one folder, saying so before any backup is made. Before, `apply` stopped with a message that blamed the backup.
- **The missing-path test always checks Toolkit itself:** it uses a small Toolkit copy with its own origin, so a checkout with no origin no longer skips that check without saying so.
