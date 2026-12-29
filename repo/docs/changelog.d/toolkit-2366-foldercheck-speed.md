### Fixed

- **Folder check, long loops:** a long command inside two loops is read once for its names, not once for each way through the loops. The answers stay the same.
- **Folder check, open brackets:** a line that names a list item again and again with no closing bracket no longer takes seconds. The answers stay the same.
- **Folder check, long names and paths:** a path of thousands of names, and a list item or a cut value with no closing sign, are read in step with their length. The answers stay the same.
