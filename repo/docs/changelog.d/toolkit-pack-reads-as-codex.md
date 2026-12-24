### Fixed

- **The hook test pack reads a Codex hook's answer as Codex does:** a decision or exit code 2 at a session start, `suppressOutput` after a tool call and a refusal cut inside an emoji count as answers Codex refuses, plain text at a prompt counts as text the agent gets, and a changed call no longer counts as skipping Codex's permission check.
- **`run --against` says "proved" in fewer wrong places:** an answer under another event's name, known or not, and a check that failed without a word on a step marked to run out of time are NOT PROVED. The line gives the true reason, and blames a busy computer only for what one can cause.
