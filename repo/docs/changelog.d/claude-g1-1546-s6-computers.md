### Changed

- **New settings after an update are named:** when an update brings a setup question an app's last setup run on this computer did not show, the update notice says how many of that app's new settings have no value yet and that saying `refresh toolkit` in that app asks them. Each app counts only its own questions, and its refresh clears only its own count. A governed chat whose Toolkit moved mid-conversation gets the same phrase once with its rules refresh. Nothing new runs at session start: the count is read from files the update already brought.
- **One permissions line in Claude Code:** Claude Code's session start no longer repeats the out-of-date Toolkit permissions line; the first turn end still shows it to the owner directly. Codex keeps its session-start line.
