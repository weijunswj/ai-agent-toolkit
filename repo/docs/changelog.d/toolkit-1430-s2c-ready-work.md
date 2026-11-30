### Added

- **A finished build waiting for review is named:** the sweep raises `REVIEW_DUE` when a builder's READY return is recorded at a head and no G2 review is assigned or started for it. It is act-only (on the work queue, no acknowledgement) and clears once a review is assigned or a verdict names that head.
- **G2 verdicts carry their Low count:** a verdict comment may add `Lows: <n>` after its route stamp, so a PASS that left Lows is visible as work owed to its builder.
