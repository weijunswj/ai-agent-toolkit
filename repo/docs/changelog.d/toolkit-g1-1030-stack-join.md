### Fixed

- Joining a merge train that waits behind another train works when that train was built without `--out`: `join` and `verify` now read the train below from the manifest's `onto` whenever the train still holds it, instead of reading the stacked train against main and refusing it for foreign commits and a missing bump.
- `verify` judges a stacked train from the train below it, as `join` does, and names that train in its result; a stacked train still lands only after `catchup`.
