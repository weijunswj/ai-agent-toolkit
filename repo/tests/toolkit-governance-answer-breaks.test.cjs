'use strict';

// Where the owner is told that nothing was written, or what an answer of theirs wrote, and where words said while nothing
// could be saved are let go: each with inputs its rule was not written from.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const { AnswerCheck } = require('../scripts/toolkit-governance-later-words.cjs');
const { AnswerError } = require('../scripts/toolkit-governance-journey.cjs');
const { ChatReplies } = require('../scripts/toolkit-governance-replies.cjs');
const { OwnerWords } = require('../scripts/toolkit-governance-words.cjs');

const STATE = { repository_id: 'repository' };

// ---- "nothing was written" ----

// Two chats on one computer, with the real record of what was said and written. A chat is asked whether an answer goes
// ahead (asks), says no to it (no, which gives what it is told), and writes under one (writes: `work` gets what notes it).
function computer(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-answer-breaks-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'home', 'user-state');
  fs.mkdirSync(folder, { recursive: true });
  const words = new OwnerWords({ folder });
  const chat = (session, state = STATE) => {
    const said = [], id = state.repository_id, registryOptions = { stateDirectory: folder, testOnly: true };
    const epoch = new gate.SessionEpochs({ registryOptions }).start(session, 'startup', id);
    const replies = new ChatReplies({ registryOptions, session, cloud: false });
    const check = new AnswerCheck({ print: lines => said.push(...lines), yes: () => ({ spend() {} }), replies });
    const asks = (about, chosen) => { check.ask({ first: '1A', said: [] }, about, chosen); assert.equal(check.asking, true); said.length = 0; };
    return {
      asks: (chosen, step = null) => asks({ entry: { epoch, repository_id: id, root, bank_reference: 'shown' }, answer: '1A', step }, chosen),
      asksAll: kinds => asks({ kinds, state: { ...state, root }, reference: 'shown', answer: 'yes' }),
      since: read => { said.length = 0; check.tell(state, { read }); return said.join('\n').trim(); },
      no: () => { check.replied(state, { repository_id: id, bank_reference: replies.kept(id)?.question || replies.askedYes(id) }, 'B'); return said.join('\n').trim(); },
      writes: async (chosen, work = () => {}, step = null) => (await check.under(state, { mark: words.mark(state.repository_id), chosen, parse: () => { throw new AnswerError('none'); }, first: '1A', to: [], step }, () => { check.beforeWrite(); work(done => check.wrote?.(done)); return true; })).result,
    };
  };
  return { chat, words, folder, root };
}
const FIX = { fix: 'yes' }, UPDATE = { update: 'yes' }, COPIES = { cleanCopies: true };
const did = what => note => note({ what, undo: `undo ${what}` });
const NOTHING = 'Not done: nothing was written.';
const pause = () => new Promise(done => { setTimeout(done, 5); });

test('a no is told what was written elsewhere since it was asked, by the same answer or another', async t => {
  const got = [], see = (name, said) => got.push([name, said]);
  const elsewhere = async (name, ask, ...writes) => {
    const { chat } = computer(t), here = chat('here');
    ask(here);
    await pause();
    for (const [chosen, work, step] of writes) await chat('there').writes(chosen, work, step);
    see(name, here.no());
  };
  const went = (what, where = ' in another chat or in your own terminal') => `Not done here, but since Toolkit asked, your yes${where} went ahead. What was written: ${what} (just now).`;
  const started = (what = 'what it wrote') => `Not done here, but since Toolkit asked, your yes in another chat or in your own terminal started writing (just now), and Toolkit has no note of ${what}. Say toolkit governance to see how it stands now.`;
  await elsewhere('another answer', chat => chat.asks(FIX), [COPIES, did('the copies')]);
  await elsewhere('this answer and another', chat => chat.asks(FIX), [UPDATE, did('the update')], [FIX, did('the settings')]);
  await elsewhere('two asked, one done', chat => chat.asksAll(['settings', 'update']), [UPDATE, did('the update')], [COPIES, did('the copies')]);
  await elsewhere('a write that stopped halfway', chat => chat.asks(FIX), [FIX]);
  await elsewhere('a write that ended with nothing', chat => chat.asks(FIX), [FIX, note => note(null)]);
  await elsewhere('one done, then one that stopped', chat => chat.asks(FIX), [FIX, did('the settings')], [FIX]);
  await elsewhere('a no to auto-merge, and a turn-off', chat => chat.asks({ value: 'off' }, 'auto-merge'), [{ value: 'off' }, did('the rulesets'), 'off-pr']);
  await elsewhere('the turn-off, done by the owner\'s own command', chat => chat.asks({ value: 'off' }, 'off-pr'), [{ value: 'off' }, did('the rulesets')]);
  await elsewhere('a yes to another setup step', chat => chat.asks({ value: 'yes' }, 'pull-request'), [{ value: 'yes' }, did('something'), 'governance']);
  await elsewhere('one of two repositories', chat => chat.asks({ turnOff: 'example/one example/two' }), [{ turnOff: 'example/two' }, did('two')]);
  await elsewhere('other repositories', chat => chat.asks({ turnOff: 'example/one' }), [{ turnOff: 'example/two' }, did('two')]);
  const own = computer(t).chat('here');
  own.asks(FIX);
  await pause();
  await own.writes(FIX, did('the settings'));
  see('this same chat', own.no());
  const before = computer(t);
  await before.chat('there').writes(FIX, did('the settings'));
  await pause();
  const later = before.chat('here');
  later.asks(FIX);
  see('written before it was asked', later.no());
  const other = computer(t), here = other.chat('here');
  here.asks(FIX);
  await pause();
  await other.chat('there', { repository_id: 'another' }).writes(FIX, did('the settings'));
  see('another repository', here.no());
  const undo = (...what) => `\nTo undo it: ${what.map(each => `undo ${each}`).join('; ')}.`;
  // What another answer wrote, then that this one wrote nothing on top of it.
  const beside = what => `${went(what).replace('Not done here, but since', 'Since')}${undo(what)}\n\nNot done: nothing more was written.`;
  assert.deepEqual(got, [
    ['another answer', beside('the copies')],
    ['this answer and another', went('the update (just now); the settings') + undo('the update', 'the settings')],
    ['two asked, one done', went('the update (just now); the copies') + undo('the update', 'the copies')],
    ['a write that stopped halfway', started()],
    ['a write that ended with nothing', NOTHING],
    ['one done, then one that stopped', `${went('the settings')}${undo('the settings')}\n${started('all it wrote')}`],
    ['a no to auto-merge, and a turn-off', beside('the rulesets')],
    ['the turn-off, done by the owner\'s own command', went('the rulesets') + undo('the rulesets')],
    ['a yes to another setup step', beside('something')],
    ['one of two repositories', went('two') + undo('two')],
    ['other repositories', beside('two')],
    ['this same chat', went('the settings', '') + undo('the settings')],
    ['written before it was asked', NOTHING],
    ['another repository', NOTHING],
  ]);
});

