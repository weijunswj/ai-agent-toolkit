### Fixed

- **A chat that was brought back from the archive is told again:** the turn-end check, the session waiter and the check for parked chats now ask one list, and the app's own file decides. Before, one archive call left a chat out for good.
- **A return with a line more is read:** a `toolkit-return` block may hold lines of its own besides the five. A block that also lacks one of the five, or names one twice, is refused as before.
- **Messages in every form the app writes them are read:** also one given in the middle of a turn, and one sent through a pipe address.
- **"A commit that is not pushed" is said where Git shows it:** Toolkit looks in the builder's own folder, and in another working folder of the same repository that it made a commit in, for one that no branch on GitHub holds. Where the builder's own folder cannot tell, the line says why: it is gone, it is on another branch, or time ran out. A commit made on a branch the builder has left, or in another clone, is not seen. A trial merge elsewhere, a failed commit or the word in a search no longer counts.
- **A hand-over in plain lines is read for what it says:** "Here is my return:" above it and "(as expected)" behind it are fine. A draft, a condition or another chat's return is no hand-over.
- **A message of another chat that the builder has not read holds its hand-over back for a while,** and is no longer called your message.
- **A commit that has its review's verdict is not called ready for review again:** the line names the verdict to read, until it is on record. A verdict counts only for the commit it names. Once you wrote to the builder after that verdict, the same commit handed over again is ready again.
- **A look that ran out of time says so:** both when Toolkit reads a long log back, and in the hook pack's rows for a lost folder, which now take that answer on a busy computer.
