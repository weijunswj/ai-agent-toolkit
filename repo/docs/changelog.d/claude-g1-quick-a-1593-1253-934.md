### Fixed

- When Python runs out of its 30 s limit reading the Codex config, `toolkit env`, the global rules check and `remove toolkit` now say Python ran out of time and to try again, instead of saying Python 3.11 is missing.
- The strict skill YAML check now refuses a key that YAML 1.1 reads as a date (`2026-13-01:`) or as a binary or hex number with no digits (`0b_:`), which PyYAML refuses, and its UTF-8 check works on every Node release instead of needing Node 18.14 or later.
- A `toolkit env` edit tab from Toolkit 3.29.1 or 3.30.0 no longer keeps its "Each save is applied within a few seconds" line as your comment, and a line of `#` left among status lines (a key typed inside the status block, or an older tab pasted in) is no longer kept as your comment either.

### Changed

- The `toolkit env` doc says a deleted status block comes back the next time a save has a status to show, and when your own line of `#` is kept.
- The Programme Sweep doc says the run's own warning, notice or failure explains a skipped footer step, and the merge rule's heading names a tap on the merge card.
