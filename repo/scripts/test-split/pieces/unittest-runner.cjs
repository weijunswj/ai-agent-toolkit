#!/usr/bin/env node
'use strict';

// Runs Python unittest units for the unittest piece (unittest.cjs):
//
//   node unittest-runner.cjs --results <file> --jobs <n> --python <command> <unit>...
//
// Each unit (a repo-relative test*.py file) runs from the repository root as
// `<python> -m unittest discover -v -s <folder> -p <file>`, the way `discover -s <folder>` runs it, at
// most <n> at a time. unittest.cjs refuses a unit that discover would run together with a
// same-named file in a package below its folder. Its output is passed through once it finishes, and its counts are
// read from unittest's summary (readUnittestOutput). One result record per unit goes to <file>, plus
// one per skipped test; a unit whose output has no readable summary (it did not import, or something
// wrote after the summary), or whose results name another module's tests, tests that name no module
// or a result header in no shape the reader knows (otherModules), gets no record, so the engine reports it as missing and the run fails.
// Exits 0 only when every unit's Python exited 0 and every summary was read.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { otherModules, readUnittestOutput } = require('./unittest.cjs');

const USAGE = 'Usage: node unittest-runner.cjs --results <file> --jobs <n> --python <command> <unit>...';

function parseArgs(argv) {
  const options = { units: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (['--results', '--jobs', '--python'].includes(arg)) {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} needs a value. ${USAGE}`);
      index += 1;
      options[arg.slice(2)] = value;
    } else if (arg.startsWith('-')) throw new Error(`Unknown option ${arg}. ${USAGE}`);
    else options.units.push(arg);
  }
  if (!options.results || !options.python || !/^[1-9][0-9]?$/.test(options.jobs || '') || !options.units.length) throw new Error(USAGE);
  options.jobs = Number(options.jobs);
  return options;
}

// Runs one unit; resolves to { ok, lines } with the result records for it.
function runUnit(unit, { python, env, root }) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const out = [];
    const err = [];
    const child = spawn(python, ['-m', 'unittest', 'discover', '-v', '-s', path.posix.dirname(unit), '-p', path.posix.basename(unit)], { cwd: root, env, windowsHide: true });
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', (error) => {
      process.stderr.write(`${unit}: could not start ${python}: ${error.message}\n`);
      resolve({ ok: false, lines: [] });
    });
    child.on('close', (code) => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      const errText = Buffer.concat(err).toString('utf8');
      process.stdout.write(Buffer.concat(out));
      process.stderr.write(errText);
      const read = readUnittestOutput(errText);
      if (!read) {
        process.stderr.write(`${unit}: no readable unittest summary (the module did not import, or output followed the summary), so it has no result.\n`);
        resolve({ ok: false, lines: [] });
        return;
      }
      const module = path.posix.basename(unit, '.py');
      const others = otherModules(errText, module);
      if (others.length) {
        // An unread result header has two causes the reader cannot tell apart, so the message names both.
        const unread = others.some((item) => item.startsWith('unread result header '))
          ? ' An unread result header is a line holding ` ... ` in no shape the reader knows: the header of a TestCase with its own __str__, or a line a test wrote to stderr (a log message such as `Parsing ... done`). Keep unittest\'s own __str__, and keep ` ... ` out of what tests write to stderr, for example by capturing their logs with assertLogs.'
          : '';
        process.stderr.write(`${unit}: its run also ran tests outside module ${module}, or tests that name no module (${others.join(', ')}), so it has no result. Tests of another module would be counted again in every unit that reaches them: a package load_tests that ignores its pattern argument, a TestCase class imported from another module, or a load_tests that adds another module's doctests. A FunctionTestCase whose class is not this module's, a DocFileSuite file, or an unread result header names no module, so its owner is unknown. Make load_tests use its pattern and add only this module's doctests, import no TestCase class, and write FunctionTestCase and DocFileSuite tests as this module's TestCase methods or doctests.${unread}\n`);
        resolve({ ok: false, lines: [] });
        return;
      }
      const lines = read.skippedTests.map((item) => ({ skipped_test: { file: unit, ...item } }));
      lines.push({ file: unit, counts: { tests: read.tests, passed: read.passed, failed: read.failed, skipped: read.skipped, todo: 0, cancelled: 0 }, duration_ms: durationMs });
      resolve({ ok: code === 0, lines });
    });
  });
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  // Plain UTF-8 text without colour (FORCE_COLOR would colour the summary), and no bytecode files.
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', PYTHON_COLORS: '0' };
  const queue = [...options.units];
  let ok = true;
  const worker = async () => {
    while (queue.length) {
      const unit = queue.shift();
      const result = await runUnit(unit, { python: options.python, env, root: process.cwd() });
      if (!result.ok) ok = false;
      if (result.lines.length) fs.appendFileSync(options.results, result.lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.jobs, queue.length) }, worker));
  return ok ? 0 : 1;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, (error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 2; });
}

module.exports = Object.freeze({ main, parseArgs });
