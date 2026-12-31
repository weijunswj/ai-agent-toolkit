### Fixed

- **A parked planning chat can start:** a planning chat whose first message says `Job: plan next` is tied to its plan when it binds the assignment id its go-ahead gives, as a parked builder or reviewer is tied by its own first step. Before, `next` was taken for the plan's name, so the chat was refused its bind and its evidence folder for good. A plan named in the first message is still the only one that chat may bind.
- **A typed merge line counts only in a plain message:** a message that holds the start of a comment or a footnote's label, or a merge line set in by four columns or more, approves no merge; the chat is told so once, and the merge is asked as usual.
- **A message is never taken for yours because Toolkit's own file was gone:** when a file Toolkit reads the chat's log with vanishes as it loads, as in an update, the log counts as unread, not as a chat without one.
