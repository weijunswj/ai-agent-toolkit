'use strict';

// The node --test runner piece of the test-split engine (repo/scripts/test-split/engine.cjs): its
// units are the repo/tests/*.test.cjs files, it runs them with node --test and reads their counts and
// times from test-summary-reporter.cjs, one result record per file. These are stateless: the engine's
// TestRun owns the run folder and the child process.

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SCRIPTS = path.resolve(__dirname, '..', '..');
const REPORTER = path.join(SCRIPTS, 'test-summary-reporter.cjs');
const CLOCK_PRELOAD = path.join(SCRIPTS, 'test-clock-offset.cjs');
const TEST_DIR_REL = 'repo/tests';
const TEST_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.test\.cjs$/;

function testDirEntries(root) {
  return fs.readdirSync(path.join(root, ...TEST_DIR_REL.split('/')), { withFileTypes: true })
    .filter((entry) => entry.name.endsWith('.test.cjs'));
}

// Plain discovery: every repo/tests/*.test.cjs file, repo-relative with forward slashes, sorted.
function discover(root) {
  return testDirEntries(root)
    .filter((entry) => entry.isFile())
    .map((entry) => `${TEST_DIR_REL}/${entry.name}`)
    .sort();
}

// Entries named like a test that must not pass quietly: a name outside TEST_FILE, or a symlink or
// folder that discovery skips. Every runner mode refuses to run while one exists.
function unitErrors(root) {
  const errors = [];
  for (const entry of testDirEntries(root)) {
    const rel = `${TEST_DIR_REL}/${entry.name}`;
    if (!entry.isFile()) errors.push(`${rel} is not a regular file, so it would never run`);
    else if (!TEST_FILE.test(entry.name)) errors.push(`${rel} needs a name of letters, digits, dots, dashes and underscores that starts with a letter or digit`);
  }
  return errors.sort();
}

// node --test with the spec reporter on stdout and the summary reporter's records in resultsFile.
function command({ files, concurrency, resultsFile }) {
  return {
    command: process.execPath,
    args: [
      '--test', `--test-concurrency=${concurrency}`,
      '--test-reporter=spec', '--test-reporter-destination=stdout',
      `--test-reporter=${pathToFileURL(REPORTER).href}`, `--test-reporter-destination=${resultsFile}`,
      ...files,
    ],
  };
}

// The test processes load test-clock-offset.cjs, which moves Node's clock days ahead; the runner's
// own clock stays real.
function clockEnv(env, days) {
  // Inside NODE_OPTIONS quotes a backslash escapes the next character, so Windows paths double it.
  const preload = CLOCK_PRELOAD.replace(/[\\"]/g, (char) => `\\${char}`);
  return {
    NODE_OPTIONS: [env.NODE_OPTIONS, `--require "${preload}"`].filter(Boolean).join(' '),
    TOOLKIT_TEST_CLOCK_OFFSET_DAYS: String(days),
  };
}

function readResults(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function summaryFields() {
  return { node: process.version };
}

// A calendar date written into the source: an ISO date literal (YYYY-MM-DD) or a Date.UTC( call.
const PINNED_DATE = /\b(19|20)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?!\d)|\bDate\.UTC\(/;
// A helper loaded by a relative ./ or ../ path ending in .cjs.
const LOCAL_REQUIRE = /require\((['"])(\.\.?\/[^'"]+\.cjs)\1\)/g;

// The test files that pin a calendar date, in the file or in a repo/tests helper it loads, directly
// or through other helpers (such as a fake clock). The clock-ahead run (run-tests.cjs --clock-ahead)
// runs these with Node's clock moved forward: a test that pins a date but lets the code under test
// read the real clock passes on the day it lands and fails once the real date moves past it. A file
// that pins no date cannot hold that mistake, so the run leaves it out. readText returns a
// repo-relative file's text, or null when it does not exist.
function dateBoundUnits(discovered, readText) {
  const texts = new Map();
  const text = (file) => {
    if (!texts.has(file)) texts.set(file, readText(file));
    return texts.get(file);
  };
  const helpersOf = (file) => [...(text(file) || '').matchAll(LOCAL_REQUIRE)]
    .map((match) => path.posix.normalize(path.posix.join(path.posix.dirname(file), match[2])))
    .filter((helper) => helper.startsWith(`${TEST_DIR_REL}/`) && !helper.endsWith('.test.cjs'));
  return discovered.filter((file) => {
    const seen = new Set([file]);
    const queue = [file];
    while (queue.length) {
      const next = queue.shift();
      if (PINNED_DATE.test(text(next) || '')) return true;
      for (const helper of helpersOf(next)) if (!seen.has(helper)) { seen.add(helper); queue.push(helper); }
    }
    return false;
  });
}

module.exports = Object.freeze({
  id: 'node-test',
  CLOCK_PRELOAD,
  TEST_DIR_REL,
  clockEnv,
  command,
  dateBoundUnits,
  discover,
  readResults,
  summaryFields,
  unitErrors,
});
