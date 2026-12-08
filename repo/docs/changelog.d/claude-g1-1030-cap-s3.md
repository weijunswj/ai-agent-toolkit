### Changed

- **Review Lows become task rows by default:** every Low on a G2 verdict's `Finding:` line now ends `then=row`, `then=fix` or `then=text`. In review round 1 only a Medium or a `then=fix` Low (a real defect in new code) sends the pull request back to its builder; a `then=row` Low lands once it is a row on the task, built with its next slice, and a `then=text` Low (pull request body or wording) lands once the controller has fixed it and ticked its row. Those row and text Lows hold the merge until rowed (text rows ticked) in whichever round the pull request lands, also after a fix round. From round 2 the round cap still rows every finding, and a `then=text` Low's row must be ticked too.
- **One reader decides it everywhere:** the merge train finder, the landing sweep, the board's Rows due cell, FIX_DUE and the turn-end owed check all read the marks the same way, and name each Low still missing its row or its tick.
- **The review hook checks the marks:** a verdict with an unmarked Low, or a Medium with a mark, is refused at the post. A verdict written before the marks still reads, and its unmarked Lows still owe a fix.
- **Rules:** the gate rules, the controller's gates page, the delivery contract's Follow-ups and the Projects controller skill say the same.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** a G2 verdict's `then=row`, `then=fix` or `then=text` mark on a `Finding:` line, which older copies refuse, so their landing reads hold such a pull request as a verdict that cannot land.
