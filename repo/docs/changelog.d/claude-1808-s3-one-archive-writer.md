### Fixed

- **One writer for the programme page's archive comments:** where the governance App's cloud sweep archives the programme page, only that sweep now posts or edits its archive comments. A controller's local refresh draws the page from the parts already archived and verified, posts and edits no archive comment and moves no marked notes; rows and notes that would move stay on the page until the next sweep run. Before this, every switch between the owner's account and the App posted a full fresh copy of each changed part, so the parent filled with duplicates. If the rows a local run leaves would take the page to the size limit, it holds only the page write (`ARCHIVE_WAITS`, "archive moves wait for the next sweep run", and where to look if no sweep has run for an hour) instead of asking to shorten the page. A local run raises or resolves `BODY_NEAR_LIMIT` only as the sweep's full pass would, so it no longer clears a near-limit finding that still holds. A repository with no sweep App keeps archiving from any run.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the one archive writer rule and its `ARCHIVE_WAITS` hold; older copies still post a fresh copy of each changed archive part under their own login on a page the governance App archives.
