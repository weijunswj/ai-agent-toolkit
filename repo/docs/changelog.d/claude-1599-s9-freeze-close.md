### Added

- The programme sweep can freeze a closed task's page: a day after the close, once nothing can still need it open, it writes the page whole with its hand-written text, the rows as a plain table, a `# RECORD` part (PRs and their G2 verdicts, the plan in short, decisions, UAT and the closing story) and the frozen mark, after saving the present page. `FREEZE_HELD` names what keeps a page from freezing a day after the close. Freezing stays off until the binding's `min_toolkit` reaches the first release that reads frozen pages.
- The closing story of a completed task in a governed repository carries one `Plan in short:` line, which the frozen page keeps.
- A frozen page quotes the closing story, decisions and review verdicts only from accounts that can write here, so a story posted by anyone else is never the one it keeps.
