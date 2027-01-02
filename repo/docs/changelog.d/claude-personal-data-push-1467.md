### Added

- **Personal data is caught before it leaves the computer:** in a repository that carries the personal-data guard, a push or a new pull request whose commits hold personal data is refused before anything is sent, in Claude Code and in Codex. The refusal names the file, the line and the rule, never the text itself. Toolkit's own copy of the scanner reads the commits with the repository's settings as committed, so the answer is the one the check on GitHub gives. A repository without the guard sees no change. A very long push can need more than the check's 30 seconds: it then goes in parts, in the form the refusal names, and each part is read in full. Where a commit and its push stand in one command, the commit's message must stand there too, in a file no step of the command writes, or be one git keeps (`--no-edit`). Any other message, such as one a program or a variable puts in, is refused with the reason: run the commit on its own first, then the push.
- **Settings newer than this Toolkit:** the push goes on, and the agent is told that only the check on GitHub judges it.

### Fixed

- **A login in a web or SSH address is no email:** the personal-data guard no longer takes the login in front of an address's host for an email when the address stands in quotes, brackets, a Markdown link, a table or behind an equals sign. An email in the path or the query of an address, or in a list beside it, is still found.
- **The personal-data guard reads many commits at once:** a long branch takes a few git calls where each commit took four.
