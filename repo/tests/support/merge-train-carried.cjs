'use strict';

// Shared helpers for the carried-member tests (toolkit-merge-train-carried*.test.cjs): a pull request
// whose head another member's head holds boards as "carried", and an open pull request the train
// holds but does not list (a stowaway) refuses build, join and land.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const train = require('../../scripts/toolkit-merge-train.cjs');
const { ADDED, FIXED, notesFile } = require('./merge-train-fixture.cjs');

const run = (f, ...args) => train.run(args, f.repo, f.opts);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// A commit on branch `name` made from `from`, with `files` and the branch's changelog fragment (a fix
// unless `notes` is given) written; returns its SHA.
function commitOn(f, name, from, files, notes = FIXED) {
  f.git('switch', '--quiet', '-C', name, from);
  for (const [rel, text] of Object.entries(files)) f.write(rel, text);
  f.write(notesFile(name), notes);
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', `work on ${name}`);
  const head = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  return head;
}

// Branch `name` made from `from`, with `ref` merged in and `files` written over the result (a
// conflict resolved by hand, as a builder does on its own branch); returns the merge commit.
function mergedOn(f, name, from, ref, files) {
  f.git('switch', '--quiet', '-C', name, from);
  spawnSync('git', ['merge', '--no-commit', '--no-ff', ref], { cwd: f.repo, encoding: 'utf8' });
  for (const [rel, text] of Object.entries(files)) f.write(rel, text);
  f.git('add', '--all');
  f.git('commit', '--quiet', '--no-edit', '-m', `merge ${ref} into ${name}`);
  const head = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  return head;
}

// A commit on main itself (main moves on).
function onMain(f, files) {
  f.git('switch', '--quiet', 'main');
  for (const [rel, text] of Object.entries(files)) f.write(rel, text);
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'main moves on');
  return f.git('rev-parse', 'HEAD');
}

// GitHub facts in find's --live format listing open pull requests: [number, head, body?], each opened by
// the signed-in account (the `viewer`).
function openPulls(f, name, pulls) {
  const file = path.join(f.root, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls: pulls.map(([number, sha, body = 'Change.\n']) => ({
    number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha, ref: `pr-${number}`, repo: { full_name: 'example/repo' } }, body,
  })) }));
  return file;
}

// build on main (or --onto), reading open pull requests from `live`; returns the result and the boarded manifest.
function buildTrain(f, members, { name = 'one', live = f.noTrains, onto = null, extra = {} } = {}) {
  const out = path.join(f.root, `${name}.json`);
  const result = run(f, 'build', '--manifest', f.manifestFile({ members, ...extra }, `${name}-in.json`), '--branch', `toolkit-train/${name}`,
    '--main', 'main', '--live', live, ...(onto ? ['--onto', onto] : []), '--out', out);
  return { result, out, manifest: fs.existsSync(out) ? read(out) : null };
}

// The train 1695 shape (2 Dec 2026): #1 (minor) conflicts with main, which moved after it branched;
// #2 (patch) is built on #1, merges main and resolves the conflict, so #2's head holds #1's.
function stowedPair(f) {
  const a = commitOn(f, 'pr-1', f.main, { 'a.txt': 'one\nTWO from 1\nthree\n' }, ADDED);
  onMain(f, { 'a.txt': 'one\nTWO on main\nthree\n' });
  const b = mergedOn(f, 'pr-2', a, 'main', { 'a.txt': 'one\nTWO from 1 and main\nthree\n', 'b.txt': 'b\n' });
  return { a, b };
}

// #1 (minor) at a1 then a2 (two commits), #2 (patch) built on a2: #2 lists first, so #1 is inside the train when it comes up.
function stackedPair(f) {
  const a1 = commitOn(f, 'pr-1', f.main, { 'a1.txt': 'a1\n' }, ADDED);
  const a2 = commitOn(f, 'pr-1', a1, { 'a2.txt': 'a2\n' }, ADDED);
  const b = commitOn(f, 'pr-2', a2, { 'b.txt': 'b\n' });
  return { a1, a2, b };
}

module.exports = { buildTrain, commitOn, mergedOn, onMain, openPulls, read, run, stackedPair, stowedPair };
