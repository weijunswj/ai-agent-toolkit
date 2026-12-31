### Changed

- **The command that compares shell checks with `main` asks every check about every kind of command.** `node repo/scripts/toolkit-compare-main.cjs` used to ask each check only about its own kinds, so a command that only another check stopped could be let through unseen. A text now counts as lost if any check of `main` stops it and none here does, and the printed line names both sides. Twelve more kinds are asked, among them closes and merges through GraphQL and the API, a repository sync and a session started with an emptied environment. The table names the kinds it does not ask, with the reason.

### Fixed

- **It says "nothing was lost" only about what it compared.** A check that `main` has but cannot load, two checks by one name, a check without a number of texts, and a case its reader cannot reach now end with exit 2 and the reason. Exit 3 is new: nothing was lost, but the table, a file it asks with or one of the command's own scripts differs from `main`'s, or `main` does not have a check's file. The last line lists each. Only `meant` entries and lists of cases may change without it. A run that ends early says how many lost answers it had found.
