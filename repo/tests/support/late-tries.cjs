'use strict';

// Runs of tries of one merge, for the late-count tests (toolkit-late-counts.test.cjs and toolkit-late-counts-row.test.cjs).
// A row is [what, the state, its tries, what this release says to each in turn, what main said]: `again`: run the same
// merge again, with no question; `card`: the owner is asked; `way out`: the Merge button is named; `goes`. SHOW=1 prints
// each answer; on a copy of main, BEFORE=1 checks the last column.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { userStateDirectory } = require('../../scripts/toolkit-user-state.cjs');
const { GitHubTransport } = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { judged, scene } = require('./train-owner-scene.cjs');

const SLOW = Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' });
// The transport's own answer where gh was stopped at the transport's limit, and where gh is not signed in.
const stopped = new GitHubTransport({ ghPath: process.execPath, timeoutMs: 30000, run: () => ({ status: null, stdout: '', stderr: '', error: SLOW }) });
const signedOut = new GitHubTransport({ ghPath: process.execPath, run: () => ({ status: 4, stdout: '', stderr: '' }) });

const notes = s => path.join(userStateDirectory(s.f.opts.registryOptions), 'merge-train');
const fresh = s => { fs.rmSync(notes(s), { recursive: true, force: true }); return s; };
const kind = text => (text === null ? 'goes' : /AskUserQuestion once|needs the user's typed approval/.test(text) ? 'card' : /run the same merge again/.test(text) && !/Merge button/.test(text) ? 'again' : /Merge button/.test(text) ? 'way out' : text.slice(0, 120));
// One try of the merge of #50: `stops` a read its own limit stops with time left, `fails` one GitHub answers with 502, `out`
// one gh is not signed in for, `left` the time of the whole call, `landing` the lone landing check.
function attempt(t, s, { stops, fails, out, left = 90000, landing, session = 'late-counts' } = {}) {
  const start = performance.now();
  let now = start;
  const mock = t.mock.method(globalThis.performance, 'now', () => now);
  const transport = { request: (method, endpoint, ...rest) => {
    if (stops?.test(endpoint)) { now += 30000; return stopped.request(method, endpoint); }
    if (out?.test(endpoint)) return signedOut.request(method, endpoint);
    return fails?.test(endpoint) ? { status: 502, json: null } : s.transport.request(method, endpoint, ...rest);
  } };
  try { return judged(s, { session, options: { transport, deadline: start + left, ...(landing && { loneLanding: landing }) } }); } finally { mock.mock.restore(); }
}

const train = () => fresh(scene('normal'));
// The folder of the notes cannot be made.
const noFolder = (s = train()) => { fresh(s); fs.mkdirSync(notes(s), { recursive: true }); fs.writeFileSync(path.join(notes(s), 'landing-questions'), 'a file'); return s; };

// A read its own limit stops, by what it asks.
const AT = at => ({ stops: at });

const run = places => { for (const [place, rows] of Object.entries(places)) test(place, async t => {
  for (const [what, make, tries, want, before] of rows) await t.test(what, t => {
    const s = make();
    const said = tries.map(given => kind(attempt(t, s, given))).join(' ');
    fresh(s);
    if (process.env.SHOW) console.log(`${what} | ${said}`);
    else assert.equal(said, process.env.BEFORE ? before : want);
  });
}); };

module.exports = { AT, SLOW, attempt, fresh, kind, noFolder, notes, run, train };
