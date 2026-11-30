### Fixed

- A blocker that waits for an owner record on the parent (`owner #<n> after <day>:`) is met by the sweep again when the record is older than the computer's copy of the parent comments. The copy now keeps who wrote each comment, so the writers-only record readers keep it; a copy saved by an older build is read in full again once.
