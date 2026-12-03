### Changed

- **A side turn that did no work is no result:** the turn-end owed check now reads a side session's last turn from that session's own transcript (found through its desktop session file's CLI session id, beside the controller's chat or in another project folder) before listing it under "Session results not acted on". A turn with no tool call (an acknowledgement, "Parked", a held session's READY) or a background-task wake that wrote nothing and sent nothing is left out. A transcript that cannot be found or read lists the turn as before, with one note.

### Added

- **Messages after the last step:** a message from a session the controller's chat started that reached the chat after its last tool call stops the turn once per message, under "Session messages that came after your last step".
- **Hook pack side transcripts:** the `fixture.side_transcripts` key writes side sessions' own transcripts for Stop rows.
