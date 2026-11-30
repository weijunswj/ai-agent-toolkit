### Fixed

- The session-start catch-up of the local default branch now moves a checkout whose only changes are untracked files the move does not touch, such as Toolkit's own `.tmp/` scratch folder, and leaves those files as they are. A tracked change still keeps the checkout where it is, and so does an untracked file in the move's way (compared ignoring case) unless it is an identical copy of a file the move adds.
- A partial clone (or any remote marked promisor) is no longer moved, with one line saying why, so a session start never downloads files. The move also runs with submodule recursion off.
- An ignored file at a path the incoming commit starts tracking now keeps the checkout where it is, instead of being replaced without a word, and the move runs with `--no-overwrite-ignore` so git refuses to replace one either way.
- The catch-up's tests cover the cases that had none: a change inside a submodule, a failing `git status`, the read-back after the move, a move that drops a filter attribute, redirecting git variables and a read that did not run this start, with the hook and marker lists written out; the verb check now runs on its own.
- The update marker's notes say a session start's catch-up of a large repository can hold the bridge's update off until the next start, and the Bridge doc lists that and the hook pack's missing catch-up row as accepted gaps.
