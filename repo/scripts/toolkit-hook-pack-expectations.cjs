'use strict';

// The hook test pack's expectations (repo/scripts/toolkit-hook-pack.cjs): the shape of a row's `expect`,
// what a call's context misses of it, and for check-expectations which rows changed meaning from base
// to head and which of them a pull request body explains.

const fs = require('node:fs');
const path = require('node:path');
const { knownBadHosts } = require('./toolkit-hook-pack-known-bad.cjs');

// What is wrong with one `expect` (a row's, or one host's in `expect_by_host`), as validate reports it.
function expectErrors(expect, label) {
  if (!expect || typeof expect !== 'object') return [`${label} must be an object`];
  const errors = [];
  if (!['allow', 'deny', 'ask'].includes(expect.decision)) errors.push(`${label}.decision must be allow, deny or ask`);
  if (expect.reason !== undefined && (typeof expect.reason !== 'string' || !/^[a-z0-9.-]+(?::failure)?$/.test(expect.reason))) errors.push(`${label}.reason is a hook name (the script file name without .cjs), with :failure when the host blocked because the hook itself failed`);
  for (const key of ['context_contains', 'context_excludes']) if (expect[key] !== undefined
    && (!Array.isArray(expect[key]) || !expect[key].length || expect[key].some(text => typeof text !== 'string' || !text.trim())
      || new Set(expect[key]).size !== expect[key].length)) errors.push(`${label}.${key} must list unique nonempty strings`);
  if (expect.granted !== undefined && (typeof expect.granted !== 'boolean' || expect.decision !== 'allow')) errors.push(`${label}.granted is true or false, with decision allow: whether a hook told the host "allow"`);
  if (expect.no_failure !== undefined && (expect.no_failure !== true || expect.decision !== 'allow')) errors.push(`${label}.no_failure is true, with decision allow: no hook the call reached failed (exited non-zero or hit its timeout)`);
  for (const key of Object.keys(expect)) if (!['decision', 'reason', 'granted', 'context_contains', 'context_excludes', 'no_failure'].includes(key)) errors.push(`${label} has unknown key ${key}`);
  return errors;
}

function contextProblems(expect, context = '') {
  const problems = [];
  for (const text of expect.context_contains || []) {
    if (context.split(text).length !== 2) problems.push('required context absent or duplicated');
  }
  for (const text of expect.context_excludes || []) if (context.includes(text)) problems.push('excluded context present');
  return problems;
}

// Rows whose meaning changed from base to head: removed, expect changed, or lowered to known-bad.
function expectationChanges(baseRows, headRows) {
  const head = new Map(headRows.map(row => [row.id, row]));
  const changes = [];
  for (const before of baseRows) {
    const after = head.get(before.id);
    if (!after) changes.push({ id: before.id, change: 'removed' });
    else if (knownBadHosts(after).some(host => !knownBadHosts(before).includes(host))) changes.push({ id: before.id, change: 'lowered to known-bad on a host where it passed' });
    else {
      const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => !BOOKKEEPING.has(key) && key !== 'family' && JSON.stringify(before[key]) !== JSON.stringify(after[key])).sort();
      if (changed.length) changes.push({ id: before.id, change: `${changed.join(', ')} changed` });
    }
  }
  return changes;
}

// The fields a row may change without a reason: its known-bad bookkeeping, which only moves toward
// passing once the lowering check above has run. Any other change (hosts, event, payload, fixture,
// fault, expectation, kind, source or note) can change what the row proves. A row's family is only
// the corpus file it sits in (the CI groups run every family), so moving a row unchanged to another
// file is no change either.
const BOOKKEEPING = new Set(['status', 'known_bad_on', 'lane', 'added', 'issue']);

// The rows a pull request body explains: each line under a "Pack changes" heading that names a row
// id followed by a reason.
function explainedRows(body) {
  const lines = String(body || '').replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex(line => /^#{1,6}\s*Pack changes\s*$/i.test(line.trim()));
  if (start === -1) return new Map();
  const explained = new Map();
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line.trim())) break;
    const match = /^\s*[-*]?\s*`?([A-Z][A-Za-z0-9._-]*)`?\s*[:\u2013-]\s*(\S.*)$/.exec(line);
    if (match) explained.set(match[1], match[2]);
  }
  return explained;
}

// What is wrong with the owner message a hook printed on `host`, or nothing: each line must name an owner step of
// that host's hook route (toolkit-<host>-hook-route.cjs ownerFault), whichever file printed it (INT-TK421-1733). A
// host with no route of its own is not checked.
function ownerMessageProblems(host, name, stdout) {
  const route = path.join(__dirname, `toolkit-${host}-hook-route.cjs`);
  if (!fs.existsSync(route)) return [];
  let output = null;
  try { output = JSON.parse(stdout); } catch { return []; }
  const line = require(route).ownerFault(output);
  return line === null ? [] : [`${name} showed the owner a message that names no owner step: ${String(line).slice(0, 160)}`];
}

module.exports = Object.freeze({ ownerMessageProblems, contextProblems, expectErrors, expectationChanges, explainedRows });
