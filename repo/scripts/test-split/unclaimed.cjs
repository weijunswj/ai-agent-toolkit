'use strict';

// The unclaimed-tests check of the test-split engine: tests a repository holds that no bound runner
// piece runs, so CI would never run them. It reads only tracked files, through four signals:
//
//   1. a file named like a test (test_*.py, test*.py, *.spec.ts, *_test.go and the like), or one a
//      bound piece's own test tool would run (unittest discover in a package below its folder,
//      including a package whose load_tests loads tests by other names), that no piece claims;
//   2. a test config (pytest.ini, conftest.py, vitest.config.*, jest.config.* and the like) for a
//      test tool no bound piece runs;
//   3. a test tool named in a dependency or project file (package.json, pyproject.toml,
//      requirements*.txt, go.mod, Gemfile and the like) that no bound piece runs, or a package.json
//      test script that does not run the shard engine;
//   4. a CI step in a .github workflow or action file that runs a test command (pytest, python -m
//      unittest, manage.py test, go test, npm test, node --test and the like): tests run there run
//      outside the engine's legs, so they would run twice or unchecked. The check follows a step into
//      the files it calls: each tracked shell script (.sh, .ps1, .cmd and the like) whose name a CI
//      file, a package.json script, or a script they call holds, with `/`, `\` or cmd's `%~dp0` or
//      `%%~dpI` before it; each tracked file with no extension one of them names by its repo-relative
//      path, when its first line is a #! naming a shell (a root-level one, whose path is a bare word,
//      only where a caller runs it: by a path that can be the root such as `./test`, `$DIR/test`,
//      `%~dp0test`, `%%~fI\test` or `%~dp$PATH:1\test`, never `src/test`; after a shell (`bash.exe`
//      and `C:/msys64/usr/bin/bash.exe` too), `source` or `.` and its options; into a shell's input,
//      `bash < test`, `< test bash`, `then < test sudo bash` or `cat test 2>/dev/null | tee log | bash`;
//      or as a shell's code, `bash -c "$(cat test)"`, `eval "$(< test)"` or `bash <<< "$(cat test)"`);
//      and every tracked Makefile once one of them runs make. A script in another language (a Python
//      or JavaScript file a step runs), a file with no extension named only by its base name (a step
//      that changes folder and runs `./test`), and a shell named by a path with a space in it
//      (`"C:\Program Files\Git\bin\bash.exe" test`) are not read.
//
// A piece runs a tool when its id is the tool's name (node-test, unittest, pytest, go-test, vitest,
// jest): a repository whose generic piece runs a tool gives it that tool's name, or answers the
// finding with an ignore. The repository answers every finding inside itself: claim the tests with a
// runner piece, or add an ignore { glob, tool?, reason } to its test config (.github/toolkit-tests.json).
// A finding read from a file's text (a test tool or test command on a line of a project, package or CI
// file) is keyed by its file and tool: only an ignore naming that tool answers it, so an ignore for one
// word in a file never hides a later, different test step there. A package.json script's tool is
// script:<name>. Every other finding (a file named like a test, a test config, a file that cannot be
// read) is answered by an ignore for its file, with or without its tool. An ignore that matches no
// finding is a finding too, so none outlives what it covered.
//
// The reads are default-deny: a package.json that is not plain JSON is a finding, and every other
// file is scanned whole as text (any line break, quotes and backslashes removed first; for the file
// names Signal 4 follows, each backslash read as a folder separator and each backtick as a space
// instead), so a comment or an odd line end cannot hide a word, and a word in a comment is a
// finding like any other. It catches tests a repository adds and forgets to claim, not deliberate
// hiding; review still asks whether new tests run in CI. Pure: the caller lists the tracked paths
// and reads the files.

const path = require('node:path');

// Signal 1: base names of test files, by language. The check claims none itself.
const TEST_FILE_NAMES = Object.freeze([
  /\.(?:test|spec)\.[A-Za-z0-9]+$/,
  /^test_[^/]*\.py$/,
  // unittest's and Django's own pattern, test*.py, for names Python can import (tests.py, testapi.py).
  /^test\w*\.py$/,
  /_tests?\.py$/,
  /_test\.go$/,
  /(?:Test|Tests|IT)\.(?:java|kt|scala|groovy)$/,
  /Tests?\.(?:cs|fs|vb|swift)$/,
  /Test\.php$/,
  /_(?:spec|test)\.rb$/,
  /^test_[^/]*\.rb$/,
  /_test\.(?:exs|dart)$/,
  /\.bats$/,
]);

// Signal 2: test configs by base name, each with the tool it sets up.
const CONFIG_NAMES = Object.freeze([
  [/^(?:pytest\.ini|conftest\.py)$/, 'pytest'],
  [/^tox\.ini$/, 'tox'],
  [/^noxfile\.py$/, 'nox'],
  [/^vitest\.(?:config|workspace)\.[A-Za-z0-9.]+$/, 'vitest'],
  [/^jest\.config\.[A-Za-z0-9.]+$/, 'jest'],
  [/^\.mocharc(?:\.[A-Za-z0-9]+)?$/, 'mocha'],
  [/^karma\.conf\.[A-Za-z0-9.]+$/, 'karma'],
  [/^ava\.config\.[A-Za-z0-9.]+$/, 'ava'],
  [/^playwright\.config\.[A-Za-z0-9.]+$/, 'playwright'],
  [/^cypress(?:\.config\.[A-Za-z0-9.]+|\.json)$/, 'cypress'],
  [/^phpunit\.xml(?:\.dist)?$/, 'phpunit'],
  [/^\.rspec$/, 'rspec'],
]);

