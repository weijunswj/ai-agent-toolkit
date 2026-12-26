'use strict';

// Under an always-ask list the merge hold, the merge train's land and the eligibility check give one answer about one
// pull request (I1). The failure this prevents: land printing "with no ask" for a train the hold then asks for, or
// asking for an OK the hold does not need, as each did when each had its own copy of the rule.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { scene, commit, judged, waits, lands, at, clean, PLAIN } = require('./support/train-owner-scene.cjs');
const { MEMBER_BODY, routeFacts } = require('./support/merge-train-fixture.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');
const checkFacts = require('./support/check-facts.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const eligible = require('../scripts/toolkit-auto-merge-eligible.cjs');

test.after(clean);

const LIST_WORD = 'Always ask: Who can sign in';

// What land says of the scene's train, from GitHub facts that say what the hold's own transport says.
function landed(s, okFor = []) {
  const { f, heads } = s;
  const facts = routeFacts(s.head, []);
  const body = pr => s.bodies[pr] ?? MEMBER_BODY;
  const pulls = Object.entries(heads).map(([pr, sha]) => ({ number: Number(pr), title: `Change ${pr}`, draft: false, body: body(pr), user: { login: LOGIN, type: 'User' }, base: { ref: 'main' }, head: { sha, ref: `work-${pr}` } }));
  const comments = Object.fromEntries(Object.keys(heads).map(pr => [pr, (s.comments[pr] || [s.verdict(pr, s.tiers[pr])]).map(node => ({ body: node.body, user: { login: node.author.login }, author_association: node.authorAssociation, created_at: node.createdAt }))]));
  const live = path.join(f.root, 'live.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...facts, viewer: LOGIN, pulls: [...facts.pulls.map(pull => ({ ...pull, user: { login: LOGIN, type: 'User' } })), ...pulls], comments, ...checkFacts.live(s.head, checkFacts.GREEN),
    50: { state: 'OPEN', base: 'main', head: s.head, body: s.body }, ...Object.fromEntries(Object.entries(heads).map(([pr, head]) => [pr, { state: 'OPEN', head, body: body(pr) }])) }));
  const manifest = JSON.parse(fs.readFileSync(s.out, 'utf8'));
  for (const member of manifest.members) if (okFor.includes(member.pr)) member.owner_ok = `owner typed merge ${member.pr}`;
  const file = path.join(f.root, 'agree.json');
  fs.writeFileSync(file, JSON.stringify(manifest));
  return train.run(['land', '--manifest', file, '--pr', '50', '--head', s.head, '--main', 'main', '--live', live], f.repo, f.opts);
}

test('land and the merge hold ask for the same members, and for the same reasons', () => {
  const s = Object.assign(scene('asking'), { reviewer: LOGIN });
  lands(s, 'a reviewed RISKY member that touches no entry');
  const silent = landed(s);
  assert.equal(silent.ok, true, silent.problems.join('\n'));
  assert.deepEqual([silent.merge.route, silent.merge.route_reasons], ['auto', []]);
  assert.match(silent.merge_step, /with no ask/);
  const cases = {
    'a word in a member\'s description': [1, () => { s.bodies[1] = `${MEMBER_BODY}${LIST_WORD}\n`; }, /its description or a review marks it "Always ask: Who can sign in"/],
    'a member with no review': [2, () => { s.comments[2] = [{ ...s.verdict(2, 'RISKY'), body: 'Looks fine to me.' }]; }, /no review stands at its head: no review verdict comment for its head/],
    'a member whose review failed': [1, () => { s.comments[1] = [{ ...s.verdict(1, 'NORMAL'), body: s.verdict(1, 'NORMAL').body.replace('PASS', 'FAIL') }]; }, /no review stands at its head: its newest verdict for [0-9a-f]{12} is FAIL/],
  };
  for (const [name, [member, set, why]] of Object.entries(cases)) {
    Object.assign(s, { bodies: {}, comments: {} });
    set();
    waits(s, new RegExp(`always-ask list: #${member}: ${why.source}`), name);
    const asked = landed(s);
    assert.deepEqual(asked.problems.filter(problem => /asks for the owner/.test(problem)).map(problem => problem.slice(0, 2)), [`#${member}`], name);
    assert.match(asked.problems.join('\n'), why, name);
    // With the owner's OK recorded it goes ahead, by the owner's route, and says why.
    const agreed = landed(s, [member]);
    assert.equal(agreed.ok, true, `${name}: ${agreed.problems.join('\n')}`);
    assert.equal(agreed.merge.route, 'owner', name);
    assert.match(agreed.merge.route_reasons.join('\n'), why, name);
  }
});

test('the eligibility check says yes to a lone pull request only where the hold asks nothing by path or by word', () => {
  const s = Object.assign(scene('asking'), { reviewer: LOGIN });
  const main = s.f.git('rev-parse', 'main');
  const bodyFile = path.join(s.f.root, 'body.md');
  for (const [name, files, body, asks] of [
    ['a RISKY change off the list', { 'setup-tool.txt': 'x\n' }, PLAIN, null],
    ['an entry\'s path', { 'auth/login.ts': 'x\n' }, PLAIN, /it touches "Who can sign in" on the always-ask list \(auth\/login\.ts\)/],
    ['an entry\'s words', { 'b.txt': 'x\n' }, `${PLAIN}${LIST_WORD}\n`, /marks it "Always ask: Who can sign in"/],
    ['words that name no entry', { 'b.txt': 'x\n' }, `${PLAIN}Always ask: the lift\n`, /names no entry of the always-ask list/],
  ]) {
    at(s, commit(s.f, main, files), [1, 2], body);
    s.comments[50] = [s.verdict(50, 'RISKY', s.head)];
    fs.writeFileSync(bodyFile, body);
    let text = '';
    const io = { write: part => { text += part; } };
    const code = eligible.main(['--base', main, '--head', s.head, '--body-file', bodyFile], { cwd: s.f.repo, stdout: io, stderr: io });
    const held = judged(s);
    assert.equal(code, asks ? 1 : 0, `${name}: ${text}`);
    if (asks) { assert.match(text, asks, name); assert.match(held || 'the merge went through', asks, name); } else assert.equal(held, null, name);
  }
});
