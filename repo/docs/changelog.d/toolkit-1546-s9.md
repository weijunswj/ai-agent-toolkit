### Changed

- **The update notice tells an older setup once that settings may have been added:** on a computer whose setup ran before Toolkit recorded the settings it showed, nothing could be counted, so a Toolkit update said nothing about new settings. The first update notice that prints now says once that Toolkit settings may have been added since this computer's last setup and that `setup toolkit` shows them; an update that fails before its notice keeps the line for the next one. Any app's setup run that records its settings ends it. It reads local files only, with no git or network call of its own.
- **Every computer state key is in the settings registry:** the registry test now also reads the keys of the computer's Toolkit state file and the keys only a version 1 programme file has, and fails a key with no entry. Owner choices name their state keys, and always-on, retired and bookkeeping keys each have an entry with its reason. The repository's own risk tier list and CI check-up settings are listed as its own data.
- **Visibility changes and release data updates are no longer silent:** their registry entries say what runs today (the sweep notices a visibility change and the controller applies it with no question; the sweep runs each release's one-time document updates once) and why neither needs a question or a table row.

### Tests

- **Changed switches ask nothing new:** a governed repository with its switches on is asked nothing and gets no programme file update when a release changes an entry under the same id, and a computer counts only a new setup row id, never a changed one.
- **Visibility:** a repository made public gets push protection in Toolkit's own request, read back on, also when secret scanning alone was on; a private one on GitHub Free keeps the local force-push guard.
