### Fixed

- The programme now works out each step waiting on the owner (a decision, a test, a close OK) and keeps it in this computer's attention cache for the turn-end check. The Toolkit version a test needs is read from its merged commit, and the Claude desktop app's installed version is read from the signed-in account's own copy, so whether a test can run now is computed, not remembered. A recorded decision or test result clears its step at once.
