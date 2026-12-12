### Added

- **`toolkit env` key backup that survives Windows clearing Credential Manager:** `backup setup` seals every stored key into one encrypted file, `~/.ai-agent-toolkit/env/key-backup.json` (scrypt N=2^17 with AES-256-GCM and Curve25519 key exchange), and `restore` puts back every key Credential Manager is missing after one passphrase entry. `backup status` and `backup sync` work names-only with no passphrase, and `backup reset` makes a new backup for a forgotten passphrase, keeping the old file aside.
- **Every save keeps the backup current with no passphrase:** `set`, edit saves, "done" and `import-codex-env` seal new values with the backup's public key; a deleted line in a saved edit file removes that key from the backup too. A failed backup write is named and never undoes the store write.
- **The passphrase** is at least 10 characters, visible while typing and wiped from the window at Enter, read only in a PowerShell window the owner opened, never from an agent shell, a pipe, a file, an argument or an environment variable. A wrong passphrase changes nothing. Restore only adds keys.

### Changed

- **A save keeps wiped key names the backup holds,** so `restore` can still put them back; it drops only names that neither the store nor the backup holds.
- **A save that only drops old names says "No key values changed."** instead of "No changes.", which read as a contradiction next to the dropped names.
- **The 30-minute close names what its save dropped:** when `set`, `status`, `import-codex-env`, `edit` or "done" closes an edit and applies its last save, that command names the dropped key names, once.
