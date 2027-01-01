'use strict';

// The controller's notes (#1546 row 257; repo/scripts/toolkit-controller-notes.cjs): the command over an in-memory programme and
// a real Git evidence store, the turn-end reminder over the owed-check fixture, and the takeover that reads them.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { ControllerNotes, MAX_BYTES } = require('../scripts/toolkit-controller-notes-file.cjs');
const { main } = require('../scripts/toolkit-controller-notes.cjs');
const { OwnerQuestions } = require('../scripts/toolkit-owner-questions.cjs');
const { OwnerSteps } = require('../scripts/toolkit-owner-steps.cjs');
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const { formatTakeover } = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs');
const { NEW, REPO, STORE_PATH, controller, fixture: programme } = require('./programme-takeover-fixture.cjs');
const { PLANTED, git, world } = require('./support/toolkit-store-world.cjs');
const { pii, prText } = require('./support/personal-data-fixtures.cjs');
const answers = require('./support/controller-notes-answers.cjs');
const { MERGE_OKS } = require('../../skills/github-program-reconciler/scripts/programme-takeover-work.cjs');
const { CHILD, HOUR, NOW, SESSION, iso, fixture: chat, sectionOf, reads } = require('./support/owed-check-fixture.cjs');
const { builderFolder } = require('./support/unsaved-build.cjs');

const FILE = `${STORE_PATH}handover/controller-notes.md`;
const TITLE = 'Controller\'s notes to save';
const TEXT = '# Notes\n\n## Work at hand\n\n- Task 12 waits for its review.\n';

// A controller with its programme, a checkout of the evidence store and a file of notes. `at` is the clock.
function desk(t, { at = NOW } = {}) {
  const store = world(t);
  const fx = { store, programme: programme(), at, out: '', err: '' };
  fx.file = path.join(store.base, 'notes.md');
  fx.deps = () => ({ home: store.home, cwd: store.base, nowMs: fx.at, env: {}, programme: fx.programme.deps(), runningClock: () => 0,
    store: { ...store.deps, readBinding: () => ({ ok: true, store: { kind: 'github', repository: 'Owner/Store', branch: 'main', path: STORE_PATH } }) },
    stdout: { write: text => { fx.out += text; } }, stderr: { write: text => { fx.err += text; } } });
  fx.run = (...argv) => { fx.out = ''; fx.err = ''; return main(argv, fx.deps()); };
  fx.save = (text = TEXT, session = controller.session) => { fs.writeFileSync(fx.file, text); return fx.run('save', '--file', fx.file, '--store', store.dir, '--session', session); };
  // What the programme's GitHub shows of the store: the text saved in the real one.
  fx.publish = (text = store.remoteFile(FILE)) => fx.programme.github.files.set(FILE, { text, sha: 'a'.repeat(40) });
  return fx;
}
const refusedAll = (fx, code, said, label) => {
  assert.equal(code, 1, label);
  assert.match(fx.err, said, label);
  assert.equal(fx.store.remoteHas(FILE), false, `${label}: nothing reached the store`);
  assert.equal(git(fx.store.dir, 'status', '--porcelain'), '', `${label}: nothing is left in the checkout`);
};

test('the controller saves its notes with who, which epoch and when; the next save replaces that line and goes on top of the store\'s newest', t => {
  const fx = desk(t);
  assert.equal(fx.save(), 0, fx.err);
  assert.equal(fx.store.remoteFile(FILE), `# Notes\n\nSaved by ${controller.session} at epoch 1, 2026-11-23T12:00:00.000Z.\n\n## Work at hand\n\n- Task 12 waits for its review.\n`);
  assert.match(fx.out, /^Saved: https:\/\/github\.com\/acme\/state-store\/blob\/main\/state\/acme\/app\/handover\/controller-notes\.md\n$/);
  // Another writer's save from another clone, then ours again.
  fx.store.raceIn(FILE, 'theirs\n')();
  fx.at += HOUR;
  assert.equal(fx.save(fx.store.remoteFile(FILE).replace('theirs', '# Ours\n\nSaved by old at epoch 1, 2026-11-23T12:00:00.000Z.\n\nText')), 0, fx.err);
  assert.equal(fx.store.remoteFile(FILE), `# Ours\n\nSaved by ${controller.session} at epoch 1, 2026-11-23T13:00:00.000Z.\n\n\nText\n`);
  fx.publish();
  fx.at += 3 * HOUR;
  assert.equal(fx.run('status'), 0);
  assert.equal(fx.out, `Controller's notes: https://github.com/acme/state-store/blob/main/${FILE}, saved by ${controller.session} at epoch 1, 3 h ago\n`);
});

