'use strict';

// The rule "nothing was written is said only where Toolkit's own notes prove it", tried at each place that decides it
// (#1546 row 220): four inputs a place, each meeting the condition as coded, with the right answer written first. The whole
// path through the prompt check and the commands is toolkit-governance-answer-written.test.cjs's.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const gate = require('../scripts/toolkit-governance-gate.cjs');
const protection = require('../scripts/toolkit-governance-protection.cjs');
const ruleset = require('../scripts/toolkit-governance-ruleset.cjs');
const security = require('../scripts/toolkit-governance-security.cjs');
const turnoff = require('../scripts/toolkit-governance-turnoff.cjs');
const { AnswerCheck } = require('../scripts/toolkit-governance-later-words.cjs');
const { AnswerError } = require('../scripts/toolkit-governance-journey.cjs');
const { ChatReplies } = require('../scripts/toolkit-governance-replies.cjs');
const { DoneWhenBackfillStep } = require('../scripts/toolkit-governance-done-when.cjs');
const { GovernanceMaintenance } = require('../scripts/toolkit-governance-migration.cjs');
const { LiveLanes } = require('../scripts/toolkit-governance-lanes.cjs');
const { OwnerWords } = require('../scripts/toolkit-governance-words.cjs');
const { WeaknessTasks } = require('../scripts/toolkit-governance-weakness.cjs');
const { WROTE } = require('../scripts/toolkit-governance-written.cjs');

const { FILES } = require('../scripts/toolkit-governance-workflows.cjs');
const { ALL_RUN, fakeGitHub, governedSince, SLUG } = require('./support/governance-summary-fixture.cjs');
const { timedOut } = require('./support/governance-later-words-fixture.cjs');

// Each row: [input, the right answer, what gives Toolkit's].
async function table(place, rows) {
  const got = [];
  for (const [input, , run] of rows) got.push([input, await run()]);
  assert.deepEqual(got, rows.map(([input, right]) => [input, right]), place);
}
const NOTHING = 'nothing', UNKNOWN = 'unknown', WRITTEN = 'written', BOTH = 'written and unknown';
const verdict = note => (!note ? NOTHING : note.what ? (note.unsure ? BOTH : WRITTEN) : note.unsure ? UNKNOWN : NOTHING);
const failed = (stderr, more = {}) => () => ({ status: 1, stdout: '', stderr, ...more });
const REFUSED = failed('gh: Must have admin rights to Repository. (HTTP 403)'), DOWN = failed('gh: Bad Gateway (HTTP 502)');

// The settings fix over a fixture GitHub, as the note of it says. `ruleset` answers the protection ruleset's write, `took`
// whether GitHub has it all the same, and `cli` replaces readers and writers (from the fixture's own).
function fix(t, { ruleset: answer = null, took = false, cli = () => ({}), github: options = {}, finish = {} } = {}) {
  return async () => {
    const ctx = governedSince(t), github = fakeGitHub(ctx, options), write = ctx.cli.protectionWriter;
    if (answer) ctx.cli.protectionWriter = (slug, checks, existing) => protection.ghProtectionRulesetWriter(slug, checks, existing, { spawn: () => { if (took) write(slug, checks, existing); return answer(); } });
    const outcome = await new GovernanceMaintenance({ stdout: { write: () => true }, confirm: async () => false, interactive: true, registryOptions: ctx.registryOptions, ...ctx.cli, ...cli(ctx.cli, github) }).finish(ctx.repo, finish);
    return verdict(WROTE.settings(outcome));
  };
}
const refusedAlerts = own => ({ securityWriter: (slug, plan) => own.securityWriter(slug, plan).map(({ setting }) => ({ setting, ok: false, reason: 'forbidden' })) });

test('break list: a failed GitHub write counts as nothing written only where GitHub refused it', async t => {
  await table('toolkit-governance-ruleset.cjs ghFailure and untouched', [
    ['the request itself timed out at GitHub', UNKNOWN, fix(t, { ruleset: failed('gh: Request Timeout (HTTP 408)') })],
    ['a second write, behind it, was refused', UNKNOWN, fix(t, { ruleset: DOWN, github: { alerts: 'disabled' }, cli: refusedAlerts })],
    ['a refusal earlier in the output, a server error at its end', UNKNOWN, fix(t, { ruleset: failed('gh: proxy said HTTP 403 earlier; Bad Gateway (HTTP 502)') })],
    ['stopped by the clock after it printed a refusal', UNKNOWN, fix(t, { ruleset: () => ({ ...timedOut(), stderr: 'gh: Not Found (HTTP 404)' }) })],
  ]);
});

