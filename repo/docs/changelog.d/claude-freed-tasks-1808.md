### Fixed

- **A wait that is over ends by itself:** when a row is ticked, a task closes as completed, a pull request merges or a release goes live, the next programme pass takes the blocker that named it off every task that waited for it. On 29 December a release went live and 21 tasks still read blocked by it an hour later, as each one needed a save of its own.
- **Only what is certain goes:** a blocker stays while anything it names is not there or could not be read: a second task or pull request, another row, a later release or a day to come. One that waits on the owner, or on a task closed for another reason, stays for the controller to judge.
- **Told once:** the turn-end check names the freed tasks to the controller once, as one list. None takes a lane by itself.