// Signal 3: project and dependency files by base name, each with the test tools a word in it names.
const PYTHON_TOOLS = Object.freeze([[/\bpy\.?test\b/i, 'pytest'], [/\bnose2\b|\bnosetests\b/i, 'nose2'], [/\btox\b/i, 'tox'], [/\bnox\b/i, 'nox']]);
const PROJECT_FILES = Object.freeze([
  [/^(?:pyproject\.toml|setup\.cfg|setup\.py|Pipfile|requirements[^/]*\.(?:txt|in)|environment\.ya?ml)$/, PYTHON_TOOLS],
  [/^go\.mod$/, [[/\bgithub\.com\/stretchr\/testify\b/, 'go-test'], [/\bgithub\.com\/onsi\/(?:ginkgo|gomega)\b/, 'ginkgo']]],
  [/^(?:Gemfile|[^/]*\.gemspec)$/, [[/\brspec\b/, 'rspec'], [/\bminitest\b/, 'minitest']]],
  [/^composer\.json$/, [[/\bphpunit\b/i, 'phpunit']]],
]);

// package.json dependency names of test tools, exact or by scope.
const PACKAGE_TOOLS = Object.freeze({ jest: 'jest', 'ts-jest': 'jest', 'babel-jest': 'jest', vitest: 'vitest', mocha: 'mocha', ava: 'ava', tap: 'tap', jasmine: 'jasmine', karma: 'karma', cypress: 'cypress', uvu: 'uvu', '@playwright/test': 'playwright' });
const PACKAGE_SCOPES = Object.freeze({ '@jest/': 'jest', '@vitest/': 'vitest' });
const DEPENDENCY_KEYS = Object.freeze(['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']);
// The script npm init writes when a package has no tests: it runs none.
const NO_TEST_SCRIPT = 'echo "Error: no test specified" && exit 1';

// A command word, then a later word on the same line: a matcher with exec(text) -> { index } or null.
// The first match of `first` on a line leaves the most text after it, so one search for `later` from
// there decides the line; the time grows with the text alone, where a `[^\n]*` between the two would
// retry from every start.
function onLineAfter(first, later) {
  return Object.freeze({
    exec(text) {
      let offset = 0;
      for (const line of text.split('\n')) {
        const command = first.exec(line);
        if (command) {
          const word = new RegExp(later.source, `g${later.flags}`);
          word.lastIndex = command.index + command[0].length;
          if (word.exec(line)) return { index: offset + command.index };
        }
        offset += line.length + 1;
      }
      return null;
    },
  });
}

// Signals 3 and 4: commands that run tests, each with its tool.
const TEST_COMMANDS = Object.freeze([
  [/\bpy\.?test\b/i, 'pytest'],
  [/-m\s+unittest\b|\bunittest\s+discover\b/, 'unittest'],
  [/\bmanage\.py\s+test\b|\bdjango-admin\s+test\b|-m\s+django\s+test\b/, 'django-test'],
  [/\bnose2\b|\bnosetests\b/, 'nose2'],
  [/\btox\b/, 'tox'],
  [/\bnox\b/, 'nox'],
  [/\bvitest\b/, 'vitest'],
  [/\bjest\b/, 'jest'],
  [/\bmocha\b/, 'mocha'],
  [/\bava\b/, 'ava'],
  [/\bkarma\s+start\b/, 'karma'],
  [/\bplaywright\s+test\b/, 'playwright'],
  [/\bcypress\s+run\b/, 'cypress'],
  [onLineAfter(/\bnode(?:\.exe)?\s/, /--test\b/), 'node-test'],
  [/\bgo\s+test\b/, 'go-test'],
  [/\b(?:npm|yarn|pnpm|bun)\s+(?:run(?:-script)?\s+)?(?:test|t)(?![\w-])/, 'npm-test'],
  [/\bbun\s+test\b|\bdeno\s+test\b/, 'js-test'],
  [/\bcargo\s+(?:test|nextest)\b/, 'cargo-test'],
  [/\bdotnet\s+test\b/, 'dotnet-test'],
  [onLineAfter(/\b(?:mvn|mvnw|gradle|gradlew)\b/, /\s(?:test|verify|check)\b/), 'jvm-test'],
  [/\brspec\b/, 'rspec'],
  [/\brake\s+test\b/, 'minitest'],
  [/\bphpunit\b/, 'phpunit'],
  [/\bctest\b/, 'ctest'],
  [/\bswift\s+test\b/, 'swift-test'],
  [/\bmix\s+test\b/, 'mix-test'],
  [/\bmake\s+(?:-\S+\s+)*test\b/, 'make-test'],
]);

