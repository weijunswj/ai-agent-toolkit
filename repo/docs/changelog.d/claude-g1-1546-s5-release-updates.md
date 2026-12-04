### Added

- **Release data updates run in the sweep:** a data change a release needs on the programme's state documents now runs inside a full sweep pass, once, and is recorded on the parent, instead of waiting for the controller to save a patch by hand. The first one converts the older `CORE`, `HARDENING` and `LATER` classes to `COMMITTED`, keeping their old sequence as the priority. A task-scoped pass, a dry run and a parent file run change nothing.
- **A failed update is named:** an update that fails stops only itself for that pass and shows as `RELEASE_UPDATE_FAILED` on the controller's attention list; the next pass tries again.