test('break list: a write with no clear answer counts as done only where reading it back shows it', async t => {
  const alerts = reason => own => ({ securityWriter: (slug, plan) => own.securityWriter(slug, plan).map(({ setting }) => ({ setting, ok: false, reason })) });
  await table('toolkit-governance-migration.cjs #added and #applyProtection, toolkit-governance-security.cjs applySecurity', [
    ['taken, and it reads back', WRITTEN, fix(t, { ruleset: timedOut, took: true })],
    ['a setting behind it that reads back, the ruleset not', BOTH, fix(t, { ruleset: timedOut, github: { alerts: 'disabled' }, cli: alerts('gh-unavailable') })],
    ['the no-force-push ruleset sent, and another one is there', UNKNOWN, fix(t, { github: { squash: false, noForcePush: false }, cli: () => ({ rulesetCreator: () => ({ ok: false, reason: 'gh-output-invalid' }) }) })],
    ['taken, and the reading back fails', UNKNOWN, fix(t, { ruleset: timedOut, took: true, cli: (own, github) => ({ protectionReader: slug => (github.own ? { ok: false, reason: 'gh-unavailable' } : own.protectionReader(slug)) }) })],
  ]);
});

test('break list: the note of a settings fix is empty only where every part of it was refused', async t => {
  const off = () => ({ ...ALL_RUN(), workflows: ALL_RUN().workflows.map(entry => (entry.path === FILES.programmeSweep ? { ...entry, state: 'disabled_manually' } : entry)) });
  const workflow = (reader, reason) => ({ github: { squash: false }, finish: { switchedOff: [{ name: 'the sweep', file: FILES.programmeSweep }] }, cli: () => ({ workflowReader: reader, workflowWriter: () => ({ ok: false, reason }) }) });

  await table('toolkit-governance-migration.cjs #changed and #workflowsOn, toolkit-governance-written.cjs WROTE.settings', [
    ['a workflow with no answer, read back still off', UNKNOWN, fix(t, workflow(off, 'gh-unavailable'))],
    ['a workflow with no answer, and its reading back fails', UNKNOWN, fix(t, workflow(() => ({ ok: false, reason: 'gh-unavailable' }), 'gh-request-failed'))],
    ['a setting refused, its ruleset sent with no answer', UNKNOWN, fix(t, { ruleset: timedOut, github: { alerts: 'disabled' }, cli: refusedAlerts })],
    ['a workflow refused', NOTHING, fix(t, workflow(off, 'forbidden'))],
  ]);

  assert.equal(verdict(WROTE.settings({ wrote_files: { root: '/work', files: ['.github/dependabot.yml'] } })), WRITTEN);
});

test('break list: a security file or setting is left out only where it is known not to be written', () => {
  const root = '/work', result = { slug: SLUG, settings: { alerts: 'disabled' }, fixes: { alerts: true }, files: { dependabot: true } };
  const off = () => ({ status: 'drift', settings: { alerts: 'disabled' } });
  const run = (setting, files, reread = off) => () => {
    const { unsure = [], files: wrote = [], settings } = security.applySecurity(root, result, { writer: () => [{ setting: 'alerts', ...setting }], fileWriter: files, reread });
    const written = settings.some(({ ok }) => ok) || wrote.some(entry => entry.result === 'written'), unknown = unsure.length > 0 || wrote.some(entry => entry.result !== 'written');
    return written ? (unknown ? BOTH : WRITTEN) : unknown ? UNKNOWN : NOTHING;
  };
  const wrote = () => [{ file: '.github/dependabot.yml', result: 'written' }], none = () => [];
  return table('toolkit-governance-security.cjs applySecurity', [
    ['no answer, reads back on', WRITTEN, run({ ok: false, reason: 'gh-unavailable' }, none, () => ({ status: 'conformant', settings: { alerts: 'enabled' } }))],
    ['a server error, with a file behind it', BOTH, run({ ok: false, reason: 'gh-request-failed' }, wrote)],
    ['refused, and the file writer threw', UNKNOWN, run({ ok: false, reason: 'forbidden' }, () => { throw new Error('EBUSY'); })],
    ['no answer, and the reading back fails', UNKNOWN, run({ ok: false, reason: 'gh-unavailable' }, none, () => { throw new Error('unread'); })],
  ]);
});

