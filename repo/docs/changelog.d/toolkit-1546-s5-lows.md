### Added

- **Held-package list:** the programme binding takes an optional `dependency_updates.hold`, a list of package names whose Dependabot pull requests never auto-merge, whatever `dependency_updates.auto_merge` says; each gets one comment naming it as held and waits for its vet and the owner's merge. So a governed repository can hold a package it vets by hand without ignoring its updates. The dependency auto-merge workflow (now v5) reads it first, names match in any letter case, and a list that is not a list of plain package names holds every update. No list, the default, holds nothing.

### Changed

- **Governance App sign-in message:** when the sweep cannot sign in because the App lacks a permission it asks for, such as Actions read-only, the message now names both steps: add it in the App's own settings first, then accept it on the installation.

### Older copies must update

- **Governed repositories raise min_toolkit to this release before their binding carries a held-package list:** it adds the binding property `hold` under `dependency_updates` (`dependency_updates.hold`), which older copies refuse.
