Title: a stopped hook never passes the hook pack, and Windows groups that fit

### Fixed

- **Hook pack rows whose hook failed:** a hook that crashed or was stopped at its timeout now fails the row, or the step of a row, that reached it, and the run names the hook. Such a hook used to count as "allow", so a turn end stopped at its limit passed. A row that breaks a hook on purpose names it in `failed_hooks`, and then that hook must fail. This replaces the `no_failure` flag, which a row had to ask for.
- **Hook pack revert proof:** `run --against` no longer calls a row proved when a hook was stopped at its timeout in the older commit, whatever that hook decides or adds. A row that names the stopped hook as one it breaks, another hook that crashed there and a fixture file that changed still count as proof.
- **Windows hook pack groups:** families moved between groups, since one group reached 423 of its 420 seconds with every case passing. Each group now stays at or below 87% of its budget with every family at the slowest time measured, and a test holds every group under 90%. The number of jobs, the budgets and the cases are unchanged.

### Changed

- **Hook pack time report:** every run names its group and its share of the time budget. Past 90% a run that still passes also puts a warning on the GitHub run's page.
