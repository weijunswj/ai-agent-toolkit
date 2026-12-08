'use strict';

// The Python unittest runner piece of the test-split engine (repo/scripts/test-split/engine.cjs).
// A repository names the folders that hold its unittest files; the piece's units are the test*.py
// files directly in those folders (unittest's default pattern), and unittest-runner.py runs each
// unit in its own Python process, with the unit's folder first on the import path, and writes one
// result record per unit. These are stateless: the engine's TestRun owns the run folder and the
// child process.
//
// unittestPiece({ dirs, python }) gives the piece. dirs: repo-relative folders, forward slashes, no
// `.` or `..` parts; anything else is refused. python: the Python command, by default $PYTHON, else
// `python` on Windows and `python3` elsewhere.

const fs = require('node:fs');
const path = require('node:path');
const { readResults } = require('./node-test.cjs');

const RUNNER = path.join(__dirname, 'unittest-runner.py');
// unittest's default discovery pattern.
const NAMED_LIKE_A_TEST = /^test.*\.py$/;
// A file Python can import by its name.
const IMPORTABLE = /^[A-Za-z_][A-Za-z0-9_]*\.py$/;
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
    // Entries named like a test that would not run: not a regular file, or a name Python cannot
    // import. Every runner mode refuses to run while one exists.
    unitErrors(root) {
      const problems = [];
      for (const { entry, rel } of entries(root)) {
        if (!entry.isFile()) problems.push(`${rel} is not a regular file, so it would never run`);
        else if (!IMPORTABLE.test(entry.name)) problems.push(`${rel} needs a name Python can import: letters, digits and underscores`);
      }
      return problems.sort();
    },
    command({ files, concurrency, resultsFile }) {
      return { command: python, args: [RUNNER, '--results', resultsFile, '--jobs', String(concurrency), ...files] };
    },
    // Moving the clock is a node --test feature (test-clock-offset.cjs); a Python run refuses it.
    clockEnv() {
      throw new Error('The unittest piece cannot move the test clock; clock-ahead runs node --test units only.');
    },
    readResults,
    summaryFields() {
      return { python };
    },
  });
}

module.exports = Object.freeze({ RUNNER, defaultPython, dirsErrors, unittestPiece });
