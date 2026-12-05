### Fixed

- **An answered aged wait keeps the programme sweep running:** an aged-wait finding names its whole days (`1d`, `2d`), and once a disposed one was moved off the full attention list into the kept answers, the kept-answers check refused that day count and every sweep pass ended with an invalid parent state, so the programme pages stopped updating. One rule now decides which kind each finding code may carry, read by the attention list and the kept answers alike and stated the same way in the parent state schema.
