### Fixed

- **A stuck shard timing pull request is replaced:** when the Toolkit Shard Timings run finds that its own open pull request conflicts with main, it closes it with a comment and opens a fresh one from current main. Before, it opened nothing until somebody closed the old one by hand.
  - It replaces only what it opened itself and nobody changed since: no other commit, text, label, review, review request, assignee, milestone or auto-merge. It also leaves one on an open merge train, or beside a train whose member table it cannot read in full. Any such one stays open, and the run names it with the reason.
  - It looks again right before each close and before the fresh one opens. When something changed in between, it stops there and says what changed; the branch it published stays without a pull request, and a later run uses the next free name.
  - When GitHub has not worked out yet whether a pull request can merge, the run asks again for up to two minutes, then changes nothing and says so.
  - A run that fails after publishing its branch no longer blocks the next one: that one opens the missing pull request on the next free branch name.

### Changed

- **CI check-up reasons can name one job:** an `ignore` entry for `speed.shards` may name a `job` and `up_to_seconds`, so a recorded reason hides that job alone and only while it stays that quick. Without them it covers the whole workflow file, as before. An entry with a key the check-up does not know, such as a misspelt one, is no longer used: what it hid shows again, the report names the key, and every other check still runs.
- **The clock-ahead tests stay one CI job:** the measured reason is in `.github/ci-checkup.json`. The Windows test legs finish later, so shards would land no pull request sooner.
