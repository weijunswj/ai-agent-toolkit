'use strict';

// A turn-off the owner took back (toolkit-governance-later-words.cjs; PR 2205 G2 H3 and L5): remove toolkit's Turn
// governance off first?, a recorded no that GitHub interrupted, and the owner's own `disable`. Each case goes through
// the real prompt check and the real command, on a fixture GitHub that records every write.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const gate = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-gate.cjs'));
const turnoff = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-turnoff.cjs'));
const { says: heard } = require('./support/governance-summary-fixture.cjs');
const { STILL } = require('./support/governance-later-words-fixture.cjs');
const { SESSION, SLUG, cli, governed, inChat, removal, world, worlds } = require('./support/governance-turn-off-fixture.cjs');

const NAMES = ['example-owner/one', 'example-owner/two'];
const OTHER = 'session-other';
const APPLY = /^- After the owner's yes to the removal, run apply --app all --confirm [a-f0-9]{64} with no --turn-off\.$/m;
// GitHub's answer to the programme file read: governance on.
const ON = { status: 0, stdout: JSON.stringify({ type: 'file', encoding: 'base64', content: Buffer.from('{"governance":"enabled"}').toString('base64') }) };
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
  const records = () => new turnoff.TurnOffRecords({ registryOptions: r.registryOptions });
  const r = removal(t, reading('repositories', () => turnoff.governedRepositories({ known: names, records: records(), run: () => ON })), { transport, rulesets, home });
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
  // The plan, and the removal after the owner's yes to it, as the owner reads them.
  const command = argv => { r.lines.length = 0; assert.equal(r.main(argv), 0, r.errors.join('\n')); return r.lines.join('\n'); };
  return { w, during, says, send, plan: () => command(['plan']), apply: () => command(['apply', '--confirm', code]) };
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

// PR 2218 G2 H1's siblings: one message that is an answer and says more, where the agent sends the answer alone.
test('red-first: an A or a B for remove toolkit with more words around it turns nothing off before the owner says yes to it', async t => {
  for (const [message, sent] of [['A, but leave example-owner/two alone', 'A'], ['not example-owner/two, otherwise A', 'A'], ['B example-owner/one, and wait with the rest', 'B example-owner/one'], ['1A? not sure yet', 'A']]) {
    const { w, says, send } = removing(t);
    const { out } = await send(says(message), sent);
    assert.deepEqual(w.events(), [], message);
    assert.ok(out.includes(`You said "${message}". Nothing was written.`), out);
    assert.ok(askedOnce(out), out);
    assert.deepEqual((await send(says('A, but not the second one'), 'A'), w.events()), [], 'nor a yes to that with more words');
    await send(says('A'), 'A');
    assert.deepEqual(touched(w), sent === 'A' ? NAMES : [NAMES[0]], message);
  }
});

