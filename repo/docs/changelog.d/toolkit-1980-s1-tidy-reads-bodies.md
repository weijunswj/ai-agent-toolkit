### Added

- `toolkit memory tidy` now needs proof each note was opened: every verdict carries `read`, 6 or more words copied from the note's body that are not in its description, and `verify` refuses a sheet without it. A note whose body adds nothing to its description takes `read: null`, and the owner's list says so.
- `check` flags a note, or its MEMORY.md line, that names an earlier controller writer or epoch than the programme's parent holds, a lane count other than this computer's controller settings, or a Toolkit path this release no longer has, with what each names. Facts it cannot read are one visible note and flag nothing; `verify` reads them again and refuses flags that differ. A flag never removes a note: the agent judges it, and an outdated verdict may cite a confirmed controller or lane flag as evidence.
- A rewrite can also replace the note's MEMORY.md line (`index_line`), shown in the preview, so a controller takeover can offer its predecessor's takeover note rewritten to the current holder and epoch, line and all.

### Changed

- Memory tidy worksheets use schema `toolkit-memory-tidy/2`; a worksheet from the earlier schema is refused with "Run check again".
- The programme parent reader returns the fence epoch beside the holder.

### Fixed

- `Works around:` ties are read anywhere in a note, such as mid-line after "How to apply", with an optional short parenthetical and up to 5 ties per note; before, only a line starting with it counted, so real workaround notes were never checked. A tie may sit in brackets. A mention in another form, or a second issue joined to a tie, is listed as unread and flags nothing.
