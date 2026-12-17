### Added

- **Agents see what was already decided before they answer:** in Claude Code, where GitHub governance is on, your message is searched against the repository's tasks, rows, decisions, pull requests and documents, and the agent gets links to the closest ones. It takes a few seconds at most, never holds your message or a merge you approve in it, and stays quiet for short answers and for messages from other chats.
- **A lookup command for every app, with governance on or off:** `toolkit-lookup.cjs --find "<topic>"` gives the closest records, `--name <tag, #number or link>` one record with what it names and what names it, and `--affected <draft file, tag or link>` a first list of the open rows a decision may have made wrong. What it shows is checked on GitHub first; when that fails, the answer says so instead of "nothing found". A replaced decision says what replaced it, and what people without write access opened is left out or marked.
- **Decision tags are read from each repository's own programme file,** so the lookup works with any prefix, and in a repository with none it links records by GitHub's own numbers.

### Removed

- **The saved-crawl option of two decision scripts:** `decision-history.cjs --ledger` and `decision-trace-audit.cjs --ledger` read a file nothing writes any more. Both scripts read GitHub as before.
