### Changed

- **A reply that only answers the controller is no result:** a side turn that a message from the controller's chat started, and that wrote nothing (no push, store save, pull request or issue write, programme write or file edit), is no longer listed as a result. Messages a session sends to the controller are listed as before, and so is a working turn whose result came after the controller's last message (a message sent while that turn ran, waiting behind it, does not cover it).
- **Hook pack:** a `"{minutes_ago:N}"` field in a row's `transcript` entries is dated, as in `side_transcripts`.
