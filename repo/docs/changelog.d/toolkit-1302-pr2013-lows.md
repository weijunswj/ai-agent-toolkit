### Added

- **Release UAT checklist template:** `release-readiness-audit` ships `templates/release-uat-checklist.template.md`, the one living list a live deploy walks on its test app. Each line is an `e2e`, `agent-eye` or `human-eye` check with its role, screen width and expected result; a PR that adds or changes a visible feature updates it, and every UAT bug adds a line and a red-first test. Release UAT step 5 links it, and the readiness audit uses the list as its click-through list and offers to create one.

### Fixed

- **Naming rules that can fill in to a live name fail:** the rehearsal map checker now reads each `{...}` part of a naming rule as any text, none included, on both the rehearsal and the live side. So `app-{run}` beside live `app-db`, or `a{x}p{y}-db`, fails as a live name, as `app{run}` beside live `app` already did, and cleanup refuses such a bucket. The shipped example still passes.
- **The Hostinger and Coolify skill names release UAT at its approval step:** its default workflow asks approval for a production deploy only of a revision that passed owner UAT on a test app, linking the release UAT page.
