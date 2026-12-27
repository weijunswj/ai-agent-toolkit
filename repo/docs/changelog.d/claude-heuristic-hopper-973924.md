### Added

- **A CI check-up reason can name the one finding it answers:** an `ignore` entry may hold `says`, words of that finding as the report prints it. Another finding of the same check in the same file still shows, and so does this one once it changes, such as one job more. Without `says` an entry covers the whole file, as before.
- **A job cap can end with its plan:** `concurrent_jobs_until` in `.github/ci-checkup.json` is the last day `concurrent_jobs` holds. After it the default of 20 counts, and a note says so.

### Changed

- **The CI check-up is faster in a large repository:** on this one it takes 11 seconds instead of 26 without GitHub, with the same report.
- **Test timings come from several runs:** the shard timing refresh takes each file's middle time over the newest 5 green runs on main, so one fast or slow runner moves no file. A file over its budget in any of them is still named. `--run` may be given once for each run.
- **The slowest Windows test files are split or start fewer programs:** every test is kept.
- **The CI check-up no longer calls a needed ignore unused:** it says nothing about removing one while the numbers of its finding were not read: no GitHub, a failed read, or no finished run yet.
