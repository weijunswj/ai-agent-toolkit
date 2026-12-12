### Added

- **The programme graph shows each task's queue number:** a new last column, `Queue #`, gives each task's place in the pick order, the same order and numbers `programme.cjs show --queue` prints, so you can see why a task is next: a home whose lent lane comes back, then its borrower, then the lane-held, paused and queued tasks. A task at work, blocked or finished shows `-`. The draw-on-write painter keeps the column as drawn and the next pass redraws it. Pages drawn by an older Toolkit copy in the five-column layout are left to the pass, and archive comments are edited once to the new layout.

### Fixed

- **A borrower says when its home was put on hold or set back to planned:** a task that borrowed a lane whose home is now on hold or set back to planned reads `Home task #<home> put on hold` or `set back to planned`, then `first pick for a free lane`, instead of `Lane went back to #<home>`, since the home holds no lane in either state. `show --queue` says the same.
- **The draw-on-write painter skips only rows other tasks can change:** after a controller write, the painter now draws a task's programme graph row unless another task's document could change its text, so a borrower whose gate is at work shows `WORKING · IN PROGRESS` at once instead of its old row until the next pass. A home blocked on a pull request its page lists but does not track (another task may track it) is now left to the pass, marked, instead of being drawn `WORKING · LANE HELD` `Own PR: ...` while it is really `BLOCKED` with its lane lent.
