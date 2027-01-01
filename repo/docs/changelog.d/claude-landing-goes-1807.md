### Changed

- **A pull request that can merge as it is no longer waits for a train:** of several ready ones, one that holds main's newest commit and needs no version bump lands first, alone, and the rest go next as before. One that another account failed, or that brings another ready one's work, goes with the train as before. `find` names the first of the queue.

### Fixed

- **A merge on a slow computer gets through on its next try:** where the landing check runs out of time, `find`'s answer from the last 10 minutes stands in for the long read of every other open pull request. One small read then asks again for its review, its checks, its head, main and any open train, and a change in one of them stops the merge.
- **A slow computer no longer brings the merge card for a train that asks for nothing:** the merge is refused once with the words to run it again, and the next try goes on from what Git had answered. You are asked where work that needs you was read, where GitHub did not answer, or after two late tries in a row; where the landing check itself was late twice, the refusal names GitHub's own Merge button instead. A read stopped at its own 30 seconds counts as late too. No train lands without your yes before all of it was read.
- **A check that ran out of time says so:** it no longer calls a pull request with a failed review "ready too" when the time ended on that question.
- **Two pull requests at the very same commit are named before a train is built:** `find`, the merge check and `build` say to get a failed review of either answered, then close one or make it a draft.
- **"Passed" is not said while the tests still run:** a required check that is the last job of its workflow shows nothing until every other job is done, and after ten minutes it was taken for one that does not run there. It now counts as running for as long as its own workflow has a run at that commit that waits or runs, in the landed check, the train finder, the programme update and the open pull request list. Which workflow a check belongs to is read from the default branch's workflow files.
- **`join` prints its steps in the right order:** it updates the train's description before the wait for CI.
