### Added

- **A finished build waiting for review is named:** the sweep raises `REVIEW_DUE` when a builder's READY return is recorded at a head and no G2 review is assigned or started for it. It is act-only (on the work queue, no acknowledgement), reaches every host through attention, and clears once a review is assigned or a verdict names that head.
- **G2 verdicts carry their Low count:** a verdict comment may add `Lows: <n>` after its route stamp, so a PASS that left Lows is visible as work owed to its builder.
- **Fixes and results nobody is on stop the controller's turn:** in a Claude desktop controller chat, the turn end now stops once when an open pull request's newest verdict is a FAIL or lists Lows and its builder sits idle with no message since, and once when a session the chat started ended a turn and nothing was done about it since (no message, archive or programme record naming it).