const UNKNOWN = 'Not done here, but since Toolkit asked, Toolkit cannot tell whether a yes of yours elsewhere wrote anything. Say toolkit governance to see how it stands now.';
// What stands at `file` cannot be read, written or removed as a file.
const block = file => { fs.rmSync(file, { recursive: true, force: true }); fs.mkdirSync(path.join(file, 'in'), { recursive: true }); };
const notesFile = folder => { const at = fs.readdirSync(folder, { recursive: true }).find(name => path.basename(name).startsWith('wrote-')); assert.ok(at, 'the notes are there'); return path.join(folder, at); };
test('where what was written cannot be read or noted, a no never says that nothing was', async t => {
  const unreadable = computer(t), first = unreadable.chat('here');
  first.asks(FIX);
  await pause();
  await unreadable.chat('there').writes(FIX, did('the settings'));
  block(notesFile(unreadable.folder));
  assert.equal(first.no(), UNKNOWN, 'the notes cannot be read');
  const cut = computer(t), second = cut.chat('here');
  second.asks(FIX);
  await pause();
  await cut.chat('there').writes(FIX, did('the settings'));
  fs.appendFileSync(notesFile(cut.folder), '{"at":');
  assert.equal(second.no(), UNKNOWN, 'a note cut off halfway');
  // The first note is there and the next cannot be added: the marks end, so the no cannot be placed.
  const full = computer(t);
  await full.chat('there').writes(COPIES, did('the copies'));
  const third = full.chat('here');
  third.asks(FIX);
  block(notesFile(full.folder));
  await pause();
  assert.equal(await full.chat('there').writes(FIX, did('the settings')), true);
  fs.rmSync(notesFile(full.folder), { recursive: true });
  assert.equal(third.no(), UNKNOWN, 'the write could not be noted');
  // One write is noted and the next cannot be: the one that is known is named, and that there may be more.
  const part = computer(t), fifth = part.chat('here');
  fifth.asks(FIX);
  await pause();
  await part.chat('there').writes(FIX, did('the settings'));
  const file = notesFile(part.folder), kept = fs.readFileSync(file);
  block(file);
  await part.chat('there').writes(FIX, did('the rulesets'));
  fs.rmSync(file, { recursive: true });
  fs.writeFileSync(file, kept);
  assert.match(fifth.no(), /What was written: the settings \(just now\)\.\nTo undo it: undo the settings\.\nNot done here, but since Toolkit asked, Toolkit cannot tell whether a yes of yours elsewhere wrote anything more\. Say toolkit governance/);
  const crowded = computer(t), fourth = crowded.chat('here');
  fourth.asks(FIX);
  await pause();
  for (let count = 0; count < 3; count += 1) await crowded.chat('there').writes(COPIES, did('x'.repeat(40000)));
  assert.match(fourth.no(), /\nSince Toolkit asked, Toolkit cannot tell whether a yes of yours elsewhere wrote anything more\. /, 'the notes were started afresh');
});

// ---- words said while nothing in Toolkit's folder can be changed ----

