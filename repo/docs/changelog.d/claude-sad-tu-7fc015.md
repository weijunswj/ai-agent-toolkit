### Fixed

- **A merge you type with its list number counts:** answer a numbered **Needs you:** list in one message, such as `1. merge 618` and `2. A`, and the merge is approved where item 1 is that merge. The message must be nothing but short answers by number (done, yes, no, ok, skip, a letter or a merge line), so a plan you paste approves nothing. Otherwise the chat is told why, and the merge card asks.
- **A teammate's failed review asks you:** in a repository with an always-ask list, a review that anybody who can write there failed now asks you before the merge, even if your own review passed first. A later pass answers it. A failed review also holds a pull request that only raises `min_toolkit`.
- **Near misses of an "Always ask:" line ask you too:** "Always ask - prices", or an entry under an "Always ask" heading, now asks for that entry.
- **A pull request built on another open one:** what was said on the lower one (an "Always ask:" line or a failed review) now asks you when the upper one lands.
- **The offer of an always-ask list says what it does not hold:** where the repository's Dependabot auto-merge file is not Toolkit's own, the offer and its pull request say that the file may merge updates by itself and that the list does not hold those.
