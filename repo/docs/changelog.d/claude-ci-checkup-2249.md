### Changed

- **The Windows hook pack groups are arranged from three days of runs:** the times now come from the 204 full CI runs with the faster pack between 28 December and the morning of 30 December, where they rested on one day before. By those times `fault-stall-screen` with `merge-folder` could pass 90% of its 420 seconds, so four groups swapped families and every group is at most 87.4%. The number of jobs, the budgets and the cases are unchanged.
- **Toolkit's Windows test legs are even again:** test files moved between the four legs by freshly measured times, since the slowest leg took 25 minutes and the fastest 14. The same files run, each once.

### Fixed

- **The CI check-up asks for test times only when a refresh is due:** it raised a check for a single test file with no measured time, while the refresh writes times only when more than a tenth of the files have none, so no command could clear it. Both now use one limit and count the same files, Python ones included. A test config that holds no times at all is raised too.
