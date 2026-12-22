### Fixed

- **A scratch repository's first push no longer takes a builder's one branch:** a builder chat that pushes `main` or `master` of a repository it just made, whose clone records no default branch yet, no longer has that push counted as its build branch. Before, the gate chat check tied the chat to that `main`, and every later push of its real pull request branch was refused until the controller marked the chat lost. A second pull request branch is still refused, and so is any other branch of the scratch repository.
