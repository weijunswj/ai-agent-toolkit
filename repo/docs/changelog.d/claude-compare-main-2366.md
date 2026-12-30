### Added

- **A hook fix now shows its proof:** when a pull request's changelog notes say `### Fixed`, CI names each changed file that a hook loads, starts or reads, the hook that does so, and the line to add under the body's `Pack changes` heading: `<new row id>: <files>` for a hook pack row that fails on the base, or `none <files>: <why no hook answer changed>`. One line may name several files.
- **CI runs the new hook pack rows on the base:** `toolkit-hook-pack.cjs check-new-rows` fails a new row that already passes there, unless its line says `guard: <what it guards>`. A merge train is asked for neither.
