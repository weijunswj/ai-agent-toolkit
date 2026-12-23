### Fixed

- **The hook test pack takes no broken answer as "allow":** a hook that ends well but prints half an answer, only an error text or a decision no host knows now fails its row, and the result says which. A hook ended by a signal is named by that signal, no longer as a timeout.
- **`run --against` proves no fix by a slow hook:** a hook that refuses because its own time ran out, or that was stopped and left a half-written file behind, no longer counts as proof that a fix works. The gate rules and the pack's README say what proves a fix for a hook that hung: a test that starts the real hook.
- **Windows hook pack times are measured, never typed:** `measure-hook-pack-times.cjs` reads each family's slowest time from every full CI run of the days named and records it in `repo/contracts/ci/hook-pack-times.json`. The Windows groups are arranged anew from those times, so each stays under 90% of its budget on the slowest runner seen, with the same number of jobs and the same budget.
