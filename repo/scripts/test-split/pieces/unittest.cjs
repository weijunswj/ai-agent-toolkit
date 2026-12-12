'use strict';

// The Python unittest runner piece of the test-split engine (repo/scripts/test-split/engine.cjs).
// A repository names the folders that hold its unittest files; the piece's units are the test*.py
// files directly in those folders (unittest's default pattern). unittest-runner.cjs runs each unit from
// the repository root as `python -m unittest discover -v -s <folder> -p <file>`, so root imports,
// repo-relative files and module skips behave as under `discover -s <folder>`, and reads its counts
// from unittest's own summary. These are stateless: the engine's TestRun owns the run folder and the
// child process.
//
// unittestPiece({ dirs, python }) gives the piece. dirs: repo-relative folders, forward slashes, no
// `.` or `..` parts; anything else is refused. python: the Python command, by default $PYTHON, else
// `python` on Windows and `python3` elsewhere.

const fs = require('node:fs');
const path = require('node:path');
const { readResults } = require('./node-test.cjs');

const RUNNER = path.join(__dirname, 'unittest-runner.cjs');
// unittest's default discovery pattern.
const NAMED_LIKE_A_TEST = /^test.*\.py$/;
// A file Python can import by its name.
const IMPORTABLE = /^[A-Za-z_][A-Za-z0-9_]*\.py$/;
// A file discover runs: its default pattern test*.py in any case, and a name it can import (unittest's
// own VALID_MODULE_NAME: an ASCII letter or underscore, then word characters, Unicode ones included).
const DISCOVER_RUNS = /^test[\p{L}\p{N}_]*\.py$/iu;
// One folder name; starting with a letter, digit or underscore also keeps out `.` and `..`.
const DIR_PART = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

// Every problem with the dirs option; empty when it is usable. Default-deny: a non-empty list of
// repo-relative folders, each part plain letters, digits, dots, dashes and underscores.
function dirsErrors(dirs) {
  if (!Array.isArray(dirs) || dirs.length === 0) return ['dirs must be a non-empty list of folders'];
  const errors = [];
  const seen = new Set();
  dirs.forEach((dir, index) => {
    const parts = typeof dir === 'string' ? dir.split('/') : [];
    if (!parts.length || parts.some((part) => !DIR_PART.test(part))) {
      errors.push(`dirs ${index + 1} must be a repo-relative folder with forward slashes and plain names`);
    } else if (seen.has(dir)) errors.push(`dirs ${index + 1}: ${dir} is listed twice`);
    seen.add(dir);
  });
  return errors;
}

function defaultPython(env = process.env, platform = process.platform) {
  return env.PYTHON || (platform === 'win32' ? 'python' : 'python3');
}

