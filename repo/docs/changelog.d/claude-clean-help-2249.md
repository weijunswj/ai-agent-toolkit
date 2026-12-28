### Fixed

- **A clean-up that is killed at its last steps always ends on a retry:** a kill between taking a worktree's pointer file and noting that no longer leaves an empty folder that every later run keeps.
- **A folder tied to Git again by hand and then moved keeps its Git record:** the clean-up sees that Git worked in the record after the files went, also when Git refused to put a file back. A lock put on and taken off or `git gc` looks the same, so then the record stays and the line names the command that ends it.
- **A test of the evidence store no longer fails by chance:** it picks a text whose object folder is not there yet.
