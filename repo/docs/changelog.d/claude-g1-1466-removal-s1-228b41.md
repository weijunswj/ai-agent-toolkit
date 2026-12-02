Title: Toolkit helper presets retired

### Changed

- **Helper presets retired:** setup no longer writes the `toolkit-g0-helper` and `toolkit-g1-helper` helper agents for Claude Code or Codex. Agents set each helper's model and effort when they start it, under the cost rule of the `agent-cost-control` skill.
- **Toolkit's copies removed:** Claude Code setup and session start, and Codex setup, back up and remove the preset files that carry Toolkit's marker, read the backup back first, and leave any other file (the user's own under the same name, project copies) in place with a plain note. `remove toolkit` still removes marked files on a computer that never refreshed. Several session starts at once after an update each keep their own backup, and none reports a file another one removed as a failure.
- **Gate runs:** on Claude Code a launch under a retired preset name is decided by the cost rule like any agent; those names no longer skip the skill read outside gate runs. On Codex, a gate run starts no helpers until Codex has the cost check, with the reason "Codex gate runs start no helpers yet; do the work in this session".
- **Rules:** the global rules and the cost skill say gate helpers follow the cost rule and the default ladder, and that a helper never writes programme records, issues, pull requests or evidence, and never pushes.
- **Agent hook:** a brief reader module that is empty (as an update can leave it mid-write) is a hook failure, so a declared gate refuses instead of asking. When the hook cannot check a launch, its refusal now says to run `setup toolkit` if it repeats. A brief that quotes a spawn relay, or has an earlier `Gate:` line naming no gate, keeps its own gate; a genuine spawn relay (only the host's session context before it, in its nonce form too) is still read only from its note, so lines it quotes, or a brief template in the project instructions, never change its gate.

### Removed

- The helper generators, the reinstall note that put helpers back after `remove toolkit`, the launcher check for session `--agents` helper definitions, the preset launch matrix's live runner, the stored native qualification results and the install check's `Helper routes` line.
