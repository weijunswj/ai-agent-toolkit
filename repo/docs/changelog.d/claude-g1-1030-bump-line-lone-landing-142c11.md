### Added

- **A pull request no longer lands alone while a merge train is possible:** in a governed repository with merge trains on, the merge hold and the merge-time bump (`bump-version.cjs --next`) first ask the same landing route `find` uses. While another pull request is ready, a train is open, main's required checks are running or a lone landing is in flight, they refuse and name the `find` command to run; no merge card is shown and no approval is used up. Repositories with no version to bump are covered by the merge step. A pull request already aboard an open train is refused too: it lands with that train, or is ejected first. A GitHub read that fails or comes late refuses with its reason and a retry, and the owner can still merge with GitHub's own Merge button.
- **The bump waits until a pull request is ready:** `bump-version.cjs --next` refuses one whose review or checks are not done, since its own bump would keep it off every train, and stops when the branch is behind its pull request on GitHub.
- **`build --major`:** an owner-chosen major release for a merge train.

### Changed

- **The release level comes from the changelog fragments:** `bump-version.cjs --next` and the merge train read it from the notes: an `### Added` section makes the release minor, any other section patch, and no fragment means no release. Major stays the owner's choice at merge (`--next major`, `build --major`). The fragment check refuses an `Added` or `Older copies must update` heading in any other spelling, and `--next <level>` says so when the notes ask for another level.
- **`find --pr <n>` checks the other open pull requests** before it says one merges alone. When another is ready it writes a train of only the ones you named, so a pull request you hold back never blocks the rest, and says to run `find` to land them together.

### Removed

- **The `Bump:` line:** pull request bodies, the train's manifest and its body no longer carry or need one, so a repository with no version can board a train. A body that still has the line passes as before and the line is not read.

### Older copies must update

- **Merge trains on every computer:** older copies skip a pull request whose body has no `Bump:` line, so they would never board one opened by these rules.
