### Fixed

- **Claude plugin setup no longer calls a good install failed when the plugin list is slow:** when setup's time limit ran out while Claude Code was still answering its plugin list, setup judged the install or update by a list that began before it was done. It could report a good install as failed, or uninstall and reinstall a good update. It now reads the list once more before it decides. Setup's own outer time limit grows to allow for that read.
