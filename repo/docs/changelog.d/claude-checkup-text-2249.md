### Fixed

- **The CI check-up says how a finding ends:** when you judged one and it rightly stays, the closing line names the way out: an ignore entry with a reason in `.github/ci-checkup.json`, with the path `/` for a finding that has no file.
- **No login asked for where there is no GitHub:** a repository without a github.com `origin` remote is told so. The check-up used to ask for a `gh` login, which could not help.
- **Lopsided test legs get a second look first:** slow computers alone can make even legs look lopsided, so the check-up asks for a look with `--runs 15` before the split is changed.