// ---- the notes, and what an answer is told ----

const STATE = { repository_id: 'repository' }, FIX = { fix: 'yes' }, UPDATE = { update: 'yes' };
const pause = () => new Promise(done => { setTimeout(done, 5); });
const did = what => note => note({ what, undo: `undo ${what}` });
// Two chats on one computer over the real records. `reads` is when a chat read its table, `told` what an answer to that
// is told, and `says` a line as that command then prints it.
function computer(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-nothing-written-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'home', 'user-state');
  fs.mkdirSync(folder, { recursive: true });
  const words = new OwnerWords({ folder });
  const chat = (session, id = 'repository') => {
    const said = [], registryOptions = { stateDirectory: folder, testOnly: true }, state = { ...STATE, repository_id: id };
    const epoch = new gate.SessionEpochs({ registryOptions }).start(session, 'startup', id);
    const replies = new ChatReplies({ registryOptions, session, cloud: false });
    const check = new AnswerCheck({ print: lines => said.push(...lines), yes: () => ({ spend() {} }), replies });
    const take = () => said.splice(0).join('\n').trim();
    let entry = null;
    return {
      // What a command read its table from, and the card it then shows after what it did, as setup's next card is.
      starts: () => { replies.reading(id, { table: true }); },
      shows: () => { entry = { read: replies.read }; },
      reads: () => { entry = { read: replies.reading(id) }; },
      told: () => { check.tell(state, entry); return take(); },
      says: line => check.say(line),
      asks: chosen => { check.ask({ first: '1A', said: [] }, { entry: { epoch, repository_id: id, root, bank_reference: 'shown' }, answer: '1A' }, chosen); take(); },
      no: () => { check.replied(state, { repository_id: id, bank_reference: replies.kept(id).question }, 'B'); return take(); },
      writes: async (chosen, work = () => {}) => { await check.under(state, { mark: words.mark(id), chosen, parse: () => { throw new AnswerError('none'); }, first: '1A', to: [] }, () => { check.beforeWrite(); return work(done => check.wrote(done)); }); },
    };
  };
  const notes = () => { const at = fs.readdirSync(folder, { recursive: true }).find(name => path.basename(name).startsWith('wrote-')); assert.ok(at, 'the notes are there'); return path.join(folder, at); };
  return { chat, notes };
}
const names = (text, ...what) => what.filter(each => text.includes(each)).join(', ') || (/cannot tell/.test(text) ? UNKNOWN : text ? 'something else' : NOTHING);

test('break list: a note is left out only where it ended with nothing, or before the table was read', async t => {
  await table('toolkit-governance-written.cjs WrittenAnswers.lines', [
    ['begun before the table was read, ended after it', 'the settings', async () => {
      const { chat } = computer(t), here = chat('here');
      await chat('there').writes(FIX, async note => { await pause(); here.reads(); await pause(); did('the settings')(note); });
      return names(here.told(), 'the settings');
    }],
    ['a second write behind one that ended with nothing', 'the update', async () => {
      const { chat } = computer(t), here = chat('here');
      here.reads();
      await chat('there').writes(FIX, note => note(null));
      await chat('there').writes(UPDATE, did('the update'));
      return names(here.told(), 'the settings', 'the update');
    }],
    ['still running when the table was read', 'started writing', async () => {
      const { chat } = computer(t), here = chat('here');
      let told = null;
      await chat('there').writes(FIX, async () => { await pause(); here.reads(); await pause(); told = here.told(); });
      return names(told, 'started writing');
    }],
    ['ended after it with no word of what it wrote', 'started writing', async () => {
      const { chat } = computer(t), here = chat('here');
      await chat('there').writes(FIX, async () => { await pause(); here.reads(); await pause(); });
      return names(here.told(), 'started writing');
    }],
    ['ended before it with no word of what it wrote', NOTHING, async () => {
      const { chat } = computer(t), here = chat('here');
      await chat('there').writes(FIX);
      await pause();
      here.reads();
      return names(here.told(), 'started writing');
    }],
    ['shown by the command that wrote, as setup\'s next card is', NOTHING, async () => {
      const { chat } = computer(t), here = chat('here');
      here.starts();
      await pause();
      await here.writes(FIX, () => 0);
      here.shows();
      return names(here.told(), 'started writing');
    }],
    ['shown by that command, which stopped halfway', 'started writing', async () => {
      const { chat } = computer(t), here = chat('here');
      here.starts();
      await pause();
      await here.writes(FIX, () => 1);
      here.shows();
      return names(here.told(), 'started writing');
    }],
    ['shown by that command, and another chat wrote meanwhile', 'the update', async () => {
      const { chat } = computer(t), here = chat('here');
      here.starts();
      await pause();
      await chat('there').writes(UPDATE, did('the update'));
      await here.writes(FIX, () => 0);
      here.shows();
      return names(here.told(), 'started writing', 'the update');
    }],
    ['the notes cannot be read', UNKNOWN, async () => {
      const { chat, notes } = computer(t), here = chat('here');
      here.reads();
      await chat('there').writes(FIX, did('the settings'));
      const file = notes();
      fs.rmSync(file);
      fs.mkdirSync(path.join(file, 'in'), { recursive: true });
      return names(here.told(), 'the settings');
    }],
  ]);
});

