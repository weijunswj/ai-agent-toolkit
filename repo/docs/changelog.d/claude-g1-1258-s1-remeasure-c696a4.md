### Fixed

- The CI test-time check no longer fails a pull request because one test file stalled on a busy runner. A passing shard now runs each file that went over its time budget once more, alone (the three most over at most); the check passes the file only when that second run passed, ran the same tests and stayed within the same budget, and prints both times. A second run that skipped or dropped tests does not count, and the output says why. A file slow on its own still fails, a test that fails in its second run fails the shard, and the budgets stay as measured.
- The validation guide names the one raised test-time budget that still exists.
