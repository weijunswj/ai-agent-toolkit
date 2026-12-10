### Fixed

- **A Codex gate chat keeps to its own job after a compaction:** a Codex G0, G1 or G2 chat that its controller never marked or recorded no longer gets the controller's lanes, owner steps and held landings in its "kept through compaction" block. Codex's session start now reads the prompt the chat opened with from its session log: a Gate line naming a gate with its Route line, as every gate brief opens, makes it a gate chat, which gets its own job from a gate record or the one line saying nothing was kept. The owner's own Codex chats keep the controller's lists as before.
- **One brief reader for every host:** the Gate and Route line reader moved out of the gate route check into its own module, so Codex's session start and the gate route check read a brief the same way.
