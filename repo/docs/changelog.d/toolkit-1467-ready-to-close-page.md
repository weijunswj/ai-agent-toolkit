### Fixed

- **Ready to close reads the task page:** a task with no rows set is no longer reported ready to close while its page still has an unticked DONE WHEN row; once every row there is ticked it is reported as before.
- **Unblocked within one sweep:** a started task blocked on `task #n` or `pr #n` is read by the next sweep after that issue or pull request changes, so it is reported unblocked within one pass instead of on its rotation turn up to twelve passes later.
