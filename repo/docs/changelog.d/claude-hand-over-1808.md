### Fixed

- **A builder's hand-over is told at once:** a closing with a plain `return_id:` line and the full commit counts like the `toolkit-return` block, also while the builder's own watch of its checks still runs. A note that work goes on does not count.
- **Never at an old commit:** once the builder reads a newer order, its earlier hand-over is no longer called ready for review. While an order still waits to be read, the hand-over is held back for a short while, then told with that message named as unread.
- **A builder whose tests still run in the background is at work:** it is no longer named as one that stopped without handing over. A watch of checks that finished is not work.
- **All steps after a hand-over, in order:** the turn-end check and the session waiter now name them with their commands: record the return, assign the review, name its chat, raise its effort, send the go-ahead.
- **A build never asked for the return block is named once,** at its start and at the turn end, with the line to send it.
