### Fixed

- A Toolkit refresh that `--land-refresh` proved now lands through the merge hold: the copy proof stores a receipt for exactly the commits it proved, and the merge hold reads it instead of rendering again inside its few seconds, so the two never disagree about the same head.
- A copy proof the merge hold cannot finish in time now names `--land-refresh` and then the same merge first, instead of asking for the same merge again; the owner's merge card and typed line stay the fallback after that step.
- The merge hold's GitHub reads start only with time left to finish, and a read stopped by Toolkit's own time limit says so instead of reporting a GitHub timeout.
