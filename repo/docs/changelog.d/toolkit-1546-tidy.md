### Added

- **Memory tidy finds repeats:** index lines that point at no note file, a second line for one note, and notes that say what another note says are offered for removal in the same list and preview. A note that repeats another goes only while the other one stays, a later check names it once no note and no Toolkit file says the sentence it was removed for any more, and a preview that would cause that names it first.
- **An update no longer throws a tidy away:** `check --carry <earlier worksheet>` brings the earlier verdicts over by note file and marks only the ones whose note, flags or evidence changed: the whole note it repeats, or the paragraph around its Toolkit quote.
- **More proof sources:** the controller pages, every script in `repo/scripts` and, for the Toolkit repository's own notes, `AGENTS.md` count as proof with the same exact quote (from a script, whole sentences only), and later checks of a removed note read them too.

### Changed

- **Memory tidy's list is one short table:** only the notes and index lines proposed for removal or a rewrite, with what changes and why; every other note is counted in one line, never listed.
- **Its preview is a diff:** a removed note is shown whole, and the list says how many of its lines the note it repeats does not hold word for word. A rewrite and MEMORY.md show only their changed lines, each with the headings, opening lines, parent items and table header above it, as written; the lines that stay below are a count. The reason for a removal names the headings and opening lines above its quote.
