### Added

- **You choose what always asks you:** a repository can keep a short list, in your own words, of the things that must always wait for your OK though auto-merge is on. With a list, a reviewed pull request with green checks asks you only when it touches one of them, or Toolkit's own setup, hooks and CI files. It gives the same answer whether it lands alone or in a merge train, and whatever its risk tier. With no list, nothing changes.
- **A builder or a reviewer can mark a change for you:** the line `Always ask: <the entry's words>` in the pull request or in its review asks you too, for a change the list's paths do not show. A line can only add a question, never take one away.
- **You are told why:** the merge check, the merge train, the merge card's check and the Needs you list name the entry that made a pull request ask.
- **A guided offer:** the `toolkit governance` summary offers the list where there is none, and `toolkit-governance-ask-list.cjs` prepares the one pull request that sets it. Only you merge that one.

### Changed

- **Nothing unread slips through:** with a list, a pull request lands with no question only when a review stands at the exact commit that lands (a wording-only change needs none). That goes for the pull request itself and for each one merged into it, so a branch somebody merged by hand is not covered by the review of what it carries. Where the list, a member or its review cannot be read, it asks and says what to do.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the programme file key `ask_owner` under `task_prs`, whose entries hold `words` and `paths`, and the readers gate `ASK_LIST_READERS_SINCE`, which older copies refuse. The list is proposed only once a repository's `min_toolkit` is at or above it.
