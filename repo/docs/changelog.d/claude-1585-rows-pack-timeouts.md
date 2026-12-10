### Fixed

- **Hook pack timeouts:** a hook entry that names no timeout now gets its host's documented default in the hook test pack: 600 seconds on Claude Code and Codex, 30 seconds for a Claude Code prompt hook and 1 second for a Codex session-end hook (it was 60 seconds everywhere).
- **Hook deadline tests:** new tests run the Claude Code governance hook as its command does and check that its deadline counts from the process start: 90 seconds for a tool call (with one second left, a merge is refused with "ran out of its own time" and reads nothing from GitHub) and 7.5 seconds for a prompt.
- **Windows hook pack jobs:** the 94 launch rows of the merge family moved, unchanged, into their own `merge-launch` family, which runs in the Windows job with the fewest cases, so the merge job is no longer close to its 420-second budget. The pack's expectation check no longer counts a row moved unchanged to another file as changed.
- **Changelog wording:** the 3.279.1 entry now lists the GitHub writes whose closing words are checked as examples, adding writing `gh api` calls and GitHub connector writes.
