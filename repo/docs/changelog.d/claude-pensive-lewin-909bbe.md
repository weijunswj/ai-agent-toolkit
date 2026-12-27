### Fixed

- **Old worktrees can go again:** `toolkit cleanup` kept a worktree for good once Git had emptied its record of moves, which Git does by itself after some weeks. An empty record names nothing now; a missing or damaged one still keeps the folder.
- **An edit that `git status` shows always keeps the folder,** also when a Git filter takes it out of what Git compares, as with the results in a notebook.
- **A stopped clean-up ends on a plain retry in two more cases:** when two ran at once, and when it stopped right after the empty folder of a submodule. Otherwise the line names the command that ends it.
- **More work that exists nowhere else stays:** a file, a list of files or a tag text that only a name in the worktree keeps, and the Git record of a half-removed folder that somebody moved by hand.
- **Each kept worktree's line says how to end it,** and so does the line of a branch whose worktree's folder is gone.
- **The merge train and the controller's finish step drop only their own worktree's Git record,** never those of others, which can be the only ones that name a commit.
