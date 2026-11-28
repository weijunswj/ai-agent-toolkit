### Fixed

- The safety-gates playbook now says when a merge guard is known to run, so the owner's yes to its question stands in for the agent's own merge question only where a guard really runs: in this chat, on a host that refuses the call when its guard fails (Claude Code with Toolkit's hooks loaded), and for a merge call the guard holds. On a host whose hooks fail open (Codex), with hooks off or absent, or for a merge through a browser, GitHub's Merge button or computer use, the agent asks the merge question itself, even if it saw a guard earlier.
