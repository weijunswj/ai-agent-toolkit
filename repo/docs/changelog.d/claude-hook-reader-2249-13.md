### Fixed

- **The hook scope check sees more loads:** a load on the line behind a text or a member that spells `function`, an `import(...)` behind a text that is a dot, a load in a method behind a class field named `class`, and launch options that stand first in a template's `${...}`.
