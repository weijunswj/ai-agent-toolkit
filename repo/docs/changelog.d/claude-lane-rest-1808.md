### Fixed

- **A pull request that only waits for the owner holds no lane:** that now covers one that brings its own version number, one whose review is on an older head and still stands, and a whole merge train.
- **A merge train that can no longer land says why:** one behind main, in conflict with it, or with a member that moved, closed, failed its review or lost its `UAT:` line no longer reads as waiting for the owner, and goes to a free lane at once.
- **A merge train that stopped gives its lane back:** once its checks no longer run and nobody pushed to it for 6 hours, the page offers the train to one free lane.
- **A landing keeps its lane until it merges:** also after a repair or a second review, and when main was merged in around the review. It gives the lane back once it goes 6 hours without a push or a passed review.
- **A read that fails takes no lane away at once:** the row keeps its last answer and ends with `, as last read`. A landing's lane still ends after the same 6 hours.
- **`merge due` means it can merge:** a review or build on the wrong route, or another account's pull request, says so instead.
- **The turn end names a landing at once** where it takes the last free lane, with what is in its way, and never calls a pull request ready for review whose review still stands.
- **More than nine finished pull requests:** the page and the merge train finder name the same nine, by queue number, then by pull request number.
- **A review keeps its pull request's number on the page** through a push, also on a task with more than 20 pull requests.
