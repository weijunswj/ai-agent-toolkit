### Added

- **Build and review probes stop everything they start:** `repo/tests/support/probe-runner.cjs` runs a real program with a time limit and a program limit for each case. When the case ends, fails, passes a limit or is cancelled, every program it started is stopped too, so a program that keeps starting itself can no longer fill a computer. The gate rules send every probe through it.
- **The wider local test set is one flag away:** `run-tests.cjs --affected` (`npm run test:affected`) runs every test file that names a changed file, as the default run did before.

### Changed

- **Refusals end with the command that works:** a raw push to an evidence store, pull request text Toolkit cannot read, a review comment it cannot read, a command in Toolkit's own folder and a command that feeds a hook script are refused as before, and each refusal now ends with the command to run instead. The gate rules, the evidence store section of `setup toolkit` and the pull request body steps lead with the same commands.
- **A local test run no longer repeats CI:** `run-tests.cjs` and `npm run test:changed` now run only the changed test files and each changed file's own test, and say how many test files they leave to CI. A usual change picked 150 to 290 of 500 files before, because most test files name a README, a manifest or a version file. What CI runs is unchanged.
- **The rules say the same for every change:** the global rules no longer ask for a full local run for broad, risky or security-sensitive changes. Only a repository whose CI does not run its tests gets one.

### Fixed

- **An audit moved into Toolkit's checkout can go on:** when an app moves a Claude Code chat's working folder into the managed Toolkit checkout, a Bash command that first moves to a folder outside Toolkit's folder is judged from there, so a wildcard or a variable no longer stops it. A move back, or a word that leads to Toolkit's folder, is still refused.
- **A go-ahead sent while a parked gate chat is working counts:** the route check no longer tells that chat to reply READY and wait once its go-ahead has arrived.