test('break list: a write is told once, and one after that is told too', async t => {
  await table('toolkit-governance-later-words.cjs tell', [
    ['a second answer to the same table', NOTHING, async () => {
      const { chat } = computer(t), here = chat('here');
      here.reads();
      await chat('there').writes(FIX, did('the settings'));
      await pause();
      here.told();
      return names(here.told(), 'the settings');
    }],
    ['another write after the first was told', 'the update', async () => {
      const { chat } = computer(t), here = chat('here');
      here.reads();
      await chat('there').writes(FIX, did('the settings'));
      await pause();
      here.told();
      await chat('there').writes(UPDATE, did('the update'));
      return names(here.told(), 'the settings', 'the update');
    }],
    ['told in one chat, a third chat still open', 'the settings', async () => {
      const { chat } = computer(t), here = chat('here'), third = chat('third');
      here.reads();
      third.reads();
      await chat('there').writes(FIX, did('the settings'));
      here.told();
      return names(third.told(), 'the settings');
    }],
    ['the notes read again after a failed read', 'the settings', async () => {
      const { chat, notes } = computer(t), here = chat('here');
      here.reads();
      await chat('there').writes(FIX, did('the settings'));
      const file = notes(), kept = fs.readFileSync(file);
      fs.writeFileSync(file, '{"cut');
      const first = names(here.told(), 'the settings');
      fs.writeFileSync(file, kept);
      assert.equal(first, UNKNOWN);
      here.reads();
      return names((await chat('there').writes(FIX, did('the settings')), here.told()), 'the settings');
    }],
  ]);
});

test('break list: a line that says nothing was written is changed only after a write was told, and every such line is', async t => {
  const after = async (line, write = true) => {
    const { chat } = computer(t), here = chat('here');
    here.reads();
    if (write) await chat('there').writes(FIX, did('the settings'));
    here.told();
    return here.says(line);
  };
  await table('toolkit-governance-later-words.cjs say', [
    ['a no to the fix', 'GitHub settings: left as it is now. Nothing more was written; Toolkit asks again next time.', () => after('GitHub settings: not changed. Nothing was written; Toolkit asks again next time.')],
    ['two of them in one text', 'Kept on. Nothing more changed.\n\n**Nothing more was changed on GitHub.**', () => after('Kept on. Nothing changed.\n\n**Nothing was changed on GitHub.**')],
    ['words that say something else', 'The read works now and nothing Toolkit showed has changed.', () => after('The read works now and nothing Toolkit showed has changed.')],
    ['no write to tell of', 'Not done: nothing was written.', () => after('Not done: nothing was written.', false)],
  ]);
});

