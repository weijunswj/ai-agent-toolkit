### Fixed

- **A takeover no longer starts while nothing says which account the old controller writes as:** when its takeover record and the newest state commits both name no account, the takeover stops with `ACCOUNT_UNREAD`, asks for a second run first, and then for the owner's words with `--owner-stop` and the new `--owner-account`. The record holds both.
- **A failed or cut off read is told as one:** the repository, the evidence store, the account and its rights say that they were not read and that the same command works again, in place of a crash or the advice to sign in or choose another store. In a takeover, a read that ran out of time says so and does not blame GitHub. The store command and the archive comments do the same.
- **A stored settings copy that cannot be used is named, with the reason:** the takeover and the governance table took the defaults without a word of it. The copy is left as it is, and one whose removal was not confirmed is no longer said to be there.
- **The findings step of a takeover reads the findings itself:** it cannot be marked done while one is due, and it names each one left, new work and unread tests included.
- **A reason belongs to the one step it is given for:** `takeover-steps` takes `--reason` with one step a call, a later mark leaves it as it was, and it can be put right after the last mark.
- **The free lanes of a takeover say when the signed-in account was not read,** as a task named there may then have an open pull request already.

### Changed

- **A merge OK from the old chat is asked again only at a merge that needs the owner's OK,** in the takeover report and its playbook.
- **The Projects guidebook points to the takeover's one order** and no longer gives a second one.
