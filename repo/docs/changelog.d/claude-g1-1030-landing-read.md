### Fixed

- **Merges on a busy computer:** the check that a pull request may land alone now reads GitHub in two to four calls instead of about 28 with nine pull requests open, so it finishes inside the merge hook's time. The merge train finder uses the same read.
- **Retry goes on from where it stopped:** a retry keeps the answers about exact commits a late check already read, and asks again for everything that can change (pull requests, comments, checks and main).
- **Late reads say so:** a merge refused because the reads ran out of time now says that and to retry, and no longer blames GitHub or sends you to check your sign-in. An unread answer still refuses the merge.
