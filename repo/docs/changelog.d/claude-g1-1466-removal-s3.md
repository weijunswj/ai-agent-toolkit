Title: subagent depth follows the cost rule

### Changed

- **Depth setting retired:** Toolkit no longer sets Claude Code's `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`. Every Claude Code setup run removes the `1` Toolkit set before, only while the settings still hold the value Toolkit recorded; a value you set yourself is kept and unreadable settings are held. Claude Code's own nesting limit applies.
- **Subagents' own launches:** outside a Toolkit gate run, a launch a subagent makes passes the same cost check as the main session, against the subagent's own route read from its transcript: a strictly cheaper launch runs, anything else gets Claude Code's permission prompt, and a route that cannot be read asks, as does a launch that sets no effort from a subagent whose effort is not recorded. Inside gate runs helpers still never launch.
- **Setup and install check:** the Claude agent question now decides only whether a subagent's own launches outside Toolkit repos take the cost check; the install check reports Toolkit's old depth value until setup removes it.
- **Rules:** the global rules, controller roles text and docs say a subagent may start a cheaper one outside gate runs.
