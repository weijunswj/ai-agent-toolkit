### Fixed

- **`toolkit cleanup` keeps a worktree with work that exists nowhere else, and says why:** a commit somebody made there and went back from, a ref only that folder has, an unfinished rebase, merge or bisect, a repository made in a folder Git tracks, an edit whose size and times look unchanged, and anything that comes or changes after the look. It takes away only the files it found.
- **The test timing refresh keeps two more kinds of work in its temporary folder:** a commit only a ref of that folder names, and an edit of the same size with its old times put back. A folder another program holds for a moment no longer stops its clean-up half way.
- **Setup and the session-start update try the saved sign-in in every language:** when Git could not sign in, only English words were understood.
