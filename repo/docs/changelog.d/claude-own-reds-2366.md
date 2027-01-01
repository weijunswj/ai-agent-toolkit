### Fixed

- **The comparison with main finds the test files it asks with by itself:** a change to a test helper that the table of questions does not name no longer ends with "cannot find module". The command reads what each table loads, under `repo/tests` only; a script, a skill or a hook is always main's own. Where a load cannot be read from the text, or main's own checks use a changed test file, the message names the file and says what to do.
- **A command whose tab became a blank is another command to that comparison:** only the length of a gap, outside quotes, is taken as the same. So a case that was lost that way is named.
- **A computer that updates its own Toolkit no longer fails the test file that runs meanwhile:** the test guard passes over an update report only where the report, this computer's Toolkit folder and that folder's record of moves say the same. A report that a test wrote is red as before, and any other says to run the file again.
