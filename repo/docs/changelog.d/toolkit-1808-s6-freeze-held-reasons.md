### Changed

- **Frozen-page holds say why:** a `FREEZE_HELD` finding now stores why the closed task's page is not frozen, as fixed reason words and the open PR numbers, never page text. `attention` and the handover file say it in a sentence, such as "held because a gate is still live on it; clear that and the next pass freezes it". Until a repository's binding reads them, the finding stays as before and its fixed next step stands.
- **Readers gates follow the merge bump:** `bump-version.cjs --next` sets each readers gate a branch adds or changes to the version it picks, and CI refuses a gate this branch sets to anything but the release it becomes. A gate written at review time no longer goes stale when main ships first or a merge train bumps above the branch's own level.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** a `FREEZE_HELD` finding may carry `diagnostics` with `reasons` and `prs`, its reasons one or more of `readers`, `open`, `lifecycle`, `open_prs`, `live_gate`, `owed_uat`, `under_parent`, `no_plan`, `notes_in_copy`, `secret_shaped`, `block_unreadable`, `unknown_block` and `too_long`, which older copies refuse. The sweep writes them only once min_toolkit reaches `FREEZE_REASONS_READERS_SINCE`.
