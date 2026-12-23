### Added

- **Memory tidy finds repeats:** index lines that point at no note file, a second line for one note, and notes that say what another note says are offered for removal in the same list and preview. A note that repeats another goes only while the other one stays, and a later check names it if the other note stops saying it.
- **An update no longer throws a tidy away:** `check --carry <earlier worksheet>` brings the earlier verdicts over by note file and marks only the ones whose note, flags or evidence changed.
- **More proof sources:** the controller pages, every script in `repo/scripts` and, for the Toolkit repository's own notes, `AGENTS.md` count as proof with the same exact quote, and later checks of a removed note read them too.

### Changed

- **Memory tidy's list is one short table:** only the notes and index lines proposed for removal or a rewrite, with what changes and why; every other note is counted in one line, never listed.
- **Its preview is a diff:** only the lines that would change, each note's MEMORY.md line included; a removed note is one line with its name and why.
