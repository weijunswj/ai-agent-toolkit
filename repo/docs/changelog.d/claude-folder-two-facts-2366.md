### Changed

- **The check on Toolkit's own folder is short and plain now.** It asks two things about a command: does it start in `~/.ai-agent-toolkit`, and does it name that folder. Before, it tried to work out where a command would go, and stopped ordinary work whenever it could not.
  - **Stopped now:** deleting, moving, copying or handing on the folder by its name, also with the name cut off by a wildcard, and steps up (`..`) that lead back to it. Before, only commands that started in the folder or moved to it were stopped.
  - **Runs now:** loops, values, saved texts and moves to a folder that only the command knows, as long as they do not name the folder; ordinary work in Toolkit's copy of its code; and a plain listing of the folder.
  - **Still stopped:** any command that names Toolkit's saved files, and nearly everything that starts elsewhere in the folder.
  - **What was given up:** the check no longer follows a command to where it goes; it reads those two things only. The owner chose this, since following commands stopped far more ordinary work than harm.

### Fixed

- **The same answer when the merge check breaks off:** the hooks then ask the same rule, so a harmless command is no longer stopped only because the check failed.
- **A merge or a push stays held while the merge check is broken,** also when a part of the command cannot be read. Plain GitHub reads and ordinary work go on.
- **The merge check stands on its own feet:** it refuses a push after a move to a folder it cannot tell, and a program that may take its script from a place nobody can read. The folder check is not needed for either.
- **A merge or a closing that names no repository** is refused when a word for a move, such as `cd`, `pushd`, `sl` or `alias`, is anywhere in the command, also in a quoted text, or a `trap` for anything but the shell's own end. The refusal says so, and naming the repository (`--repo owner/name`) ends it. A push after an `alias` that sets a name, or such a trap, is refused, whatever it names. In PowerShell a line that ends in a lone carriage return is read as ended.
- **Each line that a loop is fed is read for itself** where the checks on merges, closings, pushes and session starts follow the loop.
- **A command that hands Toolkit a made-up session start** is refused also while the merge check cannot load.
- **Refusals about Toolkit's folder say which it was,** the folder's name, a step up or the folder the command starts in, and what to write instead.
