### Added

- **A landing starts each member's agent UAT:** a ready `land` now lists every owner-test member's agent UAT start, with its tasks and the record step, and the members that owe none ("agent UAT: none owed").
- **The controller's turn cannot end quietly before it starts:** this computer's attention cache now holds the landed tasks whose agent UAT has not started, written by `attention` and refresh and patched on every accepted controller write, so recording a merge with its UAT owed stops that same turn end until `STARTED` is recorded. A cache an older Toolkit wrote is one note, never a stop.
