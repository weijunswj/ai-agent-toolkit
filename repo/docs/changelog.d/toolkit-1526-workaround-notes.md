### Added

- **Workarounds expire:** a new global rule says a memory note that works around a bug ends with one `Works around: <owner>/<repo>#<n>, Toolkit <x.y.z>` line, and is rechecked once that issue closes.
- `toolkit memory tidy` reads that line (one exact form; anything else is no tie) and checks the tied issues on GitHub in one bounded read, of this repository and Toolkit's own, at most 20. A note whose fix task has closed is named for the controller, who checks that the fix shipped in this release and then removes the note itself through the usual preview, backup and apply, without asking the owner to pick it. A failed read is one visible note and flags nothing.
