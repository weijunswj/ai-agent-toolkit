### Changed

- `toolkit governance` where governance is not on now goes one step at a time: "Step 1 of 7: GitHub governance", "Step 2 of 7: Evidence store", "Step 3 of 7: Task auto-merge with merge train", each with at most three lines, and the next step shows only after this one is done. Each step takes only its own answer (its words, its letter, or its own number and letter such as `1A`); an answer that fits another step or several steps, such as `2A 2A 3A`, is refused with nothing written and the same step asked again. The evidence store is made or checked at step 2, the parent issue and the setup pull request only after step 3. Answers are kept per repository on this computer, so a step that stops never asks the earlier ones again.

### Removed

- The three-questions-at-once setup and its answer reader, which read an answer that never answered the first question as a yes.