// A CI file Signal 4 reads: any YAML file under .github (workflows and composite actions).
const CI_FILE = /^\.github\/.+\.ya?ml$/;
// Files a CI step calls that Signal 4 reads too: shell scripts by extension, Makefiles, and files with
// no extension whose first line is a #! naming a shell, directly or through env.
const SCRIPT_FILE = /\.(?:sh|bash|zsh|ksh|ps1|psm1|cmd|bat)$/i;
const MAKE_FILE = /^(?:(?:GNU)?[Mm]akefile|[^/]*\.mk)$/;
const MAKE_COMMAND = /\bmake\b/;
const NO_EXTENSION = /^[^.]+$/;
const SHELL_SHEBANG = /^#!\s*(?:\S*\/)?(?:env\s+(?:-\S+\s+)*)?(?:\S*\/)?(?:(?:a|ba|da|k|z)?sh|pwsh)(?:\s|$)/;
// A character that may sit next to a file name inside a longer name.
const NAME_CHAR = /[A-Za-z0-9_.-]/;
// A cmd expansion (read lowercased): `%~`, cmd's modifiers, then a batch argument's digit or a for-loop
// variable's letter or `_`. A batch argument or a batch file's for-loop variable (`%%`) with the `p`
// modifier and only `d` or `s` beside it (`%~dp0`, `%~p0`, `%~sdp0`, `%%~dpI`) is a folder ending in
// a backslash, so a name may follow it with no separator (`"%~dp0ci.sh"`, `"%%~dpIci.sh"`):
// BATCH_FOLDER_TAIL matches the end of the text before such a name (`n` and `x` add the script's own
// name). BATCH_FOLDER_NAME matches the part rootPathBefore reads back from a `/` after `%~`, with any
// dots after it (`%~dp0..\test`, `%~1\test`, `%%~fI\test`, `%%~R\test`, `%%~f_\test`); after cmd's
// `$PATH:` modifier (`%~dp$PATH:1\test`) it is the variable alone (BATCH_PATH_NAME), and
// BATCH_PATH_LEAD matches the `%~` and modifiers before the `$`.
const BATCH_FOLDER_TAIL = /(?:%~[ds]{0,2}p[ds]{0,2}\d|%%~[ds]{0,2}p[ds]{0,2}[a-z_])$/;
const BATCH_FOLDER_NAME = /^[fdpnxsatz]{0,12}[a-z0-9_]\.*$/;
const BATCH_PATH_NAME = /^[a-z0-9_]\.*$/;
const BATCH_PATH_LEAD = /%~[fdpnxsatz]{0,12}$/;
const BATCH_FOLDER_READ = 16;
// PowerShell's variable scopes and the drives a folder variable is read from (`$env:ROOT`,
// `$script:Root`), read lowercased.
const PWSH_SCOPE = /^(?:env|global|local|private|script|using|variable|workflow)$/;

// Whether the text before position `at` ends with a cmd batch argument's folder (BATCH_FOLDER_TAIL).
// It reads a fixed number of characters back, so a long line is read about once.
const afterBatchFolder = (text, at) => BATCH_FOLDER_TAIL.test(text.slice(Math.max(0, at - BATCH_FOLDER_READ), at));

// Whether a text read by pathText names a file: its base name (or, for a file with no extension, its
// path) in any case (Windows finds `Build.cmd` as `build.cmd`), not inside a longer name. A path or a
// folder before it, joined by `/` or `\` or a cmd batch argument's folder (`%~dp0`), does not matter,
// so a step's working directory cannot hide the script it runs.
function mentions(scanned, base) {
  const text = scanned.toLowerCase();
  const name = base.toLowerCase();
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const end = at + name.length;
    if ((at === 0 || !NAME_CHAR.test(text[at - 1]) || afterBatchFolder(text, at)) && (end === text.length || !NAME_CHAR.test(text[end]))) return true;
  }
  return false;
}

