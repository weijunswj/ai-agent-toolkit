### Changed

- **A required check run by both pull request events is named everywhere:** the task Toolkit files for a required check that can run twice on the same commit now says that a workflow with both `pull_request` and `pull_request_target` does so, and its fix says to keep one of the two. The default-branch protection paragraph in the Bridge page and the protection check's own notes say the same; the check itself already flagged it.
- **Merge readiness commands carry the Toolkit path:** the pull request playbook and the Projects merge card steps give `node <Toolkit>/repo/scripts/toolkit-merge-card-ready.cjs` and `node <Toolkit>/repo/scripts/toolkit-auto-merge-eligible.cjs`, since both run from a clone of the governed repository, where `repo/scripts/` does not exist.
- **Tested:** a required check pinned to another app in the repository's own ruleset, which refresh governance cannot change, gives a session-start line that asks the owner nothing and promises no yes.
