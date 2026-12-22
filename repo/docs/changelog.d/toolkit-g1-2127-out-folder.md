### Fixed

- **An `--out` folder the gate post writer cannot use is refused at once:** `toolkit-gate-post.cjs body` and `verdict` now check that the `--out` folder exists and that this run may write to it before the review hook or the body pre-flight runs, and refuse with exit 1 naming the folder. Before, `body` found a missing folder only after its whole pre-flight, with exit 2 and the pre-flight's wording. A folder that refuses the file only once it is made, as Windows permissions can, still ends with exit 2 after the pre-flight, as the script's header now says.
