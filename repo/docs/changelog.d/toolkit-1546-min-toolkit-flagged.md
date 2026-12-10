### Changed

- **Fewer programme file updates:** governed repositories raise `min_toolkit` only to the newest release whose changelog says older copies must update, never to every release. The controller's turn-end check, `refresh governance`, `programme-update` and first setup all use that one rule, so a release without the section opens no programme file pull request, and a value is never lowered.
- **Programme file behind entry names its release:** the turn-end entry says which release the update raises `min_toolkit` to and, when that is older than the running copy, that it is the newest release older copies must update to.
- **Hook test pack reads the shipped changelog:** the pack's plugin copy now holds the CHANGELOG, as installed copies do, and a governed fixture can set `min_toolkit` to `flagged`, the newest release that copy says older copies must update to.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** from this release on, `min_toolkit` moves only to a release flagged like this one; copies older than it would keep raising it on every release.
