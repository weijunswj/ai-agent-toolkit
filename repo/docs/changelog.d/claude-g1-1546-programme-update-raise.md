### Fixed

- A programme file update still open that an older Toolkit made, and that sets less than this one (an older `min_toolkit`, say), is no longer named as the step. `programme-update`, or the owner's yes to the summary's question, rewrites the programme file on that update's own branch from the exact merged text and updates its description, so merging it brings the file up to this release instead of leaving it behind for a second update. An open update that already sets what this Toolkit does, or whose file cannot be read, is still named.
