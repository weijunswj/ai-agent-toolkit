### Fixed

- The readers-first check reads every index or length set of a local list from the syntax tree, with any assignment operator, `++`, `--` or `delete`, in parentheses or with the target and operator on different lines. Before, `(keys[4]) = 'x'` or a set split over two lines left the list counted as unchanged, so a spread of it was read as its declaration.
- The readers-first check reads any word after `?.` as a property name, as after `.`. Before, `doc?.of / 2` (or `x?.yield / 2` in a generator) was refused as an unterminated regular expression, and such a division split over two lines could hide the code after it.
