### Added

- **Queue 0 for urgent work:** `programme.cjs number --set <task>=0` puts a task at queue 0, ahead of every other number, for work such as CI speed fixes and dependency updates. Several tasks may hold it, taken oldest filed (lowest issue number) first. The programme page shows them at 0, `show --queue` and the free-lane pick take them first, and `number --check` never reports a shared 0. Any other number takes a task off queue 0.
- **Queue 0 waits for every copy to read it:** the command refuses 0 (`READERS_NOT_READY`) until the binding's `min_toolkit` reaches the release that reads it, as an older copy refuses the whole parent document. A whole catalogue patch keeps queue 0 and cannot set or clear it; the queue-numbers release update clears a queue 0 the number command never recorded.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the catalogue entry key `urgent` (queue 0), whose only value is `true` and which needs `order` `0`, and the readers gate `QUEUE_ZERO_READERS_SINCE`, which older copies refuse; queue 0 is written only once `min_toolkit` reaches it.
