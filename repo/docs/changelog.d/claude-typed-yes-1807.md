### Fixed

- **A parked planning chat can start:** a planning chat whose first message says `Job: plan next` is tied to its plan when it binds the assignment id its go-ahead gives, as a parked builder or reviewer is tied by its own first step. Before, `next` was taken for the plan's name, so the chat was refused its bind and its evidence folder for good. A plan named in the first message is still the only one that chat may bind.
- **Code behind a comment or in a footnote approves no merge:** a merge line that GitHub draws as code there no longer counts as your typed yes, so the merge is asked as usual. Your own line behind either one counts.
- **A message is never taken for yours because Toolkit's own file was gone:** when a file Toolkit reads the chat's log with vanishes as it loads, as in an update, the log counts as unread, not as a chat without one.
