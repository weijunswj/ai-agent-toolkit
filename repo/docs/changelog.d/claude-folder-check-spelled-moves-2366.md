### Fixed

- **Fewer harmless commands stopped near a moved folder:** the check that keeps agents out of Toolkit's own folder now lets a line run that moves to a value it sets once with a path behind it (`S=/work; cd "$S/sub"; cat "$J"`), or to each folder of a plain loop, also where another word of it holds a value that nobody knows. Such a word still stops the line where it, or a value of the line, starts in a folder that leads to Toolkit's, or shows that it may lead back.
- **Text saved to a file:** a line that saves shell text to a file is no longer stopped for a `cp`, a `cut` or a `node check.cjs` beside it. It still is where the text comes from a here-document and something in the line may run it.
- **Steps up before a loop:** `cd ../..` in front of a loop that does not move counts once, by the folder it leads to.
- **A move read as a longer name:** `cd "$X"link` was read as a move to the value of `Xlink` where the line sets that name too, so a move into Toolkit's folder could run. It is refused now.
