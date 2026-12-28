### Fixed

- **Task pages keep other people's edits after a run was cut off:** a row command that is run again now finds every edit the earlier run wrote over, also one made between that run's own edits, or right after somebody else made the very same change. It puts them back, or says that it is not certain.
- **A note taken out stays out:** a note that stood in two sections and was taken out of one no longer comes back there after a cut-off run.
- **The first drawing of a page:** a row added by hand while a page gets its first drawn blocks stays in its section, and the command ends in DONE.
- **Lines beside a block that is new, moved or there twice:** such a line is kept in its place, or the command says that it is not certain, never a plain DONE with the line on the wrong side.
- **A page put back by hand stays as it is:** an older row command that is run again no longer changes a page somebody had put back on purpose, in nearly every such case.
