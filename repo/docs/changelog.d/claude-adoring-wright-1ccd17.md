Title: Work that asks you and work that asks nobody land apart

### Added

- **Work you did not list never waits for your card:** in a repository with an always-ask list, pull requests that ask you and pull requests that ask nobody go in merge trains of their own. The train finder gives a plan for each kind and says why they are apart, and a train of both kinds is refused with the next step. A train that asks you may start behind one that asks nobody, never the other way round.
- **A landing turn after your yes:** when you say yes to a train that asks you and something else has landed meanwhile, that yes gives the train one turn of at most 60 minutes. Other merges wait, the train catches up, its checks run again and you are asked once more. The turn ends when the train lands, when a required check of it fails or when the time is up. Your yes itself never counts for a new commit.
- **Dependabot updates follow the list too:** an update that GitHub would merge by itself is held for you when it changes a file on the list, and also when the list or the update's files cannot be read.

### Changed

- **The work queue says which kind a waiting pull request is:** where both kinds are ready, each line says whether it asks you or nobody, so nobody boards the two together.

### Older copies must update

- **Governed repositories raise min_toolkit to this release before they get a list:** the readers gate `ASK_LIST_READERS_SINCE` moves to it. An older copy reads the list but puts both kinds on one train, so the list is proposed only once a repository's `min_toolkit` is at or above this release. With no list, nothing changes.

### Fixed

- **Every file a merge train changes by itself counts:** when a train's own commits changed several files and put some of them back, or a catch-up merge dropped a file the default branch just got, the merge check now names each one that is not really back as it was, and asks you.