test('break list: a no says nothing was written only where nothing was', async t => {
  const no = async (chosen, ...writes) => {
    const { chat } = computer(t), here = chat('here');
    here.asks(chosen);
    await pause();
    for (const [what, work, id] of writes) await chat('there', id).writes(what, work);
    const out = here.no();
    return [/Not done: nothing (?:more )?was written\./.exec(out)?.[0] || null, names(out, 'the settings', 'the update', 'the copies')].filter(Boolean).join(' / ');
  };
  await table('toolkit-governance-later-words.cjs replied', [
    ['only another item was written', 'Not done: nothing more was written. / the update', () => no(FIX, [UPDATE, did('the update')])],
    ['the same item, and another behind it', 'the settings, the copies', () => no(FIX, [FIX, did('the settings')], [{ cleanCopies: true }, did('the copies')])],
    ['the same item in another repository', 'Not done: nothing was written. / something else', () => no(FIX, [FIX, did('the settings'), 'another'])],
    ['the same item, with no clear answer', UNKNOWN, () => no(FIX, [FIX, note => note({ what: null, unsure: 'the ruleset', undo: 'undo it' })])],
  ]);
});

// Every kind of write an answer makes, each done, refused, timed out and half done: what a B in the other chat is told. Half
// done is one part written and one with no answer where a kind has parts, else a command that stopped and noted no end.
test('siblings: every kind of write, done, refused, timed out or half done, is said as it is in the other chat', async t => {
  const file = '.github/dependabot.yml', rules = 'the "one" ruleset, added', alerts = 'Dependabot alerts, turned on', sweep = 'the sweep workflow, switched on', url = 'https://example.com/pull/1';
  const STOPPED = null, one = (what, place) => [what, WROTE.settings({ changed: [what], places: [place] }), WROTE.settings({ unsure: [what], places: [place] }), WROTE.settings({ changed: [what], unsure: ['another setting'], places: [place] })];
  const kinds = {
    files: [file, WROTE.settings({ wrote_files: { root: '/work', files: [file] } }), WROTE.settings({ unsure: [file] }), WROTE.settings({ wrote_files: { root: '/work', files: [file] }, unsure: ['another file'] })],
    rulesets: one(rules, 'protection'), 'security settings': one(alerts, 'security'), workflows: one(sweep, 'actions'),
    lanes: ['live lanes set to 4', WROTE.lanes(4), STOPPED, STOPPED],
    copies: ['AGENTS.md', WROTE.copies('/work', [{ file: 'AGENTS.md' }]), STOPPED, STOPPED],
    'the App': ['the Governance App taken off', WROTE.app(SLUG), STOPPED, STOPPED],
    'a turn-off': ['rulesets taken off', WROTE.off({ name: SLUG, bare: true, url }), WROTE.off({ name: SLUG, unsure: ['the removal of the ruleset'] }), WROTE.off({ name: SLUG, bare: true, unsure: ['the turn-off pull request'] })],
    'a pull request': [url, WROTE.update({ url }), STOPPED, STOPPED],
  };
  const told = async work => {
    const { chat } = computer(t), here = chat('here');
    here.asks(FIX);
    await pause();
    await chat('there').writes(FIX, work).catch(error => assert.equal(error.message, 'stopped'));
    const out = here.no();
    return [/nothing was/i.test(out) ? NOTHING : null, /What was written:/.test(out) ? WRITTEN : null, /cannot tell whether that went through/.test(out) ? 'tried' : null, /started writing/.test(out) ? 'started' : null, /^To undo it: /m.test(out) ? 'undo' : null].filter(Boolean).join(', ');
  };
  const as = ended => note => { if (ended === STOPPED) throw new Error('stopped'); note(ended); };
  const rows = [];
  for (const [kind, [, done, timed, half]] of Object.entries(kinds)) {
    const undone = kind === 'files' ? 'tried' : 'tried, undo';
    rows.push([`${kind}, done`, 'written, undo', () => told(as(done))], [`${kind}, refused`, NOTHING, () => told(note => note(null))],
      [`${kind}, timed out`, timed ? undone : 'started', () => told(as(timed))], [`${kind}, half done`, half ? 'written, tried, undo' : 'started', () => told(as(half))]);
  }
  await table('every kind of write', rows);
});

// ---- the other kinds of write ----

const nothingSaid = lines => (/nothing was written|nothing changed/i.test([].concat(lines).join('\n')) ? NOTHING : UNKNOWN);

