### Fixed

- **The rehearsal map checker compares only valid names:** a name or live name that already fails the name rule is no longer compared with the others, so a huge many-part name fails the map as `MAP_INVALID` (exit 2) at once instead of stopping the checker with an error after about 10 seconds.
- **The live-name reason names both sides:** `REHEARSAL_NAME_IS_LIVE` now says the name can be a live one once the `{...}` parts of it or of a live naming rule are filled in, and names up to three live entries it can match by place, such as `resources[3].live_name`, and says "and more" when there are others.
