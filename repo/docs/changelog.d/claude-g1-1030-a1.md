### Added

- **Generated files no longer eject a merge train member:** when a member's only conflicts are in files Toolkit generates, `toolkit-merge-train.cjs build` boards it with those files rebuilt on the combined tree instead of ejecting it: the Source-of-Truth Contract marker lines in `README.md` (rewritten by the README sync), `repo/docs/published-surface-audit-baseline.json` (rewritten by the audit) and `repo/contracts/agent-rules/playbook-history.json` (each list keeps the train's hashes, then the member's new ones). The list is fixed in the new `repo/scripts/toolkit-merge-train-regen.cjs`. A conflict in any other file still ejects, with the same reason as before; when every conflict was in such a file but the rebuild failed, the reason adds why.
- **The rebuild is checked like any boarding:** the boarding merge carries a `Train-Regenerated:` trailer, the manifest records the files under the member's `regenerated` (eject keeps it), and the train body lists them under "Rebuilt files:". `verify` replays each recorded rebuild in a scratch tree and accepts it only when it rebuilds the same files to the same tree; the fresh build behind landing equivalence rebuilds the same way. A rebuilt file counts as shared in `overlap` only for a change outside what its generator writes.

### Older copies must update

- **Copies before this release refuse a train whose member boarded with rebuilt files:** their `verify` and `land` read that boarding merge as a hand-resolved conflict and do not read the manifest's `regenerated` list.
