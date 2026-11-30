### Fixed

- The Claude Code turn-end owed check now reminds the owner of every step waiting on them that can run (a decision, an OK to close, a test whose needed Toolkit version this computer's app has). The first time, it stops the controller's turn so the controller tells the owner in its own words; after that, every turn end of a chat the owner started shows one `Waiting on you:` line per step until the controller records the decision. A test that needs a newer Toolkit stays quiet until it arrives, and paused Projects tasks no longer leave owner steps unseen.
- The controller rules name each owner step until its decision is recorded, and a merge held for the owner's OK marks its task as waiting on the owner.
