### Fixed

- **Only what a description's page shows counts.** The train finder takes a pull request's closing and task lines and its `Pack changes` lines only where GitHub draws them as lines of the page. So do the pack check, the check of a risky change's route stamp, the list of members of a train that a rebuild replaces, and the reader of `Rows` lines.
- **A line that does not count is named.** `find` says which line of which description it leaves, and how to write it so that it counts. The route check says it of a stamp.
- **The page reader knows more of what GitHub draws.** It tells a line of the page from a link's or picture's words, struck-out text, a formula, code over several lines, the title of a link definition, words behind a quote, and what a raw tag holds that is left open. Where it cannot tell, nothing counts from there on.
- **The comparison of a pull request's shell checks with `main`'s asks more.** It now asks the commit and push check, and whether an approval given for another repository counts.
