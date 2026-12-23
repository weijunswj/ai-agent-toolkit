### Fixed

- **A slow Windows runner no longer pushes the version test to its time limit:** the tests of the merge-time bump (`bump-version.cjs --next`) now have a file of their own, `repo/tests/bump-version-next.test.cjs`. Every test is kept, and no time limit is raised.
- **The Claude plugin setup tests no longer fail now and then on a busy computer:** the stand-in Claude replaces its state file in one step, so no other program reads half of it, and the short limit a test sets for the update no longer covers the reinstall behind it. Setup itself is unchanged.
