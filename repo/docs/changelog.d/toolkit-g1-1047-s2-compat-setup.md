### Removed

- **Old setup flags and answers:** setup no longer takes `--codex-delegation-control`, `--enable-update-report-open`, `--disable-update-report-open`, `--skip-update-report-open` or `--keep-update-report-open`, and the Codex helper question no longer takes the old `skip`, `ram-safe` or `advanced` answers. The bridge no longer takes `--enable-update-report-open` or `--disable-update-report-open`. Each one changed nothing or only renamed a current answer; each is now refused as unknown before setup writes anything. Use `--codex-helper-capacity one-helper` (or `keep`, `custom`, `root-only`, `remove`).
- **The Codex `migrate` helper answer:** the helper question no longer offers Migrate legacy setting, and the setup summary no longer prints the "Old Toolkit helper block migrated" line. An ordinary helper answer (one helper or a custom count) now replaces the old Toolkit helper block (one helper, depth 1): setup shows the exact preview, then writes it with backup, restore and drift checks, asking no `apply` for Toolkit's own block; Remove also reaches that block and asks for `apply`; Keep current leaves it as it is.
- **The fixed refresh notice:** the controller rules and the repository rules skill no longer ask an agent to print a set sentence after an in-gate refresh. The agent still continues in the same session, and reading files still does not reload hooks, tools or permissions.
- **The repository map in the plugin check:** the Claude Code and Codex plugin checks no longer require `repo/ARCHITECTURE.md` in the installed copy, since nothing reads it at run time, so a map-only edit no longer marks an installed plugin as stale.

### Changed

- **No-backwards-compatibility rule:** this repository's `AGENTS.md` now also lets a reader upgrade data older versions stored (state documents, store files, page markers) until every known store is upgraded, with its removal trigger named, and says neither exception discards active or unknown recovery effects.
