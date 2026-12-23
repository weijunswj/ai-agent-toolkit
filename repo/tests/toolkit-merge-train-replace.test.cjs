'use strict';

// #1030 row 153 (INT-TK1030-6, the owner, 22 Dec 2026): a rebuilt train's old pull request stayed open for the
// owner to close (train PR 2290, replaced by 2297). The train step close-replaced now closes it, and nothing else:
// only the open train of ours the rebuild named, once the new train is open and holds every member of the old one
// at the same or a newer reviewed head, or the reason one was left out is recorded. It comments, naming the new
// train, and leaves the branch.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { PullRequestCalls } = require('../scripts/toolkit-merge-train-replace.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');
const { G2_STAMP } = require('./support/landing-facts.cjs');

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

test('row 153: the rebuild\'s step closes the train it replaces, says where every member is, and leaves the branch', t => {
  const { f, one, two, first, result, manifest, open, close } = rebuilt(t);
  assert.deepEqual(manifest.replaces, { pr: 50, branch: 'toolkit-train/one', head: first.result.head });
  assert.match(result.steps[0], /then close train #50, which this train replaces, with node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" close-replaced --manifest .*again\.json --pr <the new train's number>$/);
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

// Train #50 on toolkit-train/one holds #1 and #2, and #3 and #4 are ready. `make` runs build with `pulls` open;
// `closes` runs close-replaced for new train #60 and gives what it wrote.
function beside(t) {
  const f = fixture(t);
  const heads = Object.fromEntries([[1, 'b'], [2, 'c'], [3, 'g'], [4, 'h']].map(([number, name]) => [number, f.branch(`pr-${number}`, { [`${name}.txt`]: `${name}\n` })]));
  const first = built(f, [f.member(1, heads[1]), f.member(2, heads[2])]);
  const old = pull(50, 'toolkit-train/one', first.result.head, bodyOf(read(first.out)));
  const members = Object.entries(heads).map(([number, head]) => pull(Number(number), `pr-${number}`, head));
  let files = 0;
  const file = value => { const name = path.join(f.root, `beside-${files += 1}.json`); fs.writeFileSync(name, JSON.stringify(value)); return name; };
  const live = pulls => file({ default_branch: 'main', viewer: ME, pulls: [...members, ...pulls] });
  const make = (numbers, pulls, branch, ...args) => {
    const out = path.join(f.root, `${branch}.json`);
    const input = f.manifestFile({ members: numbers.map(number => f.member(number, heads[number])) }, `${branch}-in.json`);
    return { out, result: train.run(['build', '--manifest', input, '--branch', `toolkit-train/${branch}`, '--main', 'main', '--live', live(pulls), '--out', out, ...args], f.repo, f.opts) };
  };
  const opened = (number, branch, made, base = 'main') => pull(number, `toolkit-train/${branch}`, made.result.head, bodyOf(read(made.out)), { base: { ref: base } });
  const closes = (manifest, pulls, main = 'main') => {
    const calls = new Calls([...members, ...pulls]);
    const answer = train.run(['close-replaced', '--manifest', file(manifest), '--pr', '60', '--main', main, '--live', live(pulls)], f.repo, { ...f.opts, pullCalls: calls });
    return { answer, writes: calls.writes };
  };
  return { f, heads, old, make, opened, closes };
}
const refusedClose = ({ answer, writes }, expected) => {
  assert.equal(answer.closed, null, JSON.stringify(answer));
  assert.deepEqual(writes, []);
  assert.match(answer.problems.join('\n'), expected);
};

test('row 153: a train that stacks on the one it names, or on a train above it, replaces nothing', t => {
  const { f, old, make, opened, closes } = beside(t);
  const holds = /this train stacks on train #50, the one --replaces names, or on a train above it, so it holds that train's commits and replaces nothing: rebuild it on the default branch \(build --replaces 50 with no --onto/;
  const replaces = { pr: 50, branch: 'toolkit-train/one', head: old.head.sha };
  // Named at the build: refused there, and no branch or manifest is made.
  const direct = make([1, 2, 3], [old], 'direct', '--onto', old.head.sha, '--replaces', '50');
  assert.equal(direct.result.ok, false);
  assert.match(direct.result.problems.join('\n'), holds);
  assert.equal(fs.existsSync(direct.out), false);
  assert.equal(f.git('branch', '--list', 'toolkit-train/direct'), '');
  // Named in the manifest afterwards: the close judges the branch itself, wherever the pull request is based.
  const stacked = make([3], [old], 'two', '--onto', old.head.sha);
  assert.equal(stacked.result.ok, true, JSON.stringify(stacked.result));
  refusedClose(closes({ ...read(stacked.out), replaces }, [old, opened(60, 'two', stacked)]), holds);

  // Train #55 stacks on #50, and the new one on #55.
  const above = opened(55, 'two', stacked, 'toolkit-train/one');
  assert.match(make([1, 2, 4], [old, above], 'over', '--onto', above.head.sha, '--replaces', '50').result.problems.join('\n'), holds);
  const third = make([4], [old, above], 'three', '--onto', above.head.sha);
  assert.equal(third.result.ok, true, JSON.stringify(third.result));
  const named = { ...read(third.out), replaces };
  refusedClose(closes(named, [old, above, opened(60, 'three', third)]), holds);
  refusedClose(closes(named, [old, above, opened(60, 'three', third, 'toolkit-train/two')]), /#60 is based on toolkit-train\/two, the branch of train #55, which stacks on the train it replaces/);
  // #50 took a joiner since, so the new train does not hold its head, only the commits before it.
  const joining = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: old.head.sha }, members: [f.member(3, f.git('rev-parse', 'pr-3'))] }, 'add.json');
  const joined = train.run(['join', '--manifest', path.join(f.root, 'boarded.json'), '--add', joining, '--main', 'main', '--live', f.noTrains], f.repo, f.opts);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  const grown = pull(50, 'toolkit-train/one', joined.head, bodyOf(read(path.join(f.root, 'boarded.json'))));
  refusedClose(closes({ ...named, replaces: { ...replaces, head: joined.head } }, [grown, opened(60, 'three', third)]), holds);
});

test('row 153: the new train is based on the default branch or on a train that is not the old one\'s', t => {
  const { f, old, make, opened, closes } = beside(t);
  const again = make([1, 2], [old], 'one-r2', '--replaces', '50');
  assert.equal(again.result.ok, true, JSON.stringify(again.result));
  refusedClose(closes(read(again.out), [old, opened(60, 'one-r2', again, 'release')]), /#60 is based on release, which is neither main nor the branch of an open train: change its base first \(gh pr edit 60 --base main\)/);
  // A main that holds the open train is not the default branch.
  refusedClose(closes(read(again.out), [old, opened(60, 'one-r2', again)], 'toolkit-train/one'), /--main holds train #50's head [0-9a-f]{12}, though that train is open/);

  // Rebuilt to stack on another open train: build prints its pull request lines, and the old one is closed.
  const other = make([3], [old], 'other', '--separate', 'its own change');
  assert.equal(other.result.ok, true, JSON.stringify(other.result));
  const tip = opened(70, 'other', other);
  const over = make([1, 2], [old, tip], 'one-r3', '--onto', tip.head.sha, '--replaces', '50');
  assert.equal(over.result.ok, true, JSON.stringify(over.result));
  assert.match(over.result.steps.join('\n'), /open its pull request as below, then close train #50[^]*\nopen this train's pull request against train #70's branch, not main: gh pr create --head toolkit-train\/one-r3 --base toolkit-train\/other /);
  const { answer, writes } = closes(read(over.out), [old, tip, opened(60, 'one-r3', over, 'toolkit-train/other')]);
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.deepEqual(writes.map(([what, number]) => [what, number]), [['comment', 50], ['close', 50]]);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), old.head.sha);
});

test('row 153: it closes nothing but the open train of ours that the rebuild named', t => {
  const { f, one, open, manifest, refuses, swap } = rebuilt(t);
  const { replaces } = manifest;
  refuses({ manifest: { replaces: undefined } }, /names no train this one replaces/);
  // A member, named by an edited manifest: a plain pull request is no train.
  refuses({ manifest: { replaces: { pr: 1, branch: 'pr-1', head: one } } }, /#1 is no open train pull request example-builder opened here/);
  // A member whose own body holds a train table is a member all the same.
  refuses({ manifest: { replaces: { pr: 1, branch: 'pr-1', head: one } }, pulls: swap(1, { body: open[2].body }) }, /#1 is a member of train #\d+, and a member is never closed/);
  refuses({ pr: 50 }, /--pr names #50, the train being replaced/);
  refuses({ pulls: swap(50, { user: { login: 'someone-else' } }) }, /#50 is no open train pull request example-builder opened here/);
  refuses({ pulls: swap(50, { user: { login: 'helper[bot]', type: 'Bot' } }) }, /#50 is no open train pull request example-builder opened here/);
  // The old train took a joiner since: its head is not the one the rebuild replaced.
  refuses({ pulls: swap(50, { head: { ...open[2].head, sha: 'c'.repeat(40) } }) }, /train #50 moved from [0-9a-f]{12} to cccccccccccc since this train was built/);
  refuses({ manifest: { replaces: { ...replaces, branch: 'toolkit-train/other' } } }, /#50 is on toolkit-train\/one, not toolkit-train\/other/);
  // The new train is not open yet, is a draft, is someone else's, sits on the old branch, or is not here.
  refuses({ pulls: open.filter(entry => entry.number !== 60) }, /the new train pull request #60 is not open here: open it first/);
  refuses({ pulls: swap(60, { draft: true }) }, /#60 is a draft/);
  refuses({ pulls: swap(60, { user: { login: 'someone-else' } }) }, /#60 is no open train pull request example-builder opened here/);
  refuses({ pulls: swap(60, { base: { ref: 'toolkit-train/one' } }) }, /#60 is based on toolkit-train\/one, the branch of the train it replaces/);
  refuses({ pulls: swap(60, { head: { ...open[3].head, sha: 'd'.repeat(40) } }) }, /#60's head dddddddddddd is not here: git fetch origin toolkit-train\/one-r2/);
  // Its branch holds a commit the manifest does not describe.
  f.git('switch', '--quiet', '-c', 'edited', 'toolkit-train/one-r2');
  f.write('extra.txt', 'extra\n');
  f.git('add', 'extra.txt');
  f.git('commit', '--quiet', '-m', 'by hand');
  const edited = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  refuses({ pulls: swap(60, { head: { ...open[3].head, sha: edited } }) }, /#60 at [0-9a-f]{12} does not verify as the train this manifest describes/);
  assert.throws(() => train.run(['close-replaced', '--manifest', f.manifestFile(manifest, 'm.json'), '--pr', '60', '--live', f.noTrains], f.repo, f.opts), /it reads GitHub itself: drop --live/);
});

test('row 153: a member the new train leaves out holds the close until its reason is recorded', t => {
  const { two, manifest, open, close, refuses, swap } = rebuilt(t, rows => rows.slice(0, 1));
  refuses({}, new RegExp(`#2 is on train #50 but not on #60, and nothing says why: board it, or add \\{ "pr": 2, "head": "${two}", "reason": "<why it was left out>" \\} to "ejected"`));
  // Taken off the old body's table, it is still on the old branch.
  refuses({ pulls: swap(50, { body: open[2].body.split('\n').filter(line => !line.startsWith('| #2 |')).join('\n') }) }, /#2 is on train #50 but not on #60/);
  const told = close({ manifest: { ejected: [...(manifest.ejected || []), { pr: 2, head: two, reason: 'its checks are red' }] } });
  assert.equal(told.result.ok, true, JSON.stringify(told.result));
  assert.match(told.writes[0][2], /On train #60: #1 at [0-9a-f]{12}\.\nLeft out: #2 \(its checks are red\)\.$/);
  // The new pull request's table still has to show what boarded.
  refuses({ pulls: swap(60, { body: open[3].body.replace('| #1 |', '| #9 |') }) }, /#60's body does not list #1 at [0-9a-f]{12}, where this train boarded it/);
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
