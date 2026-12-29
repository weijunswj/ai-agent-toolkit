### Fixed

- **A slow download from GitHub no longer turns the hook packs or the test summary check red:** these CI jobs downloaded the whole history and read none of it. They now fetch only the commit they run, about a fifth of the size. A governed repository gets this for its `tests-gate` job with its next rules refresh. The personal-data checks still read the whole history.
