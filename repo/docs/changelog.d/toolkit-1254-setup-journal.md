### Fixed

- **Codex setup heals an old unfinished-update record:** when an earlier setup run's plugin replacement never finished and Codex later installed a plugin copy by itself, `refresh toolkit` refused on every run, because the installed copy lacked the Windows hook launchers and runtime record that only setup adds, and because it sat below the current version. Setup now runs its own repair of the installed copy first, reads back again, and treats the old record as finished when the marketplace is still bound to the source it asked for and Codex reports a copy at or above the version it asked for that passes its checks. It then carries on as usual, bringing the copy to the current version through one new recorded step. It still refuses, changing nothing, when the binding is missing or changed, the copy is below the asked-for version, or the copy still fails after the repair, and it never replays the unfinished marketplace or plugin step. The old record stays in the setup journal (as `previous_entry` when a new step follows) as recovery evidence.

### Changed

- **Host config writes playbook: a leftover step record is evidence, never a lock:** setup decides from what it reads now. It runs only that host's own safe repair, reads back again, and refuses only when the binding is missing or changed or the copy still fails.

### Tests

- **Every host heals an interrupted plugin update:** `repo/tests/setup-interrupted-update.test.cjs` runs, for each host setup supports, an interrupted plugin update followed by the host refreshing the plugin by itself, then checks that the next refresh brings the plugin current and keeps the leftover record. Each host's stubbed world lives in `repo/tests/support/interrupted-update/`, and a supported host without one fails the test. The fake Codex and Claude Code CLIs moved into shared test support.
- **Codex unfinished-step readback:** new cases cover healing when Codex installed the current version or a newer, not yet current one, and refusing with no effects for a copy below the asked-for version, a missing or rebound marketplace, a record that asked for another source or carries no plain version, a copy that still fails after the repair, and an unreadable record.
