### Fixed

- **A task is called ready to close only when nothing is owed:** a finished task whose merged pull request still owes the owner's test, or could not be read, is no longer called ready to close by `status`, `show --queue`, the turn-end list or the owner's list. They now say what the programme page says.
- **Closing a task by hand checks the owner's test:** `gh issue close` is refused while a merged pull request of the task still owes the owner's test, and the refusal names it. It goes through once the owner's pass is recorded, or when no test is needed.
- **No test asked for that nobody owes:** when GitHub cannot be read, a finished task says its pull requests are not read yet instead of asking the owner for a test.
- **Pull requests from any account count:** a merged pull request that owes the owner's test is found whoever opened it, also when the signed-in account is not known, as in an organisation's cloud refresh.
