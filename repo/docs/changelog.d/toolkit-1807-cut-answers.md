### Fixed

- **A merge answer that was cut off never counts as a yes:** a message longer than the 8,000 characters Toolkit reads approves no merge, for `merge 618` and `1. merge 618` alike, in Claude Code and Codex. Before, a last line such as "do not do it yet" with enough blanks behind it was lost and the merge was approved. The chat is told why, and the merge card asks.
- **A merge line in a code block never counts, however many list marks stand before the block:** past 200 of them the block was not seen.
- **A merge line whose sender could not be read does not count:** where the app's own record of the message is cut in half or cannot be read, Claude Code no longer takes it for an older app that keeps no such record. The merge card asks.
- **What a pasted plan does is said as it is:** one with any other step in it approves nothing, and one that reads exactly like an answer to the newest **Needs you:** list does count.
