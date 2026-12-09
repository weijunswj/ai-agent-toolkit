### Added

- **Test runs over several runner pieces:** one `run-tests.cjs` run, a CI leg or named files, may now hold test units of several runner pieces. It keeps one temp folder and one summary, starts each piece's runner in turn on only its own units, and fails when any piece fails or leaves a unit with no result; a piece's result never counts for another piece's unit. Summary fields two pieces both set, or two pieces with one id, stop the run before it starts.
- **Generic runner piece:** `repo/scripts/test-split/pieces/generic.cjs` runs a test runner Toolkit has no piece for, from a repository's declaration: an id, a pattern over its tracked files, a per-unit command as an argument list with `{file}` for the unit (no shell), and a count rule, either a JUnit XML report path or a pattern that exactly one output line matches. The declaration, the JUnit reader and the count reader each refuse anything outside their shape, a JUnit report from an earlier run is never counted, and a unit whose count shows a failed test or no test fails even when its command exits 0. No Toolkit leg uses it yet.

### Changed

- **Moved clock on Python units:** `--clock-offset-days` or `--clock-ahead` over a unit whose piece cannot move the test clock (unittest, generic) now stops with a plain message before any run folder exists, instead of a stack trace.
- **Python unittest runs that hold another module's tests:** a unit whose results name tests of another module (a package `load_tests` that ignores its pattern, an imported TestCase class, or another module's doctests added by `load_tests`) now has no result and fails the run, naming the module and the fix, instead of counting those tests in every unit.
- **Test hardening:** the unittest colour test clears `NO_COLOR` and `PYTHON_COLORS` so it fails on every computer when colour leaks in, and the unittest reader's reset after a skipped test is tested.
