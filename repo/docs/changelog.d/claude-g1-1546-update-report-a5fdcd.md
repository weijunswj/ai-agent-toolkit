### Changed

- **Update reports open with what to do:** the top of a report now says in plain words what happened and the one thing to do. After a failure it gives a ready line to paste to your AI agent, which names the report file and has the agent ask before it removes any files or commits. A success says there is nothing to do. The technical details are below, under their own heading, and the session-start line gives the same cause.

### Fixed

- **An update report opens once per problem, not once per app:** Claude Code and Codex taking turns on one unresolved failure no longer open it again each time. A start closes a problem only when it really got to that step and found it passed, so a healthy start of the other app, or a start that was offline, busy or stopped early, no longer makes an unsolved problem open again. A solved problem that comes back opens again, and so does a different failure under the same words. A problem already open when this release arrives can open again until Codex has the new copy too, when Claude Code and Codex take turns.
