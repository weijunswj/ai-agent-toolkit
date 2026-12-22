### Fixed

- **Old session starts stop coming back:** a session start the app refused is no longer asked for once a later build or review of the same task has started, its task is closed, or the pull request it was to review is merged or closed. Before, the end of a turn could ask for a start denied a day earlier although its work was done.
- **The late reminder keeps to one day:** on a busy computer, the line at the top of your message no longer names a refused start that is over a day old.
- **A start you said No to is never asked for again:** a list item that asks you to say "go" for it is sent back to the controller, which names the waiting work in one plain line instead.
