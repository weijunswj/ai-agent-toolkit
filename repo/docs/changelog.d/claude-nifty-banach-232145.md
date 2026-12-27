### Fixed

- **A task is called ready to close only when nothing is owed:** a finished task whose merged pull request still owes the owner's test, or could not be read, is no longer called ready to close by `status`, `show --queue`, the turn-end list or the owner's list. They now say what the programme page says.
- **Closing a task by hand checks the owner's test:** `gh issue close` is refused while a merged pull request of the task still owes the owner's test, and the refusal names it. It goes through once the owner's pass is recorded, or when no test is needed. A merge train that carried a passed pull request, a finished parent's own task list and a deleted pull request no longer hold a close.
- **No test asked for that nobody owes:** when GitHub cannot be read, a finished task says its pull requests are not read yet instead of asking the owner for a test.
- **A reverted change owes no test:** the record `OWNER-UAT-RESULT: PR #<n> REVERTED by #<m>` settles a change that was taken back whole. It counts only while GitHub shows that revert merged and still in place.
- **A pass that could not be checked is not a test owed:** when GitHub does not say whether the account that recorded a pass can write here, the task reads as not read yet. A pass posted before its pull request merged never counts.
- **Pull requests from any account count:** a merged pull request that owes the owner's test is found whoever opened it, also when the signed-in account is not known, as in an organisation's cloud refresh.
