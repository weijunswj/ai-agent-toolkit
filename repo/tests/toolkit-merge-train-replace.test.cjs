'use strict';

// #1030 row 153 (INT-TK1030-6, the owner, 22 Dec 2026): a rebuilt train's old pull request stayed open for the
// owner to close (train PR 2290, replaced by 2297). The train step close-replaced now closes it, and nothing else:
// only the open train of ours the rebuild named, once the new train is open and holds every member of the old one
// at the same or a newer reviewed head, or the reason one was left out is recorded. It comments, naming the new
// train, and leaves the branch.
// What it refuses to close is in toolkit-merge-train-replace-holds.test.cjs.
const assert = require('node:assert/strict');
const test = require('node:test');
const { PullRequestCalls } = require('../scripts/toolkit-merge-train-replace.cjs');
const { Calls, ME, pass, rebuilt } =require('./support/merge-train-replace-fixture.cjs');

test('row 153: the rebuild\'s step closes the train it replaces, says where every member is, and leaves the branch', t => {
  const { f, one, two, first, result, manifest, open, close } = rebuilt(t);
  assert.deepEqual(manifest.replaces, { pr: 50, branch: 'toolkit-train/one', head: first.result.head });
  assert.match(result.steps[0], /then close train #50, which this train replaces, with node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" close-replaced --manifest .*again\.json"? --pr <the new train's number>$/);
  const { result: answer, writes, calls } = close();
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.closed, 50);
  const comment = `Replaced by train #60, which was built again from this one, so this train pull request is closed. Nothing is merged here, and its branch stays.\n\nOn train #60: #1 at ${one.slice(0, 12)}, #2 at ${two.slice(0, 12)}.`;
  assert.deepEqual(writes, [['comment', 50, comment], ['close', 50]]);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), first.result.head, 'the old branch stays');
  // A run that stopped between the comment and the close says it once.
  const again = close({ comments: { 50: [{ body: comment, user: { login: ME }, author_association: 'OWNER', created_at: '2026-12-22T11:00:00Z' }] } });
  assert.deepEqual(again.writes, [['close', 50]]);
  // Closed already: nothing left to close.
  const gone = close({ pulls: open.filter(entry => entry.number !== 50), calls });
  assert.match(gone.result.problems[1], /^#50 is not open: it landed or was closed already$/);
});

test('row 153: either pull request that changed while the step ran holds the close', t => {
  const { open, close } = rebuilt(t);
  // Judging can take minutes on a busy computer. With the new train closed meanwhile, closing the old one left no train.
  for (const [number, change, said] of [
    [50, { merged: true }, /^#50 changed while this ran \(merged at /],
    [50, { head: 'c'.repeat(40) }, /^#50 changed while this ran \(open at cccccccccccc\)/],
    [60, { state: 'closed' }, /^#60 changed while this ran \(closed at /],
    [60, { head: 'c'.repeat(40) }, /^#60 changed while this ran \(open at cccccccccccc\)/],
    [60, { base: 'toolkit-train/one' }, /^#60 changed while this ran \(now based on toolkit-train\/one\)/],
    [60, { draft: true }, /^#60 changed while this ran \(now a draft\)/],
    [60, { body: 'No table any more.' }, /^#60 changed while this ran \(its body lists other members\)/],
  ]) {
    const calls = new Calls(open);
    Object.assign(calls.live.get(number), change);
    const late = close({ calls });
    assert.equal(late.result.ok, false, JSON.stringify([number, change]));
    assert.match(late.result.problems[1], said);
    assert.deepEqual(late.writes, [], 'no comment that says it was replaced either');
  }
});

test('row 153: a member on the new train at a newer head needs a review that stands there', t => {
  let newer;
  const { two, close, refuses } = rebuilt(t, (rows, f) => {
    f.git('switch', '--quiet', 'pr-2');
    f.write('c.txt', 'c, fixed\n');
    f.git('commit', '--quiet', '-am', 'a fix after review');
    newer = f.git('rev-parse', 'HEAD');
    f.git('switch', '--quiet', 'main');
    return rows.map(row => (row.pr === 2 ? { ...row, head: newer } : row));
  });
  const files = { 2: ['repo/scripts/c.cjs'] };
  refuses({ files, comments: { 2: [pass(two)] } }, new RegExp(`#2 boarded at ${newer.slice(0, 12)}, newer than ${two.slice(0, 12)} on the old train, and no review stands there: no review verdict comment for its head`));
  refuses({ files, comments: { 2: [{ ...pass(newer), user: { login: 'someone-else' } }] } }, /no review stands there/);
  const closed = close({ files, comments: { 2: [pass(newer)] } });
  assert.equal(closed.result.ok, true, JSON.stringify(closed.result));
  assert.match(closed.writes[0][2], new RegExp(`#2 at ${newer.slice(0, 12)}\\.$`));
});

test('row 153: the three GitHub calls: read the pull request, comment on it, close it, and a refused one says so', () => {
  const asked = [];
  const answers = { GET: { state: 'open', merged: false, draft: false, base: { ref: 'main' }, body: 'Text', head: { sha: 'a'.repeat(40) } }, POST: { id: 1 }, PATCH: { state: 'closed', merged: false, head: { sha: 'a'.repeat(40) } } };
  const calls = new PullRequestCalls('example/repo', { spawn: (file, args, { input } = {}) => { asked.push([file, ...args, input]); return { status: 0, stdout: JSON.stringify(answers[args[2]]) }; } });
  assert.deepEqual(calls.read(50), { state: 'open', head: 'a'.repeat(40), merged: false, draft: false, base: 'main', body: 'Text' });
  calls.comment(50, 'Replaced');
  assert.equal(calls.close(50).state, 'closed');
  assert.deepEqual(asked, [['gh', 'api', '-X', 'GET', 'repos/example/repo/pulls/50', undefined],
    ['gh', 'api', '-X', 'POST', 'repos/example/repo/issues/50/comments', '--input', '-', '{"body":"Replaced"}'],
    ['gh', 'api', '-X', 'PATCH', 'repos/example/repo/pulls/50', '--input', '-', '{"state":"closed"}']]);
  const refused = new PullRequestCalls('example/repo', { spawn: () => ({ status: 1, stderr: 'gh: Not Found (HTTP 404)' }) });
  assert.throws(() => refused.close(50), /^Error: PATCH pulls\/50 did not work: gh: Not Found \(HTTP 404\)$/);
});
