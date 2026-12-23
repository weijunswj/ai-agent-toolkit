### Fixed

- **A slow Windows runner no longer pushes the version test to its time limit:** the tests of the merge-time bump (`bump-version.cjs --next`) now have a file of their own, `repo/tests/bump-version-next.test.cjs`. Every test is kept, and no time limit is raised.
