### Added

- **The unclaimed-tests check follows CI steps into the scripts they call:** a test command in a tracked shell script (`.sh`, `.ps1`, `.cmd` and the like) that a CI step, a `package.json` script or a script they call names, with `/` or `\` paths, in a tracked file with no extension named by its path whose first line is a shell `#!` (`script/test`), or in a tracked Makefile once a step runs `make`, is a finding on that file, naming who calls it. Python and JavaScript scripts a step runs are still not read.
- **Django-style tests are found:** `tests.py` and other `test*.py` names Python can import are named like a test file, and a `manage.py test`, `django-admin test` or `python -m django test` CI step is a finding.

### Changed

- **The unittest piece names more of what discover runs:** a package below a bound folder whose `__init__.py` holds a `load_tests` is named, since discover runs whatever it loads, and an `__init__.py` that cannot be read is named too. A `test*.py` name Python cannot import (`test-dash.py`) is no longer called a file unittest would run, since discover skips it.
- **The unittest reader refuses result headers it cannot place:** a FunctionTestCase subclass from another module (`helpers.MyCase (check)`) and a result whose header is in no shape the reader knows (a TestCase with its own `__str__`) give the unit no result, naming them, where before they were counted in every unit that added them.

### Fixed

- **Engine scripts read only real commands after the engine:** a `package.json` script that starts with the shard engine command is read from its first shell separator on, so a test file or summary named after a test tool in the engine's own arguments is no longer reported as running that tool.
- **cmd.exe line continuations are joined:** a CI step split with `^` is read as one command, like backslash and backtick continuations.
- **Strict required checks described correctly:** the validate workflow, its route script and the validation strategy said the required check is not strict; both rulesets on `main` require it strictly, so a head behind the base merges only after an update and a full run. The validation strategy also says the switch registry test runs in the `tests` check, which `validate` reads.