test('break list: a lanes change that failed says nothing was written only before its first write', t => {
  const lanes = ({ make = null, corrupt = null, given = 4 } = {}) => () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-lanes-breaks-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const registryOptions = { stateDirectory: path.join(home, 'state'), testOnly: true }, state = { repository_id: 'repo-id-lanes', repository: SLUG, root: home };
    const settings = require('../scripts/toolkit-controller-settings.cjs'), file = settings.localFile(state.repository_id, registryOptions);
    const write = text => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
    if (corrupt !== null) write(corrupt);
    const made = new LiveLanes({ registryOptions, environment: {}, settingsMaker: make && (() => make(write)) }).set(state, { liveLanes: given, said: 'live lanes 4' });
    assert.equal(made.ok, false, made.line);
    return nothingSaid(made.line);
  };
  return table('toolkit-governance-lanes.cjs set', [
    ['the settings file could not be made', NOTHING, lanes({ make: () => null })],
    ['the file was made, and the change to it failed', UNKNOWN, lanes({ make: write => { write('{'); return { text: 'made' }; } })],
    ['the file was made though its maker says it failed', UNKNOWN, lanes({ make: write => { write('{'); return null; } })],
    ['the file there cannot be read', NOTHING, lanes({ corrupt: '{' })],
  ]);
});

test('break list: a turn-off that failed says nothing changed only where GitHub refused it before anything did', async () => {
  const names = turnoff.rulesetNames();
  const off = ({ removes = () => ({ ok: true }), lists = null, publishes = () => { throw Object.assign(new Error('down'), { code: 'PROPOSAL_GITHUB_UNAVAILABLE' }); } }) => () => {
    let held = names.slice(0, 2).map((name, index) => ({ id: index + 1, name })), asked = 0;
    const rulesets = {
      list: () => { asked += 1; return lists?.(asked) || { ok: true, rulesets: held }; },
      remove: (slug, id) => { const done = removes(id); if (done.ok || done.took) held = held.filter(entry => entry.id !== id); return done; },
    };
    const done = turnoff.turnOffByName(SLUG, { transport: { list: () => [], publishOff: publishes, read: () => { throw new Error('unread'); } }, rulesets });
    assert.equal(done.ok, false);
    return verdict(WROTE.off({ name: SLUG, bare: done.unprotected, unsure: done.unsure }));
  };
  const lost = took => ({ ok: false, reason: 'gh-unavailable', took });
  await table('toolkit-governance-turnoff.cjs removeRulesets and turnOffByName', [
    ['the first removal got no answer, and it is still there', UNKNOWN, off({ removes: () => lost(false) })],
    ['the first came off with no answer, the second refused', WRITTEN, off({ removes: id => (id === 1 ? lost(true) : { ok: false, reason: 'forbidden' }) })],
    ['both off, and the pull request got no answer', BOTH, off({})],
    ['both off, and the pull request refused before any of it was made', WRITTEN, off({ publishes: () => { throw Object.assign(new Error('changed'), { code: 'PROPOSAL_BRANCH_CHANGED' }); } })],
    ['both off, the pull request made, and it does not read back', BOTH, off({ publishes: () => ({ number: 9, head: 'a'.repeat(40), kept: [] }) })],
    ['no answer, and the list cannot be read again', UNKNOWN, off({ removes: () => lost(true), lists: count => (count > 1 ? { ok: false, reason: 'gh-unavailable' } : null) })],
  ]);
});

test('break list: a rows conversion that stopped says nothing was written only before its first write', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-rows-breaks-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const convert = backfill => () => nothingSaid(new DoneWhenBackfillStep({ registryOptions: { stateDirectory: path.join(home, 'state'), testOnly: true }, backfill }).apply({ root: '/work', repository_id: 'repository' }, () => {}).lines);
  const stop = () => { throw Object.assign(new Error('down'), { code: 'GITHUB_TIMEOUT' }); };
  await table('toolkit-governance-done-when.cjs apply', [
    ['stopped while the pages were read', NOTHING, convert(stop)],
    ['stopped on the second page', UNKNOWN, convert((root, { beforeWrite }) => { beforeWrite(); stop(); })],
    ['the one page it wrote got no answer', UNKNOWN, convert((root, { beforeWrite }) => { beforeWrite(); return { results: [{ issue: 3, outcome: 'REFUSED', code: 'GITHUB_TIMEOUT', detail: 'no answer' }] }; })],
    ['no page has rows', NOTHING, convert(() => ({ results: [] }))],
  ]);
});

