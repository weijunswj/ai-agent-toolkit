### Fixed

- Governance setup: step 6 (Toolkit permissions) now covers this repository's own permission lines as soon as the setup pull request merges, not only after the local copy is pulled. Its command carries `--repo-root` for this repository, it names where the lines go (this computer, this repository or both), and it says Done only once both are current, as the governance summary reads them.
- Toolkit permissions read whether governance is on the way governance does: from the programme file merged on the repository's default branch, as this computer last read it, whatever the local copy holds. A programme file left in the local copy after a turn-off, or one never merged, no longer adds a repository block.
- When this computer has not read that merged file yet, or cannot read what it saved, `toolkit permissions` says so and names the step that reads it (say toolkit governance), instead of saying the repository has no programme file.
- The governance summary's Toolkit permissions row, the session-start line and the turn-end note say "this computer", "this repository" or both, matching where the lines they count go.
