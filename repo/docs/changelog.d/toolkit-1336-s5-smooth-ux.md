### Added

- **Responsiveness guidance:** the frontend art direction component patterns have a new Responsiveness section: every control answers when pressed, while working and when done; a busy control keeps full strength and its width yet ignores a repeat press; results show early only for foreseeable, undoable actions (toggles, dismiss, reorder, rename, a confirmed delete) and are restored on failure, never for create, publish, pay, upload or server-validated work; one failure report, inline or toast; motion on transform and opacity only, with no fade on the first page load. The quality rubric's minimum bar now checks it, and the Loading states line about duplicate submits follows the busy rule.
- **Third-party source:** the guidance is re-authored from Smooth UX (`thinhledev/smooth-ux`, MIT) with attribution, a pinned source lock that watches only `skills/smooth-ux` and the root `LICENSE`, and a review cursor at the pin. Its code templates, audit recipe and parallel-subagent split are rejected.

### Changed

- **Source-lock audit:** an active third-party lock may now name an upstream's own `skills/` file when the entry is `adapted` or `excluded` and the upstream is a plain `owner/name` other than Toolkit's own repository. Every other `skills/` source path is still refused, so no lock passes off Toolkit's own published skills as upstream.
