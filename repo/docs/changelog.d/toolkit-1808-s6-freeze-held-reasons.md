### Changed

- **Frozen-page holds say why:** a `FREEZE_HELD` finding now stores why the closed task's page is not frozen, as fixed reason words and the open PR numbers, never page text. `attention`, the task page and the handover file say it in a sentence, such as "held because a gate is still live on it; clear that and the next pass freezes it". Until a repository's binding reads them, the finding stays as before and its fixed next step stands.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** a `FREEZE_HELD` finding may carry `diagnostics` with `reasons` and `prs`, its reasons one or more of `readers`, `open`, `lifecycle`, `open_prs`, `live_gate`, `owed_uat`, `under_parent`, `no_plan`, `notes_in_copy`, `secret_shaped`, `block_unreadable`, `unknown_block` and `too_long`, which older copies refuse. The sweep writes them only once min_toolkit reaches `FREEZE_REASONS_READERS_SINCE`.
