'use strict';

// A turn-off the owner took back (toolkit-governance-later-words.cjs; PR 2205 G2 H3 and L5): remove toolkit's Turn
// governance off first?, a recorded no that GitHub interrupted, and the owner's own `disable`. Each case goes through
// the real prompt check and the real command, on a fixture GitHub that records every write.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const gate = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-gate.cjs'));
const { says: heard } = require('./support/governance-summary-fixture.cjs');
const { STILL } = require('./support/governance-later-words-fixture.cjs');
const { SESSION, SLUG, cli, governed, inChat, removal, world, worlds } = require('./support/governance-turn-off-fixture.cjs');

const NAMES = ['example-owner/one', 'example-owner/two'];
const OTHER = 'session-other';
const APPLY = /^- After the owner's yes to the removal, run apply --app all --confirm [a-f0-9]{64} with no --turn-off\.$/m;
const askedOnce = out => out.split('**Question: Still go ahead?**').length === 2;
// The reference and the ticket the owner's message came with.
const given = context => [/--answers "([^:"]+): ANSWER"/.exec(context)[1], /--ticket ([0-9a-f]{32})/.exec(context)[1]];

// remove toolkit's plan shown for NAMES. `during.<read>(name)` runs inside that read of GitHub. `send(context, answer)` is
// the agent's turn-off with the ticket the owner's message came with.
function removing(t, { names = NAMES, w = worlds(names), home = null } = {}) {
  const during = {};
  const reading = (read, run) => (...args) => { during[read]?.(...args); return run(...args); };
  const transport = { ...w.transport, canWrite: reading('account', w.transport.canWrite), list: reading('pulls', w.transport.list) };
  const rulesets = { ...w.rulesets, list: reading('rulesets', w.rulesets.list) };
  const r = removal(t, reading('repositories', () => names.map(repository => ({ repository, state: 'on' }))), { transport, rulesets, home });
  const ctx = { repo: path.join(r.home, 'folder'), registryOptions: r.registryOptions };
  const says = text => heard(ctx, text, SESSION);
  assert.equal(r.main(['plan']), 0, r.errors.join('\n'));
  const code = r.code();
  const send = async (context, answer) => {
    r.lines.length = 0;
    const [reference, ticket] = given(context);
    const exit = await r.main(['turn-off', '--confirm', code, '--answers', `${reference}: ${answer}`, '--ticket', ticket]);
    assert.deepEqual(r.errors, []);
    return { exit, out: r.lines.join('\n') };
  };
  return { w, during, says, send };
}
const touched = w => [...new Set(w.events().map(([name]) => name))];

test('red-first: remove toolkit turns nothing off after the owner took the A back while the repositories were being read', async t => {
  for (const [said, no] of [['cancel that, keep them on', false], ['C', true], ['no, stop', false]]) {
    const { w, during, says, send } = removing(t);
    const context = says('A');
    during.repositories = () => says(said);
    const { out } = await send(context, 'A');
    assert.deepEqual(w.events(), [], `${said}: no ruleset removed and no pull request opened`);
    assert.ok(out.includes(`You said A, then: "${said}".`), out);
    assert.equal(askedOnce(out), !no, out);
    if (no) {
      assert.match(out, /Your newest word is no, so nothing was written\./);
      assert.match(out, APPLY);
    }
  }
});

test('red-first: the same for words said before the A is sent, and inside each read up to the first change', async t => {
  const before = removing(t);
  const context = before.says('A');
  before.says('cancel that');
  const { out } = await before.send(context, 'A');
  assert.deepEqual(before.w.events(), []);
  assert.ok(askedOnce(out), out);
  for (const read of ['account', 'pulls', 'rulesets']) {
    const { w, during, says, send } = removing(t);
    const sent = says('A');
    during[read] = () => says('wait');
    const result = await send(sent, 'A');
    assert.deepEqual(w.events(), [], read);
    assert.ok(askedOnce(result.out), result.out);
  }
});