// What runs a file named on its own: a shell (by name, absolute path or Windows drive path), `source`
// or `.`, then any options (read lowercased): short or long flags (`-eu`, `--norc`, `+x`), the
// end-of-options marker `--`, or an option and its value word (`-o pipefail`, `-O extglob`,
// `--rcfile f`, pwsh's `-ExecutionPolicy Bypass`), except the word after a command option (`-c`,
// `-ec`, pwsh's `-Command`), which is code. A file read into a shell's standard input (`bash < test`,
// `bash -s <test`, `bash 0< test`) is run too, with the same options before the `<`, and so is one
// whose redirection starts its command (at the line start, after a command break, a keyword such as
// `then` or `{` (REDIRECT_START), or `exec`) when that command is a shell, past any wrappers (`sudo`,
// `env` and the like), their flags and `NAME=value` words (`< test bash`, `{ < test sudo bash; }`);
// a here-document (`<<`) is not. A shell may be named with Windows' `.exe` (`bash.exe`).
// runsFileBefore reads the words back from the file name, at most MAX_SHELL_WORDS of them: past that
// many options it counts the file as run, so a missed follow cannot hide there. Each mention reads at
// most MAX_READ characters of its line each way, and a read that reaches that bound counts the file as
// run too, so a long line is read a bounded amount per mention.
const RUNS_FILE = /^(?:(?:[a-z]:)?\/(?:[a-z0-9_.-]+\/)*)?(?:(?:(?:a|ba|da|k|z)?sh|pwsh)(?:\.exe)?|source|\.)$/;
const SHELL = /^(?:(?:[a-z]:)?\/(?:[a-z0-9_.-]+\/)*)?(?:(?:a|ba|da|k|z)?sh|pwsh)(?:\.exe)?$/;
const CAT = /^(?:(?:[a-z]:)?\/(?:[a-z0-9_.-]+\/)*)?cat$/;
const WRAPPER = /^(?:(?:[a-z]:)?\/(?:[a-z0-9_.-]+\/)*)?(?:sudo|doas|env|exec|command|nice|nohup|time)$/;
const ASSIGNMENT = /^[a-z_][a-z0-9_]*=/;
const SHELL_FLAG = /^(?:--?[a-z][a-z-]*|\+[a-z]+|--)$/;
const COMMAND_OPTION = /^(?:-[a-z]{0,3}c[a-z]{0,3}|--?command(?:withargs)?|-encodedcommand)$/;
const COMMAND_BREAK = /[;&|()]/;
// A word that ends a command, or a CI step's `run:` key, so the redirection after it starts the next
// command (`x && < test bash`, `run: < test bash`), and the keywords and `exec` that a command may
// follow (`if x; then < test bash; fi`, `{ < test bash; }`, `exec < test bash`).
const ENDS_COMMAND = /(?:[;&|(]|^run:)$/;
const REDIRECT_START = /^(?:if|then|do|else|elif|while|until|\{|!|exec|time)$/;
// A redirection's operator at the start of a word (`2>`, `2>&`, `&>`), and one that sends cat's output
// away from the pipe (`> out`, `1>out`, `>&2`, `&>log`); `2>/dev/null` and `2>&1` do not.
const REDIRECTION = /\d?[<>]>?&?|&>>?/y;
const STDOUT_REDIRECT = /^(?:1|&)?>/;
const MAX_SHELL_WORDS = 64;
const MAX_READ = 512;

// The words of a line read back from a position, at most MAX_READ characters: word() returns the word
// before the last one read, '' at the line start, or null once the read reaches its bound first.
function wordsBack(text, lineStart, at) {
  const floor = Math.max(lineStart, at - MAX_READ);
  let pos = at;
  return () => {
    while (pos > floor && /\s/.test(text[pos - 1])) pos -= 1;
    const stop = pos;
    while (pos > floor && !/\s/.test(text[pos - 1])) pos -= 1;
    return pos === floor && floor > lineStart ? null : text.slice(pos, stop);
  };
}

// The words of a line read forward from a position, at most MAX_READ characters, each up to a space or
// a command break: word() returns the next word, '' at a command break or the line end, or null once
// the read reaches its bound first.
function wordsAfter(text, lineEnd, from) {
  const end = lineEnd === -1 ? text.length : lineEnd;
  const stop = Math.min(end, from + MAX_READ);
  let pos = from;
  return () => {
    while (pos < stop && /\s/.test(text[pos])) pos += 1;
    const start = pos;
    while (pos < stop && !/\s/.test(text[pos]) && !COMMAND_BREAK.test(text[pos])) pos += 1;
    return pos === stop && stop < end ? null : text.slice(start, pos);
  };
}

// Whether the command read forward (word, from wordsAfter) is a shell, past any wrappers (`sudo`,
// `/usr/bin/env`, `exec` and the like), their flags and `NAME=value` words.
function shellAfter(word) {
  let wrapped = false;
  for (let read = 0; read < MAX_SHELL_WORDS; read += 1) {
    const current = word();
    if (current === null) return true;
    if (!current) return false;
    if (SHELL.test(current)) return true;
    if (WRAPPER.test(current) || ASSIGNMENT.test(current)) wrapped = true;
    else if (!wrapped || !SHELL_FLAG.test(current)) return false;
  }
  return true;
}

// Whether the words read back (word, from wordsBack) are a shell's options and then the shell.
function shellBefore(word) {
  let shell = word();
  for (let read = 0; shell !== null && SHELL_FLAG.test(shell) && read < MAX_SHELL_WORDS; read += 1) shell = word();
  return shell === null || SHELL.test(shell.split(COMMAND_BREAK).at(-1));
}

// Whether text[lineStart, at), a line's text before a file name, ends with what runs that file; for a
// redirection that starts its command, the words after the file name (from `end`) are that command.
function runsFileBefore(text, lineStart, lineEnd, at, end) {
  if (at === lineStart || !/[\s<]/.test(text[at - 1])) return false;
  const word = wordsBack(text, lineStart, at);
  let current = word();
  if (current === null) return true;
  if (current.endsWith('<')) {
    if (current.endsWith('<<')) return false;
    // Standard input's number before the `<` (`bash 0< test`) belongs to the redirection.
    current = /^0?<$/.test(current) ? word() : current.slice(0, -1);
    if (current === null) return true;
    // `$(< test)` is the file's text, as `$(cat test)` is.
    if (current.endsWith('$(') && substitutionRuns(current.slice(0, -2), word)) return true;
    if (!current || ENDS_COMMAND.test(current)) return shellAfter(wordsAfter(text, lineEnd, end));
    // A keyword may also be a shell's argument or option value (`bash -s if < test`), so with no
    // shell after the file the words before it are read as for any other `<`.
    if (REDIRECT_START.test(current) && shellAfter(wordsAfter(text, lineEnd, end))) return true;
  }
  for (let read = 0; read < MAX_SHELL_WORDS; read += 1) {
    if (current === null) return true;
    if (!current) return false;
    if (SHELL_FLAG.test(current)) {
      current = word();
      continue;
    }
    if (RUNS_FILE.test(current.split(COMMAND_BREAK).at(-1))) return true;
    if (COMMAND_BREAK.test(current)) return false;
    // Not a flag and not what runs the file: the value of the option before it, or the end.
    const before = word();
    if (before === null) return true;
    if (!SHELL_FLAG.test(before) || before === '--' || COMMAND_OPTION.test(before)) return false;
    current = word();
  }
  return true;
}

// Whether a `$(...)` substitution's output is code that runs, from `prefix`, the text glued before
// its `$(` (`<<<` or nothing), and the words read back before it (word, from wordsBack): eval's
// argument, the code word of a shell's command option (`bash -e -c`), or a shell's here-string
// (`bash <<< "$(cat test)"`).
function substitutionRuns(prefix, word) {
  let before = prefix;
  if (!before) {
    before = word();
    if (before === null || before === 'eval') return true;
    if (COMMAND_OPTION.test(before)) return shellBefore(word);
  }
  if (!before.endsWith('<<<')) return false;
  const glued = before.slice(0, -3);
  return glued ? SHELL.test(glued.split(COMMAND_BREAK).at(-1)) : shellBefore(word);
}

// Whether the file named at text[at, end) is read by cat (and its flags) into a shell on its line:
// piped (`cat test | bash`, `cat test 2>/dev/null | sudo bash -s`, `cat test | tee log | bash`), past
// cat's other words unless one sends its output elsewhere (STDOUT_REDIRECT), where any shell word in a
// later piped command counts, read up to a break other than a single `|`, at most MAX_SHELL_WORDS
// words; or as the code of a shell's command option, of eval or of a shell's here-string
// (`bash -c "$(cat test)"`, `eval "$(cat test)"`, `bash <<< "$(cat test)"`).
function catsIntoShell(text, lineStart, lineEnd, at, end) {
  if (at === lineStart || !/\s/.test(text[at - 1])) return false;
  const word = wordsBack(text, lineStart, at);
  let current = word();
  for (let read = 0; current !== null && SHELL_FLAG.test(current) && read < MAX_SHELL_WORDS; read += 1) current = word();
  if (current === null) return true;
  const command = current.split(COMMAND_BREAK).at(-1);
  if (!CAT.test(command)) return false;
  const glued = current.slice(0, -command.length);
  if (glued.endsWith('$(') && substitutionRuns(glued.slice(0, -2), word)) return true;
  const lineStop = lineEnd === -1 ? text.length : lineEnd;
  const stop = Math.min(lineStop, end + MAX_READ);
  let pos = end;
  let piped = false;
  for (let read = 0; read < MAX_SHELL_WORDS; read += 1) {
    while (pos < stop && /\s/.test(text[pos])) pos += 1;
    if (pos === stop) return stop < lineStop;
    // A single `|` pipes on to the next command; `||` is a command break, which ends the read.
    if (text[pos] === '|') {
      if (text[pos + 1] === '|') return false;
      piped = true;
      pos += 1;
      continue;
    }
    const start = pos;
    // A redirection's `&` (`2>&1`, `&>log`) is part of its word, not a command break.
    REDIRECTION.lastIndex = pos;
    if (!piped && REDIRECTION.test(text)) pos = Math.min(stop, REDIRECTION.lastIndex);
    while (pos < stop && !/\s/.test(text[pos]) && !COMMAND_BREAK.test(text[pos])) pos += 1;
    if (pos === stop && stop < lineStop) return true;
    if (pos === start) return false;
    const current = text.slice(start, pos);
    if (piped ? SHELL.test(current) : STDOUT_REDIRECT.test(current)) return piped;
  }
  return false;
}

// Whether text[lineStart, at), a line's text before a root-level file's name, ends with a path that
// can resolve to the repository root: a `/` after nothing a name holds (`./test`, `../test`,
// `${{ github.workspace }}/test`, `${DIR}/test`, `$(pwd)/test`, `` `pwd`/test ``, `%DIR%/test`,
// `~/test`, `/test`) or after a variable (`$DIR/test`, a pwsh scope or drive such as `$env:DIR/test`
// and `$script:Root/test` (PWSH_SCOPE), cmd's batch argument or for-loop variable folder
// `%~dp0../test` or `%%~fI/test` (BATCH_FOLDER_NAME), or one after cmd's `$PATH:` modifier
// `%~dp$PATH:1/test` (BATCH_PATH_NAME)). A folder or host name before the `/`
// (`src/test`, `%~dp0src/test`, `https://example.com/test`, `http://$host:8080/test`, `c:root/test`)
// names another file. The names read back stop at the `/` and the `:`, so a long line is read about
// once.
function rootPathBefore(text, lineStart, at) {
  if (at === lineStart || text[at - 1] !== '/') return false;
  let pos = at - 1;
  while (pos > lineStart && NAME_CHAR.test(text[pos - 1])) pos -= 1;
  const name = text.slice(pos, at - 1);
  if (!/[^.]/.test(name)) return true;
  if (text[pos - 1] === '$') return true;
  if (text[pos - 1] === '~' && text[pos - 2] === '%') return BATCH_FOLDER_NAME.test(name);
  if (text[pos - 1] !== ':') return false;
  let scope = pos - 1;
  while (scope > lineStart && /[a-z]/.test(text[scope - 1])) scope -= 1;
  if (text[scope - 1] !== '$') return false;
  const scopeName = text.slice(scope, pos - 1);
  if (scopeName === 'path' && BATCH_PATH_LEAD.test(text.slice(Math.max(lineStart, scope - 1 - BATCH_FOLDER_READ), scope - 1))) return BATCH_PATH_NAME.test(name);
  return PWSH_SCOPE.test(scopeName);
}

// Whether a text read by pathText runs a root-level file with no extension, whose path is its base
// name and so any word (`echo test`, `if test -f`): named by a path that can be the root
// (rootPathBefore, or right after cmd's `%~dp0`), after what runs a file (runsFileBefore), or read by
// cat into a shell (catsIntoShell), on its line. A shell finds no such file on PATH by the bare name.
// The line start moves forward with the matches, so a long line is read about once.
function runsRootFile(scanned, name) {
  const text = scanned.toLowerCase();
  const base = name.toLowerCase();
  let lineStart = 0;
  let lineEnd = text.indexOf('\n');
  for (let at = text.indexOf(base); at !== -1; at = text.indexOf(base, at + 1)) {
    while (lineEnd !== -1 && lineEnd < at) { lineStart = lineEnd + 1; lineEnd = text.indexOf('\n', lineStart); }
    const end = at + base.length;
    if (end !== text.length && NAME_CHAR.test(text[end])) continue;
    if (rootPathBefore(text, lineStart, at) || afterBatchFolder(text, at) || runsFileBefore(text, lineStart, lineEnd, at, end) || catsIntoShell(text, lineStart, lineEnd, at, end)) return true;
  }
  return false;
}

// Ignore globs: repo-relative, forward slashes; a part is `**` or plain characters with `*` for any
// run inside one folder name. Reasons are one line, 1 to 300 characters.
const GLOB_PART = /^(?:\*\*|[A-Za-z0-9._*-]+)$/;
const REASON = /^[^\r\n]{1,300}$/;
// An ignore's tool: a tool name as the findings give it, or script:<name> for a package.json script.
const IGNORE_TOOL = /^(?:[a-z][a-z0-9-]{0,39}|script:[A-Za-z0-9_.:-]{1,80})$/;

// Every problem with an ignore list; empty when usable. Default-deny: a list of { glob, tool?, reason }.
function ignoreErrors(ignores) {
  if (!Array.isArray(ignores)) return ['the unclaimed-test ignores must be a list'];
  const errors = [];
  const seen = new Set();
  ignores.forEach((entry, index) => {
    const label = `unclaimed-test ignore ${index + 1}`;
    const keys = entry && typeof entry === 'object' && !Array.isArray(entry) ? Object.keys(entry).sort().join(',') : '';
    if (keys !== 'glob,reason' && keys !== 'glob,reason,tool') {
      errors.push(`${label} must have exactly a glob and a reason, and optionally a tool`);
      return;
    }
    if (keys === 'glob,reason,tool' && (typeof entry.tool !== 'string' || !IGNORE_TOOL.test(entry.tool))) errors.push(`${label} needs a tool name as the findings give it (for a package.json script, script:<name>)`);
    const parts = typeof entry.glob === 'string' ? entry.glob.split('/') : [];
    if (!parts.length || parts.some((part) => !GLOB_PART.test(part) || part === '.' || part === '..' || (part.includes('**') && part !== '**'))) {
      errors.push(`${label} needs a repo-relative glob with forward slashes, plain names, * and **`);
    } else if (seen.has(ignoreLabel(entry))) errors.push(`${label}: ${ignoreLabel(entry)} is listed twice`);
    if (typeof entry.reason !== 'string' || !REASON.test(entry.reason) || !entry.reason.trim()) errors.push(`${label} needs a one-line reason`);
    seen.add(ignoreLabel(entry));
  });
  return errors;
}

// An ignore as findings name it: its glob, and its tool when it has one.
const ignoreLabel = (entry) => (entry.tool === undefined ? entry.glob : `${entry.glob} (${entry.tool})`);

// Whether an ignore answers a finding: its glob matches the finding's file, and a finding read from a
// line of the file's text needs the ignore to name its tool.
function answers(ignore, pattern, finding) {
  if (!pattern.test(finding.file)) return false;
  if (finding.line) return ignore.tool === finding.tool;
  return ignore.tool === undefined || ignore.tool === finding.tool;
}

// The regular expression for one ignore glob: `**` any folders (none included), `*` any characters
// but a slash.
function globPattern(glob) {
  const parts = glob.split('/').map((part) => (part === '**' ? null : part.split('*').map((piece) => piece.replace(/[.+?^${}()|[\]\\-]/g, '\\$&')).join('[^/]*')));
  let source = '';
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    if (part === null) source += last ? '.*' : '(?:[^/]+/)*';
    else source += last ? part : `${part}/`;
  });
  return new RegExp(`^${source}$`);
}

