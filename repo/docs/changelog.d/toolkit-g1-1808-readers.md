### Fixed

- **A dropped row or a plan link never blocks a close by its own characters:** a task page's rows table is now drawn with the tildes of a dropped row's text and a pipe in the plan link escaped, so the closing check reads every row as drawn. A row struck through only up to an escaped tilde, which GitHub shows as open, no longer counts as dropped.
- **A FIX part written in another way is said, not missed:** under a heading such as `### FIX (owner, 3 Dec)`, or with its items only in a code block, a task's FIX part now reads as "could not be read", so whoever closes the task is asked to check it on the page.
- **Live lanes are only ever saved as 1 to 9:** the settings code refuses any other number. When a change of another setting replaces an older saved value such as `uncapped`, it says so and records it, as the controller takeover does.
- **A wait for a build slot is read part by part:** "build slots are full, its G1 starts when one frees" no longer shows a task as Blocked, and "lanes are busy - another task must land first" no longer hides the real wait after the dash. A bracket is read the same way, unless it only counts or lists what fills the slots.
