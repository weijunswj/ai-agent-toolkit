### Added

- **Find the rare risks reviews accepted:** `toolkit-lookup.cjs --accepted <file, folder or finding family>` lists each rare finding a review accepted there without a task row, with its reason and a link to the review; `.` lists them all. It reads the posted reviews themselves, so nobody keeps a list by hand.

### Changed

- **A rare finding needs proof to become a task row:** a review's small finding that nobody saw happen becomes a row only with a failing input, or a real path traced to where it breaks, and the review says where that proof is. Without proof it is accepted: it stays in the review with its reason, is counted in the posted verdict, needs no row and holds no merge.
- **A finding that can do harm always becomes a row:** one that may loosen a safety guard, lose data, show a secret or harm anyone who uses or relies on what the repository makes in a way that trying again would not put right is never accepted, proof or not. The reviewer must state for each accepted finding that it is none of these, and in doubt it is a row. The same test holds for a known limit a builder or controller names in a pull request.

### Fixed

- **A quote mark no longer hides part of a review:** the check on a posted review reads the whole header of a review posted from a file; before, it stopped at the first quote mark and missed any finding below it.
