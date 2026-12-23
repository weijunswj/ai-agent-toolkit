### Changed

- **Shorter session start lines:** the line about an update problem shows each sentence once and has a set limit. It keeps what happened first and says "There is more; see the newest reports too." when something does not fit; the reports still hold everything. The Codex line about global rules that Toolkit holds has a limit too. The "hook skipped" line shows only when no problem line did, and the report now holds the error in its own words.

### Fixed

- **Codex rules cut at a session start:** a start with both of those lines could pass the size Codex takes, which cut Toolkit's rules. The startup text check now measures the two lines together, at their limits.
- **Damaged records of copied skills:** Toolkit no longer takes a damaged or unreadable record of the skills it copied for no copies, so it no longer closes an open problem, writes over a good record or loses track of its copies. Each session start names such a record, and `setup toolkit` rebuilds a damaged one, keeps the old one as a backup and leaves your own folders alone. It says how many folders it counted as Toolkit's because they match, and names the ones it left.
- **Removed copies that came back:** a session start that runs while setup removes Toolkit's skills from Antigravity no longer copies them back.
- **Damaged record of the Claude Code subagent limit:** it is named at each session start, and setup rebuilds it.
- **`remove toolkit`** lists copies and settings whose record does not read as left alone, instead of leaving them out.
- **Antigravity folder that cannot be looked at:** setup still sees Toolkit's copies there, so it no longer offers to start over or removes the official n8n skills beside them.
- **Update reports:** when a start updated Toolkit and then could not save its record, the report names the update it made.
- **Older setup that stops at an unknown option:** the message now says to run the same setup command again.
- **Docs:** a typed helper count (such as 1) replaces the exact old Toolkit helper block; One helper and Keep current leave it as it is.