test('any other session is refused, and so is a controller that a takeover replaced while the store was being read', t => {
  const fx = desk(t);
  refusedAll(fx, fx.save(TEXT, 'desk-controller-9'), /^The notes are not saved: only the controller saves them\. The parent document is held by /, 'another session');
  let raced = false;
  fx.store.hooks.onCall = ([step]) => { if (step === 'fetch' && !raced) { raced = true; fx.programme.rivalClaims(); } return undefined; };
  refusedAll(fx, fx.save(), /only the controller saves them/, 'replaced meanwhile');
  assert.equal(raced, true);
});

test('what the notes may not hold is refused with its line named and never repeated: too much, a lane number, a computer\'s path, a secret, personal data', t => {
  const fx = desk(t);
  const rows = [['We run 4 lanes now', /line 5: a number on a line about lanes/], ['Lane cap: six', /line 5: a number on a line about lanes/], ['a 3-lane plan', /line 5: a number on a line about lanes/],
    [`Look in ${prText.windowsHome('fixture')}`, /line 5: a path on a computer/], [`Look in /c${prText.macHome('fixture')}`, /line 5: a path on a computer/],
    [`key ${PLANTED}`, /line 5: a secret/], [`write to ${pii.email()}`, /line 5: personal data/], [`call ${pii.sgPlus()}`, /line 5: personal data/]];
  for (const [row, said] of rows) {
    refusedAll(fx, fx.save(`# Notes\n\nFine: row 12, 2 pull requests, PR 2404.\n\n- ${row}\n`), said, String(said));
    assert.equal(fx.err.includes(row), false, 'the text itself is not repeated');
  }
  refusedAll(fx, fx.save(`# Notes\n${'x'.repeat(MAX_BYTES)}\n`), new RegExp(`\\d+ bytes over the limit of ${MAX_BYTES}`), 'too long');
  refusedAll(fx, fx.save(' \n'), /the file is empty/, 'empty');
  refusedAll(fx, fx.save(Buffer.from([0xff, 0xfe, 0x41, 0])), /could not be read as UTF-8 text/, 'another encoding');
});

test('a save that never reached the store is no success, and the next one lands', t => {
  const fx = desk(t);
  fx.store.hooks.refusePushes = 4;
  assert.equal(fx.save(), 1);
  assert.match(fx.err, /\nThe notes are not saved: Stopped: /);
  assert.equal(fx.out, '');
  assert.equal(fx.save(), 0, fx.err);
  assert.equal(fx.store.remoteHas(FILE), true);
});

