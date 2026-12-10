### Added

- **The turn-end owed check names a ready review or build that has not started:** in the Claude desktop app, a G1 the controller started whose newest working turn ends with a `toolkit-return` block requesting READY_FOR_G2 (or ACCEPT) at a full head is listed under "Ready for the next gate" with its pull request, task and head, saying whether its review is parked with no go-ahead (naming that session) or has not started; a G0 requesting PLAN_READY (or ACCEPT) is listed the same way for its build. The block is read default-deny from the session's own transcript, and the task from its brief's `Assignment:` line. The line clears once the next gate starts or gets its go-ahead after the ready turn, once `return --consume` names the return, or once the session is archived. Before, such a turn showed only as a session result not acted on, so parked reviews sat for hours; a ready turn is now never listed as both, and anything the check cannot read stays a session result as before.
- **Gate returns may request READY_FOR_G2 or PLAN_READY:** the checkpoint journal and its schema now accept both values beside ACCEPT and WAITING_OWNER. The checkpoint hook records such a return only once the repository's `min_toolkit` is at or above the release that reads them; below it the return is not recorded and its error says to report it for the controller's `return --record`.

### Changed

- **The attention cache keeps the actionable and newest findings:** when more open findings exist than the cache holds, it keeps work-queue findings first, then new ones, then acknowledgements past their due time, then other acknowledgements, and freeze holds last, the newest first within each; before, it kept the oldest. The owed check's note about findings missing from the cache says so.
- **A readers gate waits for the merge bump:** before the merge bump, a readers gate a branch adds or changes needs only the "Older copies must update" section, whatever release it names; `bump-version.cjs --next` sets it, and the bumped head must name exactly the release the branch becomes.
- **The bump commit that moves a readers gate stays version-only:** a bump commit whose only other change is a readers gate line moved to the new release (or back, on an eject's revert) still reads as version-only, so the review carry and the issue-closure train check accept it.

### Older copies must update

- **Governed repositories raise min_toolkit to this release before gates return the new requests:** the checkpoint journal adds the requested verdicts `READY_FOR_G2` and `PLAN_READY`, which older copies refuse, behind the readers gate `RETURN_VERDICTS_READERS_SINCE`.