test('red-first: words between two repositories leave the second one on, and the first is said to be done', async t => {
  for (const [said, no] of [['C', true], ['stop, leave the rest', false]]) {
    const { w, during, says, send } = removing(t);
    const context = says('A');
    during.account = name => { if (name === NAMES[1]) says(said); };
    const { out } = await send(context, 'A');
    assert.deepEqual(touched(w), [NAMES[0]], said);
    assert.match(out, /^Running: https:\/\/github\.com\/example-owner\/one\/pull\/9 /m);
    assert.match(out, no ? /Your newest word is no, so nothing more was written\./ : /Nothing more was written\./);
    assert.match(out, /^- The turn-off of example-owner\/one had already started: run no merge of https:\/\/github\.com\/example-owner\/one\/pull\/9 before the owner says so\./m);
    assert.equal(askedOnce(out), !no, out);
  }
});

test('red-first: the reply to Still go ahead? for remove toolkit: A turns off, B and C keep all on, a new B with a name is taken, and anything else asks again', async t => {
  for (const [reply, off] of [['A', NAMES], ['yes', NAMES], ['B', []], ['C', []], ['B example-owner/two', [NAMES[1]]]]) {
    const { w, says, send } = removing(t);
    const context = says('A');
    says('thanks');
    assert.ok(askedOnce((await send(context, 'A')).out));
    const asked = says(reply);
    assert.match(asked, /Toolkit asked them last whether an earlier answer still goes ahead/);
    const { exit, out } = await send(asked, reply);
    assert.equal(exit, 0);
    assert.deepEqual(touched(w), off, reply);
    if (!off.length) assert.match(out, APPLY, reply);
  }
  const { w, says, send } = removing(t);
  const context = says('A');
  says('thanks');
  await send(context, 'A');
  const { out } = await send(says('carry on with the build'), 'carry on with the build');
  assert.ok(askedOnce(out), out);
  assert.ok(out.includes('You said A, then: "thanks" and "carry on with the build".'), out);
  assert.deepEqual(w.events(), []);
  await send(says('A'), 'A');
  assert.deepEqual(touched(w), NAMES);
});

test('control: an A with nothing newer, or only said again, turns each repository off at once', async t => {
  for (const again of [null, 'A', 'turn off all', 'yes']) {
    const { w, says, send } = removing(t);
    const context = says('A');
    if (again) says(again);
    const { exit, out } = await send(context, 'A');
    assert.equal(exit, 0);
    assert.doesNotMatch(out, STILL);
    assert.deepEqual(w.events().filter(([, what]) => what === 'publishOff').map(([name]) => name), NAMES);
    assert.equal(w.events().filter(([, what]) => what === 'removeRuleset').length, 6);
  }
});

// One repository both `toolkit governance` (in two chats) and `remove toolkit` (removingIt) reach, with one set of records.
function shared(t) {
  const ctx = governed(t), w = world();
  const start = session => new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).start(session, 'startup', ctx.id);
  [SESSION, OTHER].forEach(start);
  const send = (context, answer, session = SESSION) => {
    const [reference, ticket] = given(context);
    return cli(ctx, w, ['setup', '--answers', `${reference}: ${answer}`, '--ticket', ticket], inChat(session));
  };
  const removingIt = () => removing(t, { names: [SLUG], home: ctx.root, w: { transport: w.transport, rulesets: w.rulesetHelpers } });
  return { ctx, w, send, removingIt };
}
// A turn-off GitHub interrupted: the card answered A, nothing written, and the publish command it printed.
async function interrupted(t) {
  const all = shared(t), { ctx, w, send } = all;
  const { list } = w.transport;
  await cli(ctx, w, ['off']);
  w.transport.list = () => { throw Object.assign(new Error('x'), { code: 'PROPOSAL_GITHUB_UNAVAILABLE' }); };
  const { out } = await send(heard(ctx, 'A', SESSION), 'A');
  w.transport.list = list;
  const run = /publish --run ([a-f0-9]{32})/.exec(out)?.[1];
  assert.ok(run, out);
  assert.deepEqual(w.events, []);
  return { ...all, publish: () => cli(ctx, w, ['publish', '--run', run]) };
}

