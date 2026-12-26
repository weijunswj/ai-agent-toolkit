'use strict';

// Under an always-ask list the merge hold, the merge train's land and the eligibility check give one answer about one
// pull request (I1). The failure this prevents: land printing "with no ask" for a train the hold then asks for, or
// asking for an OK the hold does not need, as each did when each had its own copy of the rule. A head that is only a
// save waits beside whatever the list says.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { scene, commit, judged, waits, lands, at, clean, PLAIN } = require('./support/train-owner-scene.cjs');
const { MEMBER_BODY } = require('./support/merge-train-fixture.cjs');
const { READERS, checked, landed } = require('./support/owner-ask-readers.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');
const eligible = require('../scripts/toolkit-auto-merge-eligible.cjs');
const { loadRegistry, pinFor } = require('../scripts/toolkit-gate-route.cjs');

test.after(clean);

const LIST_WORD = 'Always ask: Who can sign in';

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

// A builder's save asks GitHub for no checks ([skip ci]), so nothing shows that commit is good. The failure this prevents:
// a reviewed save that touches no entry read as ready, or its wait hid what the list asks.
test('a head that is only a save is never ready under the list, alone, as a train\'s member or as the train itself', () => {
  const s = Object.assign(scene('asking'), { reviewer: LOGIN });
  const NO_CHECKS = /^Waits: the last commit is a save that asks GitHub for no checks/m;
  const LISTED = /it touches "Who can sign in" on the always-ask list \(auth\/login\.ts\)/;
  const stamped = (body, member) => { const { model, effort } = pinFor(loadRegistry(), 'owner-claude', member); return `${body}Route: host-verified ${model}/${effort} pin=owner-claude/${member}\n`; };
  const save = 'Save the work so far [skip ci]';
  // What a reviewed head of `files` gives: ready to merge alone, and ready to board a train (find).
  const answers = (message, files) => {
    at(s, commit(s.f, 'main', files, message), [1, 2], stamped(PLAIN, 'BUILDER'));
    s.comments[50] = [{ ...s.verdict(50, 'NORMAL', s.head), body: stamped(`Toolkit-G2: PASS ${s.head} tier=NORMAL\n`, 'opus') + 'Mediums: 0\nLows: 0' }];
    s.unasked = message === save;
    return { alone: checked(s), json: JSON.parse(checked(s, '--json').text), boards: READERS.find(s) };
  };
  try {
    const plain = answers('work', { 'own.js': 'x\n' });
    assert.deepEqual([plain.alone.silent, plain.json.ready, plain.json.no_checks_asked, plain.boards.silent], [true, true, undefined, true], plain.boards.text);
    const saved = answers(save, { 'own.js': 'x\n' });
    assert.deepEqual([saved.alone.silent, saved.json.ready, saved.json.no_checks_asked, saved.json.owner_ask.asks, saved.boards.silent], [false, false, true, false, false]);
    assert.match(saved.alone.text, NO_CHECKS);
    assert.match(saved.boards.text, /required checks not green: validate/);
    // Both reasons are said, neither in place of the other.
    const both = answers(save, { 'auth/login.ts': 'x\n' });
    assert.deepEqual([both.alone.silent, both.json.ready, both.json.no_checks_asked, both.json.owner_ask.asks], [false, false, true, true]);
    assert.match(both.alone.text, NO_CHECKS);
    assert.match(both.alone.text, LISTED);
    // The train's own head.
    Object.assign(s, { head: commit(s.f, s.built, {}, save), body: s.written, comments: {} });
    assert.match(checked(s).text, NO_CHECKS);
    const landing = landed(s);
    assert.equal(landing.ok, false);
    assert.match(landing.problems.join('\n'), /required checks are not green/);
  } finally { s.unasked = false; }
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
