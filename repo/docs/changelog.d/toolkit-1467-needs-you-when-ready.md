### Changed

- **Needs you lists only what you can do now:** an owner test, an OK to close or a merge OK on a task that still waits on something else (a deploy, a merge, a review, another task, a Toolkit version or any blocker the controller recorded) is no longer shown as waiting on you. The turn end stays quiet, or ends with a single ".", until that wait is cleared, and the step is listed at the next turn end after it. A question a gate asked you still shows at once. The controller's rules say the same on every host.
