### Fixed

- **An answer counts only for the question it was typed to:** an `A` or a bare `yes` to "Put Toolkit's rulesets back?" in another chat is no longer read as Turn off all in `remove toolkit`. Toolkit asks once whether the first answer still goes ahead.
- **`migrate` stops on newer words:** `toolkit governance migrate` checks what the owner said since their Enter before it writes to each repository, quotes it, and goes on only after another Enter. It names the repositories it left alone.
- **A half-finished turn-off is said plainly:** when `remove toolkit` stops part way, the stop, the reply, the plan and the removal all say which repositories have Toolkit's rulesets off, with the open pull request. Words said after the last repository's first change are quoted too, and no merge is run before the owner answers.
- **Keeping governance on ends only a turn-off:** `C` to `remove toolkit` leaves an agreed settings fix as it was, and Toolkit quotes the `C`, never a "no" the owner did not say.
- **Words Toolkit could not save mean ask, not write:** when the owner's newer words cannot be saved, every answer given before them is asked about.
- **"Branch rules" is heard, an app's settings page is not:** in a chat that was shown nothing, "do not touch branch rules" now counts for a governance answer, and "the settings page does not load" ends none.
- **A takeover does not repeat an unchanged table:** where another chat on this computer already showed the same governance table, a controller takeover says it in one line.
