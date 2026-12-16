### Changed

- **Update reports open with what to do:** the top of a report now says in plain words what happened and the one thing to do. After a failure it gives a ready line to paste to your AI agent, which names the report file. A success says there is nothing to do. The technical details are below, under their own heading, and the session-start line gives the same cause.

### Fixed

- **An update report opens once per problem, not once per app:** Claude Code and Codex taking turns on one unresolved failure no longer open it again each time. A healthy start of one app no longer makes the other app's open problem open again, and neither does an install check that did not run, or a failed update that now starts from a newer commit. A solved problem that comes back opens again. A problem still open when this release arrives opens once more.
