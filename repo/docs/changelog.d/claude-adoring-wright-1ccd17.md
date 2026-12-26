Title: Work that asks you and work that asks nobody land apart

### Added

- **Work you did not list never waits for your card:** in a repository with an always-ask list, pull requests that ask you and pull requests that ask nobody go in merge trains of their own. The train finder gives a plan for each kind and says why they are apart, and a train of both kinds is refused with the next step. A train that asks you may start behind one that asks nobody, never the other way round.
- **A landing turn after your yes:** when you say yes to a train that asks you and something else has landed meanwhile, that yes gives the train one turn of at most 60 minutes. Other merges wait, the train catches up, its checks run again and you are asked once more. The turn ends when the train lands, when a required check of it fails or when the time is up. Your yes itself never counts for a new commit. Each yes gives one turn, also when a pull request is taken off the train or the train is rebuilt.
- **Dependabot updates follow the list too:** an update that GitHub would merge by itself is held for you when it changes a file on the list, and also when the list or the update's files cannot be read. A list is offered only where that version of the Dependabot workflow is on the default branch, or Dependabot auto-merge is off, and the offer names each open pull request that GitHub already merges by itself, since no list holds those.

### Changed

- **The work queue says which kind a waiting pull request is:** where both kinds are ready, each line says whether it asks you or nobody, so nobody boards the two together.

### Older copies must update

- **Governed repositories raise min_toolkit to this release before they get a list:** the readers gate `ASK_LIST_READERS_SINCE` moves to it. An older copy reads the list but puts both kinds on one train, so this release and later ones propose a list only once a repository's `min_toolkit` is at or above this release. Toolkit 3.353.0 and 3.354.0 themselves already propose one where `min_toolkit` is at or above 3.353.0: keep it lower until every copy has this release. With no list, nothing changes.

### Fixed

- **Every file a merge train changes by itself counts:** when a train's own commits changed several files and put some of them back, or a catch-up merge dropped a file the default branch just got, the merge check now names each one that is not really back as it was, and asks you. Work of the train's own that was put back once and then made again counts too, and so does half of a pull request that was taken off.
