### Added

- **Every finding joins the net:** each finding code that asks the controller to act and was outside the stale-work net now joins it as a catch-all code, called out once it has gone unanswered for 24 hours. A contract test fails when a code is neither in the net nor kept out with a written reason, so a new check joins the net in the same pull request.

### Changed

- **Owed check stops every turn for a day-old finding:** while a finding or gate close has gone unanswered for 24 hours or more (since it was raised, or since its acknowledgement fell due), or a ready pull request or agent UAT start whose finding has, the turn-end owed check stops every turn end, a new controller chat's first one included, until it is fixed, acknowledged or disposed. Newer entries still stop once, then daily.
- **Findings grouped by code:** the findings due show one line per code, so every code is named however long the list; two or more of one code are one line with the count, the three oldest and the oldest age.
- **Attention callout heading:** `programme.cjs attention` heads its called-out findings "Unanswered past their callout time", since catch-all codes are called out after 24 hours, not 4.
- **Full cache note:** when the attention cache holds its maximum of open findings, the owed check says a newer one may be missing and names the command that lists them all.
- **Acknowledgements last a day:** `programme.cjs ack` takes a due time at most 24 hours ahead for every finding, so a step still waiting takes a fresh ack each day; an acknowledgement stored with a later due counts as answered for 24 hours from when it was made. A second ack before the due time replaces the next step and keeps the due time, or brings it forward, never later.
- **Owner steps from acknowledgements:** `ack --owner` marks the next step as the owner's, used only when the owner can do it now; the turn-end owed check lists it once for that turn's Needs-you list, and asks the controller first to check whether evidence it can read settles an owner test.
