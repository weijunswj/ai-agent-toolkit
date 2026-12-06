### Fixed

- **Readers-first check:** a regular expression after a prefix `++` or `--` (also `+++` and `---` with no space) no longer reads as a division, so a backtick inside it cannot hide the lines below; a one-line destructuring index set is also read as an array element, a computed index, or after `throw` or `case`.
- **Readers-first check, one process:** a base read before by its full commit id is reused only while the repository still resolves that name to the same commit, so a branch named like a commit id that moved, or a repository replaced at the same folder, is read again.
