### Fixed

- **Removals wait out a held file on every Node version:** `toolkit cleanup`, `remove toolkit`, the same-chat rules refresh, the test runner and the hook test pack now retry a file Windows still holds (EBUSY or EPERM) every 100 ms up to a set wait, then fail naming what they could not remove. Node 24's own retry gave up on a held file at once. `toolkit cleanup` and `remove toolkit` still report an item held past the wait as failed.
