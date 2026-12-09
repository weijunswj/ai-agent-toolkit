### Fixed

- **Merge hold:** an underscore glued to branch upkeep wording in a command that starts a Claude or Codex session is now read as glue, like a letter, so `claude -p "_"'git merge 618'` is refused instead of handing the new session an approval line. An underscore next to "merge" still parts a tool name's words, so `mcp__github__auto_merge` is refused as before.
