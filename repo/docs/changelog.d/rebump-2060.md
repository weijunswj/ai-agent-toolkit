### Added

- **External operation preflight checks a live-data case manifest:** `scripts/live-cases-check.cjs` checks the list of live records a release test run uses on an owner-approved copy. It fails on a field other than the record's opaque id, reason and approval, an id that is not opaque (a name, email, address or free text), a case without the owner's approval, and a missing clean-up step or read-back. It prints no value from the manifest, and names where a secret sits only by case number, `schema`, `cleanup` or "a top-level field", never by a key a pasted record brought in. An example manifest ships with it.
- **Copied live data guidance:** `references/rehearsal.md` covers the privacy guards for a run on a copy of live data (the owner's OK per run, a copy only, outbound off, no other access, metadata-only results, removal by the next day) and links the skill's live-read approval and the release UAT data rules. It also describes the two passes: cases on the copy against the live build, then a read-only check on live.

### Fixed

- **Rehearsal map check tests:** the count of names not compared with the live names is pinned where it is exact, and a rehearsal bucket named in mixed case, named the same in cleanup, passes.
