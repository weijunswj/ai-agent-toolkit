### Changed

- **The Windows hook pack groups are arranged from three days of runs:** the times now come from every full CI run of 28 to 30 December, all with the faster pack, where they rested on one day before. By those times `fault-stall-screen` with `merge-folder` could pass 90% of its 420 seconds, so four groups swapped families and every group is at most 87.4%. The number of jobs, the budgets and the cases are unchanged.
- **Toolkit's Windows test legs are even again:** test files moved between the four legs by freshly measured times, since the slowest leg took 25 minutes and the fastest 14. The same files run, each once.
