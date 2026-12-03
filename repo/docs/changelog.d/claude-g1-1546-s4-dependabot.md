### Changed

- A Dependabot or Renovate pull request that auto-merge is not landing now reaches the controller at once, as DEPENDENCY_PR_OWNER, instead of waiting a day: straight away where the programme file leaves Dependabot off, or once it has stayed un-armed for an hour where Dependabot auto-merge is on (its workflow left it for the owner with one comment saying why). The controller asks with the merge card. The finding is written only once the programme file's min_toolkit reaches the release whose readers know it; until then the day-old rule stays.
- The merge train finder never boards a dependency update, even with a review pass and green checks: its own workflow or the owner's merge card lands one.
