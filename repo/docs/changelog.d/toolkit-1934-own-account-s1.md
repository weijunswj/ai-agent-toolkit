Title: one controller per GitHub account

### Changed

- **The open-PR cap counts only your own account's PRs:** another GitHub account's open pull requests in a governed repository no longer use your build slots; the load line names them as left alone. If your GitHub login cannot be read, every open task PR counts and the line says why.
- **Merge trains act only on your own account's PRs:** `find`, `build` and `join` skip or refuse a pull request another account opened, named with `--pr` or not (a bot's is handled as before), and a G2 verdict or `Ejected:` line counts only when your account wrote it. Another account's open train is never joined or stacked onto: your ready PRs wait for it until it lands or closes, and `build` refuses `--onto` its head. With your login unread, nothing boards.
- **The sweep's landing findings cover only your own PRs:** `LAND_DUE`, `TRAIN_BOARD_DUE`, review and fix findings, and the turn-end owed check, read only pull requests your account opened and verdicts it wrote. With your login unread, findings already raised are kept, not cleared. The cloud sweep acts for the repository owner's account.
