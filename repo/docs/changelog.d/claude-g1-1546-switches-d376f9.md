### Added

- A switch registry, `repo/contracts/toolkit-switches.json`, sorts every Toolkit setting into an owner choice (asked once), MANDATORY with governance (shown or implied, some with values the owner may change), a listed exception with its reason, or not a switch, and lists the settings still silent today.
- A Toolkit-only test in the required validate check keeps it complete: a new programme file key, setup question, setup step, governance row, Claude Code setting or controller setting with no entry, an entry naming a question or row that no longer exists or a place the test does not check, an exception with no reason, a changed value list or a silent list that grows or comes back fails it.
