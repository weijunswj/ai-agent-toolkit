### Changed

- Saying no to the governance question, where the repository has no programme file, now keeps the no in this copy of the repository only (inside Git's own folder): nothing is written to GitHub, no pull request is opened and no file is added to the repository. Other copies and computers ask once.
- Turning governance off (`turn off governance`, `toolkit governance off`, or the summary's turn off governance) shows one card first: Turn off or Keep on. Turn off removes Toolkit's own rulesets, then opens one pull request that deletes the programme file and every Toolkit file you have not changed; a file you changed stays and is named. No disabled programme file is written. Once it merges, this copy keeps your no, and a second card asks whether to keep the Governance App; Remove it deletes the App's variable and secret and links where you uninstall the App.
- A turn-off pull request closed without merging, or one that failed after the rulesets came off, says protection is off and offers to put the rulesets back.
- `remove toolkit` lists the repositories this computer knows have governance on and asks whether to turn governance off there first; each one you choose gets the same turn-off pull request, and the removal waits until each has merged.
- A turn-on merge drops this copy's earlier no.
