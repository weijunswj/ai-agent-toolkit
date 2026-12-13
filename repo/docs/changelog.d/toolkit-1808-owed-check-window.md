### Added

- **A long controller chat asks once whether to wind down:** when a chat's transcript first passes the turn-end owed check's 256 MB read window, the turn stops once with an ask for the owner: wind this chat down and hand over to a fresh controller chat? The controller records the answer with `toolkit-owed-check-hook.cjs wind-down yes|no`, and the check never asks again in that chat. On no nothing more is asked. On yes the check stops naming new starts (free build slots, free lanes, freed tasks), lists any gate or session the chat starts after the answer, and at the first quiet point (no landing in flight, no session the chat started still working) asks once for the owner to type `controller takeover` in a new chat.

### Fixed

- **The owed check reads a long transcript instead of skipping it:** a transcript over 256 MB was not read at all, so a long controller chat got only "this session's transcript is too large to scan" at every turn end and lost its session-results and waiting-starts checks. It now reads the newest 256 MB, with a note, and judges anything older from the gate-session records on this computer.
- **A review named in plain text counts as that pull request's review:** a review whose brief named its pull request only in plain text ("PR 12") matched no builder, so the ready line said "its review has not started" while that review ran or sat parked. The match now also reads plain-text pull request mentions in the brief's `Assignment:` line, then anywhere in the brief, and reads a `pr<N>` assignment id that has more text after it on its line.
