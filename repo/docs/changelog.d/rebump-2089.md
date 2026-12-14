### Fixed

- **Push checks read an escaped `>` or `<` before `&` as text:** `echo \>&git push origin feature` ran the push in bash while the credential, force-push and evidence-store checks read it as words of `echo`, so a committed credential went out unchecked. Both shell readers, and the gh command reader the merge hold and issue-closure checks use, now treat only an unescaped `<` or `>` as the start of a redirection like `2>&1`.
- **Push checks read a backtick redirection target as one word:** `` git push origin feature > `echo push.log` `` read the words inside the backticks as branches, so the credential check could not resolve them and checked nothing. The push checks now read a line with a backtick two bash ways: with each backtick span kept whole, as bash runs it, and with the backtick escaping the next character, so a push after `;` or a line break with more of an unquoted span after it, or after an ANSI-C `$'...'` quote that holds a backtick, is still read. Where PowerShell may run the line (Claude Code's PowerShell tool, Codex), it is read the PowerShell way too.

### Added

- **Saved keys before "no access":** the global rules' Tool Preference section tells every agent to check the saved keys (`toolkit env status`, names only) and use a fitting one through `toolkit env run` before saying a key or token is missing, and to name `toolkit env edit` when none fits. The controller rules point capability checks at it.
- **Split big tasks to fill idle lanes:** the controller rules say that when free lanes outnumber tasks ready to start, the controller splits the biggest remaining tasks along file lines into new tasks with `programme.cjs file`, moving the split rows and recording one decision on the source task; the open-PR cap and one gate per task still hold.
