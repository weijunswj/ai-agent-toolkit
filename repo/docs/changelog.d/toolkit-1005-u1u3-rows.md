### Changed

- **Hook pack: the deleted plugin folder rows now match the real hosts:** a check on the real apps showed that an open Codex chat moves its hooks to the new version folder at its next turn, so Codex never runs a hook from a deleted folder, and that row is gone. On Claude Code a read is refused, like a push, when the plugin folder is gone, because no Toolkit code can run to tell them apart; that row now expects the refusal. No hook pack row is known-bad any more.
