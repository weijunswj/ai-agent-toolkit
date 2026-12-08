### Fixed

- **Merge hold, split merge words in a session launch:** a command that starts a Claude or Codex session is now refused when the shell would join quoted pieces or escapes into a merge word, such as `"mer"ge`, `m\erge`, PowerShell's ``mer`ge`` or a cmd `m^erge`, and when its only merge word is a merge tool name, such as `mcp__github__merge_pull_request` or `mergePullRequest`. Before, these launches started. Separate arguments the shell keeps apart, other tool names and branch upkeep wording still start; variables and substitutions are still not read.
