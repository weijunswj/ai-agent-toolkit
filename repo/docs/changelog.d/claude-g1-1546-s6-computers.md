### Changed

- **New settings after an update are named:** when an update brings a setup question this computer's last setup run did not show, the update notice says how many new Toolkit settings have no value yet and that saying `refresh toolkit` asks them. A governed chat whose Toolkit moved mid-conversation gets the same phrase once with its rules refresh. Nothing new runs at session start: the count is read from files the update already brought.
- **One permissions line in Claude Code:** Claude Code's session start no longer repeats the out-of-date Toolkit permissions line; the first turn end still shows it to the owner directly. Codex keeps its session-start line.
