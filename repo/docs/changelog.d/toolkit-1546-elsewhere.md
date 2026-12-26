### Added

- **A takeover carries every build on from GitHub:** for each build the old controller left, `controller takeover` now says what GitHub holds (its own pull request or branch, never one another build is on), what was cut off because it never reached GitHub and when that was last known, and the commands that carry it on, with the slice, the open pull request and a new assignment id filled in. It works the same on another computer and in another account on the same one.
- **Work nobody recorded is shown:** the takeover lists the newest branches on GitHub that never had a pull request, says when it did not list them all, and says "not read" when a read failed.
- **One question about lanes:** where you never told a computer how many lanes may run at once, the takeover asks once before it starts. Your answer stays on that computer, and the takeover's done line leaves the number out.
- **Chats of another account on the same computer count as lost:** their branch is freed, their folder is named and nothing in it is deleted.
- **Reviews and parked chats need no question:** a review whose verdict is posted but not recorded is recorded, and a build that was still waiting for its go-ahead starts again.

### Changed

- **A blank is never your answer:** commands that record your words refuse the blank Toolkit prints for them, such as `<the owner's words>`: the takeover, controller settings, closing one of your questions or steps, and programme reasons.
- **Merge OKs do not carry over:** the takeover says in one line that an OK to merge given in the old chat must be asked again.
