### Fixed

- **Python unittest piece:** when a unit's run also holds another module's doctests, the message now names each doctest by its full dotted name (`doctest pkg.lib.triple`), read from the `Doctest:` line unittest prints on every Python version, instead of cutting a package module's name short (`pkg`). Other modules' tests are named `module <name>`. Which units get no result is unchanged.
