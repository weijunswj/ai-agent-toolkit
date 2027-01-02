### Fixed

- **CI's comparison of the command checks with main sees more of what it is there to see:**
  - It also asks about merges with an approval on record for that pull request, for another one or for none, and about closings that are allowed, each behind every kind of move to another folder. So a check that would let one land in the wrong repository is seen.
  - The commands of main's own accepted differences are asked as well, and one that is taken out of the list is named, as a case taken out is.
  - Two cases count as one only where they are the very same characters. A longer gap makes another case, and the one it replaces is named as taken out.
- **A description answers a check only with what its page shows:** a line in a comment, a block of code, the value of an HTML tag or a link's title over several lines no longer counts, and a merge train's table is no longer read from there.
- **A merge train names each member that did not answer:** for a difference the comparison found, for a fix a hook reads, or for a new hook test row that proves nothing. The train stays green for that; something lost stays red.
- **The guard of the real update reports notes five rarer ways in which a test can write one.**
