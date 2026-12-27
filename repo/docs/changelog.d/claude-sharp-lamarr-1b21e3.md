### Changed

- **Open rows are checked every day:** a row that waits on a person, a reply or a live step comes back every day until it is settled, not every seven days. A row that waits for a date is confirmed with that date (`row-write --confirm <rows> --waits date --due 2027-01-15 --reason <why>`) and comes back then, at most a year away. A row that waits for a build is still asked once, and again when it is reworded.
- **One wait is named once:** where the list of open rows names a task's wait, `WAIT_AGED` no longer names the same wait a second time in that pass. A task with a blocker, a wait the rows do not name, or a pass that could not read everything is still named as before.

### Fixed

- **What a landing notice asks you is named again:** since 3.351.4, "no longer", "instead" and "you won't see any change" in a landing notice behind the **Needs you:** list hid what stood beside them: an order whose verb ends in s ("Dismiss the old alert instead."), a day ("The old link no longer works after Friday.") and a wait ("Until the app is restarted, you won't see any change."). A line about another pull request (one still open, whose last tap is yours) was read as part of what landed. All of these are now named to the controller. The notes of 3.351.4 gave one gap, a bill nobody pays any more, and these were gaps too.
- **A landing notice under its own heading passes:** a notice whose first line only says what landed (its pull request and commit) is no longer sent back. A heading that asks for something is still named.
- **"Dismiss", "Bypass" and "Focus" are read as orders** wherever a controller's reply is checked, not as names, and so is a line that says something is yours.
- **A very long word no longer holds up the end of a turn:** a word of 60,000 letters took 19 seconds to read, and now takes well under one.
- **A damaged progress note no longer stops the refresh of findings:** a note that a power cut left empty or cut in half is kept beside itself under another name, one interrupted pass is reported and the refresh goes on. A note this computer cannot open is still refused, with nothing changed.
