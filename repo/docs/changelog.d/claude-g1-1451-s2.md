### Added

- **Python unittest runner piece:** `repo/scripts/test-split/pieces/unittest.cjs` finds the `test*.py` files in the folders a repository names and runs each as `python -m unittest -v <module>` through `unittest-runner.cjs`, and reads each file's test, pass, fail and skip counts and its skipped tests from unittest's own summary, refusing any summary it cannot read exactly. Toolkit ships no Python file for it. A file that does not import is reported as missing and fails the run; a file with no tests fails the CI check. It refuses folder names that are not plain repo-relative paths and refuses to move the test clock. Toolkit's own test legs do not use it yet.

### Changed

- **Runner pieces at the runner level:** `run-tests.cjs` stops every mode with a plain message, not a stack trace, when two runner pieces claim one test file, and one run starts only the runner of the piece that claims its files. The table test now covers that stop in every mode, and the run rules no earlier test isolated: a piece's own summary fields never replace the engine's file lists, and a run whose runner exits 0 with a file unreported fails.
