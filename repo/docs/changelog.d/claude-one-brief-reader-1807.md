### Fixed

- **An older brief that a chat quotes is never its order:** every line of a brief (`Gate:`, `Route:`, `Assignment:`, `Job:`, `Task:` and the others) is now read by one reader on both apps, at a chat's start, for each call it makes, in the turn-end lists and in the usage report. A line in a block of code or a comment counts nowhere, as before only for `Job:`. The chat is told which lines were passed over, and so is the one who starts a chat whose brief only quotes a gate's lines.
- **A note the app sets in is read whole:** a brief line behind a blank line in such a note was taken for quoted code. A message that is a block of code as a whole stays a quote.
- **A review's own word is recorded:** a return block may now say `PASS` or `FAIL`, and every reader takes the same list of values. A block that is refused tells the controller which field was wrong and what counts there.
- **A check of a chat's brief that breaks off is said:** the call then gets the answer the gate chat check gives when it cannot run. Before, it went on with no word.
- **A bind or push that may still take holds its chat:** two new branches in one message, a push in the background, a push from a clone of one branch and a planning chat marked done let a second job through. Once the call has ended and did not take, the chat is free again.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** a recorded return may hold `PASS` or `FAIL`, which older copies refuse, so the turn-end record waits for `RETURN_RESULTS_READERS_SINCE`.
