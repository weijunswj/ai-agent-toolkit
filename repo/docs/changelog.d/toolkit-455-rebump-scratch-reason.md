### Fixed

- **Re-bump says why a scratch clone was left:** when `toolkit-rebump-prs.cjs --apply` cannot remove its scratch clone, the report now gives the remover's error code (such as `EBUSY` for a file still held after the retries, or `EACCES` for a refusal) in a `scratch_left_reason` field beside `scratch_left`, instead of dropping it.
