### Fixed

- **Generated files no longer hold up a join or a catch-up:** `toolkit-merge-train.cjs join` and `catchup` now rebuild the files Toolkit generates when those are the only conflicts, as `build` already does. Before, the joiner was dropped or the catch-up refused over a marker line nobody writes by hand. The manifest records what was rebuilt (a catch-up under `catchups`), the train body lists it, and `verify` replays it. When a rebuild fails, the next step says why. A conflict in any other file is handled as before.
- **The page hashes in `repo/CONTROLLER.md` are rebuilt too:** two members that change different controller pages, or different lines of one, board together. The same page changed in the same place, or other words changed on that line, still conflicts.
- **A large file no longer costs a clean merge a full review:** when GitHub leaves a file's patch out, the check that decides whether a review still stands after a merge of main reads the file itself at each of the merge's commits. It also compares files thousands of lines long, where it gave up before. When it still cannot tell, it names the file and the reason.
- **A new line beside one main removed or replaced gets a short review:** where one side adds lines right beside a line the other side removed, or swapped for a mostly different one, the earlier review no longer stands by itself. Before, a pull request's email could land just above a guard main had swapped in, with no review. A line changed for mostly the same line still needs no review.

### Changed

- **The list for a short review shows where each line sits:** `toolkit-merge-resolution.cjs` gives each run of lines its line number in the merge and the line before and after it, so the reviewer can judge the order. Only the lines to check count towards the limit of 200.

### Older copies must update

- **Copies before this release refuse a train whose catch-up with main rebuilt files, or whose member boarded with rebuilt page hashes:** their `verify` and `land` read that merge as a conflict fixed by hand and do not read the manifest's `catchups`.
