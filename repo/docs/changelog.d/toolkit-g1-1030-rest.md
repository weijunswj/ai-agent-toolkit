### Fixed

- **Every check counts before a pull request reads green:** the programme's pull request and boarding reads took GitHub's short list of checks, which leaves out runs started by hand or on a schedule, so a required check that failed there beside a pass read as ready to land. They now read the same whole list as the landing check, from one shared module. A controller's turn end that cannot read that list in its few seconds says so beside the landing step, which the train finder then decides.
- **A finished builder is reported at once:** a planner, builder or review that ends its turn with its closing word in plain words is a result whatever background work it left running, and a background call the app refused no longer counts as running. One finished builder had read as paused for two hours.
- **Issue numbers with leading zeros close too:** the closing check reads a closing word before a zero-padded issue number (`GH-` form included) as that issue, as GitHub does.
- **A wait that met another session stays busy:** when its last try then fails for any reason, the cause reads as another session reading the file, not as a cache that cannot be written, so the owner's governance answer is kept.
- **Short landing steps while main is red:** the work-queue steps to land or board a pull request stay within 300 characters then too.
