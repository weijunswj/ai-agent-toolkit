### Fixed

- **`reopen --role` sets the role it names:** reopening an accepted gate with a new assignment and `--role G0|G1|G2` now gives the correction that role, instead of keeping the old one. `--role` on a gate that is not accepted is refused.
- **A G1 acceptance stands on a body-only review carry:** when the newest G2 verdict at the live head is a FAIL whose Lows were carried into the task page, and the page keeps the owed UAT and passes the text check, `return --consume --verdict ACCEPT` for the G1 now accepts it, as the landing finder already does. Carries from accounts that cannot write here still count for nothing.
- **`--dry-run` never writes:** a writing command with no dry run of its own (`update`, `assign`, `return`, `reconcile --apply` and the rest) now refuses `--dry-run` before anything runs, instead of ignoring it and writing. `run-order`, `closing-comment`, `migrate-state`, `file`, `shape` and `rows` keep their dry runs.
