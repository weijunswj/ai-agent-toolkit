### Changed

- **Merge cards wait for the owner (Claude Code, a controller's chat):** the merge card goes up only in a turn the owner's own message opened, or within five minutes of a message or a card tap of theirs. In any other turn the merge goes on the Needs you list with its summary and work goes on; the owner's next turn names it first, at its newest green head. A merge line the owner types counts as before, and no approval is easier to give or reused for another commit.
- **Winding down leaves waiting session starts out:** after the owner chooses to wind a chat down, no line names the session starts that waited for their next message; a later no brings them back. The answer to the yes names them once.
- **Drop one waiting start:** `toolkit-claude-waiting-launches.cjs drop <ref> --because "<reason>"` takes off a waiting session start that is no longer wanted, and `list` prints each one's ref.

### Fixed

- **A busy computer no longer hides waiting starts:** when the prompt check runs out of time it says so and how to see the list. A merge card whose check for the owner runs out of time goes up and says why.
- **Long turns:** the gates the last turn end named are still named after a turn longer than 256 KB.
- **Needs you items:** a build past a full lane cap or a review round past a reached round cap is the owner's own step where the item says both that the cap is full and that the start goes past it, and so is a yes to stop asking. A start that only mentions a cap or a promise is sent back, with a note that shows how to ask past a full cap.
- **Changes made at the same moment:** a waiting-start drop, a wind-down answer or a recorded wait is no longer lost to another one saved at the same time; one that cannot be saved says so.
