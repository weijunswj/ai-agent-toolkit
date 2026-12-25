### Fixed

- **A stuck shard timing pull request is replaced:** when the Toolkit Shard Timings run finds that its own open pull request conflicts with main, it closes it with a comment and opens a fresh one from current main. Before, it opened nothing until somebody closed the old one by hand.
  - It replaces only what it opened itself and nobody changed since, and that is on no open merge train. Any other stays open, and the run names it with the reason.
  - When GitHub has not worked out yet whether a pull request can merge, the run asks again for up to two minutes, then changes nothing and says so.
  - A run that fails after publishing its branch no longer blocks the next one: that one opens the missing pull request on the next free branch name.

### Changed

- **CI check-up reasons can name one job:** an `ignore` entry for `speed.shards` may name a `job` and `up_to_seconds`, so a recorded reason hides that job alone and only while it stays that quick. Without them it covers the whole workflow file, as before.
- **The clock-ahead tests stay one CI job:** the measured reason is in `.github/ci-checkup.json`. The Windows test legs finish later, so shards would land no pull request sooner.
