### Fixed

- **Parked reviewers get a quiet first turn:** a gate session started below its pinned effort, whose brief holds its first turn to READY, is now told to reply only READY and wait for the go-ahead, instead of being told to ask for a fresh launch. It is still refused until the controller raises its effort. A wrong model, an effort above the pin, a brief with no held line, or any turn after the go-ahead keeps the fresh-launch text.
- **The gate launch steps name the held line:** after a below-pin start the controller's next steps say whether the brief holds the first turn, and give the exact line to add when it does not: `First turn: reply only READY, then stop. The controller sends the go-ahead.` The host contract and the roles page name the same line.
