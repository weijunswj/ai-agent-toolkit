### Changed

- A programme file pull request whose only change is `min_toolkit` moving up lands under task auto-merge, with one notice to the owner after and no merge card. The merge hold reads the diff: `min_toolkit` is a plain release number at both ends and higher at the head, and every other member of the file reads the same. Any other programme file change, including a `min_toolkit` first set, removed or lowered, still waits for the owner's merge card.
- The programme file update pull request for a raise alone says it lands under task auto-merge and carries the UAT line the auto-merge check reads. `programme-update` and the controller's turn-end check say which updates land on their own and which go to the owner's merge card.
