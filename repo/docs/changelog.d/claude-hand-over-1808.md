### Fixed

- **A builder's hand-over is told at once:** a closing with a plain `return_id:` line and the full commit counts like the `toolkit-return` block, also while the builder's own watch of its checks still runs. A note that the return is still to come, or a return quoted from another chat, does not count.
- **Never at an old commit:** once the builder reads a newer order, its earlier hand-over is no longer called ready for review. While an order still waits to be read, the hand-over is held back for a short while, then told with that message named as unread. Messages that arrive together, or during a very long turn, are each counted.
- **A builder whose tests still run in the background is at work:** it is no longer named as one that stopped without handing over. A watch of checks that finished is not work, and a commit that was not pushed is.
- **All steps after a hand-over, in order:** the turn-end check and the session waiter now name them with their commands: record the return, assign the review, name its chat, raise its effort, send the go-ahead. A step that may be refused says what to do in its place.
- **A fix round that ends in silence is told:** a builder that read a new order and stopped is no longer shown as handed over, on the board either, and the turn end names it.
