### Changed

- **One live re-check before a stop:** when the turn-end owed check would stop the controller's turn and show findings or gate closes from this computer's attention cache, it first reads the parent document once from the state store (within 8 seconds) and shows what it holds now. A finding or close the parent shows answered no longer stops the turn; one the read does not hold at all (a read behind the cache) stays. A read that fails or times out keeps the cached entries, with one note.
- **The re-check never writes:** any call that could write is refused before it is sent, so a store whose read would repair itself (a state-branch binding recomputing its checkpoint) gives the note instead.
- **Hook pack:** the `fixture.parent_live` key serves the parent's findings, open or answered, to that live read.
