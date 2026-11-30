### Added

- **Workarounds expire:** a new global rule says a memory note that works around a bug ends with one `Works around: <owner>/<repo>#<n>, Toolkit <x.y.z>` line, and is rechecked once that issue closes.
- `toolkit memory tidy` reads that line (one exact form; anything else is no tie) and checks the tied issues on GitHub in one bounded read of this repository's own issues, at most 20; `verify` reads them again and refuses flags GitHub does not show now. An issue GitHub cannot resolve is one visible note. The agent checks that the fix shipped in this release before it lists a note whose fix task has closed; the owner's list marks the note, and it goes only on the owner's pick and yes to the exact preview, like every other note. A failed read is one visible note and flags nothing.
- A controller taking over a governed repository runs memory tidy once (check and show the list; nothing changes without the owner's yes).

### Changed

- The global rules stay within their size limit: two Development Principles lines whose rules other sections already state are gone ("Ship, then improve" repeats the Shipping section's steps; "Check by risk, not size" is the Coding Gates rule to tag a change by what it touches, never its size), and the gate rules' pointer names the repository and branch instead of repeating the full GitHub address.
