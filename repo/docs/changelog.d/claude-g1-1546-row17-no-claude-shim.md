### Changed

- **No CLAUDE.md shim:** Toolkit no longer writes or checks the one-line `CLAUDE.md` (`@AGENTS.md`). Claude Code 2.1.277 and later reads a repository's `AGENTS.md` itself where it has no `CLAUDE.md`. A `CLAUDE.md` an older setup wrote stays as it is. Toolkit's own repository drops its `CLAUDE.md`, and its session-start check no longer compares one with a template.
