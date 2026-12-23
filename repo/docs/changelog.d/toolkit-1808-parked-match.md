### Fixed

- **Parked chats and their builds:** with several builds of one task at work, the turn end matches each parked review to its own build (the pull request, the builder its brief names, the earlier round, the slice in its id), and says "no reviewer matched" and names no chat when it cannot tell. A review whose brief names the build goes first, and a merge train's review is never taken for a build's.
- **Each build's own review:** every build of a task is asked for its own parked review, also while it has no pull request yet and another build's review runs. A review already parked is not asked for again under a new id.
- **Finished means its own work is over:** a parked chat is listed for archiving only once its own pull request, assignment, task or build is over, never because another build of the task returned, a pull request it only links merged, or something could not be read.
- **Open pull requests only:** the ready line no longer names a merged or closed pull request.
- **Waiting starts:** a build waiting for your next message comes back when its task or pull request opens again, and is no longer dropped by another build started again under its own id or by a fix round that names its pull request only on its Job line.

### Changed

- **Parked builds follow the queue:** the turn end asks for parked builds and plans in queue order until as many wait as the computer has live lanes, instead of one, and passes over a task whose own pull request still waits to land. Handing work to a parked build checks the queue order again, as for any start, and the text says how to answer that check so the lane is not left empty.
- **Review briefs name their builder:** a parked review's Task line says `built by <the builder's assignment id>`.
