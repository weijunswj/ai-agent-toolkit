### Added

- **Workarounds expire:** a new global rule says a memory note that works around a bug ends with one `Works around: <owner>/<repo>#<n>, Toolkit <x.y.z>` line, and is rechecked once that issue closes.
- `toolkit memory tidy` reads that line (one exact form; anything else is no tie) and checks the tied issues on GitHub in one bounded read, of this repository and Toolkit's own, at most 20. The agent checks that the fix shipped in this release before it lists a note whose fix task has closed; the owner's list marks the note, and it goes only on the owner's pick and yes to the exact preview, like every other note. A failed read is one visible note and flags nothing.
- A controller taking over a governed repository runs memory tidy once (check and show the list; nothing changes without the owner's yes).

### Changed

- The global rules stay within their size limit: two Development Principles lines that repeated other sections word for word ("Ship, then improve" and "Check by risk, not size") are gone, and the gate rules' pointer names the repository and branch instead of repeating the full GitHub address.
