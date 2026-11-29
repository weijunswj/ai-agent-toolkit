### Fixed

- The branch protection test "the check writes nothing in the repository" no longer fails at random on Linux. Its scratch repository now turns off git's automatic background maintenance, which a commit started and which created and deleted `.git/objects/maintenance.lock` while the test read the repository. A new test proves a commit there starts no maintenance; the snapshot still reads every file.
