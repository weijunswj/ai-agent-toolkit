### Changed

- The Toolkit repository runs the plain-text check and the personal data guard only as every governed repository does: from their copies under `.github`, each its own required check. Its validate check no longer runs them a second time from source, and the plain-text baseline now lives at `.github/plain-text-baseline.json`, written by the plain-text installer.
- The repository-agent-rules skill no longer says to skip the plain-text installer in a Toolkit source checkout.

### Removed

- `repo/scripts/check-plain-references.cjs`, the source wrapper of the plain-text check; its baseline upkeep is the check copy's own `--prune-baseline` and `--migrate-baseline`.
