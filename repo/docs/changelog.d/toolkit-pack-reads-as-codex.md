### Fixed

- **The hook test pack reads a Codex hook's answer as Codex does:** a decision or exit code 2 at a session start, `suppressOutput` after a tool call and a refusal cut inside an emoji count as answers Codex refuses, plain text at a prompt counts as text the agent gets, and a changed call no longer counts as skipping Codex's permission check.
- **`run --against` says "proved" in fewer wrong places:** an answer under another event's name, known or not, and a check that failed without a word on a step marked to run out of time are NOT PROVED. The line gives the true reason, and blames a busy computer only for what one can cause.
- **On a busy Windows or macOS computer a chat's first message carries the governed rules again:** beside an old update marker, a time limit that was no whole number stopped the check, and the message got nothing.
- **A chat is told when Toolkit cannot read its governed rules:** with the rules file gone or unreadable, the first message now names the file and the repair, where it said nothing. An empty rules file counts as unreadable too: before, it was given as the rules, and could replace the ones a chat already had.
- **The stale-copy notes after an update no longer go missing when the message has little time left:** the same fault stopped their read.
