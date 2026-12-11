'use strict';

// The hook test pack's expectation check (repo/scripts/toolkit-hook-pack.cjs check-expectations): which
// rows changed meaning from base to head, and which of them a pull request body explains.

const { knownBadHosts } = require('./toolkit-hook-pack-known-bad.cjs');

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

module.exports = Object.freeze({ expectationChanges, explainedRows });
