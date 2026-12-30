### Changed

- **The command that compares shell checks with `main` asks every check about every kind of command.** `node repo/scripts/toolkit-compare-main.cjs` used to ask each check only about its own kinds, so a command that only another check stopped could be let through unseen. A text now counts as lost if any check of `main` stops it and none here does, and the printed line names both sides. Seven more kinds are asked, among them closes and merges through GraphQL and the API and a repository sync.

### Fixed

- **It says "nothing was lost" only about what it compared.** A check that `main` has but cannot load, two checks by one name, a check without a number of texts, and a case its reader cannot reach now end with exit 2 and the reason. A check that is asked something else than on `main` ends with exit 3. The last line names what was not compared or not asked, and a run that ends early says how many lost answers it had found.
