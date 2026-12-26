'use strict';

// Each place where keeping the two kinds of landing apart lets a change through, skips one or takes two as the same,
// with inputs that meet its condition as written and must still be refused, asked about or shown: a plain one, a second
// ask behind the first, a second one open, and its read failing. The failure this prevents: listed work landing on a
// train that asks nobody, or work that asks nobody held up by a landing turn that is not one.
// Without this change none of them was stopped: build and join took any mix, and no train had a turn. Asked of the
// class the train tool, the lone landing check and find all ask (toolkit-landing-kinds.cjs), so many inputs fit one file.

const assert = require('node:assert/strict');
const test = require('node:test');

const finder = require('../scripts/toolkit-merge-train-finder.cjs');
const { LandingKinds } = require('../scripts/toolkit-landing-kinds.cjs');
const { TURN_MINUTES, turnComment } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { green, sha } = require('./support/landing-facts.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { VIEWER, world } = require('./support/landing-kinds-world.cjs');

const MINUTE = 60000;
const WORD = 'Always ask: Who can sign in';

// `w`, with more pull requests on it: `add(number, head, files, { body, login })` gives its row.
function open(t, options) {
  const w = world(t, options);
  const { f } = w;
  const start = f.git('rev-parse', 'main');
  const more = new Map();
  const row = pr => ({ pr, head: more.get(pr)?.head || w.heads[pr] });
  const add = (pr, head, files, { body = '', login = VIEWER, branch = `pr-${pr}`, base = 'main', said = [] } = {}) => {
    more.set(pr, { head, files, body, login, branch, base, said });
    return { ...row(pr), branch, base };
  };
  // The kinds as a train command reads them, with every pull request above open; `edit` changes GitHub's answers,
  // `over` the class's own arguments.
  const kinds = ({ edit = () => {}, facts: change = facts => facts, ...over } = {}) => {
    const live = w.live({ ready: [2, 3, 4, 5], edit: value => {
      for (const [pr, entry] of more) {
        value.pulls.push({ number: pr, draft: false, user: { login: entry.login }, base: { ref: entry.base }, head: { ref: entry.branch, sha: entry.head, repo: { full_name: 'example/repo' } }, body: `Change.\n\n${entry.body}` });
        value.comments[pr] = [...w.verdict(entry.head), ...entry.said];
        value.files[pr] = entry.files;
        Object.assign(value.checks, checkFacts.liveAll([[entry.head, green]]).checks);
      }
      edit(value);
    } });
    const facts = change(new finder.LiveFacts(live, 'example/repo'));
    return new LandingKinds({ cwd: f.repo, facts, pulls: facts.pulls(), account: facts.viewer(), branch: 'main', registryOptions: f.opts.registryOptions, finder,
      main: () => facts.mainChecks('main'), failed: () => false, ...over });
  };
  return { w, f, start, row, add, kinds };
}

test('one train is let through as of one kind: what must still be kept apart', t => {
  const { f, w, start, row, add, kinds } = open(t);
  const renamed = f.commitOn('login', start, { 'plain/one.txt': 'x\n' });
  const members = {
    'a listed file': row(3),
    'the list\'s folder in other letters': add(11, f.commitOn('pr-11', start, { 'Auth/x.ts': 'x\n' }), ['Auth/x.ts']),
    'a listed file behind six others': add(12, f.commitOn('pr-12', start, { 'a1.txt': 'x\n', 'a2.txt': 'x\n', 'a3.txt': 'x\n', 'a4.txt': 'x\n', 'a5.txt': 'x\n', 'a6.txt': 'x\n', 'auth/z.ts': 'x\n' }), ['a1.txt', 'auth/z.ts']),
    'a word in its description': add(13, renamed, ['plain/one.txt'], { body: WORD }),
    'a word in its review': add(14, f.commitOn('pr-14', start, { 'plain/two.txt': 'x\n' }), ['plain/two.txt'], { said: [{ ...w.verdict('0'.repeat(40))[0], body: 'x' }] }),
    'the list itself': add(15, f.commitOn('pr-15', start, { '.github/toolkit-programme.json': '{"task_prs":{"auto_merge":"after-gates"}}\n' }), ['.github/toolkit-programme.json']),
    'built on one that asks': add(16, f.commitOn('pr-16', w.heads[3], { 'plain/three.txt': 'x\n' }), ['plain/three.txt', 'auth/login.ts']),
    'a head this folder does not hold': add(17, sha(17), ['plain/four.txt']),
  };
  const said = kinds({ edit: value => { value.comments[14] = w.verdict(row(14).head).map(entry => ({ ...entry, body: `${entry.body}\n${WORD}` })); } });
  for (const [name, member] of Object.entries(members)) {
    assert.equal(said.of(member).asks, true, name);
    assert.match(said.boardingProblem([row(2), member]) || 'let through', /and #2 asks nobody, so they land apart/, name);
    assert.match(said.boardingProblem([member, row(4)], null, { onto: true }) || 'let through', /and #4 asks nobody/, `${name}, first`);
  }
  // Behind a train: one that asks nobody never goes on or behind one that asks, and a mix goes nowhere.
  const [silent, asks] = [add(50, w.heads[4], ['c.txt'], { branch: 'toolkit-train/s' }), add(60, w.heads[5], ['auth/roles.ts'], { branch: 'toolkit-train/a' })];
  const again = kinds();
  assert.match(again.boardingProblem([row(2)], asks, { onto: true }), /#60 asks the owner .* and #2 asks nobody/);
  assert.match(again.boardingProblem([row(2)], asks), /#60 asks the owner/);
  assert.match(again.boardingProblem([row(2), row(3)], silent, { onto: true }), /#3 asks the owner .* and #2, #50 ask nobody/);
  assert.match(again.boardingProblem([row(3)], silent), /#3 asks the owner .* and #50 asks nobody/, 'behind it is right, on it is not');
  assert.equal(again.boardingProblem([row(3)], silent, { onto: true }), null, 'control: behind it');
  // A train stacked on one that asks cannot land without it, though it touches nothing on the list.
  const above = add(61, f.commitOn('toolkit-train/b', start, { 'plain/five.txt': 'x\n' }), ['plain/five.txt'], { branch: 'toolkit-train/b', base: 'toolkit-train/a' });
  assert.deepEqual([...kinds().asking([row(2), above, asks])], [60, 61]);
  assert.deepEqual([...kinds().asking([row(2), silent])], [], 'control: nothing asks');
});

test('an open train is left out of what a new one is built beside: what must still be seen', t => {
  const { w, row, add, kinds } = open(t);
  const s = add(50, w.heads[4], ['c.txt'], { branch: 'toolkit-train/s' });
  const a = add(60, w.heads[5], ['auth/roles.ts'], { branch: 'toolkit-train/a' });
  const theirs = add(70, w.heads[4], ['c.txt'], { branch: 'toolkit-train/t', login: 'example-other' });
  const unread = add(80, sha(80), ['c.txt'], { branch: 'toolkit-train/u' });
  const seen = (members, trains, over) => [...kinds(over).seen(members.map(row), trains)].sort((x, y) => x - y);
  assert.deepEqual(seen([2], [s, a]), [50], 'its own kind');
  assert.deepEqual(seen([3], [s, a]), [60]);
  assert.deepEqual(seen([3], [s]), [50], 'one that asks starts behind the train that asks nobody');
  assert.deepEqual(seen([3], [unread]), [80], 'a train whose head cannot be read asks');
  assert.deepEqual(seen([2], [s, theirs]), [50, 70], 'another account\'s train, for both kinds');
  assert.deepEqual(seen([3], [a, theirs]), [60, 70]);
  assert.deepEqual(seen([2, 3], [s, a]), [60], 'a mix is refused before this is asked');
});

test('a list is taken for none, or its answer for nothing to say: what must still count as a list', t => {
  const { w, f, row, kinds } = open(t);
  const text = value => ({ text: () => value });
  const fails = () => { throw new Error('GitHub did not answer'); };
  for (const [name, over] of Object.entries({
    'the read fails, and this folder\'s copy has a list': { text: fails },
    'the list is not valid JSON': text('{"task_prs":{"ask_owner":['),
    'the list is in the wrong place': text('{"ask_owner":[]}'),
    'an entry has no paths': text('{"task_prs":{"auto_merge":"after-gates","ask_owner":[{"words":"x"}]}}'),
    'the key is written another way': text('{"task_prs":{"askOwner":[]}}'),
  })) {
    const said = kinds(over);
    assert.deepEqual([said.listed, said.of(row(2)).asks], [true, true], name);
  }
  f.git('update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(kinds({ text: fails }).listed, true, 'the read fails, and this folder has no copy of the default branch');
  assert.equal(kinds({ ...text(w.f.git('show', 'main:.github/toolkit-programme.json')), main: () => ({ head: null }) }).emptyEntries(), null, 'no commit to look in is told, never taken as nothing empty');
  // Controls: no list on GitHub.
  assert.equal(kinds(text(null)).listed, false);
  assert.equal(kinds(text('{"task_prs":{"auto_merge":"after-gates"}}')).listed, false);
});

test('a landing turn is ended, or taken for none: what must still hold other merges, and what must not', t => {
  const { w, row, add, kinds } = open(t);
  const turn = (pr, minutes, { login = VIEWER, yes = 'a'.repeat(12) } = {}) => ({ body: turnComment({ pr, until: Date.now() + (minutes + TURN_MINUTES) * MINUTE, yes }), user: { login, type: 'User' }, author_association: 'OWNER', created_at: new Date(Date.now() + minutes * MINUTE).toISOString() });
  const a = add(60, w.heads[5], ['auth/roles.ts'], { branch: 'toolkit-train/a', said: [turn(60, -1)] });
  const b = add(61, w.heads[3], ['auth/login.ts'], { branch: 'toolkit-train/b', said: [turn(61, -70), turn(61, -2, { yes: 'b'.repeat(12) })] });
  const s = add(50, w.heads[4], ['c.txt'], { branch: 'toolkit-train/s', said: [turn(50, -1)] });
  const forged = add(62, w.heads[3], ['auth/login.ts'], { branch: 'toolkit-train/f', said: [turn(62, -1, { login: 'example-other' })] });
  const failed = head => head === a.head;
  assert.equal(kinds().turn([s, a]).pr, 60, 'the plain one');
  assert.equal(kinds().turn([a, b]).pr, 60, 'two at once: one is waited for, then the other');
  assert.equal(kinds({ failed }).turn([a, b]).pr, 61, 'the first one\'s check failed, the second still runs');
  assert.equal(kinds().turn([b]).pr, 61, 'an earlier turn is over, a later yes runs');
  assert.match(kinds().joinProblem([row(3)], a), /landing turn .*, so it takes no joiners/, 'of its own kind too');
  assert.throws(() => kinds({ facts: facts => Object.assign(facts, { comments: () => { throw new Error('GitHub did not answer'); } }) }).turn([a]), /GitHub did not answer/, 'a read that fails is told, never taken as no turn');
  assert.equal(kinds().turn([s]), null, 'a train that asks nobody has none, whatever is posted on it');
  assert.equal(kinds().turn([forged]), null, 'another account\'s comment holds nothing up');
  assert.equal(kinds({ failed }).turn([a]), null);
  // One turn for one yes: asked again with the same words it gives no other, and other words give one.
  const yes = kinds().grant({ pr: 60, head: a.head }, [[5, 'yes, land it']]);
  const [, hash] = /\(yes ([0-9a-f]{12})\)/.exec(yes.comment);
  const had = minutes => kinds({ edit: value => value.comments[60].push(turn(60, minutes, { yes: hash })) }).grant({ pr: 60, head: a.head }, [[5, 'yes, land it']]);
  assert.deepEqual([had(-5).comment, had(-5).runs, had(-90).comment, had(-90).runs], [undefined, true, undefined, false]);
  assert.match(kinds({ edit: value => value.comments[60].push(turn(60, -90, { yes: hash })) }).grant({ pr: 60, head: a.head }, [[5, 'yes, again']]).comment, /^Landing turn: train #60 until /);
});
