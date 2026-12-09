#!/usr/bin/env node
'use strict';

// Runs a generic piece's units (generic.cjs):
//
//   node generic-runner.cjs --results <file> --jobs <n> --declaration <json> <unit>...
//
// Each unit (a repo-relative path) runs from the repository root as the declaration's command with
// `{file}` set to it, with no shell, at most <n> at a time. Its output is passed through once it
// finishes, and its counts are read with the declaration's count rule: a JUnit report the command
// wrote at the declared path (a report already there before the unit runs is never counted and is
// left alone; the report is removed once read), or the one output line the regex matches. One result
// record per unit goes to <file>, plus one per skipped test a JUnit report names; a unit with no
// readable count gets no record, so the engine reports it as missing and the run fails. Exits 0 only
// when every unit's command exited 0 and every count was read with at least one test and no failed
// test; 2 when the declaration is not usable.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { assertDeclaration, readJunit, readRegexCount } = require('./generic.cjs');

const USAGE = 'Usage: node generic-runner.cjs --results <file> --jobs <n> --declaration <json> <unit>...';
// The largest JUnit report read; a bigger one gives its unit no result.
const REPORT_MAX_BYTES = 64 * 1024 * 1024;

function parseArgs(argv) {
  const options = { units: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (['--results', '--jobs', '--declaration'].includes(arg)) {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} needs a value. ${USAGE}`);
      index += 1;
      options[arg.slice(2)] = value;
    } else if (arg.startsWith('-')) throw new Error(`Unknown option ${arg}. ${USAGE}`);
    else options.units.push(arg);
  }
  if (!options.results || !options.declaration || !/^[1-9][0-9]?$/.test(options.jobs || '') || !options.units.length) throw new Error(USAGE);
  options.jobs = Number(options.jobs);
  options.declaration = JSON.parse(options.declaration);
  assertDeclaration(options.declaration);
  return options;
}

const fill = (text, unit) => text.split('{file}').join(unit);

// Runs one unit; resolves to { ok, lines } with the result records for it.
function runUnit(unit, { declaration, root }) {
  return new Promise((resolve) => {
    const fail = (why) => {
      process.stderr.write(`${unit}: ${why}\n`);
      resolve({ ok: false, lines: [] });
    };
    const junit = declaration.count.junit === undefined ? null : fill(declaration.count.junit, unit);
    const report = junit && path.join(root, ...junit.split('/'));
    if (report && fs.existsSync(report)) {
      fail(`a report from an earlier run is at ${junit}, so this run would not prove anything; remove it and run again.`);
      return;
    }
    const [program, ...args] = declaration.command.map((arg) => fill(arg, unit));
    const started = process.hrtime.bigint();
    const out = [];
    const err = [];
    let failedToStart = false;
    const child = spawn(program, args, { cwd: root, shell: false, windowsHide: true });
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', (error) => {
      failedToStart = true;
      fail(`could not start ${program}: ${error.message}`);
    });
    child.on('close', (code) => {
      if (failedToStart) return;
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      const outText = Buffer.concat(out).toString('utf8');
      const errText = Buffer.concat(err).toString('utf8');
      process.stdout.write(outText);
      process.stderr.write(errText);
      let read;
      if (report) {
        let text = null;
        try {
          if (fs.statSync(report).size <= REPORT_MAX_BYTES) text = fs.readFileSync(report, 'utf8');
          fs.rmSync(report, { force: true });
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        read = readJunit(text);
        if (!read) { fail(`wrote no readable JUnit report at ${junit}, so it has no result.`); return; }
      } else {
        read = readRegexCount([outText, errText], declaration.count.regex);
        if (!read) { fail('printed no single line the count regex matches, or its counts do not add up, so it has no result.'); return; }
      }
      const lines = read.skippedTests.map((item) => ({ skipped_test: { file: unit, ...item } }));
      lines.push({ file: unit, counts: { tests: read.tests, passed: read.passed, failed: read.failed, skipped: read.skipped, todo: 0, cancelled: 0 }, duration_ms: durationMs });
      // The count decides as much as the exit code: a tool that exits 0 with failed tests, or with
      // none, fails its unit here, not only at the CI check.
      const countFails = read.failed > 0 || read.tests === 0;
      if (code === 0 && countFails) process.stderr.write(`${unit}: its command exited 0, but its count shows ${read.failed > 0 ? `${read.failed} failed test(s)` : 'no test'}, so the run fails.\n`);
      resolve({ ok: code === 0 && !countFails, lines });
    });
  });
}

async function main(argv = process.argv.slice(2)) {
  let options;
  try { options = parseArgs(argv); }
  catch (error) {
    process.stderr.write(`${error.message}\n`);
    return 2;
  }
  const queue = [...options.units];
  let ok = true;
  const worker = async () => {
    while (queue.length) {
      const unit = queue.shift();
      const result = await runUnit(unit, { declaration: options.declaration, root: process.cwd() });
      if (!result.ok) ok = false;
      if (result.lines.length) fs.appendFileSync(options.results, result.lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.jobs, queue.length) }, worker));
  return ok ? 0 : 1;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, (error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}

module.exports = Object.freeze({ main, parseArgs });
