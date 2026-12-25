### Fixed

- **An address typed where a folder belongs keeps its password hidden:** `--repo-root`, `--repo-path` or `--hub` with a web address in it (meant for `--repo-remote`) turns `https://` into `https:/` or `https:\`, and Toolkit then showed the password in it. It is now hidden however many slashes of either kind follow, and setup's plan and its warning about the active folder go through the same reader. A drive such as `C:/` stays as it is.
- **A token with an "@" in it goes whole:** in `https://example.test?access_token=...` Toolkit hid the token up to its last "@" and showed the rest.
- **A branch name typed to setup is read for passwords too:** setup showed `--repo-branch` as typed in its plan and its summary.
- **A very long line full of addresses is read in time:** some of them took Toolkit's secret reader minutes.
- **The slow plugin list test gives one answer at any speed:** on a fast computer the stand-in install could end before setup looked at the installed files.
