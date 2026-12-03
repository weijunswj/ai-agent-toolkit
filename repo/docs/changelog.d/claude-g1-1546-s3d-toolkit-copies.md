### Changed

- The Toolkit's own repository now carries the same copies as every governed repository: the plain-text check, the personal data guard and its sweep, and the rendered programme sweep and its gate. Its required checks add `personal-data` and `plain-text` beside `validate`. The refresh pull request, its landing, the governance check and the copies proof no longer skip it.
- The programme sweep and its gate are rendered from templates under `skills/github-program-reconciler/templates/`, so the Toolkit's own copies are judged like any other repository's.
- The personal data guard installer copies the guard and writes its workflows in the Toolkit's own repository too, instead of installing only the hooks.

### Fixed

- A Guards or Cloud workflows row with some parts on now reads, for example, "3 OF 4 ON - Missing: personal data sweep"; NOT SET UP is kept for a row with nothing on.
- Every settings row that is not ON names its step, counted in the steps left, or says why none is offered. Missing cloud workflow copies, a programme file with no evidence store, parent issue or required checks each get their step.
- The refresh pull request adds a missing plain-text workflow and vendored check where the check's settings and baseline are already there. Where they are not, the Guards step names the plain-text installer instead of a refresh that would never add it.
