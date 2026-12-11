### Changed

- **This repository holds acorn by the held-package list:** the programme binding lists acorn in `dependency_updates.hold` and Dependabot no longer ignores it, so each new acorn version opens a pull request of its own (left out of the npm patch-and-minor group) that the dependency auto-merge workflow comments on as held and never arms; it lands through the owner's merge after its vet.

### Tests

- **Sweep sign-in guard:** the sign-in table now covers a missing governed token, a missing store token and a login without an App name after both mints report success, each failing with the fixed sign-in message and running no pass.