// Lines that end in a shell line continuation (a backslash, PowerShell's backtick or cmd.exe's caret)
// joined to the next, as the shell runs them; each joined line leaves an empty line behind, so later
// lines keep their numbers.
function joinContinued(text) {
  const out = [];
  let held = [];
  const flush = () => {
    if (!held.length) return;
    out.push(held.join(' '));
    for (let left = held.length - 1; left > 0; left -= 1) out.push('');
    held = [];
  };
  for (const line of text.split('\n')) {
    const trimmed = line.trimEnd();
    const continued = trimmed.endsWith('\\') || trimmed.endsWith('`') || trimmed.endsWith('^');
    held.push(continued ? trimmed.slice(0, -1) : line);
    if (!continued) flush();
  }
  flush();
  return out.join('\n');
}

// The text with every line break a plain LF and continued lines joined.
function joinedText(text) {
  return joinContinued(String(text).replace(/\r\n|[\r\u0085\u2028\u2029]/g, '\n').replace(/^\ufeff/, ''));
}

// The text as the scan reads it: joined, then quotes and backslashes gone.
function scanText(text) {
  return joinedText(text).replace(/["'`\\]/g, '');
}

// The text as Signal 4 reads the file names in it: joined, every backslash a `/` (a Windows path's
// folder separator), every backtick a space (a command substitution's edge, so `` `pwd`/test `` keeps
// the `/` after it apart from the name before it), then quotes gone.
function pathText(text) {
  return joinedText(text).replace(/\\/g, '/').replace(/`/g, ' ').replace(/["']/g, '');
}

// The 1-based line of a position in a scanned text.
const lineAt = (text, index) => text.slice(0, index).split('\n').length;

// The tools a whole-text scan finds, each once with its first line: [{ tool, line }].
function toolsIn(text, table) {
  const scanned = scanText(text);
  const found = new Map();
  for (const [pattern, tool] of table) {
    const match = pattern.exec(scanned);
    if (match && !found.has(tool)) found.set(tool, lineAt(scanned, match.index));
  }
  return [...found].map(([tool, line]) => ({ tool, line }));
}

// What follows the engine command's own arguments in a script: the text from the first shell
// separator (`&&`, `||`, `;`, `|`, `&`, a line break, `$(` or a backtick) on, or nothing.
function afterEngine(rest) {
  const at = rest.search(/[;|&\n`]|\$\(/);
  return at === -1 ? '' : rest.slice(at);
}

// Findings from one package.json: test-tool dependencies, a jest config key, test scripts that do not
// run the engine and scripts that run a test command.
function packageFindings(file, text, runs, engineCommand) {
  let json;
  try { json = JSON.parse(text); }
  catch { return [{ file, text: 'is not plain JSON, so its test scripts and test tools cannot be read' }]; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return [{ file, text: 'is not a JSON object, so its test scripts and test tools cannot be read' }];
  const findings = [];
  for (const key of DEPENDENCY_KEYS) {
    const deps = json[key];
    if (deps === undefined) continue;
    if (!deps || typeof deps !== 'object' || Array.isArray(deps)) {
      findings.push({ file, text: `${key} is not an object, so its test tools cannot be read` });
      continue;
    }
    for (const name of Object.keys(deps).sort()) {
      const scope = Object.keys(PACKAGE_SCOPES).find((prefix) => name.startsWith(prefix));
      const tool = Object.hasOwn(PACKAGE_TOOLS, name) ? PACKAGE_TOOLS[name] : scope ? PACKAGE_SCOPES[scope] : null;
      if (tool && !runs(tool)) findings.push({ file, tool, line: true, text: `${key} names test tool ${name} (${tool}), and no ${tool} runner piece is bound` });
    }
  }
  if (Object.hasOwn(json, 'jest') && !runs('jest')) findings.push({ file, tool: 'jest', line: true, text: 'holds a jest config, and no jest runner piece is bound' });
  const scripts = json.scripts;
  if (scripts !== undefined && (!scripts || typeof scripts !== 'object' || Array.isArray(scripts))) {
    findings.push({ file, text: 'scripts is not an object, so its test scripts cannot be read' });
  } else if (scripts) {
    for (const name of Object.keys(scripts).sort()) {
      const command = scripts[name];
      if (typeof command !== 'string') {
        findings.push({ file, tool: `script:${name}`, line: true, text: `script "${name}" is not a string, so it cannot be read` });
        continue;
      }
      // A script that starts with the engine command runs the engine; any command after it is still
      // read, from its first shell separator on, so the engine's own arguments (a test file or a
      // summary named after a test tool) are not read as a command.
      const engine = engineCommand && (command === engineCommand || command.startsWith(`${engineCommand} `));
      const tests = toolsIn(engine ? afterEngine(command.slice(engineCommand.length)) : command, TEST_COMMANDS);
      if (tests.length) findings.push({ file, tool: `script:${name}`, line: true, text: `script "${name}" runs ${tests.map((item) => item.tool).join(', ')} outside the shard engine` });
      else if (!engine && /^test(?::|$)/.test(name) && command !== NO_TEST_SCRIPT) findings.push({ file, tool: `script:${name}`, line: true, text: `script "${name}" is a test script that does not run the shard engine${engineCommand ? ` (${engineCommand})` : ''}` });
    }
  }
  return findings;
}

// The commands of a package.json's scripts, each a string; none when the file or its scripts cannot be
// read (packageFindings names that).
function packageCommands(text) {
  let json;
  try { json = JSON.parse(text); } catch { return []; }
  const scripts = json && typeof json === 'object' && !Array.isArray(json) ? json.scripts : null;
  if (!scripts || typeof scripts !== 'object' || Array.isArray(scripts)) return [];
  return Object.values(scripts).filter((command) => typeof command === 'string');
}

// Every unclaimed test in a repository, as sorted lines naming the file, and every problem with the
// ignores. paths: the tracked repo-relative paths; readText(path): a tracked file's text, or null when
// it cannot be read (a finding); claimed: the units the bound pieces claim; pieceIds: the bound
// pieces' ids; ignores: [{ glob, tool?, reason }]; engineCommand: the command that runs the shard engine,
// which a package.json test script may run; toolTests: [{ file, tool, text }], the tracked files a
// bound piece's own test tool would run as tests (a folder's packages for unittest), each a finding
// with its text until claimed.
function unclaimedTests({ paths, readText, claimed, pieceIds, ignores = [], engineCommand = null, toolTests = [] }) {
  const errors = ignoreErrors(ignores);
  if (errors.length) return errors;
  const units = new Set(claimed);
  const ids = new Set(pieceIds);
  const runs = (tool) => ids.has(tool);
  const read = (file) => {
    const text = readText(file);
    return typeof text === 'string' ? text : null;
  };
  const toolFiles = new Map(toolTests.map(({ file, text }) => [file, text]));
  const findings = [];
  // Signal 4 follows CI steps into the files they call: each tracked shell script whose name a CI file,
  // a package.json script or a script they call holds, each tracked file with no extension that one of
  // them names by its path (read only when it is a shell script), and every tracked Makefile once one
  // of them runs make. called maps each such file to the first file that calls it; each is read once.
  const scripts = [...paths].filter((file) => {
    const base = path.posix.basename(file);
    return SCRIPT_FILE.test(file) || MAKE_FILE.test(base) || NO_EXTENSION.test(base);
  }).sort();
  const called = new Map();
  const follow = (caller, text) => {
    const scanned = pathText(text);
    const make = MAKE_COMMAND.test(scanned);
    for (const file of scripts) {
      const base = path.posix.basename(file);
      if (called.has(file)) continue;
      if (MAKE_FILE.test(base) ? make : SCRIPT_FILE.test(file) ? mentions(scanned, base) : file.includes('/') ? mentions(scanned, file) : runsRootFile(scanned, file)) called.set(file, caller);
    }
  };
  for (const file of [...paths].sort()) {
    const base = path.posix.basename(file);
    if (!units.has(file)) {
      if (TEST_FILE_NAMES.some((pattern) => pattern.test(base))) findings.push({ file, text: 'is named like a test file, and no runner piece claims it' });
      else if (toolFiles.has(file)) findings.push({ file, text: toolFiles.get(file) });
    }
    for (const [pattern, tool] of CONFIG_NAMES) {
      if (pattern.test(base) && !runs(tool)) findings.push({ file, tool, text: `is a ${tool} test config, and no ${tool} runner piece is bound` });
    }
    const project = PROJECT_FILES.find(([pattern]) => pattern.test(base));
    const isPackage = base === 'package.json';
    const isCi = CI_FILE.test(file);
    if (!project && !isPackage && !isCi) continue;
    const text = read(file);
    if (text === null) {
      findings.push({ file, text: 'could not be read, so its tests cannot be checked' });
      continue;
    }
    if (isPackage) {
      findings.push(...packageFindings(file, text, runs, engineCommand));
      follow(file, packageCommands(text).join('\n'));
    }
    if (project) {
      for (const { tool, line } of toolsIn(text, project[1])) {
        if (!runs(tool)) findings.push({ file, tool, line, text: `line ${line} names test tool ${tool}, and no ${tool} runner piece is bound` });
      }
    }
    if (isCi) {
      for (const { tool, line } of toolsIn(text, TEST_COMMANDS)) findings.push({ file, tool, line, text: `line ${line} runs ${tool} tests outside the shard engine, so they run twice or unchecked` });
      follow(file, text);
    }
  }
  // A Map's loop also visits the files a script it reads calls, each once.
  for (const [file, caller] of called) {
    const text = read(file);
    if (text === null) {
      findings.push({ file, text: 'could not be read, so its tests cannot be checked' });
      continue;
    }
    // A file with no extension is a script only when its first line is a shell #! (not a Python or
    // JavaScript file, nor a file that only shares a path with a word).
    const base = path.posix.basename(file);
    if (!SCRIPT_FILE.test(file) && !MAKE_FILE.test(base) && !SHELL_SHEBANG.test(text.replace(/^\ufeff/, ''))) continue;
    for (const { tool, line } of toolsIn(text, TEST_COMMANDS)) findings.push({ file, tool, line, text: `line ${line} runs ${tool} tests outside the shard engine, so they run twice or unchecked (called from ${caller})` });
    follow(file, text);
  }
  const patterns = ignores.map((entry) => ({ entry, pattern: globPattern(entry.glob), used: false }));
  const lines = [];
  for (const finding of findings) {
    const ignore = patterns.find((item) => answers(item.entry, item.pattern, finding));
    if (ignore) ignore.used = true;
    else lines.push(`${finding.file} ${finding.text}${finding.line && finding.tool ? ` (ignore key: ${finding.tool})` : ''}`);
  }
  for (const item of patterns) if (!item.used) lines.push(`unclaimed-test ignore ${ignoreLabel(item.entry)} matches no finding; remove it`);
  return [...new Set(lines)].sort();
}

module.exports = Object.freeze({ CI_FILE, CONFIG_NAMES, TEST_COMMANDS, TEST_FILE_NAMES, globPattern, ignoreErrors, scanText, unclaimedTests });
