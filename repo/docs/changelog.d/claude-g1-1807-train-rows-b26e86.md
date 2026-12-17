### Fixed

- **Task auto-merge follows the whole eligibility check:** with task auto-merge on, the merge hold now also reads the pull request's `UAT:` line as GitHub has it and shows the owner's card when the line is missing or invalid, and when the default branch already holds the head. It read only the changed files before, so a merge could go through just after the eligibility check had said no.
- **A merge train's own RISKY work waits for the owner:** a train that holds a hand commit on a RISKY path, a merge edited there, or a pull request merged into it by hand and then closed now shows the owner's card, naming the commit. Its version bump still lands with no card.
- **Train refusals say more:** the refusal names every RISKY member, or says there may be more when it could not read them all; it gives every reason at once, also why a merge line already on record did not count.
- **No false ask from an old copy of the default branch:** the train check counts from the default branch as GitHub has it now, and where this folder does not have that commit the refusal says to run `git fetch origin` first.
- **The merge train's `land` and the merge hold agree:** `land` asks the hold's own check before it says a merge needs no ask, so a train with a RISKY member ejected after boarding, or a member with no review verdict, is named as the owner's merge.
