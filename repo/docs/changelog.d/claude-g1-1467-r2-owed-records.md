### Fixed

- **Gates assigned but never launched are seen:** `programme.cjs assign`, and `reopen` with a new assignment, now keep the assignment in this computer's gate records with no host. At the controller's turn end, the owed check lists an assignment that still has no launch 30 minutes on, and that no launch or waiting start in the chat names, as "assigned, never launched: start it or interrupt it". Recording its launch, an interrupt or a successor assignment clears it.
- **Waiting starts after a stop:** the turn end right after a hook stop now shows the owner the line naming the session starts their next message starts, and nothing else, instead of staying silent.
- **Keep chained work short:** the waiting-starts line now ends "keep chained background work short until it starts" (or "they start"), wherever it shows, not only inside an owed-check stop.
- **Own lane after its own pull request merges:** a task freed because its own pull request merged is named to continue in its own lane; only a task another task or pull request held is named for the next free lane. The UNBLOCKED next step and the status turn-end line say which.
- **Controller enforcement map:** the findings rule is mapped to the turn-end owed check that enforces it, the one-gate-chat-per-job row says what is built and what is left, and three planned rows whose plans closed unbuilt name their new home.
