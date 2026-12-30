'use strict';

// Under an always-ask list, which review answers a failed one (owner-ask.cjs failedByOther): one of the commit that lands, of
// the commit that failed or of a later one, never one of an older commit, whatever clean merges of the default branch came
// after. The failure this prevents: a commit a teammate failed landing on our review of the one before it. Red before: each
// row under `asks` but the first went through. Real commits, with GitHub's compare answered from them, through the merge hold
// itself; both hosts give one answer (support/owner-ask-matrix.cjs), so one is run here.

const assert = require('node:assert/strict');
const test = require('node:test');

const { repo, restTransport } = require('./support/carry-github.cjs');
const { at, clean, commit, judged, lone } = require('./support/train-owner-scene.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');

test.after(clean);

// The pull request at `first`, `second` and `third`: each of the last two is a clean merge of the default branch into the
// one before it. `review(state, day, commit, who)` is a verdict on one of them.
function merged() {
  const s = lone({ files: { 'b.js': 'x\n' } }), { f, transport } = s, first = s.head;
  const mains = [commit(f, s.main, { 'one.txt': 'x\n' })];
  mains.push(commit(f, mains[0], { 'two.txt': 'x\n' }));
  const into = (from, main) => {
    f.git('switch', '--quiet', '--detach', from);
    f.git('merge', '--quiet', '--no-ff', '-m', "Merge branch 'main'", main);
    const made = f.git('rev-parse', 'HEAD');
    f.git('switch', '--quiet', '--force', 'main');
    return made;
  };
  const second = into(first, mains[0]), third = into(second, mains[1]);
  // The same change on newer main, as a force push leaves it, and a clean merge into that.
  const anew = commit(f, mains[0], { 'b.js': 'x\n' }), after = into(anew, mains[1]);
  s.main = mains[1];
  const { transport: github } = restTransport(f.repo, repo(f.repo).git);
  s.transport = { request: (method, endpoint, ...rest) => (/\/compare\/|^repos\/example\/repo$|\/contents\//.test(endpoint) ? github.request(method, endpoint.replace(/\.\.\.main(?=\?|$)/, `...${s.main}`)) : transport.request(method, endpoint, ...rest)) };
  const review = (state, day, head, who = LOGIN) => {
    const said = s.verdict(50, 'NORMAL', head), moment = `2026-12-${day}T00:00:00Z`;
    return { ...said, body: said.body.replace('PASS', state), author: { login: who, __typename: 'User' }, authorAssociation: who === LOGIN ? 'OWNER' : 'COLLABORATOR', createdAt: moment, updatedAt: moment };
  };
  return { s, first, second, third, anew, after, review, says: (head, ...comments) => { at(s, head, [1, 2]); s.comments[50] = comments; return judged(s); } };
}

test('a review of an older commit never answers a failed one, and one of that commit or a later one does', () => {
  const { first, second, third, anew, after, review, says } = merged();
  const failedAt = commit => new RegExp(`no review stands at its head: teammate failed it at ${commit.slice(0, 7)}, and no later review answers that`), failed = failedAt(second);
  const asks = {
    'the failed commit itself lands': [failed, second, review('FAIL', 20, second, 'teammate'), review('PASS', 21, first)],
    'one more clean merge lands': [failed, third, review('FAIL', 20, second, 'teammate'), review('PASS', 21, first)],
    'a teammate\'s own later review is of the older one too': [failed, third, review('PASS', 19, first), review('FAIL', 20, second, 'teammate'), review('PASS', 21, first, 'teammate')],
    'an answered one before it': [failed, third, review('FAIL', 18, first, 'second-mate'), review('FAIL', 20, second, 'teammate'), review('PASS', 21, first)],
    'an answered one after it': [failed, third, review('FAIL', 20, second, 'teammate'), review('FAIL', 20, first, 'second-mate'), review('PASS', 21, first)],
    'the later review is of a commit a force push left behind': [failed, third, review('FAIL', 20, second, 'teammate'), review('PASS', 21, first), review('PASS', 22, anew, 'teammate')],
    // Each has a PASS of the very commit that lands, which settles only what it was written after, by us or by the one who failed it.
    'it passed before it failed': [failedAt(third), third, review('PASS', 20, third), review('FAIL', 21, third, 'teammate')],
    'another teammate passed it': [failedAt(third), third, review('PASS', 19, third), review('FAIL', 20, third, 'teammate'), review('PASS', 21, third, 'second-mate')],
    'it failed again behind an answered one': [failedAt(third), third, review('FAIL', 19, 'f'.repeat(40), 'second-mate'), review('PASS', 20, third), review('FAIL', 21, third, 'teammate')],
    'the failed review was edited after the PASS': [failedAt(third), third, { ...review('FAIL', 19, third, 'teammate'), updatedAt: '2026-12-22T00:00:00Z' }, review('PASS', 20, third)],
    'which is the older cannot be read': [/could not tell all of what it asks for \(commit fffffff is not in this folder, so which of two reviews is of the newer commit is not known: a later PASS of THIRD itself by this account settles it\)/, third, review('FAIL', 20, 'f'.repeat(40), 'teammate'), review('PASS', 21, first)],
  };
  for (const [name, [expected, ...said]] of Object.entries(asks)) assert.match(says(...said) || 'the merge went through', new RegExp(expected.source.replace('THIRD', third.slice(0, 7))), name);
  const lands = {
    'nobody failed it: our review is carried': [third, review('PASS', 21, first)],
    'the failed commit passed since': [third, review('FAIL', 20, second, 'teammate'), review('PASS', 21, second)],
    'the commit that lands passed since': [third, review('FAIL', 20, second, 'teammate'), review('PASS', 21, third)],
    'a later commit passed since': [third, review('FAIL', 20, first, 'teammate'), review('PASS', 21, second)],
    'a later commit passed since, on a line written anew': [after, review('FAIL', 20, second, 'teammate'), review('PASS', 21, anew)],
    'the commit that lands passed, the failed one gone from this folder': [third, review('FAIL', 20, 'f'.repeat(40), 'teammate'), review('PASS', 21, third)],
    // What the ask above names as its way out, taken after the review that led to it. Red before: it asked all the same.
    'the same after an older one passed': [third, review('FAIL', 20, 'f'.repeat(40), 'teammate'), review('PASS', 21, first), review('PASS', 22, third)],
    'the same with two that failed': [third, review('FAIL', 19, 'e'.repeat(40), 'second-mate'), review('FAIL', 20, 'f'.repeat(40), 'teammate'), review('PASS', 21, first), review('PASS', 22, third)],
  };
  for (const [name, said] of Object.entries(lands)) assert.equal(says(...said), null, name);
});
