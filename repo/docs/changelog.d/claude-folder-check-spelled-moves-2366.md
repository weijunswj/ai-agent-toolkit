### Fixed

- **Fewer harmless commands stopped near a moved folder:** the check that keeps agents out of Toolkit's own folder now lets a line run that moves to a value it sets once with a path behind it (`S=/work; cd "$S/sub"; cat "$J"`), or to each folder of a plain loop, also where another word of it holds a value that nobody knows. Such a word still stops the line where it starts in a folder that leads to Toolkit's, or shows that it may lead back.
