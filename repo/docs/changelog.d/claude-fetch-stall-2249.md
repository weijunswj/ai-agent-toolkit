### Fixed

- **A slow or hanging download from GitHub turns fewer good pull requests red:** in the test workflow, the personal data workflows and the plain-text check, Git now ends a download that brings nothing for 60 seconds, and the checkout tries again within the job's time. The test workflow's first and last jobs download only the commit they check, because they read no history, so a slow download fits in their time too. A repository's own copies get this with its next rules refresh.
