### Fixed

- **Codex plugin setup after a cut-off:** a setup or session-start update of the Codex plugin that was stopped part-way (a busy computer, a closed app, a time limit) no longer locks every later run. The next run reads what is there and finishes the install. Setup still stops, and prints the exact next command, when a move to another Toolkit folder was cut off between its two marketplace steps, or when its own record cannot be read or does not account for what it finds.
- **Codex update that ran out of time:** the session-start report no longer says there is nothing to do when the plugin may be gone or half replaced. It asks for `setup toolkit` and names the command to run if Codex no longer knows those words.
