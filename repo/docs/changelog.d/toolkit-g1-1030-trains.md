### Added

- **A merge train that is next to merge takes no new members once its required checks are green:** `toolkit-merge-train.cjs find` no longer offers a join into the train at the front of the queue (based on the default branch) once every required check has passed at its head, since a join would push a new head, restart its CI and move the owner's merge card back. The ready pull request starts the next train behind it instead, and find's next step says why. A train whose checks are still running, and a train stacked behind another (green or not, since its checks run again when it catches up), keep taking members as before.

### Fixed

- **eject works on a stacked train:** `toolkit-merge-train.cjs eject` now judges a train stacked on an open train from the train below, as `join` and `verify` do, so the train below's commits no longer read as foreign and the eject goes through. The manifest it writes says the train is stacked, and its next step says catchup gives the train its bump once the train below lands.
- **verify never passes a stacked train:** a stacked train whose members carry no changelog notes, or one in a repository with no bump command, owes no bump, so `verify` passed it though it cannot land before catchup. It now refuses it and names catchup.
- **land names catchup for a stacked train:** `land` on a stacked train that has not caught up said to rebuild the train on main; it now says to run catchup once the train below lands, judging the rest of the train from the train below while that train is inside it.
