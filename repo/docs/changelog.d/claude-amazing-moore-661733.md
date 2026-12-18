### Fixed

- **A merge GitHub refuses with no reason is tried once more before you are asked:** GitHub refused a merge although every check had passed, and the owner's own click worked 15 minutes later. Every landing step now names `toolkit-merge-retry.cjs` for a refusal by GitHub: it reads the pull request and its checks, waits five minutes, reads them again and names the same merge at the same commit once more. Your earlier approval counts for that one further try. A second refusal comes to you with GitHub's own words. A refusal that names a reason, one by Toolkit's merge hold or one by the app is never tried again, and a read that fails decides nothing.
- **A guard put in place of an ordinary call gets a short review:** a line such as `log(user);` changed to `authorize(user);` no longer counts as the same line, so an earlier review does not stand by itself next to it.
- **A very large merge of main no longer costs a full review or runs out of time:** files whose changes GitHub leaves out, and files both sides changed alike, are compared by the file IDs it sends, and a file's text is read only where both sides changed it.
- **The bump stops when a newer pull request head is already fetched:** it does so whatever the branch is called, as long as the two share a commit main does not have. Before, it only noted it, and the push was refused later.
- **An update whose place behind main could not be read says so:** the programme file update no longer calls such a pull request ready; it says the check did not run and names the command to run again.
- **Stale copy notes name a command that runs from any folder:** they give the script by its full path, to run alone.
- **The `Agent UAT:` line check reads pictures and links as GitHub shows them:** an empty link, or a picture with no address, shows no evidence, and a refusal names the line that counts only because GitHub draws it inside a quote.

### Changed

- **The controller rules say what a train's limit counts:** nine pull requests, the ones its members carry included. The delivery contract says which findings still block from review round 2: a proved High or a known material shipping-floor defect.
