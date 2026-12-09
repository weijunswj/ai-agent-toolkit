### Added

- **Rehearse before redeploy:** `external-operation-preflight` has a new page, `references/rehearsal.md`, for a rehearsal app built each release from a names-only resource map. It covers the release steps, the schema-only database branch and its migration ledger trap, a kept rehearsal bucket on live's provider with a bucket-scoped token, the four check profiles (seed, verify, reopen, live-readonly) with metadata-only results, and what the owner's standing OK may cover.
- **Rehearsal map checker:** `scripts/rehearsal-map-check.cjs` fails a map with a value in a secret field, a resource with no delete step, a rehearsal name equal to a live name, an app env name nothing in the map supplies, or cleanup naming a bucket that is not a rehearsal bucket. On PASS it prints the map hash and what the standing OK covers.
- **Settings names checker:** `scripts/settings-names-check.cjs` compares an app's env key names with the release settings file by name only; missing or extra names fail. Neither checker reads a value from the app or prints one.

### Changed

- **Before-the-action read-backs run first:** the skill's step 6 and the release UAT step 8 now run every `before the action:` read-back before the change and stop if one fails, then do the other read-backs after it.
