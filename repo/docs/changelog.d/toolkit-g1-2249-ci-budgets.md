### Fixed

- Toolkit's own test files on Windows start git directly instead of through Git's starter program, and the merge train tests build their sample repository once per file, so the slowest files take less of their time budget.
- The settings check behind `toolkit governance` reads every merged workflow in one git run instead of one run for each workflow, so it answers sooner on Windows. A workflow git does not give whole still counts as unreadable.
- The hook pack runs in five Linux groups instead of four, balanced so the slowest runner seen still fits, with every family kept. A pack that is only over its time budget now says it was slow, not failed.
