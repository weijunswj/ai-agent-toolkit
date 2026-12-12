### Changed

- **The programme graph follows the queue inside every band:** the bands stay (being worked on at the top), but rows inside each band now sort by the queue's own order, the order `programme.cjs show --queue` prints, never by last updated, so rows no longer reshuffle on every comment or push. Bands with a Queue # sort by it; awaiting sign-off and blocked rows sort in work order (priority, then quick wins, then other work). The page's order line says so.
- **Tasks being worked on get a Queue # too:** `show --queue` now lists every `WORKING · IN PROGRESS` task first, in work order, marked "at work now, skipped by the pick", and the graph's Queue # column numbers them first. The pick still skips them, so the next pick is unchanged; the other tasks' numbers move down by the number at work.

### Fixed

- **A local pass no longer brings archived rows back:** archive parts written before the Queue # column hold each row without that cell, so a local pass that ran before the next cloud sweep put every archived row back on the programme page. It now hides a row an archive part holds in either form.
- **A borrower whose home has every row done says so:** a home task with every DONE WHEN row ticked holds no lane even while its prerequisite still blocks it, but its borrower read "Lane went back to #<home>". It now reads `Home task #<home> has every row done; first pick for a free lane`, and `show --queue` says the same.
- **The row painter clears a Queue # that no longer applies:** a row the draw-on-write painter moves to awaiting sign-off, blocked or finished now shows `-` at once instead of its old place, and a row that changes band goes where the queue order puts it, not to the top of its band.
