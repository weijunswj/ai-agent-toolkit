### Changed

- **A message waiting behind a turn counts as acted on:** the turn-end owed check no longer lists a side session's turn under "Session results not acted on" when the controller sent that session a message after the turn began. A message sent while the session was mid-turn waits behind that turn, and the session reads it next. Archives and programme records still count only after the turn ended.
- **A reply that only answers the controller is no result:** a side turn that a message from the controller's chat started, and that wrote nothing (no push, store save, pull request or issue write, programme write or file edit), is no longer listed as a result. Messages a session sends to the controller are listed as before.
- **Hook pack:** a `"{minutes_ago:N}"` field in a row's `transcript` entries is dated, as in `side_transcripts`.
