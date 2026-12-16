Title: key backup restore, lock and passphrase prompt fixes

### Fixed

- **A key restore that restored nothing says so:** when every missing key's backup entry is damaged, or the backup holds no keys, `toolkit env restore` says nothing was restored and exits 1. Damaged entries of keys that are still stored are listed apart, with `backup sync` as the way to replace them.
- **Only one command writes the key backup at a time:** two commands waiting on a left-over lock can no longer both take it, and a running command keeps its lock however long it takes. `backup setup`, `sync` and `reset` read the stored keys inside that lock, so a save made meanwhile waits and its key is not missed.
- **The backup passphrase leaves nothing on screen:** a passphrase pasted over more than one row and then edited, a narrowed window, or a prompt stopped with Ctrl+C no longer leaves part of it in the window, and a paste that exactly fills a row no longer wipes the row above the prompt.
