### Fixed

- **The hook test pack reads a Codex hook's answer as Codex does:** a decision or exit code 2 at a session start, `suppressOutput` after a tool call and a refusal cut inside an emoji count as answers Codex refuses, plain text at a prompt counts as text the agent gets, and a changed call no longer counts as skipping Codex's permission check.
- **`run --against` says "proved" in fewer wrong places:** an answer under another event's name, known or not, and a check that failed without a word on a step marked to run out of time are NOT PROVED. The line gives the true reason, and blames a busy computer only for what one can cause.
- **On a busy Windows or macOS computer a chat's first message carries the governed rules again:** beside an old update marker, a time limit that was no whole number stopped the check, and the message got nothing. If reading the rules still fails, the message names the rules file.
- **The stale-copy notes after an update no longer go missing when the message has little time left:** the same fault stopped their read.
