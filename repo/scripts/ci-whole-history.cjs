#!/usr/bin/env node
'use strict';

// What only a clone with the whole history can answer, asked in the gate; the test jobs fetch one commit.
//
// Is the commit the repository map was last reviewed against one of this history?
//
// Does the whole history still come in time? Some CI jobs download all of it, because what they check is in old commits.
// GitHub can send slowly, and the history grows, so a limit that is enough today is too short one day, and a required
// check then goes red with nothing wrong in the change. The history is measured in the checkout this runs in, and the time
// is worked out from that size alone, never from the speed of the day: it fails WARN_WEEKS before the first job would run
// out of time at the slowest speed seen, so a slow day changes nothing.
//
//   node repo/scripts/ci-whole-history.cjs

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { workflowJobs } = require('./ci-test-shards.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const WORKFLOWS_REL = '.github/workflows';
const MAP_REL = 'repo/ARCHITECTURE.md';
// The slowest speed seen, in bytes a second, and what a job does besides its download, in seconds: the waits before a
// second and a third try, Node, the packages and the check itself.
const SLOWEST = 70000;
const REST_SECONDS = 300;
// The most the history grew in a week (the last week of December 2026; the four weeks to it brought 7.5 MB each).
const WEEK_BYTES = 15000000;
const WARN_WEEKS = 4;
// What GitHub gives a job that names no limit.
const NO_LIMIT_MINUTES = 360;

const mb = bytes => (bytes / 1000000).toFixed(1);
const secondsFor = bytes => Math.ceil(bytes / SLOWEST) + REST_SECONDS;
// The size at which a job of so many minutes has no time left.
const mostBytes = minutes => (minutes * 60 - REST_SECONDS) * SLOWEST;

// Each job of a workflow that fetches the whole history: { job, minutes }, its own limit or the shorter one of the step
// that fetches; minutes is NaN where a limit is no plain number.
const WHOLE = /^ {10}(["']?)fetch-depth\1\s*:\s*(["']?)0\2\s*(?:#.*)?$/m;
const minutesIn = (text, at) => {
  const limit = new RegExp(`^${at}timeout-minutes: *(.*)$`, 'm').exec(text)?.[1];
  return limit === undefined ? NO_LIMIT_MINUTES : /^\d+$/.test(limit) ? Number(limit) : NaN;
};
function wholeHistoryJobs(text) {
  return [...workflowJobs(text)].flatMap(([job, lines]) => {
    const steps = lines.split(/^(?= {6}- )/m).filter(step => WHOLE.test(step));
    return steps.length ? [{ job, minutes: Math.min(minutesIn(lines, ' {4}'), ...steps.map(step => minutesIn(step, ' {6}(?:- | {2})'))) }] : [];
  });
}

function jobsIn(root = ROOT) {
  const folder = path.join(root, ...WORKFLOWS_REL.split('/'));
  return fs.readdirSync(folder).filter(name => /\.ya?ml$/.test(name)).sort()
    .flatMap(file => wholeHistoryJobs(fs.readFileSync(path.join(folder, file), 'utf8')).map(found => ({ file, ...found })));
}

// Every job that would not get a history of this size, and the growth of the next weeks, in its time.
function timeErrors(jobs, bytes) {
  if (!(Number.isSafeInteger(bytes) && bytes > 0)) return ['the size of the history could not be read'];
  if (!jobs.length) return ['no job was found that fetches the whole history'];
  const soon = bytes + WARN_WEEKS * WEEK_BYTES;
  return jobs.filter(({ minutes }) => !(secondsFor(soon) <= minutes * 60)).map(({ file, job, minutes }) => (Number.isNaN(minutes)
    ? `${file} ${job}: its timeout-minutes is no plain number`
    : `${file} ${job}: ${minutes} minutes hold a history of ${mb(mostBytes(minutes))} MB at the slowest speed seen, and it has ${mb(bytes)} MB now; give the job at least ${Math.ceil(secondsFor(bytes + 26 * WEEK_BYTES + WARN_WEEKS * WEEK_BYTES) / 60)} minutes, or let it fetch less`));
}

const git = (root, args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });

// The bytes the commits up to HEAD, with their files, take in this checkout: in CI, what the checkout step downloaded.
function historyBytes(root = ROOT) {
  if (git(root, ['rev-parse', '--is-shallow-repository']).stdout?.trim() !== 'false') throw new Error('this checkout does not hold the whole history, so its size is not known: fetch full history');
  const said = git(root, ['rev-list', '--objects', '--disk-usage', 'HEAD']);
  if (said.status !== 0 || !/^\d+\s*$/.test(said.stdout)) throw new Error('git could not tell the size of the history');
  return Number(said.stdout);
}

// What is wrong with the commit the repository map names, as a list: under the short name written it must be one commit
// that HEAD has in its history. One of a branch that was never merged is in the clone too, and is not enough.
function mapErrors(root = ROOT) {
  const named = [...fs.readFileSync(path.join(root, ...MAP_REL.split('/')), 'utf8').matchAll(/Last reviewed against `main` `([0-9a-f]{7,40})`/g)].map(found => found[1]);
  if (!named.length) return [`${MAP_REL} does not name the commit it was last reviewed against`];
  return named.filter(commit => git(root, ['merge-base', '--is-ancestor', `${commit}^{commit}`, 'HEAD']).status !== 0).map(commit => `${MAP_REL} was last reviewed against ${commit}, which is not one commit of this history`);
}

function main({ root = ROOT, out = process.stdout, err = process.stderr } = {}) {
  let bytes, errors;
  try { bytes = historyBytes(root); errors = [...timeErrors(jobsIn(root), bytes), ...mapErrors(root)]; }
  catch (error) { errors = [error.message]; }
  if (errors.length) { err.write(`What the whole history shows:\n- ${errors.join('\n- ')}\n`); return 1; }
  out.write(`The whole history has ${mb(bytes)} MB: ${secondsFor(bytes)} seconds at the slowest speed seen, and every job that downloads it has the time. The commit the repository map names is in it.\n`);
  return 0;
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ NO_LIMIT_MINUTES, REST_SECONDS, SLOWEST, WARN_WEEKS, WEEK_BYTES, historyBytes, jobsIn, main, mapErrors, mostBytes, secondsFor, timeErrors, wholeHistoryJobs });
