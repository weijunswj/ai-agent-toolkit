### Changed

- **One live re-check before a stop:** when the turn-end owed check would stop the controller's turn and show findings or gate closes from this computer's attention cache, it first reads the parent document once from the state store (within 8 seconds) and shows the open findings it holds now. A finding or close answered since the cache was written no longer stops the turn. A read that fails or times out keeps the cached entries, with one note.
- **Hook pack:** the `fixture.parent_live` key serves the parent's open findings to that live read.
