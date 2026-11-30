### Fixed

- A merged pull request whose body still says `UAT: OWNER_TEST_NEEDED` no longer holds a task's closing words forever. The issue closure check now reads the task's own comments for the owner's recorded pass: a comment whose first line is `OWNER-UAT-RESULT: PR #<n> PASSED` (a record ID may go first) and whose second line is `---`, from an account with write access, dated after that pull request merged. The newest record for the pull request decides, so a later `FAILED` keeps the hold. A test still owed keeps holding, and the refusal now names the exact record line to post and where. The merged pull request's body is never edited.
- The git completion playbook tells the controller to post that record on each linked task instead of editing a merged pull request's body.
