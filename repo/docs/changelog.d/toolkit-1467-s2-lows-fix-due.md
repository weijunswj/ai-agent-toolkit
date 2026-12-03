### Changed

- **A PASS with Lows or open Mediums is a fix owed, not a landing:** a G2 verdict comment may now carry an optional `Mediums: <n>` line after its route stamp, read like `Lows: <n>`. A PASS whose Lows or Mediums count is above 0 no longer shows as ready to land (LAND_DUE) or to board a train (TRAIN_BOARD_DUE); it is a fix owed (FIX_DUE), and the turn-end owed check names both counts.
- **FIX_DUE finds the builder from the desktop app:** where no gate record names the builder of a pull request owing a fix, the turn-end owed check takes the newest unarchived session the controller's chat started that the Claude desktop app shows with that pull request of this repository as its own. A session that only saw the pull request, such as its reviewer, is never named its builder. Only a pull request with neither is a note.
- **The merge-train finder skips a PASS listing Lows or open Mediums:** such a pull request owes a fix before it lands, so it never boards a train, and the finder says why.
- **Gates page:** the verdict's `Mediums: <n>` counts the Mediums the pull request must still fix, not those that became rows.
- **Hook pack:** `fixture.landing` takes `pass_mediums`, a PASS listing `Lows: 0` and `Mediums: 1`.
