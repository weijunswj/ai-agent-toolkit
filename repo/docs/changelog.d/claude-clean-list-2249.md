### Fixed

- **Hook scope check:** a file that a hook loads behind a lone carriage return or a Unicode line end is found, also after the `#!` line, in a quoted text that goes on in the next line, and behind a division such as `n++ / 2`. Before, the check read such a load as part of a comment, a text or a pattern and did not list it.
