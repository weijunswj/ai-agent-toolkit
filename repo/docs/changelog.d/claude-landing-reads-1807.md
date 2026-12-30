### Fixed

- **A merge train that lands only part of a reviewed pull request asks you:** in a repository with an always-ask list, a train whose own edits left out or took back some of a member's files could land with nobody told. A train that took a member off and put it back whole no longer asks needlessly.
- **An old review no longer clears a newer failed one:** when a teammate fails a commit, a later pass of an older commit does not answer it, whatever clean merges of the default branch came after. A pass of the commit that lands, of the failed commit or of a newer one still does.
- **A teammate's failed review is news without a list too:** `find` leaves out a pull request that a teammate failed and says who failed it. One that holds its work waits too until that review is answered. With an always-ask list it still asks you.
- **A pull request built on another open one asks in more cases:** also where the lower one was rebased since, and where a train's member was built on it. If its newest commit is not on this computer, the ask says so and names the command that fetches it.
- **More near misses of an "Always ask:" line ask you:** an entry's words split over two lines, "Always please ask: prices", "This touches an always-ask entry: prices", and an entry right above a line that says only "always ask".
- **One yes, one landing turn:** a merge train rebuilt twice no longer gets a second landing turn for the same yes.