// unittest's closing lines: `Ran <n> test(s) in <s>s`, then the status line, nothing after them.
const RAN_LINE = /^Ran (0|[1-9][0-9]*) tests? in [0-9]+\.[0-9]{3}s$/;
const STATUS_LINE = /^(OK|FAILED|NO TESTS RAN)(?: \(([a-z =,0-9]+)\))?$/;
const STATUS_PART = /^([a-z ]+)=(0|[1-9][0-9]*)$/;
// What each count in the status line adds to: a failed test, a skipped test or a passed one.
const STATUS_COUNTS = Object.freeze({ failures: 'failed', errors: 'failed', 'unexpected successes': 'failed', skipped: 'skipped', 'expected failures': 'passed' });
// A Python identifier, ASCII or not (PEP 3131): a start character or underscore, then continue
// characters; and a dotted name, read as loosely as an ASCII one always was (any dots after the start).
const IDENTIFIER = String.raw`[\p{ID_Start}_]\p{ID_Continue}*`;
const DOTTED = String.raw`[\p{ID_Start}_][\p{ID_Continue}.]*`;
// A verbose result header, `name (module.Class.name)` at the start of a line, or indented by two
// spaces for one subtest's result (Python 3.11 and later), so each skipped subtest is named.
const RESULT_HEAD = new RegExp(String.raw`^(?: {2})?(${IDENTIFIER}) \((${DOTTED})\)`, 'u');
// A doctest in a top-level module's own docstring: its header is the module name and empty brackets.
const MODULE_DOCTEST_HEAD = new RegExp(String.raw`^(${IDENTIFIER}) \(\)`, 'u');
// A skip result, on the header line or, for a test with a docstring, on the line after it.
const SKIPPED = / \.\.\. skipped (['"]).*\1$/;
// The loader's stand-in test for a module that did not import.
const NOT_IMPORTED = /\(unittest\.loader\._FailedTest[.)]/;

// A doctest header RESULT_HEAD cannot read, with the line after it: { full, name, id }, the doctest's
// full name and that name split at its last dot, or null. doctest prints a header as
// `<last part> (<the rest>)` and its description as `Doctest: <full name>`, then ` ... ` and the
// result; a part may hold any character (a __test__ key with a space or a dot, a non-ASCII function
// name), so the name is the one whose header is exactly this line, even when the name itself holds
// ` ... `.
function unplainDoctest(line, next) {
  if (typeof next !== 'string' || !next.startsWith('Doctest: ')) return null;
  const text = next.slice('Doctest: '.length);
  const ends = [];
  for (let at = text.indexOf(' ... '); at !== -1; at = text.indexOf(' ... ', at + 1)) ends.push(at);
  for (const full of [...ends.map((end) => text.slice(0, end)), text]) {
    const dot = full.lastIndexOf('.');
    const name = full.slice(dot + 1);
    const id = dot === -1 ? '' : full.slice(0, dot);
    if (line === `${name} (${id})`) return { full, name, id };
  }
  return null;
}

// The module whose doctests DocTestSuite skips under -OO (PYTHONOPTIMIZE=2), or null: its one stand-in
// test prints `Skipping tests from <module>` as its header and again, with the result, on the next line.
const OPTIMISED_SKIP = 'Skipping tests from ';
function optimisedSkip(line, next) {
  if (!line.startsWith(OPTIMISED_SKIP) || typeof next !== 'string' || !next.startsWith(`${line} ... `)) return null;
  return line.slice(OPTIMISED_SKIP.length);
}

// One unit's results from what `python -m unittest -v` wrote to stderr: { tests, passed, failed,
// skipped, skippedTests: [{ name, kind, suite }] }, or null when the text does not end with
// unittest's summary exactly as unittest writes it, or the module did not import. Default-deny: a
// changed line, an unknown or repeated count, or anything after the status line refuses. Only CRLF
// line ends are read as LF (Python writes them on Windows). A test that fails in several subtests
// counts once per failing subtest, as unittest's own summary does.
function readUnittestOutput(text) {
  if (typeof text !== 'string') return null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  if (lines.length < 3 || lines[lines.length - 2] !== '') return null;
  const status = STATUS_LINE.exec(lines[lines.length - 1]);
  const ran = RAN_LINE.exec(lines[lines.length - 3]);
  if (!status || !ran || lines.some((line) => NOT_IMPORTED.test(line))) return null;
  const tests = Number(ran[1]);
  const counts = { failed: 0, skipped: 0, passed: 0 };
  const seen = new Set();
  for (const part of status[2] === undefined ? [] : status[2].split(', ')) {
    const match = STATUS_PART.exec(part);
    if (!match || !Object.hasOwn(STATUS_COUNTS, match[1]) || seen.has(match[1])) return null;
    seen.add(match[1]);
    counts[STATUS_COUNTS[match[1]]] += Number(match[2]);
  }
  if (status[1] === 'OK' && counts.failed > 0) return null;
  if (status[1] === 'FAILED' && counts.failed === 0) return null;
  if (status[1] === 'NO TESTS RAN' && (tests !== 0 || status[2] !== undefined)) return null;
  const skippedTests = [];
  let current = null;
  const body = lines.slice(0, -3);
  body.forEach((line, index) => {
    const head = RESULT_HEAD.exec(line);
    if (head) current = { name: head[1], id: head[2] };
    else {
      // A doctest header RESULT_HEAD cannot read starts a new test too, so its skip is not named after
      // the test before it. Under -OO the stand-in is named by its header line, with no suite.
      const unplain = unplainDoctest(line, body[index + 1]);
      if (unplain) current = unplain;
      else if (optimisedSkip(line, body[index + 1]) !== null) current = { name: line, id: null };
    }
    if (current && SKIPPED.test(line)) {
      const parts = current.id === null ? [] : current.id.split('.');
      const suite = parts[parts.length - 1] === current.name ? parts[parts.length - 2] : parts[parts.length - 1];
      skippedTests.push({ name: current.name, kind: 'skip', suite: suite ? [suite] : [] });
      current = null;
    }
  });
  return { tests, passed: Math.max(0, tests - counts.failed - counts.skipped), failed: counts.failed, skipped: counts.skipped, skippedTests };
}

// A doctest's description line, right after its header: `Doctest: <full dotted name>`, then the
// result on the same line once the test ends.
const DOCTEST_DESCRIPTION = new RegExp(String.raw`^Doctest: (${DOTTED})(?: \.\.\. |$)`, 'u');
// A FunctionTestCase's result header: its class, then the function's name, never its module.
const FUNCTION_CASE_HEAD = /^unittest\.case\.FunctionTestCase \(([^)]*)\)(?: \.\.\. |$)/;
// A FunctionTestCase subclass's result header: the subclass's dotted name (its module, then its class
// name), then the function's name.
const FUNCTION_SUBCLASS_HEAD = new RegExp(String.raw`^(${IDENTIFIER}(?:\.${IDENTIFIER})+) \((${IDENTIFIER})\)(?: \.\.\. |$)`, 'u');
// A result at the end of a line: ` ... ` and one of the results unittest's verbose run writes.
const RESULT_TAIL = / \.\.\. (?:ok|FAIL|ERROR|expected failure|unexpected success|skipped (['"]).*\1)$/;
// The line that ends the results: the failure report and the summary each start after one.
const SEPARATOR = /^(?:={70}|-{70})$/;

// Whether a line starts with a result header the reader knows; next is the line after it.
function knownHead(line, next) {
  return RESULT_HEAD.test(line) || MODULE_DOCTEST_HEAD.test(line) || FUNCTION_CASE_HEAD.test(line) || FUNCTION_SUBCLASS_HEAD.test(line)
    || unplainDoctest(line, next) !== null || optimisedSkip(line, next) !== null || (typeof next === 'string' && next.startsWith('Doctest: '));
}

// The results before the first separator line whose header is in no shape the reader knows (a
// TestCase with its own __str__), as `unread result header <text>`: a line ending in a result that
// neither starts with a known header, nor is a doctest's description, nor follows a known header line
// that has no result yet (a test's docstring line). Such a test names no module, so it is named, never
// counted unseen in every unit that adds it. A line a test itself writes that ends like a result reads
// the same way, so that rare run is refused too: it fails loudly, never passes unseen.
function unreadHeads(lines) {
  const found = [];
  const end = lines.findIndex((line) => SEPARATOR.test(line));
  const results = end === -1 ? lines : lines.slice(0, end);
  results.forEach((line, index) => {
    if (!RESULT_TAIL.test(line) || knownHead(line, results[index + 1]) || line.startsWith('Doctest: ')) return;
    const before = results[index - 1];
    if (typeof before === 'string' && !before.includes(' ... ') && knownHead(before, line)) return;
    found.push(`unread result header ${line.slice(0, line.indexOf(' ... '))}`);
  });
  return found;
}
// A doctest's description line with its result, `Doctest: <name> ... <result>`, the name up to the
// first ` ... `: after a header no doctest reader took, a doctest that names no module (a DocFileSuite
// file: its header is the file's path, its name the file's base name).
const DOC_FILE_RESULT = /^Doctest: (.+?) \.\.\. /;

// What a run's verbose result headers name besides `module`'s own tests, sorted: `module <name>` for
// another module's tests, `doctest <full dotted name>` for another module's doctests, and, the unit's
// own or not, `function test <name>` for a FunctionTestCase and `doc file <name>` for a DocFileSuite
// file, whose headers name no module (`unittest.case.FunctionTestCase (<function>)`, and the file's
// path); `function test <class> (<function>)` for a FunctionTestCase subclass whose class is not the
// unit's own (its header is the class's dotted name, then the function's); and `unread result header
// <text>` for a result whose header is in no shape the reader knows (unreadHeads), such as a TestCase
// with its own __str__. Names are Python identifiers, ASCII or not. A test's id is
// module.Class.name (Python 3.11 and later) or module.Class (before); the module part may be dotted.
// An id of one part is a module itself: a module fixture's error (`setUpModule (test_m)`).
// unittest's stand-in for the unit's own module skipped at import (`unittest.loader.ModuleSkipped`,
// named after the module) is the unit's own. A doctest's header is its full name split at the last
// dot (`triple (pkg.lib)`, `lib (pkg)`, and `test_m ()` for a top-level module's own docstring), the
// same shape as a class's tests before Python 3.11; on every Python version its description line
// follows with the full name, which tells the two apart. The module cannot be split from a doctest's
// name (`pkg.lib.Klass.method`), so the doctest is named whole; `module` is a top-level name, so the
// unit's own doctests are `module` and the names below it. A doctest name that is not plain (a
// __test__ key with a space, a non-ASCII name) is read from its header and description together
// (unplainDoctest), and a module's doctests skipped under -OO by their one stand-in (optimisedSkip),
// so neither is counted unseen. One unit's run naming another module's
// tests (a package load_tests that ignores its pattern, a TestCase class imported from another
// module, or another module's doctests added by load_tests) would count those tests again in every
// unit that reaches them.
function otherModules(text, module) {
  const found = new Set();
  const own = (name) => name === module || name.startsWith(`${module}.`);
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  lines.forEach((line, index) => {
    const moduleDoctest = MODULE_DOCTEST_HEAD.exec(line);
    const head = moduleDoctest ? null : RESULT_HEAD.exec(line);
    if (!moduleDoctest && !head) {
      // A doctest whose name is not plain, or a module's doctests skipped under -OO, named the same way.
      const unplain = unplainDoctest(line, lines[index + 1]);
      const name = unplain ? unplain.full : optimisedSkip(line, lines[index + 1]);
      if (name !== null) {
        if (!own(name)) found.add(`doctest ${name}`);
        return;
      }
      // Tests whose header names no module, the unit's own or not: a FunctionTestCase, and a doctest
      // whose header is not its name split at a dot (a DocFileSuite file, headed by its path).
      // A FunctionTestCase subclass names its class's module: the unit's own when the class is.
      const functionCase = FUNCTION_CASE_HEAD.exec(line);
      const subclass = functionCase ? null : FUNCTION_SUBCLASS_HEAD.exec(line);
      const docFile = DOC_FILE_RESULT.exec(lines[index + 1] || '');
      if (functionCase) found.add(`function test ${functionCase[1]}`);
      else if (subclass) {
        if (!own(subclass[1])) found.add(`function test ${subclass[1]} (${subclass[2]})`);
      } else if (docFile) found.add(`doc file ${docFile[1]}`);
      return;
    }
    const description = DOCTEST_DESCRIPTION.exec(lines[index + 1] || '');
    const doctestName = moduleDoctest ? moduleDoctest[1] : `${head[2]}.${head[1]}`;
    if (moduleDoctest || (description && description[1] === doctestName)) {
      if (!own(doctestName)) found.add(`doctest ${doctestName}`);
      return;
    }
    const parts = head[2].split('.');
    const withName = parts[parts.length - 1] === head[1];
    const owner = parts.length === 1 ? parts[0] : parts.slice(0, withName ? -2 : -1).join('.');
    const suite = parts[parts.length - (withName ? 2 : 1)];
    if (owner === 'unittest.loader' && suite === 'ModuleSkipped' && head[1] === module) return;
    if (owner !== module) found.add(`module ${owner || head[2]}`);
  });
  for (const item of unreadHeads(lines)) found.add(item);
  return [...found].sort();
}

// The files in every package below a folder, as discover walks them: a sub-folder holding an
// __init__.py file, at each level. Keyed by lower-case name, since discover's -p match ignores case on
// Windows; values are repo-relative paths. A folder reached twice through a link is walked once.
function packageFilesBelow(folder, rel) {
  const byName = new Map();
  const seen = new Set();
  const statOrNull = (file) => {
    try { return fs.statSync(file); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  const walk = (abs, relDir, isTop) => {
    const real = fs.realpathSync(abs);
    if (seen.has(real)) return;
    seen.add(real);
    for (const name of fs.readdirSync(abs).sort()) {
      const child = path.join(abs, name);
      const stat = statOrNull(child);
      if (!stat) continue;
      if (stat.isFile() && !isTop) {
        const key = name.toLowerCase();
        byName.set(key, [...(byName.get(key) || []), `${relDir}/${name}`]);
      } else if (stat.isDirectory() && statOrNull(path.join(child, '__init__.py'))?.isFile()) {
        walk(child, `${relDir}/${name}`, false);
      }
    }
  };
  if (statOrNull(folder)?.isDirectory()) walk(folder, rel, true);
  return byName;
}

function unittestPiece({ dirs, python = defaultPython() } = {}) {
  const errors = dirsErrors(dirs);
  if (typeof python !== 'string' || !python) errors.push('python must name the Python command');
  if (errors.length) throw new Error(`The unittest piece is not usable:\n- ${errors.join('\n- ')}`);
  const folders = Object.freeze([...dirs]);

  // The entries named like a test in each folder; a folder that does not exist holds none.
  const entries = (root) => folders.flatMap((dir) => {
    let found;
    try { found = fs.readdirSync(path.join(root, ...dir.split('/')), { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return found.filter((entry) => NAMED_LIKE_A_TEST.test(entry.name)).map((entry) => ({ entry, rel: `${dir}/${entry.name}` }));
  });

  return Object.freeze({
    id: 'unittest',
    dirs: folders,
    python,
    // Every test*.py file directly in the folders, repo-relative with forward slashes, sorted.
    discover(root) {
      return entries(root).filter(({ entry }) => entry.isFile()).map(({ rel }) => rel).sort();
    },
    // The tracked files `discover -s <folder>` would run as tests, units or not, as { file, text }
    // with the unclaimed-tests finding's text: in a folder or in a package below it (each folder down
    // from it holding an __init__.py), a test*.py name Python can import, in any case, as discover's -p
    // match ignores case on Windows and it skips a name it cannot import (test-dash.py); and a
    // package's __init__.py that holds a load_tests, which discover runs whatever the modules it loads
    // are named. An __init__.py that cannot be read is named too, since its load_tests cannot be ruled
    // out. The check names each one no piece claims. paths: tracked repo-relative paths with forward
    // slashes; readText(path): a tracked file's text, or null.
    toolTests(paths, readText = () => null) {
      const tracked = new Set(paths);
      const found = [];
      for (const file of [...paths].sort()) {
        for (const dir of folders) {
          if (!file.startsWith(`${dir}/`)) continue;
          const parts = file.slice(dir.length + 1).split('/');
          const inPackages = parts.slice(0, -1).every((_, index) => tracked.has(`${dir}/${parts.slice(0, index + 1).join('/')}/__init__.py`));
          const name = parts[parts.length - 1];
          if (!inPackages) continue;
          if (DISCOVER_RUNS.test(name)) found.push({ file, text: 'is a file unittest would run as a test, and no runner piece claims it' });
          else if (name === '__init__.py' && parts.length > 1) {
            const text = readText(file);
            if (typeof text !== 'string') found.push({ file, text: 'is a package file unittest discover imports, and it could not be read, so its load_tests cannot be checked' });
            else if (/\bload_tests\b/.test(text)) found.push({ file, text: 'is a package whose load_tests unittest discover runs, and no runner piece claims the tests it loads' });
          }
          break;
        }
      }
      return found;
    },
    // Entries named like a test that would not run as one unit: not a regular file, a name Python
    // cannot import, or a name discover -p would also match in a package below the folder. Every
    // runner mode refuses to run while one exists.
    unitErrors(root) {
      const problems = [];
      for (const { entry, rel } of entries(root)) {
        if (!entry.isFile()) problems.push(`${rel} is not a regular file, so it would never run`);
        else if (!IMPORTABLE.test(entry.name)) problems.push(`${rel} needs a name Python can import: letters, digits and underscores`);
      }
      for (const dir of folders) {
        const below = packageFilesBelow(path.join(root, ...dir.split('/')), dir);
        for (const { entry, rel } of entries(root).filter((item) => path.posix.dirname(item.rel) === dir && item.entry.isFile())) {
          for (const other of below.get(entry.name.toLowerCase()) || []) {
            problems.push(`${rel} would also run ${other}, a file of the same name in a package below it; rename one`);
          }
        }
      }
      return problems.sort();
    },
    command({ files, concurrency, resultsFile }) {
      return { command: process.execPath, args: [RUNNER, '--results', resultsFile, '--jobs', String(concurrency), '--python', python, ...files] };
    },
    // No clockEnv: moving the clock is a node --test feature (test-clock-offset.cjs), so a run that
    // would move it over a unittest unit is refused before it starts.
    readResults,
    summaryFields() {
      return { python };
    },
  });
}

module.exports = Object.freeze({ RUNNER, defaultPython, dirsErrors, otherModules, readUnittestOutput, unittestPiece });
