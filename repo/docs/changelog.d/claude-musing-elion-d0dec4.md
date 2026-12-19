### Added

- **A review carries over new words in the pull request's own changelog note:** a commit that only rewords a bullet there no longer needs a delta review. The `Title:` line, the headings, the whole `### Older copies must update` section and the number of bullets must stay, and it must be the one note the branch adds. The turn-end check, the merge train's `find` and the merge hold judge it the same way.

### Fixed

- **A merge retry on a busy computer gets through:** when the landing check ran out of time, each retry asked GitHub for everything again and ran out again. The check now remembers for 30 minutes which heads and task pages that merge needed, so the next try asks for all of it in one read. It keeps the questions, never the answers: whatever may have changed is read again, and an unfinished read still refuses.
- **The one merge retry is saved in one write:** the retry and its cleared count of failed reads are saved together, so a failed write never uses the retry up.
- **Eject names the check to run next:** when a train eject cannot keep a closing word that was meant, the printed step now ends with `verify`, the command that proves the train again, instead of "run this again".
- **A bridge lock file Windows is still removing is waited for:** the bridge stopped with a bare `EPERM` when it created its lock while another process was removing the last one. It now tries again for about 1.6 seconds, then refuses in plain words that say to run it again.
- **A pull request behind its base says what updating costs:** `toolkit-merge-retry.cjs` now says that bringing the base in moves the head, so a delta review follows unless the merge train's `find` says the review carries.
- **Programme refusals name the command that works:** assigning over an accepted gate names the `reopen`, a G1 return with no review names the G2 to assign over it, a return that was sent back is named as spent, and `--for-pr` on a G0 or G2 gives the same start without it.
