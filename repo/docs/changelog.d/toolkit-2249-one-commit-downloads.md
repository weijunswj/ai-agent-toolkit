### Changed

- **CI jobs download only what they read:** the test jobs of the Toolkit repository, its clock-ahead run and its re-bump job fetch one commit, about 12 MB, where they fetched the whole history of about 55 MB. Each test that read an old commit now makes that commit itself.
- **Room for the whole history:** the checks that must read it (`gate`, `personal-data` and `personal-data-push`) have 130 minutes and the personal data sweep, which is started by hand, 180, enough at 70 KB a second for half a year of growth. The step that checks keeps its earlier limit. Governed repositories get the longer limits with their next refresh.
- **A warning before the time runs out:** the gate measures the history and fails four weeks of growth before a job that downloads it would run out of time.
- **The shard timing refresh downloads less:** in a clone without the whole history, as in CI, it fetches one commit of main and not all of it. A full clone stays whole.
- **Toolkit Tests in another repository:** the test config may say `"history": "one-commit"` when no test there reads history; without it the test jobs fetch the whole history as before. Its short jobs have 20 minutes, for a repository of 50 MB at the slowest speed.
