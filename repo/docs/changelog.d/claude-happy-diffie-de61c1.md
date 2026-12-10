### Fixed

- **Task page comments:** the DONE WHEN rows reader and the known-limits reader now read HTML comments the same way, through one shared scanner checked against GitHub's own render. A checkbox shown after an inline comment's end (a comment opened after a row's text, a paragraph or a byte order mark) now counts as an unticked row, and the rows a comment opened again after `-->` hides are no longer counted. After such a comment, a fenced block stays hidden as a whole, and the rows and limits the page shows once the hiding ends still count.
- **Known-limits reasons:** an entry holding `<!--` or `-->`, in code or as an arrow, now names the mark it holds instead of saying it holds an HTML comment.
- **Hostile input tests:** the shared hostile cases now include free-text line breaks and invisible marks, so readers that ask for them run them, and a selection with no case fails instead of passing empty.
