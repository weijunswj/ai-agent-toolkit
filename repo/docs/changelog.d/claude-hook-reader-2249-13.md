### Fixed

- **The hook scope check sees more loads:** a load on the line behind a text or a member that spells `function`, an `import(...)` behind a text that is a dot, a load in a method behind a class field named `class`, and launch options that stand first in a template's `${...}`.
- **The hook scope check tells a division from a pattern by what stands before the slash:** a load behind a pattern after `if (...)` or a block, behind a variable named `of` or `(n)++` that is divided, or behind `let z` or `debugger` at a line end is found, and so is one whose name has an escape in it (`r\u0065quire`). What can be read two ways is flagged: an HTML-like comment (`<!--`), a slash behind `yield` or `await`, and a pattern on the line behind `import 'x'` with no semicolon.
- **The hook scope check reads names in any script and numbers as Node does:** a load behind a division of a name such as `édefault`, or of a member behind a number (`1.. default / 2`), is found.