test('break list: a cleanup that stopped halfway is never noted as nothing written', async t => {
  const { run, answers } = require('./support/governance-summary-fixture.cjs');
  const { fixture, inChat, otherChat, says } = require('./support/governance-summary-fixture.cjs'), { send } = require('./support/governance-later-words-fixture.cjs');
  const other = 'session-other', ctx = fixture(t);
  await run(ctx, ['setup']);
  otherChat(ctx, other);
  await answers(ctx, 'toolkit governance', other);
  await run(inChat(ctx, other), ['setup']);
  await send(ctx, says(ctx, 'clean up copies, but not today', other), 'clean up copies', other);
  // The first file goes, and the next is held by another program.
  const { writeFileSync } = fs, held = path.join(ctx.repo, '.github', 'toolkit-programme.json');
  fs.writeFileSync = (file, ...rest) => { if (file === held) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return writeFileSync(file, ...rest); };
  let first;
  try { first = await answers(ctx, 'clean up copies'); } finally { fs.writeFileSync = writeFileSync; }
  assert.match(first.out, /could not be cleaned up \(EBUSY\)/);

  const { out } = await answers(ctx, 'B', other);
  assert.match(out, /started writing \(just now\), and Toolkit has no note of what it wrote/);
  assert.doesNotMatch(out, /nothing was written/i);
});

test('break list: a task for the controller is left out only where GitHub refused it', async () => {
  const finding = check => ({ kind: 'no-producer', check, file: null, detail: `${check} has no job` });
  const file = (create, findings = [finding('one')]) => () => new WeaknessTasks({ request: (method, endpoint) => (method === 'GET' ? { ok: true, value: [] } : endpoint.endsWith('/issues') ? create() : { ok: false, reason: 'gh-request-failed' }) })
    .file(SLUG, 1, findings).map(task => (task.unsure ? UNKNOWN : task.state === 'not-filed' ? NOTHING : WRITTEN)).join(', ');
  let count = 0;
  await table('toolkit-governance-weakness.cjs file', [
    ['no answer', UNKNOWN, file(() => ({ ok: false, reason: 'gh-unavailable' }))],
    ['the second one refused', `${UNKNOWN}, ${NOTHING}`, file(() => ({ ok: false, reason: (count += 1) === 1 ? 'gh-request-failed' : 'forbidden' }), [finding('one'), finding('two')])],
    ['filed, and its link failed', WRITTEN, file(() => ({ ok: true, value: { number: 7, id: 70 } }))],
    ['an answer that cannot be read', UNKNOWN, file(() => ({ ok: true, value: null }))],
  ]);
});

test('GitHub\'s real writers say which failed writes changed nothing', () => {
  const own = { id: 7, name: 'own', target: 'branch', enforcement: 'active', source_type: 'Repository', conditions: { ref_name: { include: ['~ALL'], exclude: [] } }, bypass_actors: [], rules: [{ type: 'non_fast_forward' }] };
  const spawnOf = answer => (command, args) => (args.includes('-X') ? answer() : { status: 0, stdout: JSON.stringify(own) });
  const writers = {
    'a new ruleset': spawn => ruleset.ghRulesetCreator(SLUG, { spawn }),
    'the programme state ruleset': spawn => ruleset.ghKeepStateRulesetCreator(SLUG, { spawn }),
    'an old ruleset repaired': spawn => ruleset.ghDependabotExclusionWriter(SLUG, { id: 7, name: 'own' }, { spawn }),
    'default-branch protection': spawn => protection.ghProtectionRulesetWriter(SLUG, ['validate'], null, { spawn }),
    'a security setting': spawn => security.ghSecurityWriter(SLUG, { alerts: true }, { spawn })[0],
  };
  const answers = { 'no answer in time': [timedOut, false], 'a server error': [DOWN, false], refused: [REFUSED, true], 'not valid': [failed('gh: Validation Failed (HTTP 422)'), true], 'gh is not there': [() => ({ error: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) }), true] };
  for (const [writer, write] of Object.entries(writers)) for (const [answer, [gives, nothing]] of Object.entries(answers)) assert.equal(ruleset.untouched(write(spawnOf(gives))), nothing, `${writer}: ${answer}`);
});
