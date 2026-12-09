### Added

- **Test time limits rest on a recorded CI measurement:** `repo/contracts/ci/test-duration-spread.json` records, per test file and system, the sample count, median, 99th percentile and maximum of its time across the passing shard runs of recent Validate runs, and a test fails while any recorded 99th percentile is not under its file's limit. `node repo/scripts/measure-test-spread.cjs --runs 400` measures again; `--write` records it, gives a file whose 99th percentile reaches the per-file budget a raised budget just above it with the measurement as its reason, and removes such a raise once the file is back under or no longer measured (split, renamed or removed).

### Fixed

- **A Windows test flake in the Codex app-server shutdown tests:** the fake Codex that answers and then cannot be stopped now hands the answer to its pipe keeper, which writes it only after the fake has exited. On a slow runner the old fake could still be running when the caller stopped the process tree, so the stop ended it together with its keeper and the "never exits" case read the answer instead. A case holds the fake 1.5 seconds after answering to prove it.
