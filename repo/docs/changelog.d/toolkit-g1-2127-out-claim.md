### Fixed

- **A file made at `--out` while the gate post writer runs is left alone:** `toolkit-gate-post.cjs` now makes its `--out` file exclusively, empty, right before it fills it, so a file another program made there in the seconds since the first check stops the run and is never written over or removed.
- **A write that fails part way leaves no file:** when a verdict or body write fails part way, as on a full disk, the part-written `--out` file is removed, so the same command runs again instead of stopping on "already exists".
- **A refused file that cannot be removed is said in words:** when Windows will not let a refused verdict or body file be removed, the command prints the refusal's cause and names the file to delete, instead of ending in a stack trace.
