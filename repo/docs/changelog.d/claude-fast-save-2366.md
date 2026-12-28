### Changed

- **Programme saves:** the call right after a save now also reads the task's issue and comments, both pages and who holds the programme. An `update` or `return` starts `gh` 8 times instead of 11, an `assign` 13 instead of 16.

### Fixed

- **Handover file:** its store's privacy is read again with every late re-read of a page, so the file never goes out on an older answer.
- **`row-write`:** a line another writer put at the end of a page, or a word in its first text, at the moment of the command's own edit is now put back. Headings inside the drawn blocks hid its place, also when the command ran again. What goes back stays on its side of every drawn block, so a new DONE WHEN row still counts.
