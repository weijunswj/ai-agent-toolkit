### Changed

- **Toolkit's scripts stay plain ASCII:** a new check fails when a script under `repo/scripts` gains a character outside plain ASCII, such as a pasted byte-order mark, and asks for an escape like `\uFEFF` instead. Scripts that already held such characters are listed with their counts, and the list only shrinks. The merge train's review-carry reader now writes its byte-order mark as an escape, with the same behaviour.
