### Fixed

- **A slow computer no longer looks like a refusal in `toolkit env`:** when Windows PowerShell does not answer in 30 seconds, making a folder private, copying to the clipboard and reading the key store each try once more for 60 seconds. If that is not enough, the message says that this computer ran out of time and to run the command again. A folder that truly cannot be made private is still refused, and nothing is written in it.
- **Moving `~/.codex/.env` away is safe to run again:** the file is limited to your account before it moves, so when that step fails the file is still where it was.
- **A key backup that ran out of time names its next step:** the save is kept, and the message gives the command that adds the key to the backup.
- **The CI check-up is right about ignores that nothing uses:** one for a whole folder is called unused although a workflow in it never runs on the default branch. One for a test config that is empty or of an unknown schema is no longer called unused, since nothing was read.
- **The evidence store knows every form of a failed sign-in that setup knows:** a save that Git could not sign in for says so and stops, instead of trying again. A sign-in helper that could not reach the network is still tried again.
