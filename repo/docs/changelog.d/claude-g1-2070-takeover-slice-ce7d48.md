### Added

- **A controller takeover asks before it waits.** The dry run prints the questions only the owner can answer, all at once: whether the old controller has stopped (with the exact apply line for a yes), whether gate chats this computer cannot reach still run, and whether finished gate chats may be archived without asking. The 10-minute quiet wait runs only when the owner does not say yes. The archive question appears only where Claude Code has no allow line for it.
- **A takeover lists what the old controller left open.** The dry run and the done line name each open gate chat and each gate assigned but never started, with what to do about it, read live from the evidence store in a fixed number of requests.
- **Free build slots are named at the takeover.** The done line counts the build slots in use and names the tasks to start now, within the live-lane setting. The controller settings line also says when the owner's newest recorded words on lanes differ from the saved value, with the command that fixes it.
- **Gate records name their computer.** `gate-session --host` records a short id of the computer the gate runs on, made from a hash of its machine id, with the device name from the controller settings when the owner gave one.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** a gate session record gains the key `computer`, which older copies refuse. It is written only once the repository's min_toolkit reaches `GATE_COMPUTER_READERS_SINCE`.
