### Fixed

- **CLAUDE.md is never removed:** the leftover scan never lists a `CLAUDE.md` to be deleted, and the governance cleanup never deletes one, whatever it holds. A one-line `CLAUDE.md` stays even when `AGENTS.md` has nothing of its own; an older marked `CLAUDE.md` shim becomes the line `@AGENTS.md`; another Toolkit block that would leave `CLAUDE.md` empty stays.
