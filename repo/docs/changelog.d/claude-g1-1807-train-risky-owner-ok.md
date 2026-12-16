### Fixed

- **A merge train with a RISKY member waits for the owner:** with task auto-merge on, the merge hold let such a train merge with no card. It now asks for the owner's approval of the train at its head when a member is RISKY, and when the members or their tiers cannot be read. It finds the members from the train's own commits and their tiers from their changed files and review verdicts, so editing the train's body hides nothing. A train with no RISKY member still merges with no ask.
- **`land` names the exact next step for a missing owner OK:** the merge card (or the typed line), the manifest entry to fill in and the command to run again.
- **Notes that say a train waits for the owner are right:** the turn-end and session notes judge a train by its members' tiers, so an all-NORMAL train no longer reads as waiting because of its version bump, and a train's own tier line hides no RISKY member.
