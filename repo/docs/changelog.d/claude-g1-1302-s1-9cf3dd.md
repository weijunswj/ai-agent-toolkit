### Added

- **Release UAT hold in the external operation preflight checker:** a new revision going live on production (deploy, promote, release, publish, activate, upgrade, migrate, create, restore, an accepted auto-deploy, a rollback not marked as the last live revision, or any action carrying `operation.revision`) now holds as `RELEASE_UAT_MISSING` unless `operation.release_uat` shows a passed agent UAT and owner UAT on a test app outside production, or the owner's typed `operation.uat_waiver` for that exact revision, dated no later than the check (shown as a notice). Only a create or restore with no revision may be waived without one.
- **Revision binding:** `operation.revision` names the source commit SHA and one exact built artefact going live (an image by digest, never a moving name such as `latest`). Any UAT or test app at another revision holds as `RELEASE_UAT_STALE`; a platform rebuild from the same source commit (`artefact: null`, `rebuilds_from_source: true`) passes with a notice. On ALLOW the checker asks for a read-back of the running revision, and for the removal of a temporary test app with a read-back.
- **Test app guards:** a target marked `test_app: true`, and the test app named in `release_uat`, need an access limit (`platform_auth`, `ip_allowlist`, `private_network`) and a data rule (`synthetic`, `schema_only`, `live_copy`); a live data copy also needs the owner's OK for the run, outbound off, `temporary: true` and an end date no later than the next day. Otherwise the plan holds as `TEST_APP_UNGUARDED`.
- **New reference and examples:** `references/release-uat.md` (the flow, what a test app is, access and data rules, the action lists, merges that auto-deploy become a separate promote, the waiver) and two example plans, a test app plan and a live deploy plan that cites its hash.

### Changed

- **Production actions are a closed list:** an action on production outside the release UAT lists holds as `PLAN_INVALID`.
- **SKILL.md:** the "Also" notes (trigger pauses, host resizes, SSH, backups) moved to a new `references/live-change-rules.md`, linked from SKILL.md, to keep the skill within its size budget.
