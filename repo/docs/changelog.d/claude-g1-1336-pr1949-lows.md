### Fixed

- **Source watch names the right commit when two watched paths changed:** when a path-scoped lock's folder and a `watch_also` file such as the root `LICENSE` both changed, the notice's "Latest observed commit" named only the folder's newest commit, so a reviewer who set the reviewed-through cursor to it got the licence notice again on the next run. It now names the newest of the changed paths' commits, the one that already holds the others, or the branch tip when the changes landed on separate merged branches, so a cursor set to it clears every changed path.
- **The Truthstone lock's root licence watch is pinned by a test:** deleting its `watch_also` key no longer passes every check.
