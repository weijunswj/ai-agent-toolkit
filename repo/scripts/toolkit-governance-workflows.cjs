'use strict';

// Whether GitHub runs the Toolkit workflows a governed repository carries (INT-TK421-1738 point 10). A
// workflow file on the default branch does nothing while GitHub has that workflow, or all of GitHub Actions,
// switched off, so the Cloud workflows and Guards rows (toolkit-governance-summary.cjs) say ON only when this
// read shows each one active. The failure it prevents: both rows said ON from the files alone.

const childProcess = require('node:child_process');
const path = require('node:path');

// Where each one is, by the workflow's name: the one home of these paths, for the copies and the security
// settings too. This file requires no other Toolkit module, so any of them can read it.
const FILES = Object.freeze({
  programmeSweep: '.github/workflows/toolkit-programme-sweep.yml', sweepGate: '.github/workflows/toolkit-programme-sweep-gate.yml',
  personalDataSweep: '.github/workflows/personal-data-sweep.yml', personalDataGuard: '.github/workflows/personal-data-guard.yml',
  dependencyAutoMerge: '.github/workflows/dependency-auto-merge.yml', plainText: '.github/workflows/plain-text.yml',
});
// The cloud workflows and guards, by the file that shows each one (`main`: only where the default branch is
// main). `installer`: the plain-text check, which its own installer adds where it has no settings yet.
const WORKFLOW_FILES = Object.freeze([
  { name: 'programme sweep', file: FILES.programmeSweep, main: true },
  { name: 'sweep gate', file: FILES.sweepGate, main: true },
  { name: 'personal data sweep', file: FILES.personalDataSweep },
  { name: 'dependency auto-merge', file: FILES.dependencyAutoMerge },
]);
const GUARD_FILES = Object.freeze([
  { name: 'plain-text check', file: FILES.plainText, installer: true },
  { name: 'personal data guard', file: FILES.personalDataGuard },
]);

const PAGE = 100;
const MAX_PAGES = 5;

// `ghJson` is toolkit-governance-ruleset.cjs ghJson, passed in.
// What GitHub says: { ok: true, actions (whether GitHub Actions is on here), workflows: [{ path, state }] }
// or { ok: false, reason }. Reading whether Actions is on needs admin rights, as the protection rows do.
function ghWorkflowReader(slug, { ghJson, spawn = childProcess.spawnSync }) {
  const actions = ghJson([`repos/${slug}/actions/permissions`], spawn);
  if (!actions.ok) return actions;
  if (typeof actions.value?.enabled !== 'boolean') return { ok: false, reason: 'gh-output-invalid' };
  if (!actions.value.enabled) return { ok: true, actions: false, workflows: [] };
  const workflows = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const read = ghJson([`repos/${slug}/actions/workflows?per_page=${PAGE}&page=${page}`], spawn);
    if (!read.ok) return read;
    if (!Array.isArray(read.value?.workflows)) return { ok: false, reason: 'gh-output-invalid' };
    workflows.push(...read.value.workflows.map(item => ({ path: String(item?.path || ''), state: String(item?.state || '') })));
    if (read.value.workflows.length < PAGE) return { ok: true, actions: true, workflows };
  }
  return { ok: false, reason: 'gh-output-invalid' };
}

// Switches one workflow on at GitHub: { ok } or { ok: false, reason }. Its caller reads it back.
function ghWorkflowWriter(slug, file, { ghJson, spawn = childProcess.spawnSync }) {
  return ghJson(['-X', 'PUT', `repos/${slug}/actions/workflows/${encodeURIComponent(path.posix.basename(file))}/enable`], (command, args, options) => {
    // A 204 has no body: read it as an empty object.
    const result = spawn(command, args, options);
    return result && result.status === 0 && !String(result.stdout || '').trim() ? { ...result, stdout: '{}' } : result;
  });
}

// The read, for the rows: { unread: reason } or { actions, active: Set of files GitHub runs,
// off: [{ name, file }] (Toolkit's own workflows GitHub has switched off) }.
function workflowState(slug, { ghJson, reader = name => ghWorkflowReader(name, { ghJson }) }) {
  let read;
  try { read = reader(slug); } catch { read = null; }
  if (!read || read.ok !== true) return { unread: read?.reason || 'reader-failed' };
  const stateOf = new Map((read.workflows || []).map(item => [item.path, item.state]));
  const off = [...WORKFLOW_FILES, ...GUARD_FILES].map(entry => ({ name: entry.name, file: entry.file })).filter(entry => /^disabled/.test(stateOf.get(entry.file) || ''));
  return { actions: read.actions === true, active: new Set([...stateOf].filter(([, state]) => state === 'active').map(([file]) => file)), off: read.actions === true ? off : [] };
}

module.exports = Object.freeze({ WORKFLOW_FILES, GUARD_FILES, FILES, ghWorkflowReader, ghWorkflowWriter, workflowState });
