'use strict';

// What the tests of a rebuilt train closing the one it replaces share (#1030 row 153): pull requests and GitHub's answers
// in memory, and a train built again.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const train = require('../../scripts/toolkit-merge-train.cjs');
const { fixture, built } = require('./merge-train-fixture.cjs');
const { G2_STAMP } = require('./landing-facts.cjs');

const ME = 'example-builder';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const bodyOf = manifest => train.body(train.checkManifest(manifest));
const pull = (number, ref, head, body = 'Change.\n\nUAT: NOT_REQUIRED (internal)\n', extra = {}) => ({ number, draft: false, user: { login: ME, type: 'User' }, base: { ref: 'main' },
  head: { ref, sha: head, repo: { full_name: 'example/repo' } }, body, ...extra });
const pass = head => ({ body: `Toolkit-G2: PASS ${head} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0`, user: { login: ME }, author_association: 'OWNER', created_at: '2026-12-22T10:00:00Z' });

// What close-replaced asks of GitHub, in memory: the pull requests' live state, and every write.
class Calls {
  constructor(pulls) { this.live = new Map(pulls.map(entry => [entry.number, { state: 'open', head: entry.head.sha, merged: false, draft: entry.draft, base: entry.base.ref, body: entry.body }])); this.writes = []; }
  read(number) { return { ...this.live.get(number) }; }
  comment(number, body) { this.writes.push(['comment', number, body]); }
  close(number) { this.writes.push(['close', number]); this.live.get(number).state = 'closed'; return this.read(number); }
}

// Train #50 on toolkit-train/one holds #1 and #2; main moved; the train was built again as #60 with --replaces 50.
// `members(rows)` gives the rebuild's member entries.
function rebuilt(t, members = rows => rows) {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one), f.member(2, two)]);
  f.write('m.txt', 'main moves on\n');
  f.git('add', 'm.txt');
  f.git('commit', '--quiet', '-m', 'main moves on');
  const old = pull(50, 'toolkit-train/one', first.result.head, bodyOf(read(first.out)));
  const liveFile = (name, value) => { const file = path.join(f.root, `${name}.json`); fs.writeFileSync(file, JSON.stringify({ default_branch: 'main', viewer: ME, ...value })); return file; };
  const out = path.join(f.root, 'again.json');
  const input = path.join(f.root, 'again-in.json');
  fs.writeFileSync(input, JSON.stringify({ ...read(first.out), members: members(read(first.out).members, f) }));
  const result = train.run(['build', '--manifest', input, '--branch', 'toolkit-train/one-r2', '--replaces', '50', '--main', 'main', '--live', liveFile('before', { pulls: [old] }), '--out', out], f.repo, f.opts);
  assert.equal(result.ok, true, JSON.stringify(result));
  const manifest = read(out);
  const fresh = pull(60, 'toolkit-train/one-r2', result.head, bodyOf(manifest));
  const heads = new Map(manifest.members.map(member => [member.pr, member.head]));
  const open = [pull(1, 'pr-1', heads.get(1) || one), pull(2, 'pr-2', heads.get(2) || two), old, fresh];
  // Runs close-replaced with `change` made to the manifest and the open pull requests; { result, writes }.
  const close = ({ manifest: other = {}, pulls = open, pr = 60, comments = {}, files = {}, calls = new Calls(pulls) } = {}) => {
    const file = path.join(f.root, 'closing.json');
    fs.writeFileSync(file, JSON.stringify({ ...manifest, ...other }));
    const answer = train.run(['close-replaced', '--manifest', file, '--pr', String(pr), '--main', 'main', '--live', liveFile('after', { pulls, comments, files })], f.repo, { ...f.opts, pullCalls: calls });
    return { result: answer, writes: calls.writes, calls };
  };
  const refuses = (change, expected) => {
    const { result: answer, writes } = close(change);
    assert.equal(answer.ok, false, JSON.stringify(answer));
    assert.equal(answer.closed, null);
    assert.equal(answer.problems[0], 'nothing was closed');
    assert.match(answer.problems.join('\n'), expected);
    assert.deepEqual(writes, [], 'a refusal writes nothing');
  };
  const swap = (number, change) => open.map(entry => (entry.number === number ? { ...entry, ...change } : entry));
  return { f, one, two, first, result, manifest, open, close, refuses, swap };
}

module.exports = { bodyOf, Calls, ME, pass, pull, read, rebuilt };
