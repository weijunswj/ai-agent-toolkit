### Fixed

- **A takeover no longer starts while nothing says which account the old controller writes as:** when neither its takeover record nor a state commit since names an account, the takeover stops with `ACCOUNT_UNREAD`. The newest account named since that record counts, and an older commit is of the controller before; without a time it counts as since. Where a read failed it asks for a second run first, then for the owner's words with `--owner-stop` and the new `--owner-account`; the blanks Toolkit printed are not taken for those words. The record holds both.
- **A takeover record of the last controller that was not read is said so** in the dry run, the answer and the new record, in place of "no earlier record names" one.
- **A failed or cut off read is told as one:** the repository, the evidence store, the account, its rights and the default branch say that they were not read and to run the same command again, in place of a crash or the advice to sign in or choose another store. One GitHub refuses for good keeps its own advice, and GitHub's limit on requests is told as that. In a takeover, a read that ran out of time says so and does not blame GitHub. The store command and the archive comments do the same.
- **A stored settings copy that cannot be used is named, with the reason:** the takeover and the governance table took the defaults without a word of it. The copy is left as it is, and one whose removal was not confirmed is no longer said to be there.
- **The findings step of a takeover reads the findings itself:** it cannot be marked done while one is due or while the tests behind a close were not read, and it names each one left. Where no findings list was ever written it says so, not that none is due.
- **A reason belongs to the one step it is given for:** `takeover-steps` takes `--reason` with one step a call, a later mark leaves it as it was, and it can be put right after the last mark.
- **The free lanes of a takeover say when the signed-in account was not read,** as a task named there may then have an open pull request already.

### Changed

- **A merge OK from the old chat is asked again only at a merge that needs the owner's OK,** in the takeover report and its playbook.
- **The Projects guidebook points to the takeover's one order** and no longer gives a second one.
