### Fixed

- **The CI check-up says how a finding ends:** when you judged one and it rightly stays, the closing line names the way out: an ignore entry with a reason in `.github/ci-checkup.json`, with the finding's path without the line number, or `/` for a finding that has no file.
- **No login asked for where it cannot help:** when `origin` has no github.com address that the check-up can read, it says so and names both ways on: an ignore entry where the repository has no runs on github.com, else the right address. An address with a port, or written `GitHub.com`, is now read.
- **Lopsided test legs get a second look first:** slow computers alone can make even legs look lopsided, so the check-up asks for a look with `--runs 15` before the split is changed.
