### Fixed

- **A pull request that only waits for the owner holds no lane:** that now covers one that brings its own version number, one whose review is on an older head and still stands, and a whole merge train.
- **A merge train that stopped gives its lane back:** once its checks no longer run and nobody pushed to it for 6 hours, the page offers the train to one free lane.
- **A landing keeps its lane to the end:** also after a second review, and when main was merged in while the review ran.
- **A read that fails changes nothing:** the row keeps its last answer and ends with `, as last read`.
- **`merge due` means it can merge:** a review or build on the wrong route, or another account's pull request, says so instead.
- **The turn end names a landing at once** where it takes the last free lane, with what is in its way, and never calls a pull request ready for review whose review still stands.
- **More than nine finished pull requests:** the page and the merge train finder name the same nine, by queue number, then by pull request number.
- **A review keeps its pull request's number on the page** through a push, also on a task with more than 20 pull requests.
