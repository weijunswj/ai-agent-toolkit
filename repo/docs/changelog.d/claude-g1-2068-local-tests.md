### Added

- **The wider local test set is one flag away:** `run-tests.cjs --affected` (`npm run test:affected`) runs every test file that names a changed file, as the default run did before.

### Changed

- **A local test run no longer repeats CI:** `run-tests.cjs` and `npm run test:changed` now run only the changed test files and each changed file's own test, and say how many test files they leave to CI. A usual change picked 150 to 290 of 500 files before, because most test files name a README, a manifest or a version file. What CI runs is unchanged.
- **The rules say the same for every change:** the global rules no longer ask for a full local run for broad, risky or security-sensitive changes. Only a repository with no CI gets one.
