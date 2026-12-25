### Fixed

- **Plain reads of Toolkit's managed checkout run:** a command made only of listed reading programs (`ls`, `cat`, `head`, `grep`, `sed -n 1,9p`, `git log`, `Get-Content` and the like) may use a wildcard in a file name, a search filter and values it sets itself. Every file has to be inside the checkout and be no link, key, token or `.env`. A write, or any program not on the list, is refused as before.
- **A move to a folder the same line spells out is followed:** `S=/work; cd "$S/sub" && ls *.md` runs from a folder outside Toolkit's own. A folder the line does not spell out, or one that leads to Toolkit's folder, is refused as before.
- **A search for a word in a hook script runs:** `grep -n "require(" <hook script>` was taken for feeding the hook. It runs when every command in the line only prints or searches; text handed to node, a shell or a file is refused as before.
