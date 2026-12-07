### Added

- **A controller write shows on the board as it is made:** `update`, `assign`, `return`, `reopen`, `interrupt`, `claim` and `gate-session` now redraw that task's state block and its programme row from the stored documents in the same command, and `ack` and `dispose` redraw the attention line of CURRENT. It takes about five requests and no pull request, comment or timeline reads; untouched rows stay as drawn, and unchanged text sends no edit. A session that does not hold the parent draws nothing.
- **Nightly drift audit:** the Toolkit Programme Sweep workflow also runs once a night on its own schedule as `refresh --scheduled --full`, a full pass that reads every task again and redraws any page a write left behind. `refresh --full` goes only with `--scheduled`.

### Fixed

- **No pass draws an older snapshot over a newer page:** every page writer (a controller write, the computer's refresh, the cloud sweep and the nightly audit) follows one rule. A pass that meets a page showing a newer store revision than it read skips that page and leaves it to the next pass; a page ahead of the store itself is drawn from the store. A row a write could not draw (another writer changed the page twice, or the row needs facts only a full pass reads) is marked redraw-due on its task, so the next pass reads that task and draws it.
