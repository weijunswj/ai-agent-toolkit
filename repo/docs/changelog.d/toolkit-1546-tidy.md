### Added

- **Memory tidy finds repeats:** index lines that point at no note file, a second line for one note, and notes that say what another note says are offered for removal in the same list and preview. A note that repeats another goes only while the other one stays, a later check names it once no note and no Toolkit file says its words any more, and a preview that would cause that names it first.
- **An update no longer throws a tidy away:** `check --carry <earlier worksheet>` brings the earlier verdicts over by note file and marks only the ones whose note, flags or evidence changed: the whole note it repeats, or the paragraph around its Toolkit quote.
- **More proof sources:** the controller pages, every script in `repo/scripts` and, for the Toolkit repository's own notes, `AGENTS.md` count as proof with the same exact quote (from a script, whole sentences only), and later checks of a removed note read them too.

### Changed

- **Memory tidy's list is one short table:** only the notes and index lines proposed for removal or a rewrite, with what changes and why; every other note is counted in one line, never listed.
- **Its preview is a diff:** only the lines that would change, each note's MEMORY.md line included; a removed note shows its name, why, and each line the note it repeats does not already say, with the heading, opening line, parent item or table header above it, and the list gives their number. For a rewrite and a MEMORY.md line, whose lines above stay, the line that says where names them.
