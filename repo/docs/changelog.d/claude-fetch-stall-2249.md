### Fixed

- **A download from GitHub that hangs no longer turns a good pull request red:** in the test workflow, the personal data workflows and the plain-text check, Git now ends a download that stands still for 60 seconds, and the checkout tries again within the job's time. The test workflow's first and last jobs download only the commit they check, because they read no history. A repository's own copies get this with its next rules refresh.
