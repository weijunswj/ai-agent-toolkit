### Fixed

- **A full disk no longer hides what a setup or update step said:** when the disk with the temp folder has no room, a step could finish well while its words were lost, and nothing said so. Setup and the updater now say which step it was, its exit code, and that some of its words may be missing. A finished step stays finished and is not run again.
- **A failed shard timing run no longer stops the next one:** on a person's own computer it left a local branch behind, and the next run stopped on it. The run now makes no local branch at all. It takes its own temporary folder away, also after a failure, and says so when it cannot or when that folder holds a commit that is not on GitHub.
- **The updater ends with its own exit code when its reader leaves partway:** on Linux it could end with 1 instead. When only one of its two outputs loses its reader, the other one is still sent in full.

### Docs

- **The guide no longer repeats when a stuck shard timing pull request is replaced:** it points at the one place that lists it.
