### Added

- **Every finding joins the net:** each finding code that asks the controller to act and was outside the stale-work net now joins it as a catch-all code, called out once it has gone unanswered for 24 hours. A contract test fails when a code is neither in the net nor kept out with a written reason, so a new check joins the net in the same pull request.

### Changed

- **Owed check stops every turn for a day-old finding:** while a finding or gate close has gone unanswered for 24 hours or more (since it was raised, or since its acknowledgement fell due), or a ready pull request or agent UAT start whose finding has, the turn-end owed check stops every turn end, a new controller chat's first one included, until it is fixed, acknowledged or disposed. Newer entries still stop once, then daily.
- **Findings grouped by code:** the findings due show one line per code, so every code is named however long the list; two or more of one code are one line with the count, the three oldest and the oldest age.
- **Attention callout heading:** `programme.cjs attention` heads its called-out findings "Unanswered past their callout time", since catch-all codes are called out after 24 hours, not 4.
- **Full cache note:** when the attention cache holds its maximum of open findings, the owed check says a newer one may be missing and names the command that lists them all.
