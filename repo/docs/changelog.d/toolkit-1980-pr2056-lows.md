### Fixed

- **Memory tidy's line after an update promises only what the recheck offers:** it now ends "to see them and what to do". Before, it always ended with an offer to put the notes back, though a removed note whose name a different note now has gets a compare-by-hand step instead.
- **Memory tidy's line after an update says when it checked only the first 200 removed notes:** past 200 removals on this computer, a note beyond them that needs a look was passed over in silence. The line now says only the first 200 were checked, and to run memory tidy in each repository that used it to check the rest.
