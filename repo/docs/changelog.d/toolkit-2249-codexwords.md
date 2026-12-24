### Fixed

- **Codex setup says why it stopped:** when the Codex step of `setup toolkit` refuses, the run now shows the reason and the exact next command. This covers a step that was cut off, a switch to another Toolkit folder, a refused downgrade, a setup record that cannot be read, Toolkit files left without their marketplace, and a missing Codex command line. Everything else the helper or Codex prints stays hidden.
- **A command for when the old folder is gone:** a refusal that names an earlier Toolkit folder also gives the command for the folder setup runs from.
- **One fresh copy, not more:** a Codex plugin copy that misses a file gets one replacement and then a clear stop, and a setup run from another folder no longer resets that limit.
- **Setup finds its reason behind other text:** a failure is shown when an unfinished line, colour codes or a byte order mark stand before it, and a warning quoted inside it no longer cuts it short.
- **A refused answer is called that:** a helper or day count that is no number, a count of zero and an answer that is too long no longer read as a setup that may have made changes.
- **Git steps end when git ends:** a program that a git hook leaves running no longer holds setup until its time limit, and a git step that runs out of time says so in plain words.
- **More private values are hidden:** setup also hides values after names such as `API key:`, `passcode=`, `encryptionKey=` and `AccountKey=`, and the password in `--user=name:password`. What the system says about a program such as `git-askpass` shows whole.