// Rule: `save` says saved only when the store's file holds this text; else it names the text that stands, where ours is and the next step.
const other = (fx, word) => ControllerNotes.stamped(`# Notes\n\n- ${word}\n`, { session: 'other-controller', epoch: 2, now: new Date(fx.at).toISOString() });
const notSaved = (fx, code, word) => {
  assert.deepEqual([code, fx.out], [1, '']);
  assert.match(fx.err, /The notes are not saved: another save got in first, and its text stands: https:\S+controller-notes\.md, saved by other-controller at epoch 2, 0 min ago\. Yours is kept at (\S+)\. make a new draft/);
  assert.match(fx.store.remoteFile(FILE), /Saved by other-controller/);
  const kept = /Yours is kept at https:\/\/github\.com\/acme\/state-store\/blob\/main\/(\S+)\. make/.exec(fx.err)[1];
  assert.match(fx.store.remoteFile(kept), new RegExp(word));
};
test('red-first (PR 2410 G2 M2): another save that lands between our read of the store and our push stands, and ours is said to be not saved', t => {
  const fx = desk(t);
  assert.equal(fx.save(), 0, fx.err);
  fx.at += HOUR;
  fx.store.hooks.beforePush = fx.store.raceIn(FILE, other(fx, 'theirs'));
  notSaved(fx, fx.save('# Notes\n\n- Ours, the newest.\n'), 'Ours, the newest');
  // What it says to do next works.
  assert.equal(fx.save('# Notes\n\n- Both.\n'), 0, fx.err);
  assert.match(fx.store.remoteFile(FILE), /- Both\./);
});
test('red-first (PR 2410 G2 M2): after a save that failed and another writer\'s save, ours is said to be not saved', t => {
  const fx = desk(t);
  assert.equal(fx.save(), 0, fx.err);
  fx.store.hooks.refusePushes = 4;
  assert.equal(fx.save('# Notes\n\n- Never sent.\n'), 1);
  assert.match(fx.err, /The notes are not saved: Stopped: [^\n]+ Your text is still in the file you gave\. node "[^"]+toolkit-controller-notes\.cjs" status says whose text stands now/);
  fx.store.raceIn(FILE, other(fx, 'theirs'))();
  notSaved(fx, fx.save('# Notes\n\n- The third.\n'), 'The third');
});
test('red-first (PR 2410 G2 M2): what the file holds decides, also where the store command names no conflict', t => {
  const fx = desk(t);
  const { EvidenceStore } = require('../scripts/toolkit-store.cjs');
  const real = EvidenceStore.prototype.textAt;
  t.after(() => { EvidenceStore.prototype.textAt = real; });
  EvidenceStore.prototype.textAt = () => other(fx, 'theirs');
  assert.equal(fx.save(), 1);
  assert.match(fx.err, /saved by other-controller at epoch 2, 0 min ago\. Yours is in the file you gave\./);
  EvidenceStore.prototype.textAt = () => null;
  assert.equal(fx.save(), 1);
  assert.match(fx.err, /its text stands: none \(https:/);
});

test('a merge OK written after the draft is marked as the notes are saved, once however often they are, and the drafted words are left', t => {
  const fx = desk(t);
  const text = `# Notes\n\n- The owner said yes to PR 12: merge it when green\n- Task 12 waits.\n- ${MERGE_OKS}\n`;
  assert.equal(fx.save(text), 0, fx.err);
  const saved = fx.store.remoteFile(FILE);
  assert.ok(saved.endsWith(`merge it when green (no merge approval carries over: ask again)\n- Task 12 waits.\n- ${MERGE_OKS}\n`), saved);
  fx.publish();
  fx.run('draft');
  assert.equal(fx.save(fx.out), 0, fx.err);
  assert.equal(fx.store.remoteFile(FILE).split('ask again)').length, 2);
});

test('the notes made by hand before this command can be stored: nothing in them is refused but their length', () => {
  // Their lines that speak of lanes, dates, merges and folders, in their own words.
  const rows = ['# Notes for the next Toolkit controller', '', 'Written by claude-code-desktop-controller-12 on 26 Dec 2026, 17:08Z.', '', '## How the owner wants it run now', '',
    '- Every lane keeps working until the account\'s usage runs out; a new controller may take over at any time (INT-TK421-1816). So builders save their branch after each finished step, at most about two hours apart.',
    '- The number of lanes is kept on each computer only and is never written on GitHub or here. A new computer starts at the default: ask the owner for the number first.', '', '## Work at hand (26 Dec, 17:08Z)', '',
    '| Task | What | Where it is |', '|---|---|---|', '| #1546 | Rows 257, 255, what is left of 258 | build at work since 16:44Z; plan `evidence/g0-1546-ready/PLAN.md`, slice 2 |', '',
    'Told to the owner on 27 Dec, 00:25 their time: stay on the present number of live lanes (it is saved on that computer only); it resets on Wednesday 30 Dec, 08:00 their time.', ''];
  assert.deepEqual(ControllerNotes.faults(rows.join('\n')), []);
});

test('a draft keeps what the controller wrote, fills in what no page holds, and can be saved as it is', t => {
  const fx = desk(t);
  assert.equal(fx.run('draft'), 0, fx.err);
  assert.match(fx.out, /^# Notes for the next controller\n[\s\S]+\n## Work at hand\n[\s\S]+### Questions open with the owner\n\n- None\n[\s\S]+### Builds on this computer\n\n- None\n/);
  OwnerQuestions.of(REPO, fx.deps()).add({ question: 'Which colour?', options: [{ letter: 'A', label: 'Blue' }, { letter: 'B', label: 'Red' }] });
  OwnerSteps.of(REPO, fx.deps()).add({ title: 'Check the page', step: '**Check the page:** open it.' });
  // Two builds: one with a commit only here, one all on GitHub.
  const build = (n, saved, { gone = false, bound = true } = {}) => {
    const session = `00000000-0000-4000-a000-00000000000${n}`;
    const folder = builderFolder(t, { now: NOW });
    folder.commit(180);
    if (saved) folder.push();
    if (gone) fs.rmSync(folder.work, { recursive: true, force: true, maxRetries: 5 });
    if (bound) checkpoint.writeLocalBinding({ session_hash: checkpoint.sessionHash(session), repository: REPO, issue: n, assignment: `g1-${n}-a1`, role: 'G1', repo_root: folder.work, bound_at: new Date(NOW - 5 * HOUR).toISOString() }, { home: fx.store.home });
    assert.equal(cache.writeGateSession(REPO, { issue: n, assignment: `g1-${n}-a1`, host: 'claude-code', session: CHILD(n), closed: false }, { home: fx.store.home, now: () => new Date(NOW - 5 * HOUR).toISOString() }), true);
  };
  build(3, false);
  build(4, true);
  build(5, true, { gone: true });
  build(6, true, { bound: false });
  fx.publish(`# Mine\n\nSaved by x at epoch 1, 2026-11-23T10:00:00.000Z.\n\n## Work at hand\n\n- Kept words.\n- The owner said OK to merge PR 9.\n\n## What Toolkit filled in\n\n### Questions open with the owner\n\n- Old question\n\n## Written after\n\n- Also kept.\n`);
  assert.equal(fx.run('draft'), 0, fx.err);
  const drafted = fx.out;
  assert.match(drafted, /^# Mine\n\n## Work at hand\n\n- Kept words\.\n- The owner said OK to merge PR 9\. \(no merge approval carries over: ask again\)\n\n## Written after\n\n- Also kept\.\n\n## What Toolkit filled in\n/);
  assert.doesNotMatch(drafted, /Old question|Saved by x/);
  assert.match(drafted, /- Open question Q1: Which colour\?/);
  assert.match(drafted, /- N1: .*Check the page/);
  assert.match(drafted, /- g1-3-a1 on #3: branch feat\/build-9, 1 commit only on this computer \(read 0 min ago\)\n- g1-4-a1 on #4: branch feat\/build-9, all of it on GitHub \(read 0 min ago\)\n- g1-5-a1 on #5: not read since [^\n]+: its folder is gone\n- g1-6-a1 on #6: not read: its chat has no folder on record on this computer\n/);
  assert.match(drafted, /### Session starts that wait\n\n- Not read: Toolkit cannot read the refused session starts of the app this ran in\n/);
  assert.match(drafted, /- Decisions: `node <Toolkit>\/skills\/github-program-reconciler\/scripts\/programme\.cjs trace 421`/);
  assert.match(drafted, /A merge OK the owner gave in the old controller's chat does not carry over/);
  assert.equal(fx.save(drafted), 0, fx.err);
  assert.match(fx.out, /\nNot on GitHub yet, so a chat on another computer cannot take these up:\n- g1-3-a1 on #3: [^\n]+\n- g1-5-a1 on #5: not read [^\n]+\n- g1-6-a1 on #6: not read[^\n]+\n$/);
  assert.doesNotMatch(fx.out, /g1-4-a1/);
  // Drafted again from what was saved: the same text, not a growing one.
  fx.publish();
  fx.run('draft');
  assert.equal(fx.out, drafted);
});

test('a draft names the starts the app refused in this chat, says when only part of the chat was read, and says so where Toolkit cannot read that app', t => {
  const old = chat(t).controller();
  old.rows.push({ type: 'user', isMeta: true, turnOrigin: 'system', sessionId: SESSION, timestamp: iso(NOW - 3 * HOUR), turnPosition: { promptIndex: 1, turnIndex: 1 }, message: { role: 'user', content: '<side-sessions-event>done</side-sessions-event>' } });
  old.call({ name: 'mcp__ccd_session__start_session', hoursAgo: 2, error: true, input: { initiation: 'user_asked', title: 'G1 #6', prompt: 'Gate: G1\nAssignment: g1-6-a1' },
    result: 'Start sessions only on the user\'s own words to you here; this turn runs an automated event, another session\'s message, or the task another session gave you.' }).writeTranscript().desktop();
  const fx = desk(t);
  const starts = (env, more = {}) => {
    const deps = { ...fx.deps(), home: old.home, cwd: old.work, localAppData: old.deps.localAppData, env, ...more };
    fx.out = '';
    assert.equal(main(['draft'], deps), 0, fx.err);
    return /### Session starts that wait\n\n([\s\S]+?)\n\n### /.exec(fx.out)[1];
  };
  const here = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: old.dir };
  assert.equal(starts(here), '- G1 #6');
  assert.equal(starts({ ...here, CLAUDE_CODE_SESSION_ID: CHILD(9) }), '- Not read: no transcript for this chat was found (CLAUDE_CODE_SESSION_ID), so refused session starts were not checked');
  assert.equal(starts({ CODEX_THREAD_ID: 'x' }), '- Not read: Toolkit cannot read the refused session starts of the app this ran in');
  old.shell('x', { hoursAgo: 0.1, result: 'x'.repeat(4000) }).writeTranscript();
  assert.equal(starts(here, { windowBytes: 3000 }), '- Not read: only the newest part of this long chat was read, so an older one may be missing');
});

test('saved notes that cannot be read give no draft, since saving one without them would lose them', t => {
  const fx = desk(t);
  fx.programme.github.intercept(call => (call.path.includes('controller-notes.md') ? { status: 502, json: null } : undefined));
  assert.equal(fx.run('draft'), 1);
  assert.deepEqual([fx.out, /^Nothing to show: Reading .+ failed \(502\)\.\n$/.test(fx.err)], ['', true]);
  assert.equal(fx.run('status'), 0);
  assert.match(fx.out, /^Controller's notes: could not be read, so open https:/);
});

test('a command with a word or a value it does not know does nothing', t => {
  const fx = desk(t);
  for (const argv of [[], ['store'], ['save'], ['save', '--file', fx.file, '--store', fx.store.dir], ['draft', '--apply'], ['status', '--repo-root'], ['toString']]) {
    assert.equal(fx.run(...argv), 2, argv.join(' '));
    assert.match(fx.err, /^Usage: /);
  }
});

// ---- the turn-end reminder -----------------------------------------------------------------------

const ago = hours => NOW - hours * HOUR;
// A controller's chat with its notes saved `saved` hours ago (null: none) and pull requests landed `landed` hours ago.
function reminded(t, saved, landed = [], extra = {}) {
  const fx = chat(t).controller().net([]);
  fx.writeTranscript();
  fx.notes = { text: saved === null ? null : answers.stamped(ago(saved)), landed: landed.map(ago), ...extra };
  fx.end = (hours = 0) => { fx.deps.nowMs = NOW + hours * HOUR; const result = fx.run(); return { list: sectionOf(result, TITLE), unread: reads(result) }; };
  return fx;
}

test('red-first: the turn end reminds of notes a landing is 2 hours past, over 24 hours old, or not there, and of no others', t => {
  const cases = [[5, [3], /last saved 5 h ago, and work that landed 3 h ago came after/], [5, [4, 3, 2.5], /landed 4 h ago/], [5, [1], null], [3, [4], null], [5, [], null], [25, [], /last saved 25 h ago/], [23, [], null], [null, [], /none are saved/]];
  for (const [saved, landed, said] of cases) {
    const { list, unread } = reminded(t, saved, landed).end();
    if (said) { assert.match(list, said, `${saved}/${landed}`); assert.match(list, /^Controller's notes to save \(1\):/); } else assert.equal(list, '', `${saved}/${landed}`);
    assert.doesNotMatch(unread, /saved notes/);
  }
});

test('red-first: three landings remind once, again a day later, and a save ends it', t => {
  const fx = reminded(t, 5, [3]);
  assert.match(fx.end().list, /landed 3 h ago/);
  fx.notes.landed.push(ago(1), ago(2));
  assert.equal(fx.end(0.5).list, '');
  assert.equal(fx.end(3).list, '');
  assert.match(fx.end(25).list, /last saved 30 h ago/);
  fx.notes = { text: answers.stamped(NOW + 26 * HOUR), landed: [ago(3)] };
  assert.equal(fx.end(26.5).list, '');
});

test('GitHub is asked at most once an hour while nothing is due, and a landing is never told late by that', t => {
  const fx = reminded(t, 5, [1.5]);
  const asked = () => fx.github.calls.filter(call => /^query controllerNotes/.test(call.body?.query || '')).length;
  assert.equal(fx.end().list, '');
  assert.equal(fx.end(0.25).list, '');
  assert.equal(asked(), 1);
  assert.match(fx.end(0.6).list, /landed 2 h ago/);
  assert.equal(asked(), 2);
});

test('the printed commands run: the draft the reminder names, saved with the save it names', t => {
  const step = reminded(t, null).end().list;
  const [, script, word] = /Keep what node "([^"]+)" (draft) prints/.exec(step) || [];
  const [, saver, line] = /then run node "([^"]+)" (save .+)\.$/m.exec(step) || [];
  assert.deepEqual([fs.existsSync(script), saver], [true, script]);
  const fx = desk(t);
  const run = require(script).main;
  assert.equal(run([word], fx.deps()), 0, fx.err);
  fs.writeFileSync(fx.file, fx.out);
  const given = { '--file <file>': ['--file', fx.file], '--store <a full clone of the evidence store>': ['--store', fx.store.dir], "--session <this controller's name>": ['--session', controller.session] };
  const argv = [line.split(' ')[0], ...Object.entries(given).flatMap(([words, values]) => { assert.ok(line.includes(words), words); return values; })];
  assert.equal(run(argv, fx.deps()), 0, fx.err);
  assert.equal(fx.store.remoteHas(FILE), true);
});

// ---- the takeover --------------------------------------------------------------------------------

test('red-first: a takeover\'s dry run and its claim print the notes\' link, writer and age, "none", or that they could not be read', () => {
  const said = { saved: fx => `https://github.com/acme/state-store/blob/main/${FILE}, saved by ${controller.session} at epoch 1, ${fx.age}`, none: () => 'none (https://github.com/', refused: () => 'could not be read, so open https://github.com/' };
  for (const [name, words] of Object.entries(said)) {
    const fx = programme();
    if (name === 'saved') { fx.github.files.set(FILE, { text: ControllerNotes.stamped('# Notes', { session: controller.session, epoch: 1, now: new Date(fx.github.clock - 2 * HOUR).toISOString() }), sha: 'a'.repeat(40) }); fx.age = '2 h ago'; }
    if (name === 'refused') fx.github.intercept(call => (call.path.includes('controller-notes.md') ? { status: 502, json: null } : undefined));
    for (const [mode, run] of [['dry run', fx.dry()], ['claim', fx.takeover()]]) {
      assert.equal(run.error, null, run.error?.message);
      const lines = formatTakeover(run.result).split('\n').filter(line => line.startsWith('Controller\'s notes: '));
      assert.equal(lines.length, 1, `${name} ${mode}`);
      assert.ok(lines[0].startsWith(`Controller's notes: ${words(fx)}`), `${name} ${mode}: ${lines[0]}`);
    }
  }
});

test('every reader of the handover folder passes over the notes: a save just now is no write of an old controller, and a pass leaves the file', () => {
  const fx = programme();
  const text = ControllerNotes.stamped('# Notes', { session: controller.session, epoch: 1, now: fx.now() });
  fx.github.committer = fx.github.login;
  fx.github.files.set(FILE, { text, sha: 'a'.repeat(40) });
  fx.github.commit('Save the controller\'s notes at epoch 1');
  fx.github.committer = null;
  const took = fx.takeover();
  assert.equal(took.error, null, took.error?.message);
  const pass = fx.run(['reconcile', '--json']);
  assert.equal(pass.error, null, pass.error?.message);
  assert.doesNotMatch(JSON.stringify(pass.result), /controller-notes/);
  assert.equal(fx.github.files.get(FILE).text, text);
});

test('red-first (#1546 row 255): the ending the playbook asks for keeps each owner step on Toolkit\'s own list until it is done', () => {
  const playbook = fs.readFileSync(path.join(__dirname, '..', 'docs', 'agent-playbooks', 'controller-takeover.md'), 'utf8');
  const heading = /Then a (\*\*[^*]+\*\*) heading with a numbered list under it/.exec(playbook.split('### The ending')[1])?.[1];
  const { stepsIn } = require('../scripts/toolkit-owner-steps.cjs');
  const ending = `Takeover done: all steps settled.\n\n**What runs:** two builds.\n**What is next:** the next task in the queue.\n\n${heading}\n1. **Check the new page:** open it and say if it looks right.\n2. **Close the old chat:** archive it in the app.\n\n**Pull request 12** brings the refresh; it lands today.`;
  assert.deepEqual(stepsIn(ending).map(step => step.title), ['Check the new page', 'Close the old chat']);
});

// ---- the break list: [place, input, whether it is stopped, asked or shown] -----------------------
// On main none of the notes places exists, so nothing there is stopped or shown; the closed builds, the starts that wait and
// the kept wind-down answers are in toolkit-owed-check-unsaved, -takeover and -window.

const faultsOf = text => ControllerNotes.faults(text).join('; ');
const why = (saved_at, landed = null, saved = true) => ControllerNotes.overdue({ saved, saved_at, landed }, NOW);
const kept = text => ControllerNotes.kept(text);
const stamped = text => ControllerNotes.stamped(text, { session: 'a', epoch: 1, now: '2026-11-23T10:00:00.000Z' }).trim();
const stampAt = at => `# N\n\nSaved by a at epoch 2, ${at}.\n`;
const lineOf = answer => new ControllerNotes({ repository: 'acme/store', branch: 'main', path: 'state/' }).line({ request: () => answer }, NOW);
const fileOf = text => ({ status: 200, json: { sha: 'a'.repeat(40), encoding: 'base64', content: Buffer.from(text).toString('base64') } });
const asked = (t, saved, landed, extra) => { const { list, unread } = reminded(t, saved, landed, extra).end(); return list + unread; };
const LANES = /^line 1: a number on a line about lanes/;
const PATH = /^line 1: a path on a computer/;
const NOT_KEPT = /ask again\)/;
const BREAKS = [
  ...['Lane cap: six', 'the cap is five; lanes fill by queue number', 'the lane count went up to 6 on 3 Dec', '4-5 lanes', 'PR 12, 4 lanes', 'a couple of lanes', 'the limit for lanes is one', '| lanes | 5 |'].map(text => ['a lane number in other words', text, () => faultsOf(text), LANES]),
  ...['| Setting | Lanes | Slots |\n|---|---|---|\n| Now | 3 | 7 |', 'Setting | Lanes\n---|---\nNow | 3', 'Lanes:\n3', 'Lanes:\n\n- first\n- 3', '- Lanes\n  - now 3', '## Lanes\n\nWords.\n\n- cap: 3', '**Lanes**\n\n3', '> Lanes:\n> 3', '"lanes": {\n  "cap": 3', 'We run at most 3\nlanes here', 'the number of lanes is\nthree now']
    .map(text => ['a lane number beside its word', text, () => faultsOf(text), /^line \d: a number on a line about lanes/]),
  ...['- Settings here: live_lanes: 3', 'LIVE_LANES=3', 'laneCap: 3', '3lanes', 'lanes x3', '_3_ lanes', 'lanes: #3', 'lane number 3', 'row 4 lanes', 'lanes: 5 reviews', 'v5 lanes', 'lanes/5', 'lanes: one', 'a pair of lanes', 'both lanes', 'fifteen lanes', '100 lanes', 'lanes are uncapped', 'la\u200bnes: \uff13', '3 builds at once', 'parallel work: 5']
    .map(text => ['a lane number in another shape', text, () => faultsOf(text), LANES]),
  ...['/tmp/work/x', '/private/tmp/x', '/opt/x', '/srv/x', '/mnt/d/x', '/d/work/x', '/Volumes/x', '/workspace/x', '/cygdrive/c/x', '/usr/local/x', '(/tmp)', 'x:/opt/a', '**/tmp/x**', '\\\\srv\\share\\x', '~someone/x', 'C%3A%5Cwork', '\uff0ftmp/x', '$TMPDIR/x', 'AppData/Local/Temp'].map(text => ['a path of another kind', text, () => faultsOf(text), PATH]),
  ['a line that is refused', 'a token in full-width letters', () => faultsOf(`key ${PLANTED.replace(/[!-~]/g, char => String.fromCharCode(char.charCodeAt(0) + 0xFEE0))}`), /^line 1: a secret$/],
  ...['see,C:\\work', 'file:///D:/work/x', '%LOCALAPPDATA%\\Temp', '$HOME/x', '\\\\wsl$\\share\\x', '~/.config', `-${prText.linuxHome('fixture')}`].map(text => ['a path in another form', text, () => faultsOf(text), PATH]),
  ['a line that is refused', 'a second fault on it, and another line behind it', () => faultsOf(`4 lanes in C:\\work\nfine\nkey ${PLANTED}`), /^line 1: a path on a computer; line 1: a number [^;]+; line 3: a secret$/],
  ['a line that is refused', 'personal data beside a secret', () => faultsOf(`${PLANTED} ${pii.email()}`), /a secret; line 1: personal data/],
  ['a line that is refused', 'one after 200 good ones, with Windows line ends', () => faultsOf(`${'good\r\n'.repeat(200)}lanes: 4\r\n`), /^line 201: /],
  ['notes that need no save', 'a landing just 2 hours old', () => why(NOW - 3 * HOUR, NOW - 2 * HOUR), /landed 2 h ago/],
  ['notes that need no save', 'a time days ahead of this computer', () => why(NOW + 48 * HOUR), /their age is not known/],
  ['notes that need no save', 'no time in the file', () => why(null), /their age is not known/],
  ['notes that need no save', 'a day and a minute old, nothing landed', () => why(NOW - 24 * HOUR - 60000), /last saved 24 h ago/],
  ['a merge OK that is carried', 'said the other way round', () => kept('- PR 9 may land, the owner said'), NOT_KEPT],
  ['a merge OK that is carried', 'in a table row', () => kept('| PR 9 | merge | OK |'), NOT_KEPT],
  ['a merge OK that is carried', 'a second one', () => kept('- OK to merge 9\n- yes to landing 10').split('\n')[1], NOT_KEPT],
  ...[['under a heading', '## Merge OKs\n\n- PR 9\n- PR 10'], ['under a label', 'The owner is fine with it:\n- merge 9'], ['over two lines', 'The owner said OK to\nmerge PR 9'], ['by its table column', '| PR | Merge |\n|---|---|\n| 9 | yes |'], ['with no word of a merge', 'PR 9: the owner said yes'],
    ['as a wish', 'merge 9 once green'], ['as shipping', 'The owner says ship PR 9'], ['as a green light', 'PR 9 has the green light'], ['as the owner\'s own word', 'Owner: "merge 9"']].map(([input, text]) => ['a merge OK that is stored unmarked', input, () => stamped(text), /ask again\)$/]),
  ['a merge OK that is carried', 'a standing one', () => kept('Merges without asking until Friday'), NOT_KEPT],
  ['what a draft drops', 'a section written after the filled-in part', () => kept('a\n## What Toolkit filled in \nold\n# Mine\nstays'), /^a\n# Mine\nstays$/],
  ['what a draft drops', 'a heading that only looks like the filled-in one', () => kept('### What Toolkit filled in\nstays'), /stays/],
  ['what a draft drops', 'a line that only starts like the stamp', () => kept('Saved by hand: the list.\nb'), /Saved by hand/],
  ['what a draft drops', 'a second filled-in part', () => kept('## What Toolkit filled in\nold\n## Mine\nstays\n## What Toolkit filled in\nold'), /^## Mine\nstays$/],
  ['the takeover\'s line', 'a file with no stamp', () => lineOf(fileOf('# N\n')), /by whom and when is not in the file/],
  ['the takeover\'s line', 'a stamp with a day that does not exist', () => lineOf(fileOf(stampAt('2026-13-45T99:00:00Z'))), /by whom and when is not in the file/],
  ['the takeover\'s line', 'GitHub refuses the read', () => lineOf({ status: 403, json: {} }), /could not be read/],
  ['the takeover\'s line', 'an answer that is no file', () => lineOf({ status: 200, json: [] }), /could not be read/],
  ['a turn end with no reminder', 'GitHub names an error beside "no file"', t => asked(t, null, [], { errors: [{ type: 'FORBIDDEN' }] }), /Not checked live: how old the controller's saved notes are/],
  ['a turn end with no reminder', 'an old landing behind two new ones', t => asked(t, 9, [0.5, 1, 8]), /landed 8 h ago/],
  ['a turn end with no reminder', 'an empty file', t => asked(t, 0, [], { text: '' }), /when they were saved is not in the file/],
  ['a turn end with no reminder', 'a landing on another branch only, and notes a day old', t => asked(t, 25, [], { landed: [{ mergedAt: new Date(ago(3)).toISOString(), baseRefName: 'other' }] }), /last saved 25 h ago$/m],
];
for (const [place, input, run, must] of BREAKS) test(`break list, ${place}: ${input}`, t => assert.match(run(t) || 'let through', must));

test('break list, what is no fault: records, dates and amounts on a line about lanes, and links', () => {
  for (const text of ['row 12 waits for a lane', 'PR 2404 and #2406 hold a lane until 27 Dec, 00:25', '3 reviews wait, and one lane is free', 'g1-3-a1: branch fix/lanes-2, 3 commits only on this computer (read 3 min ago)', 'the lane cap lives in the settings', 'https://example.com/home/page and state/home/x',
    '3. The lanes keep working', 'PR 12, lanes wait', 'Next free lane: 27 Dec, 00:25', 'Work (17:08Z): a lane is free', '## Lanes\n\n- Row 12 first\n- PR 9 next', '| Task | Lane |\n|---|---|\n| #12 | g1-12-a1 |', 'Lanes:\n- #1808 row 361\n\nThree rules follow.', 'It is 2 of 3 done.\nThe lane is free.', '## Lanes\nx\n## Rules\n- 3 of them', '40 CI jobs at once', 'about ~5/6 done',
    '50% and 60% of it', '<Toolkit>/home/x', 'a \\| b', 'docs/tmp/x and .tmp/x', '/loop and /merge 12', '[a](https://example.com/c/d)']) {
    assert.equal(faultsOf(text), '', text);
  }
});

test('break list, an hour\'s rest between reads: another repository, a clock set back and a failed read each ask again', t => {
  const fx = reminded(t, 5, [1]);
  assert.equal(fx.end().list, '');
  fx.notes = { text: null };
  assert.match(fx.end(-1).list, /none are saved/);
  const failing = reminded(t, 5, [1], { errors: [{ type: 'FORBIDDEN' }] });
  assert.match(failing.end().unread, /saved notes/);
  failing.notes = { text: null };
  assert.match(failing.end(0.1).list, /none are saved/);
});

// The break list of the one line no mark is put on, the one that says itself that no merge OK carries over: [the input, marked].
test('a line that gives a merge OK is marked though it comes close to the one that says none carries over', t => {
  const fx = desk(t);
  const lines = ['The owner said yes to PR 12: merge it. Ask again at each merge that needs the owner\'s OK', `The owner said yes to PR 13: merge it. ${MERGE_OKS}, but PR 13`, 'The owner said yes to PR 14: merge it, ask again at each merge', `${MERGE_OKS}. The owner said yes to PR 15: merge it`];
  assert.equal(fx.save(`# Notes\n\n${lines.map(line => `- ${line}\n`).join('')}`), 0, fx.err);
  const saved = fx.store.remoteFile(FILE);
  for (const line of lines) assert.ok(saved.includes(`- ${line} (no merge approval carries over: ask again)\n`), line);
});
