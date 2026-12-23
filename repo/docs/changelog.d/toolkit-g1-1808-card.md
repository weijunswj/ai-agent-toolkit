### Changed

- **Merge cards wait for the owner (Claude Code, a controller's chat):** the merge card goes up only in a turn the owner's own message opened, or within five minutes of one. In any other turn the merge goes on the Needs you list with its summary and work goes on; the owner's next turn names it first, at its newest green head. A merge line the owner types counts as before, and no approval is easier to give or reused for another commit.
- **Winding down leaves waiting session starts out:** after the owner chooses to wind a chat down, no line names the session starts that waited for their next message; a later no brings them back.
- **Drop one waiting start:** `toolkit-claude-waiting-launches.cjs drop <ref> --because "<reason>"` takes off a waiting session start that is no longer wanted, and `list` prints each one's ref.

### Fixed

- **A busy computer no longer hides waiting starts:** when the prompt check runs out of time it says so and how to see the list.
- **Long turns:** the gates the last turn end named are still named after a turn longer than 256 KB.
- **Needs you items:** going past a full lane cap, a round cap that is reached and a standing OK without quotes are the owner's own steps; "from now on" between two quoted words no longer makes a plain start request one.
