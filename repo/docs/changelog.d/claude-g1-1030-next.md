### Added

- **Merge train load:** `node repo/scripts/toolkit-merge-train.cjs load [--json]` prints the open-PR cap's load in one line, `Open task work: <n> of 8 (...); new builds wait (...)` or `...; new builds may start`, then each ready pull request with its `find --pr <n>` step. It only reads, and it reads exactly what `programme.cjs assign` refuses a new G1 build from, so the two never disagree. Where Toolkit's GitHub governance is off it says there is no cap; a read that fails exits 2 and names why.
- **Find shows the load:** `toolkit-merge-train.cjs find` prints the same load line under its result; a load it cannot read is named, and find goes on.
- **Controller check landing row:** `toolkit-controller-check.cjs --checkout <dir>` runs the merge train's `load` in a chat where governance is on and needs attention while new builds wait (a ready pull request waits to land, or the open task work is at the cap), naming every ready pull request and its find step, so ready pull requests land before a new slice starts. A Claude Projects run skips it.

### Fixed

- **Open-PR cap counts every running build:** a follow-up G1 on a task the catalogue calls COMPLETED reopens its lifecycle and now counts toward the cap; only a G1 gate left live on a task whose lifecycle is DONE or RETIRED is left out.
