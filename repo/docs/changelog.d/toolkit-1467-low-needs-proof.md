### Added

- **Find the rare risks reviews accepted:** `toolkit-lookup.cjs --accepted <file, folder or finding family>` lists each rare finding a review accepted there without a task row, with its reason and a link to the review; `.` lists them all. It reads the posted reviews themselves, so nobody keeps a list by hand. It says when it read some reviews only in part, and then never says there is none.

### Changed

- **A rare finding needs proof to become a task row:** a review's small finding that nobody saw happen becomes a row only with a failing input, or a real path traced to where it breaks, and the review says where that proof is. Without proof it is accepted: it stays in the review with its reason, is counted in the posted verdict, needs no row and holds no merge.
- **A finding that can do harm always becomes a row:** one that may loosen a safety guard, lose work or data, show a secret or harm anyone who uses or relies on what the repository makes in a way that trying again would not put right is never accepted, proof or not. The reviewer must state for each accepted finding that it is none of these, and in doubt it is a row. The same test holds for a known limit a builder or controller names in a pull request.

### Fixed

- **A quote mark no longer hides part of a review:** the check on a posted review reads the whole header of a review posted from a file; before, it stopped at the first quote mark and missed any finding below it. When a quote mark cuts a review typed in the command, the refusal says so.
- **No listed finding is passed over:** a finding or count line behind a list, quote or bold mark, or run into another line, is refused when posted and at landing instead of landing as if it were not there.
- **A refused review names what stopped it:** the refusal gives the word where the line stops reading and what is due there.
