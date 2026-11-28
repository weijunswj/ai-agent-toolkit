### Fixed

- **Same chat gets the new governed rules after an update:** in Claude Code run in place, when Toolkit moved after a chat's session start gave its governed rules (that start's own update, or another chat's in the middle of the conversation), the chat's next message in an enabled repository gets the new rules and repository notes once, named as replacing the ones given at the session start. It never holds the message, and the hook pack has a mid-chat update row for it.