test('red-first: a no in another chat about one of the repositories stops remove toolkit\'s A too', async t => {
  const { ctx, w, removingIt } = shared(t);
  const { says, send } = removingIt();
  await cli(ctx, w, ['off'], inChat(OTHER));
  const context = says('A');
  heard(ctx, 'B', OTHER);
  const { out } = await send(context, 'A');
  assert.deepEqual(w.events, []);
  assert.ok(askedOnce(out), out);
});

test('red-first: after "Kept on. Nothing changed." the printed publish command turns nothing off', async t => {
  const { ctx, w, send, publish } = await interrupted(t);
  await cli(ctx, w, ['off'], inChat(OTHER));
  assert.match((await send(heard(ctx, 'B', OTHER), 'B', OTHER)).out, /^Kept on\. Nothing changed\.$/m);
  for (let tries = 0; tries < 2; tries += 1) {
    const { code, out } = await publish();
    assert.deepEqual(w.events, []);
    assert.equal(code, 1);
    assert.ok(out.includes('You said turn off governance, then: "B". Nothing was written. Type toolkit governance off to be asked again.'), out);
  }
});

test('red-first: nor after any newer words in this chat, or Keep all on for remove toolkit', async t => {
  // The A of the card that puts the rulesets back keeps governance on, so no letter counts as the same answer.
  for (const said of ['cancel that', 'B', 'no', 'A']) {
    const { ctx, w, publish } = await interrupted(t);
    heard(ctx, said, SESSION);
    const { out } = await publish();
    assert.deepEqual(w.events, [], said);
    assert.ok(out.includes(`then: "${said}". Nothing was written.`), out);
  }
  const { w, publish, removingIt } = await interrupted(t);
  const { says, send } = removingIt();
  assert.match((await send(says('C'), 'C')).out, /^Kept on: example-owner\/example-repo\. Nothing was turned off\.$/m);
  await publish();
  assert.deepEqual(w.events, []);
});

test('red-first: words said while the rulesets are listed stop publish, the turn-off card\'s A and the owner\'s own disable', async t => {
  for (const route of ['publish', 'card', 'disable']) {
    const { ctx, w, send, publish } = route === 'publish' ? await interrupted(t) : shared(t);
    if (route === 'card') await cli(ctx, w, ['off']);
    const context = route === 'card' ? heard(ctx, 'A', SESSION) : null;
    const { list } = w.rulesetHelpers;
    w.rulesetHelpers.list = slug => { w.rulesetHelpers.list = list; heard(ctx, 'wait, keep governance on', SESSION); return list(slug); };
    const { out } = route === 'publish' ? await publish() : context ? await send(context, 'A') : await cli(ctx, w, ['disable'], { interactive: true, environment: {} });
    assert.deepEqual(w.events, [], route);
    assert.match(out, /"wait, keep governance on"\. Nothing was written\./, route);
  }
});

test('red-first: with no Toolkit ruleset to take off, words said during the last read stop the turn-off pull request', async t => {
  const { ctx, w, publish } = await interrupted(t);
  w.rulesets = [];
  const { list } = w.transport;
  let reads = 0;
  w.transport.list = slug => { reads += 1; if (reads === 2) heard(ctx, 'keep governance on', SESSION); return list(slug); };
  await publish();
  assert.equal(reads, 2);
  assert.deepEqual(w.events, []);
});

test('control: with nothing said since, the printed publish command still turns governance off', async t => {
  const { w, publish } = await interrupted(t);
  const { code, out, err } = await publish();
  assert.equal(code, 0, err + out);
  assert.deepEqual(w.events.map(([what]) => what), ['removeRuleset', 'removeRuleset', 'removeRuleset', 'publishOff']);
});
