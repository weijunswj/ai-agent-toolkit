### Changed

- **Each required check runs once per commit:** the plain-text check and the personal data guard now run on pull requests and on pushes to main only, here and in the templates every governed repository copies. Before, a push to any branch (and, for the guard, any tag) added a second run of the same required check to a pull request's commit, which GitHub calls ambiguous. A repository whose default branch is not main runs them on pull requests only.
- **Refresh updates an older plain-text workflow:** the refresh pull request now brings a `.github/workflows/plain-text.yml` that is exactly an earlier Toolkit template (action pins aside) to the current one, so governed repositories drop the old push trigger. A copy changed by hand stays as it is.

### Added

- **Personal data push scan:** a new copied workflow, `.github/workflows/personal-data-push.yml`, scans every push to a branch other than main, and every tag, with the same guard and settings, under its own job name `personal-data-push`. No rule requires it, so it warns early without blocking a merge; the pull request's own `personal-data` check still does. Governed repositories get it through the refresh pull request, and `install-personal-data-guard.cjs --workflow` adds it.
