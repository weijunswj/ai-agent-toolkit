### Fixed

- **Hook scope check:** a file that a hook loads behind a lone carriage return or a Unicode line end is found, also after the `#!` line, in a quoted text that goes on in the next line, behind a division such as `n++ / 2` or `this.#in / 2`, and behind a pattern that comes first in a template's `${...}`. Before, the check read such a load as part of a comment, a text or a pattern and did not list it.
- **The list of `toolkit cleanup` is faster and says how far it is:** `plan` prints each line as it judges it, with how many are left, and ends with `Looked at all <n>`. It asks Git once about all scraps where it asked twice for each, and knows a live folder at its first recent file. What `apply` removes still rests on a fresh look at each scrap.
- **A folder of scraps that cannot be read is named:** `--stale` left out a scrap whose age it could not read, and said that nothing was there when a scratch folder could not be read.
- **A list can end in time:** `toolkit-cleanup.cjs --minutes <n>` ends the run after that time and names each scrap it did not look at. Each such run starts at a random scrap, so that enough of them reach all.
- **Work saved while a clean-up runs stays:** `apply --stale` asks for the age of a scrap once more right before it goes. Before, a file that somebody saved in an old plain folder after the look went with the folder.
