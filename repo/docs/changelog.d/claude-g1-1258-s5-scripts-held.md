### Fixed

- **Removals wait out a held file on every Node version:** `toolkit cleanup`, `remove toolkit`, the same-chat rules refresh, the test runner and the hook test pack now retry a file Windows still holds (EBUSY or EPERM) every 100 ms up to a set wait. Node 24's own retry gave up on a held file at once. When the wait ends, the test runner and the hook test pack fail naming the folder, and `toolkit cleanup` and `remove toolkit` report the item as failed. The same-chat rules refresh leaves its temporary folder behind without failing, as before, so a held file never stops a chat.