test('control: an answer for remove toolkit politely put is used at once', async t => {
  for (const [message, sent, off] of [['A please', 'A', NAMES], ['ok, turn off all', 'A', NAMES], ['B one, thanks', 'B example-owner/one', [NAMES[0]]]]) {
    const { w, says, send } = removing(t);
    assert.doesNotMatch((await send(says(message), sent)).out, STILL, message);
    assert.deepEqual(touched(w), off, message);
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
// Row 181: the card of a turn-off that did not finish asks "Put Toolkit's rulesets back?", where A is Keep on.
test('red-first: an A or a yes typed to another question is not taken as Turn off all', async t => {
  for (const said of ['A', 'yes']) {
    const { ctx, w, removingIt } = shared(t);
    new turnoff.TurnOffRecords({ registryOptions: ctx.registryOptions }).set(ctx.id, { stage: 'unprotected' });
    const { during, says, send } = removingIt();
    assert.match((await cli(ctx, w, ['off'], inChat(OTHER))).out, /\*\*Question: Put Toolkit's rulesets back\?\*\*\n\s*- \*\*A\. Keep on/);
    const context = says('A');
    during.repositories = () => heard(ctx, said, OTHER);
    const { out } = await send(context, 'A');
    assert.deepEqual(w.events, [], said);
    assert.ok(out.includes(`You said A, then: "${said}".`), out);
    assert.ok(askedOnce(out), out);
  }
});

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
  // Quoted as the owner typed it: never a "no" they did not say (row 182).
  assert.ok((await publish()).out.includes('You said turn off governance, then: "C". Nothing was written.'));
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

test('red-first: the turn-off card\'s A with more words around it takes no ruleset off before a plain yes', async t => {
  const { ctx, w, send } = shared(t);
  await cli(ctx, w, ['off']);
  const { out } = await send(heard(ctx, 'A, but keep the rulesets on', SESSION), 'A');
  assert.deepEqual(w.events, []);
  assert.ok(out.includes('You said "A, but keep the rulesets on". Nothing was written.'), out);
  await send(heard(ctx, 'A', SESSION), 'A');
  assert.ok(w.events.length > 0);
});

// Row 228: the card reads an answer like any other question.
test('red-first: the turn-off card and remove toolkit take no answer that puts it off or asks about it, and take a short yes at once', async t => {
  for (const [message, writes] of [['turn it off next sprint', false], ['explain it', false], ['yes, turn it off', true]]) {
    const { ctx, w, send } = shared(t);
    await cli(ctx, w, ['off']);
    const { out } = await send(heard(ctx, message, SESSION), 'A');
    assert.equal(w.events.length > 0, writes, message);
    assert.equal(askedOnce(out), !writes, out);
  }
  for (const [message, off] of [['turn them off next sprint', []], ['explain it', []], ['your pick', []], ['turn them all off please', NAMES]]) {
    const { w, says, send } = removing(t);
    const { out } = await send(says(message), 'A');
    assert.deepEqual(touched(w), off, message);
    assert.equal(askedOnce(out), !off.length, out);
  }
});

// Row 220: the question whether an A still goes ahead is open in two chats.
test('red-first: a B after the A in another chat turned governance off says so and how to undo it', async t => {
  const { ctx, w, send } = shared(t);
  for (const session of [OTHER, SESSION]) {
    await cli(ctx, w, ['off'], inChat(session));
    assert.ok(askedOnce((await send(heard(ctx, 'A next sprint', session), 'A', session)).out));
  }
  await send(heard(ctx, 'A', SESSION), 'A');
  assert.ok(w.events.length > 0);
  const { out } = await send(heard(ctx, 'B', OTHER), 'B', OTHER);
  assert.match(out, /^Not done here, but it was already done: .*What was written: Toolkit's rulesets taken off, and the turn-off pull request https:\/\/github\.com\/example-owner\/example-repo\/pull\/9\.$/m);
  assert.match(out, /^To undo it: close that pull request without merging it, then say toolkit governance, which offers to put the rulesets back\.$/m);
});

test('control: with nothing said since, the printed publish command still turns governance off', async t => {
  const { w, publish } = await interrupted(t);
  const { code, out, err } = await publish();
  assert.equal(code, 0, err + out);
  assert.deepEqual(w.events.map(([what]) => what), ['removeRuleset', 'removeRuleset', 'removeRuleset', 'publishOff']);
});

// Row 180: a turn-off whose pull request is open has already taken Toolkit's rulesets off.
const BARE = /Toolkit's rulesets on example-owner\/one are off, so its default branch has no Toolkit protection until its turn-off pull request \(https:\/\/github\.com\/example-owner\/one\/pull\/9\) is merged or they are put back\./;
test('red-first: a half-finished turn-off is said to have the rulesets off by the stop, B, C, the plan and the removal', async t => {
  for (const reply of ['B', 'C']) {
    const { w, during, says, send, plan, apply } = removing(t);
    const context = says('A');
    during.account = name => { if (name === NAMES[1]) says('stop, leave the rest'); };
    const stop = await send(context, 'A');
    assert.match(stop.out, BARE, 'the stop');
    assert.doesNotMatch(stop.out, /rulesets on example-owner\/two/);
    const kept = await send(says(reply), reply);
    assert.match(kept.out, BARE, reply);
    if (reply === 'B') assert.match(kept.out, /^Not done: nothing more was written\.$/m);
    assert.deepEqual(touched(w), [NAMES[0]]);
    const planned = plan();
    assert.match(planned, /^- \*\*Protection off:\*\* example-owner\/one \(turn-off pull request https:\/\/github\.com\/example-owner\/one\/pull\/9\): /m);
    const again = await send(says('C'), 'C');
    assert.match(again.out, BARE, 'a C to the next plan');
    const removed = apply();
    assert.match(removed, /^- \*\*Governance:\*\* example-owner\/one: still on, but Toolkit's rulesets are off, so its default branch has no Toolkit protection\. /m);
    assert.match(removed, /its turn-off pull request \(https:\/\/github\.com\/example-owner\/one\/pull\/9\)/);
    assert.match(removed, /^- \*\*Governance:\*\* example-owner\/two: stays on; /m);
    assert.doesNotMatch(removed, /one: stays on/);
  }
});

test('red-first: words said once the last repository\'s turn-off began are said too, and no merge is run before the owner answers', async t => {
  const { w, during, says, send } = removing(t);
  const context = says('A');
  let lists = 0;
  during.rulesets = name => { if (name === NAMES[1]) { lists += 1; if (lists === 2) says('stop, leave it'); } };
  const { out } = await send(context, 'A');
  assert.deepEqual(touched(w), NAMES, 'the words came after its first change');
  assert.ok(out.includes('You said A, then: "stop, leave it". Nothing more was written.'), out);
  assert.ok(askedOnce(out), out);
  assert.match(out, /rulesets on example-owner\/two are off/);
  assert.doesNotMatch(out, /then run each merge/);
});

test('control: a turn-off pull request on a plan with no rulesets is never said to have taken any off', async t => {
  const w = worlds(NAMES);
  w.rulesets.list = () => ({ ok: false, reason: 'plan-has-no-rulesets' });
  const { during, says, send, plan } = removing(t, { w });
  const context = says('A');
  during.account = name => { if (name === NAMES[1]) says('stop, leave the rest'); };
  assert.doesNotMatch((await send(context, 'A')).out, /rulesets on example-owner\/one are off/);
  assert.doesNotMatch(plan(), /Protection off/);
});