test('words said while nothing could be saved leave every earlier answer to be asked about, and no later one', t => {
  const { words, folder, root } = computer(t), says = text => words.heard({ sessionId: 'here', text, repositories: ['repository'] });
  const mark = words.mark('repository'), other = words.mark('another');
  assert.deepEqual(words.since('repository', mark), []);
  const seal = path.join(folder, fs.readdirSync(folder).find(name => name.endsWith('.seal'))), said = seal.replace(/\.seal$/, '');
  const lock = () => { block(seal); fs.rmSync(said, { recursive: true, force: true }); fs.writeFileSync(said, ''); };
  const unlock = value => { fs.rmSync(seal, { recursive: true, force: true }); fs.rmSync(said, { recursive: true, force: true }); if (value) fs.writeFileSync(seal, value); };
  const value = fs.readFileSync(seal);
  for (const [name, speak] of [['once', () => says('stop')], ['twice', () => { says('stop'); says('really stop'); }], ['read meanwhile', () => { says('stop'); assert.equal(words.since('repository', mark), null); assert.equal(words.mark('repository'), null); }]]) {
    lock();
    try { speak(); } catch { /* the caller ends what was kept */ }
    unlock(value);
    assert.equal(words.since('repository', mark), null, name);
    assert.equal(words.since('another', other), null, `${name}: another repository`);
    const next = words.mark('repository');
    assert.deepEqual(words.since('repository', next), [], `${name}: an answer given after it`);
    assert.deepEqual(fs.readdirSync(root), ['home'], `${name}: nothing left behind`);
  }
});

// ---- what is said beside a table that changed ----

test('an answer to a table that changed is told what was written since it was shown', async t => {
  const { chat, words } = computer(t), here = chat('here');
  await chat('there').writes(COPIES, did('the copies'));
  await pause();
  const shown = { mark: words.mark('repository'), at: new Date().toISOString() };
  await pause();
  const said = () => here.since(shown);
  assert.equal(said(), '', 'nothing since');
  await here.writes(FIX, did('the settings'));
  assert.equal(said(), 'Since Toolkit showed it, your yes went ahead. What was written: the settings (just now).\nTo undo it: undo the settings.', 'in this chat alone');
  await chat('there').writes(UPDATE, did('the update'));
  assert.match(said(), /^Since Toolkit showed it, your yes in another chat or in your own terminal went ahead\. What was written: the settings \(just now\); the update \(just now\)\.\n/);
  await chat('there').writes({ liveLanes: 5 });
  assert.match(said(), /Toolkit has no note of all it wrote\./);
  assert.match(here.since({ ...shown, mark: null }), /What was written: the settings[^]*Toolkit cannot tell whether a yes of yours elsewhere wrote anything more/, 'what is noted is said also where the mark cannot be read');
});

test('what was written is said with how long ago it was', async t => {
  const { WrittenAnswers } = require('../scripts/toolkit-governance-written.cjs');
  const { words } = computer(t), started = Date.now(), minute = 60000;
  new WrittenAnswers({ words }).started(['repository'], ['settings']).ended({ what: 'the settings', undo: 'undo it' });
  const mark = words.mark('repository'), said = later => new WrittenAnswers({ words, now: () => started + later + 1000 }).lines('repository', { mark, at: null }, () => 'Since')[0];
  for (const [later, text] of [[0, 'just now'], [-5 * minute, 'just now'], [minute, '1 minute ago'], [59 * minute, '59 minutes ago'], [60 * minute, '1 hour ago'], [23 * 60 * minute, '23 hours ago']]) assert.match(said(later), new RegExp(`the settings \\(${text}\\)\\.$`), text);
});

test('what was written is said as it is, with how to undo it', () => {
  const { WROTE } = require('../scripts/toolkit-governance-written.cjs');
  assert.equal(WROTE.settings({}), null);
  assert.equal(WROTE.settings({ changed: [], unconfirmed: [] }), null);
  const secret = WROTE.settings({ changed: ['secret scanning, turned on'], places: ['security'] }), ruleset = WROTE.settings({ unconfirmed: ['the "one" ruleset: GitHub accepted it, but it was not found when read back'], places: ['protection'] });
  assert.doesNotMatch(secret.undo, /Rulesets/);
  assert.match(ruleset.undo, /Rulesets/);
  assert.match(ruleset.what, /not found when read back/, 'one GitHub took but did not show is never said to be done');
  assert.equal(WROTE.copies('/work', []), null);
  assert.equal(WROTE.off({ name: 'example/one' }), null);
  assert.deepEqual(WROTE.off({ name: 'example/one', url: 'https://example.com/pull/1' }), { what: 'the turn-off pull request https://example.com/pull/1', unsure: null, undo: 'close that pull request without merging it' });
  assert.deepEqual(WROTE.off({ name: 'example/one', bare: true }), { what: 'Toolkit\'s rulesets taken off on example/one', unsure: null, undo: 'say toolkit governance in a copy of example/one, which offers to put the rulesets back' });
});
