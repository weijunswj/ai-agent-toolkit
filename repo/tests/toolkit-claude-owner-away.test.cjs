'use strict';

// What a controller's chat (Claude Code) says while the owner is away or winds it down (#1808 rows 267, 280, 123, 188).
//   - Merge cards wait for a turn the owner's own message opened, or a few minutes after one: an open card holds the
//     whole turn (repo/scripts/toolkit-claude-held-merges.cjs).
//   - Waiting session starts are left out while the chat winds down, one can be dropped, and a prompt hook that runs out
//     of time says so (repo/scripts/toolkit-claude-waiting-launches.cjs).
// The merge cases run Claude Code's own hook entry over a temporary home, folder and transcript; the turn ends run the
// owed check over its fixture. BREAK at the end holds the inputs that must still be stopped, asked or shown.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const claudeHook = require('../scripts/toolkit-governance-hook.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const owedCheck = require('../scripts/toolkit-owed-check-hook.cjs');
const waiting = require('../scripts/toolkit-claude-waiting-launches.cjs');
const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
const { takeLock } = require('../../skills/github-program-reconciler/scripts/programme-lock.cjs');
const { allowedFor, signedIn } = require('./support/own-account-github.cjs');
const { SESSION, NOW, HOUR, iso, fixture, GREEN_RUN } = require('./support/owed-check-fixture.cjs');

const SHA = '62405ebd4c27859d66036e18f13c856c645d366d';
const NEXT = '7384901397e63407783c60f6656499db9edf6b12';
const MIN = 60000;

// ---- merges ----

// Transcript rows as Claude Code writes them, `ago` minutes back.
const at = (ago, fields) => ({ sessionId: 'user', timestamp: new Date(Date.now() - ago * MIN).toISOString(), ...fields });
const BY = {
  owner: { origin: { kind: 'human' }, turnOrigin: 'human' },
  event: { turnOrigin: 'host_synthetic' },
  peer: { isMeta: true, origin: { kind: 'peer', from: 'local_00000000-0000-4000-8000-000000000077' }, turnOrigin: 'peer' },
  task: { origin: { kind: 'task-notification' }, turnOrigin: 'task_notification' },
};
const opens = (turn, ago, by, fields = {}) => at(ago, { type: 'user', turnPosition: { promptIndex: turn, turnIndex: turn }, ...BY[by], message: { role: 'user', content: by === 'owner' ? 'K' : '<side-sessions-event>done</side-sessions-event>' }, ...fields });
const joins = (ago, kind = 'human') => at(ago, { type: 'attachment', attachment: { type: 'queued_command', prompt: 'still here', origin: { kind } } });
// A question card as its answer comes back: `answers` empty where it was closed, `extra` what else the app adds.
const taps = (ago, answers = { 'Which name?': 'A' }, extra = {}, fields = {}) => at(ago, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_q', content: 'x' }] }, toolUseResult: { questions: [{ question: 'Which name?' }], answers, ...extra }, ...fields });
// More of the running turn than one read of the transcript's end holds.
const LONG = Array.from({ length: 3 }, () => at(2, { type: 'user', message: { role: 'user', content: 'x'.repeat(1024 * 1024) } }));
const works = ago => at(ago, { type: 'assistant', message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `toolu_${ago}`, name: 'Bash', input: { command: 'git status' } }] } });
const ends = ago => [at(ago, { type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] } }), at(ago, { type: 'system', subtype: 'stop_hook_summary', toolUseID: `stop-${ago}`, hookErrors: [] })];
// The owner's turn an hour ago, then one a side-session event opened: the owner is away.
const AWAY = [opens(1, 60, 'owner'), ...ends(58), opens(2, 20, 'event'), works(19)];

// A chat the owner started, whose transcript holds `rows`; a controller's (its owed check keeps a memory) unless `memory` is false.
function chat(t, rows, { memory = true, environment = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-owner-away-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  // Outside any repository, so no governance question waits; each merge names its repository in full.
  const cwd = path.join(root, 'plain');
  fs.mkdirSync(cwd, { recursive: true });
  const file = path.join(root, 'chat.jsonl');
  const write = list => fs.writeFileSync(file, typeof list === 'string' ? list : `${list.map(row => JSON.stringify(row)).join('\n')}\n`);
  write(rows);
  const options = { registryOptions: { registryPath: path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true, home }, environment, closureGuard: allowedFor(), transport: signedIn() };
  const memoryFile = owedCheck.stateFile('user', { home });
  if (memory) owedCheck.chatMemory('user', { home }).write({});
  const send = (event, fields) => claudeHook.respond(event, { cwd, session_id: 'user', transcript_path: file, hook_event_name: event, ...fields }, options);
  send('SessionStart', { source: 'startup' });
  let calls = 0;
  const cardCall = ({ pr = 618, sha = SHA, repository = 'owner/a' }) => ({ tool_name: 'AskUserQuestion', tool_use_id: `toolu_card_${calls += 1}`, tool_input: hold.mergeCard(repository, pr, sha) });
  const denied = out => (out.hookSpecificOutput?.permissionDecision === 'deny' ? out.hookSpecificOutput.permissionDecisionReason : null);
  return {
    root, home, write, held: memoryFile.replace(/\.json$/, '.merges.json'), memoryFile,
    // The merge run, and the merge card put up: the refusal each gets, or null.
    merge: ({ pr = 618, sha = SHA } = {}) => denied(send('PreToolUse', { tool_name: 'Bash', tool_input: { command: `gh pr merge ${pr} --repo owner/a --merge --match-head-commit ${sha}` } })),
    card: (which = {}) => denied(send('PreToolUse', cardCall(which))),
    // What a card that goes up is told, or undefined; `options` is what each hook call is given.
    noteWith: (which = {}) => { const out = send('PreToolUse', cardCall(which)); assert.equal(denied(out), null); return out.hookSpecificOutput?.additionalContext; },
    options,
    // A tap on the card last put up, as the host hands it back.
    tap: (label, { pr = 618, sha = SHA, id = `toolu_card_${calls}`, extra = {} } = {}) => {
      const input = hold.mergeCard('owner/a', pr, sha);
      const answers = { [input.questions[0].question]: label };
      return send('PostToolUse', { tool_name: 'AskUserQuestion', tool_use_id: id, tool_input: { ...input, answers, annotations: {} }, tool_response: { questions: input.questions, answers, annotations: {}, ...extra } }).hookSpecificOutput?.additionalContext || '';
    },
    says: (prompt, id = 'p1') => send('UserPromptSubmit', { prompt, prompt_id: id }).hookSpecificOutput?.additionalContext || '',
  };
}
// The owner's next turn, opened by the prompt `id`.
const back = (rows = AWAY, id = 'p1') => [...rows, ...ends(1), opens(9, 0, 'owner', { promptId: id })];
const HELD = /The user is not here to answer a merge card .* so show none now and ask no merge question of your own\. Put this merge, pull request 618 of owner\/a at 62405eb, on the \*\*Needs you:\*\* list as the item below: fill in every blank, keep it whole each time the list is shown, and give each waiting merge an item of its own\. Nothing else waits for it: go on with other work and let this turn end\. Toolkit names it at the top of the user's next turn, and the card goes up then, for the newest green head\. A merge line the user types still counts\./;
const WAITS = /^Toolkit merges waiting for the user: the merge card for owner\/a#618 \(then at 62405eb\) was held back until the user was here, as they are now\./;

test('red-first (#1808 row 267): with the owner away a merge offers no card and goes on the Needs you list, and the card itself is held', t => {
  const fx = chat(t, AWAY);
  const refusal = fx.merge();
  assert.match(refusal, HELD);
  assert.doesNotMatch(refusal, /"question":|AskUserQuestion/, 'no card to show');
  // The other way to approve it stays in the refusal, and so does the reason.
  assert.match(refusal, /no unused approval/);
  assert.match(refusal, /a line that is only merge and the pull request/, 'the typed line');
  assert.match(fx.card(), HELD, 'one put up all the same');
  // Another question is untouched.
  assert.equal(fx.merge({ pr: 619 }).includes('pull request 619 of owner/a'), true);
});

test('#1808 row 267: the card goes up in the owner\'s own turn, within five minutes of their message, and in every other chat', t => {
  for (const [name, rows, options] of [
    ['a turn the owner opened two hours ago', [opens(1, 120, 'owner'), works(119)]],
    ['an event\'s turn, four minutes after the owner\'s last one opened', [opens(1, 4, 'owner'), ...ends(3), opens(2, 2, 'event'), works(1)]],
    ['a message the owner sent into the running turn two minutes ago', [...AWAY, joins(2)]],
    ['a chat that is not a controller\'s', AWAY, { memory: false }],
    ['a transcript with no turn numbers', [at(60, { type: 'user', message: { role: 'user', content: 'K' } }), works(1)]],
    ['a transcript that cannot be read as one', 'not json\n'],
  ]) {
    const fx = chat(t, rows, options);
    assert.equal(fx.card(), null, name);
    assert.match(fx.merge(), /"question":"Merge owner\/a#618 at 62405eb\?"/, name);
  }
});

test('red-first (#1808 row 267): the owner\'s next turn names each held merge once, and the owner\'s answer or a merge typed settles it', t => {
  const fx = chat(t, AWAY);
  fx.merge();
  fx.merge({ sha: NEXT });
  fx.merge({ pr: 700 });
  // Another event's turn is told nothing, and holds the card again.
  fx.write([...AWAY, ...ends(1), opens(3, 0, 'event', { promptId: 'p0' })]);
  assert.equal(fx.says('<side-sessions-event>done</side-sessions-event>', 'p0'), '');
  fx.write(back());
  const told = fx.says('K');
  assert.match(told, /^Toolkit merges waiting for the user: the merge card for owner\/a#618 \(then at 7384901\); owner\/a#700 \(then at 62405eb\) was held back/);
  assert.match(told, /read its state, newest head and checks\. One merged or closed needs nothing\. One whose checks are green gets its merge summary, then its merge run at that newest head/);
  // Named again until it is answered: then the tap counts for that head alone, and the other still waits.
  assert.match(fx.says('K'), /owner\/a#618/);
  assert.equal(fx.card(), null);
  assert.match(fx.tap('Merge'), /recorded the user's tap on Merge as one approval for owner\/a#618/);
  assert.match(fx.says('K'), /^Toolkit merges waiting for the user: the merge card for owner\/a#700 \(then at 62405eb\) was held back/);
  assert.match(fx.merge({ sha: NEXT }), /the user approved owner\/a#618 at 62405ebd/, 'never another head');
  assert.equal(fx.merge(), null, 'the approved one runs');
  assert.match(fx.merge(), /no unused approval/, 'once');
  // Not now settles it too.
  fx.card({ pr: 700 });
  assert.match(fx.tap('Not now', { pr: 700 }), /tapped Not now/);
  assert.equal(fx.says('K'), '');
});

test('#1808 row 267: a merge line the owner types counts while its card waits, for that head only', t => {
  const fx = chat(t, AWAY);
  fx.merge();
  fx.write(back());
  assert.match(fx.says(`merge owner/a#618 at ${SHA}`), /Toolkit recorded 1 explicit merge approval\(s\)\./);
  // Used in a turn an event opened, as before.
  fx.write([...back(), ...ends(0), opens(10, 0, 'event')]);
  assert.match(fx.merge({ sha: NEXT }), /the user approved owner\/a#618 at 62405ebd/);
  assert.equal(fx.merge(), null);
});

test('#1808 row 267: held merges that cannot be read are said at the owner\'s turn, never taken for none nor written over', t => {
  const fx = chat(t, AWAY);
  fs.writeFileSync(fx.held, '{broken');
  assert.match(fx.merge(), /Toolkit could not save it, so run this merge again yourself at the top of the user's next turn\./);
  assert.equal(fs.readFileSync(fx.held, 'utf8'), '{broken');
  fx.write(back());
  assert.match(fx.says('K'), /^Toolkit merges waiting for the user: which ones could not be read, so take every merge on your last Needs you list\./);
});

// PR 2327 G2 L1: two hook programs that held a merge at the same moment read the same file, and the second wrote over
// the first's while both said saved.
test('red-first (PR 2327 G2 L1): merges held by several programs at once are all kept, and one that cannot get at the file says so', async t => {
  const fx = chat(t, AWAY);
  const store = require.resolve('../scripts/toolkit-claude-held-merge-store.cjs');
  const start = Date.now() + 1500;
  const program = `const { HeldMerges } = require(process.argv[1]); const [file, from, start] = process.argv.slice(2);
    while (Date.now() < Number(start)) {}
    for (let n = 0; n < 12; n += 1) if (new HeldMerges(file).hold({ repository: 'owner/a', pr: Number(from) + n, sha: '${SHA}' })) console.log(Number(from) + n);`;
  const said = await Promise.all([100, 200, 300].map(from => new Promise((done, failed) => {
    require('node:child_process').execFile(process.execPath, ['-e', program, store, fx.memoryFile, String(from), String(start)], (error, out) => (error ? failed(error) : done(out.trim().split(/\s+/).filter(Boolean).map(Number))));
  })));
  const { HeldMerges } = require(store);
  const kept = new HeldMerges(fx.memoryFile).read().merges.map(item => item.pr).sort();
  assert.ok(kept.length > 12, 'more than one program saved');
  assert.deepEqual(kept, said.flat().sort(), 'each one told it was saved is there');
  // Another program holds the file: no card and no false word, and the next try saves.
  const lock = takeLock(`${fx.held}.lock`);
  assert.match(fx.card(), /Toolkit could not save it, so run this merge again yourself at the top of the user's next turn\./);
  lock.release();
  assert.match(fx.card(), HELD);
});

test('red-first (PR 2327 G2 L2): a chat whose rows do not say who sent the message shows the card, and its next turn names a held one', t => {
  const unmarked = { 'the SDK\'s own mark': { turnOrigin: 'sdk' }, 'no mark at all': {}, 'a person, with no word on the turn': { origin: { kind: 'human' } }, 'a mark not known here': { origin: { kind: 'future' }, turnOrigin: 'future' }, 'a person whose text was not typed': { ...BY.owner, textNotTyped: true } };
  for (const [name, marks] of Object.entries(unmarked)) {
    const row = (turn, ago, fields) => ({ ...opens(turn, ago, 'nobody'), ...marks, ...fields });
    const fx = chat(t, [row(1, 60), ...ends(58), row(2, 20), works(19)]);
    assert.equal(fx.card(), null, name);
    assert.match(fx.merge(), /"question":"Merge owner\/a#618 at 62405eb\?"/, name);
    fx.write([...AWAY, ...ends(18), row(3, 2), ...ends(1), opens(4, 0, 'event')]);
    // Two minutes before an event's turn, only a row that names a person counts (round 2, M1).
    if (marks.origin?.kind === 'human') assert.equal(fx.card(), null, name); else assert.match(fx.card(), HELD, name);
    fx.write(AWAY);
    fx.merge();
    fx.write([...AWAY, ...ends(1), row(9, 0, { promptId: 'p1' })]);
    assert.match(fx.says('K'), /^Toolkit merges waiting for the user: .*owner\/a#618/, name);
  }
});

// Notes the app drops into a running turn with no word on who sent them, as real chats hold them (Dec 2026).
const CI_NOTE = '<ci-monitor-event>checks passed</ci-monitor-event>';
const REMINDED = `<system-reminder>\nLinked sessions now\n</system-reminder>\n\n${CI_NOTE}`;
const note = (ago, prompt = CI_NOTE, marks = {}) => at(ago, { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt, ...marks } });
// The rule: a row that names nobody decides only where it opened the turn under way; in the last five minutes only a
// named owner or person, or a card tap, counts.
test('red-first (PR 2327 G2 round 2): a note with no sender in an event\'s turn holds the card as the turn does, and takes nothing from the owner\'s own', t => {
  for (const [name, rows] of [['a CI event', [note(1)]], ['one behind a reminder', [note(1, REMINDED)]], ['one side-session event after another', [note(4, '<side-sessions-event>done</side-sessions-event>'), note(1, '<side-sessions-event>done</side-sessions-event>')]]]) {
    const fx = chat(t, [...AWAY, ...rows]);
    assert.match(fx.merge(), HELD, name);
    assert.match(fx.card(), HELD, name);
  }
  // Break list (#1808 row 288, L13): a person's row counts for its own turn only, and only a person's.
  const sent = (turn, by, fields = {}) => [...AWAY, ...ends(18), opens(turn, 10, by, fields)];
  for (const [name, rows] of [
    ['a person\'s message in the turn before this event\'s', [...sent(3, 'owner', { textNotTyped: true }), ...ends(9), opens(4, 8, 'event'), works(7)]],
    ['a second event behind it', [...sent(3, 'owner', { textNotTyped: true }), ...ends(9), opens(4, 8, 'event'), ...ends(7), opens(5, 6, 'event'), works(5.5)]],
    ['another session\'s message under the event\'s number', [...sent(3, 'event'), opens(3, 10, 'peer'), works(9)]],
    ['a person\'s row copied from another chat', [...sent(3, 'event'), opens(3, 10, 'owner', { textNotTyped: true, forkedFrom: { sessionId: 'x' } }), works(9)]],
  ]) assert.match(chat(t, rows).card(), HELD, name);
  const nobody = (turn, ago) => opens(turn, ago, 'nobody');
  for (const [name, rows] of [
    ['a turn the owner opened', [opens(1, 60, 'owner'), works(59), note(1)]],
    ['their message two minutes ago, a note behind it', [...AWAY, joins(2), note(1)]],
    ['their message two minutes ago, a note before it', [...AWAY, note(3), joins(2)]],
    ['a card tap two minutes ago, a note behind it', [...AWAY, taps(2), note(1)]],
    ['their turn four minutes ago, then an event\'s with a note', [opens(1, 4, 'owner'), ...ends(3), opens(2, 2, 'event'), note(1)]],
    ['a turn whose own opening row has no mark', [...AWAY, ...ends(18), nobody(3, 17), works(16), note(1)]],
    ['the same with another session\'s message in it', [...AWAY, ...ends(18), nobody(3, 17), works(16), joins(1, 'peer')]],
    ['the same with a row the app marks as an event\'s', [...AWAY, ...ends(18), nobody(3, 17), works(16), opens(3, 1, 'event')]],
    ['a message a minute ago that names a person, not typed', [...AWAY, note(1, 'x', { origin: { kind: 'human' }, textNotTyped: true })]],
    ['a turn a person opened two minutes ago, not typed', [...AWAY, ...ends(18), opens(3, 2, 'owner', { textNotTyped: true }), ...ends(1.5), opens(4, 1, 'event')]],
    // #1808 row 288 L13: the app wrote the event's row first, under the number of the turn the owner opened with a file.
    ['one turn: an event\'s row, then their message sent with a file, ten minutes ago', [...AWAY, ...ends(18), opens(3, 10, 'event'), opens(3, 10, 'owner', { textNotTyped: true }), works(9)]],
    ['a chat whose rows never carry a mark', [nobody(1, 60), ...ends(58), nobody(2, 20), works(19), note(1)]],
  ]) assert.equal(chat(t, rows).card(), null, name);
  // Neither a note's own prompt nor a CI event that opens a turn is told that the owner is here now.
  const fx = chat(t, AWAY);
  fx.merge();
  assert.equal(fx.says(REMINDED, 'p7'), '', 'joins the turn');
  fx.write([...AWAY, ...ends(1)]);
  for (const text of [CI_NOTE, REMINDED, '<scheduled-task name="x">go</scheduled-task>']) assert.equal(fx.says(text, 'p8'), '', `opens one, its row not written yet: ${text}`);
  fx.write(back());
  assert.match(fx.says('K'), WAITS);
});

test('red-first (PR 2327 G2 L3): a tap on any question card counts for five minutes like a message', t => {
  for (const [name, row] of [['a tap', taps(2)], ['a tap with a note', taps(4, undefined, { annotations: { 'Which name?': { notes: 'x' } } })]]) assert.equal(chat(t, [...AWAY, row]).card(), null, name);
});

// The app hands the owner's message over with the notes that came in behind it, as one row of two text blocks.
test('#1808 row 267: the owner\'s "." that arrives in one row with a batch of notes opens their turn', t => {
  const notes = '<system-reminder>\n<side-sessions-event>Two sessions you started ended a turn: "Fixture build A" and "Fixture review B".</side-sessions-event>\n</system-reminder>';
  const fx = chat(t, AWAY);
  fx.merge();
  fx.write([...AWAY, ...ends(1), opens(3, 0, 'owner', { promptId: 'p1', message: { role: 'user', content: [{ type: 'text', text: notes }, { type: 'text', text: '.' }] } })]);
  assert.match(fx.says(`${notes}\n.`), WAITS);
  assert.equal(fx.card(), null);
});

test('red-first (PR 2327 G2 L6): with no time left to look for who opened the turn, the card goes up and says why', t => {
  const LATE = /Toolkit: this computer ran out of time checking whether the user is here, so the merge card goes up as it does when they are\.$/;
  const fx = chat(t, [...AWAY, ...LONG]);
  assert.match(fx.card(), HELD, 'with time');
  fx.options.deadline = performance.now() - 1;
  assert.match(fx.noteWith(), LATE);
  // The merge run itself has its own time limit, so its refusal is put to the same look directly.
  const { refusalNow } = require('../scripts/toolkit-claude-held-merges.cjs');
  const offer = `No approval. Toolkit's merge card is how the user approves this merge, so show ${JSON.stringify(hold.mergeCard('owner/a', 618, SHA))}.`;
  const said = refusalNow(offer, { session_id: 'user', transcript_path: path.join(fx.root, 'chat.jsonl') }, fx.options, () => hold);
  assert.ok(said.startsWith(offer), said);
  assert.match(said, LATE);
  // One read of the end is always made, so what it shows still counts.
  fx.write([...LONG, ...AWAY]);
  assert.match(fx.card(), HELD);
});

// The computer's clock may jump while a merge waits (a time change, or a wake with a wrong clock): 400 days ahead, or an
// hour back. A stored time then says nothing sure, so nothing saved is lost by it and no card is held on it alone.
const AHEAD = 400 * 24 * 60;
const jumps = (fx, minutes) => { fx.options.now = () => new Date(Date.now() + minutes * MIN); };
const LONG_AWAY = [opens(1, 90, 'owner'), ...ends(88), opens(2, 20, 'event'), works(19)];
test('red-first (PR 2327, clock jumps): a clock put back holds no card on a time still to come, and one put ahead loses none', t => {
  for (const [name, rows] of [['a tap two minutes before', [...LONG_AWAY, taps(2)]], ['a message two minutes before', [...LONG_AWAY, joins(2)]], ['the owner away', LONG_AWAY]]) {
    const fx = chat(t, rows);
    jumps(fx, -60);
    assert.equal(fx.card(), null, `an hour back, ${name}`);
    // Ahead, the tap looks old: the card waits, and is named at the owner's next turn whichever way the clock then goes.
    jumps(fx, AHEAD);
    assert.match(fx.card(), HELD, `ahead, ${name}`);
    fx.write(back());
    assert.match(fx.says('K'), WAITS, name);
    jumps(fx, 0);
    assert.match(fx.says('K'), WAITS, `${name}, the clock put right`);
  }
  for (const minutes of [AHEAD, -60]) {
    const fx = chat(t, [opens(1, 30, 'owner'), works(1)]);
    jumps(fx, minutes);
    assert.equal(fx.card(), null, 'their own turn, whatever the clock says');
  }
});

test('red-first (PR 2327, clock jumps): a merge held before the clock jumped is still there once it is put right', t => {
  for (const minutes of [AHEAD, -60]) {
    const fx = chat(t, AWAY);
    fx.merge();
    // Held or settled while the clock is wrong, by the turn end too.
    const { HeldMerges } = require('../scripts/toolkit-claude-held-merge-store.cjs');
    const store = new HeldMerges(fx.memoryFile, Date.now() + minutes * MIN);
    store.hold({ repository: 'owner/a', pr: 700, sha: SHA });
    store.hold({ repository: 'owner/b', pr: 701, sha: SHA });
    store.settle('owner/a', 700);
    store.keepOpen('owner/b', []);
    fx.write(back());
    assert.match(fx.says('K'), WAITS, String(minutes));
    assert.doesNotMatch(fx.says('K'), /#70[01]/, 'the settled ones are gone');
  }
});

test('red-first (PR 2327, clock jumps): a lock in use holds however far the clock moved, and one lost while it slept saves nothing', t => {
  const fx = chat(t, AWAY);
  const lock = takeLock(`${fx.held}.lock`);
  for (const minutes of [AHEAD, -60]) {
    const then = new Date(Date.now() - minutes * MIN);
    fs.utimesSync(`${fx.held}.lock`, then, then);
    assert.match(fx.card(), /Toolkit could not save it/, String(minutes));
  }
  lock.release();
  const memory = owedCheck.chatMemory('user', { home: fx.home });
  memory.write({ kept: 1 });
  const taken = memory.update(() => { fs.writeFileSync(`${fx.memoryFile}.lock`, '{}'); return { kept: 2 }; });
  assert.equal(taken, false);
  assert.equal(memory.read().kept, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(fx.memoryFile)).filter(name => name.endsWith('.tmp')), []);
});

// ---- waiting session starts ----

const REFUSED = "Start sessions only on the user's own words to you here; this turn runs an automated event, another session's message, or the task another session gave you.";
const LINE = /Starts on your next message|sessions start on your next message/;
const turn = (fx, by, hoursAgo, fields = {}) => {
  const index = fx.rows.length;
  fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), turnPosition: { promptIndex: index, turnIndex: index }, ...BY[by], message: { role: 'user', content: by === 'owner' ? 'K' : '<side-sessions-event>done</side-sessions-event>' }, ...fields });
  return fx;
};
const refuse = (fx, n, hoursAgo = 2.5) => fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo, error: true, result: REFUSED, input: { initiation: 'user_asked', title: `G1 #${n}`, prompt: `Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: g1-${n}-s1\nBuild it.` } });
// A controller's chat in an event's turn, with the G1 starts of `numbers` refused earlier; its turn end was checked.
function startsWait(t, numbers = [6]) {
  const fx = turn(fixture(t).controller(), 'event', 3);
  for (const n of numbers) refuse(fx, n);
  turn(fx, 'event', 0.5).writeTranscript().desktop().net([]);
  fx.run();
  fx.wind = (word, code = 0, flags = []) => {
    let out = '';
    const write = text => { out += text; };
    assert.equal(owedCheck.windDownMain([word, ...flags], { ...fx.deps, cwd: fx.work, env: { CLAUDE_CONFIG_DIR: fx.dir, ...(flags.length ? {} : { CLAUDE_CODE_SESSION_ID: SESSION }) }, stdout: { write }, stderr: { write } }), code);
    return out;
  };
  // Every line the turn end shows, to the controller or the owner.
  fx.turnEnd = () => { const { output } = fx.run(); return [output?.reason, output?.systemMessage].filter(Boolean).join('\n'); };
  // The prompt hook's line at a message of the owner's that opens a turn; `room` false is a hook that started late.
  fx.says = ({ room = true, until, by = 'owner', then = () => {} } = {}) => {
    const rows = [...fx.rows];
    then(fx);
    fx.rows.push({ type: 'assistant', sessionId: SESSION, timestamp: iso(NOW), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] } }, { type: 'system', subtype: 'stop_hook_summary', sessionId: SESSION, timestamp: iso(NOW), toolUseID: 'stop', hookErrors: [] });
    turn(fx, by, 0, { promptId: 'p' }).writeTranscript();
    fx.rows = rows;
    const said = waiting.promptContext({ cwd: fx.work, session_id: SESSION, prompt_id: 'p', transcript_path: fx.transcript, prompt: 'K' }, { ...fx.deps, environment: {}, room, until });
    fx.writeTranscript();
    return said;
  };
  fx.main = (...args) => {
    let out = '';
    const code = waiting.main(args, { home: fx.home, localAppData: fx.deps.localAppData, nowMs: NOW, cwd: fx.work, environment: { CLAUDE_CONFIG_DIR: fx.dir, CLAUDE_CODE_SESSION_ID: SESSION }, stdout: { write: text => { out += text; } } });
    return { code, out };
  };
  fx.ref = title => new RegExp(`- ${title} \\(refused; ref ([0-9a-f]{6})\\)`).exec(fx.main('list').out)?.[1];
  return fx;
}

test('red-first (#1808 row 280): winding down leaves waiting starts out of every line, and a wind-down no brings them back', t => {
  const fx = startsWait(t, [6, 7]);
  assert.match(fx.turnEnd(), LINE);
  assert.match(fx.says(), /G1 #6; G1 #7/);
  fx.wind('yes');
  assert.doesNotMatch(fx.turnEnd(), LINE);
  assert.equal(fx.says(), '');
  assert.equal(fx.says({ room: false }), '');
  assert.match(fx.main('list').out, /^The owner chose to wind this chat down, so start none of these here\.\n/, 'the list still holds them');
  const refused = waiting.refusalContext({ hook_event_name: 'PostToolUseFailure', tool_name: 'mcp__ccd_session__start_session', tool_input: { title: 'G1 #8', prompt: 'x' }, error: REFUSED, cwd: fx.work, session_id: SESSION, transcript_path: fx.transcript }, { ...fx.deps, environment: {} });
  assert.match(refused, /the owner chose to wind this chat down, so do not try it again here/);
  fx.wind('no');
  assert.match(fx.turnEnd(), LINE);
  assert.match(fx.says(), /G1 #6; G1 #7/);
  assert.match(fx.says({ room: false }), /G1 #6; G1 #7/);
});

test('red-first (PR 2327 G2 L5): the answer to a wind-down yes names what it leaves out, once', t => {
  const fx = startsWait(t, [6, 7]);
  const memory = owedCheck.chatMemory(SESSION, { home: fx.home });
  memory.write({ ...memory.read(), starts: [{ name: 'G2 #9' }] });
  assert.match(fx.wind('yes'), /^Recorded the owner's answer: yes\. .*\nLeft out from now on, and named again after a `wind-down no`: G1 #6; G1 #7; G2 #9\. See the refused ones with node "[^"]+toolkit-claude-waiting-launches\.cjs" list\.\n$/);
  assert.doesNotMatch(fx.wind('yes'), /Left out/, 'a second yes');
  assert.doesNotMatch(fx.wind('no'), /Left out/);
  drop(fx);
  assert.match(fx.wind('yes'), /no`: G1 #7; G2 #9\./, 'never a dropped one');
  assert.doesNotMatch(startsWait(t, []).wind('yes'), /Left out/, 'none waits');
});

// PR 2327 G2 L10: the answer named the starts of the last turn end. Red on 99c8c9c.
test('red-first (PR 2327 G2 L10): the answer to a wind-down yes names what waits at that moment, not at the last turn end', t => {
  const START = 'mcp__ccd_session__start_session';
  const began = (fx, n, prompt, title = `G1 #${n}`) => fx.call({ name: START, hoursAgo: 0, input: { initiation: 'user_asked', title, prompt }, result: `Started session "${title}" (session_id: local_00000000-0000-4000-9000-${String(n).padStart(12, '0')}, name: g).` });
  const g1 = n => `Gate: G1\nRoute: owner-claude BUILDER fixture-model/high\nAssignment: g1-${n}-s1\nBuild it.`;
  const g2 = (id, job = '') => `Gate: G2\nRoute: owner-claude REVIEWER fixture-model/xhigh\nAssignment: ${id}\n${job}`;
  // The owner's yes comes a minute after the turn end that asked; `then` is what the chat did in between.
  const left = (numbers, then, { starts = [], flags = [] } = {}) => {
    const fx = startsWait(t, numbers);
    const memory = owedCheck.chatMemory(SESSION, { home: fx.home });
    memory.write({ ...memory.read(), checked_at: NOW - 60000, starts: starts.map(name => ({ name })) });
    then(fx);
    fx.writeTranscript();
    return /: ([^:]*)\. See the refused ones/.exec(fx.wind('yes', 0, flags))?.[1] ?? '';
  };
  assert.equal(left([6, 7], fx => began(fx, 6, g1(6))), 'G1 #7', 'one started since');
  assert.equal(left([6], fx => began(fx, 6, g1(6))), '', 'the only one started since');
  assert.equal(left([6], fx => refuse(fx, 8, 0)), 'G1 #6; G1 #8', 'one first refused in this turn');
  assert.equal(left([6], fx => refuse(fx, 8, 0), { flags: ['--session', SESSION] }), 'G1 #6; G1 #8', 'for the chat the flag names');
  // The gates that turn end named and nobody had tried.
  assert.equal(left([], fx => began(fx, 9, g1(9)), { starts: ['the next gate of #9, #12', 'the build of #13'] }), 'the next gate of #12; the build of #13');
  assert.equal(left([], fx => began(fx, 21, g2('g2-11-pr21-1'), 'Review'), { starts: ['the review of PR #21 (#11)', 'the review of PR #22 (#11)'] }), 'the review of PR #22 (#11)');
  // The break list: a start since that ends none of the gates named, or only the one it is for.
  for (const [why, starts, then, right] of [
    ['of another task', ['the next gate of #9'], fx => began(fx, 12, g1(12)), 'the next gate of #9'],
    ['a build, and the gate named is a review of its task', ['the review of PR #21 (#13)'], fx => began(fx, 13, g1(13)), 'the review of PR #21 (#13)'],
    ['a review that names no pull request, with two of its task named', ['the review of PR #21 (#11)', 'the review of PR #22 (#11)'], fx => began(fx, 21, g2('g2-11-x'), 'Review'), 'the review of PR #21 (#11); the review of PR #22 (#11)'],
    ['made before that turn end', ['the next gate of #9'], fx => fx.call({ name: START, hoursAgo: 1, input: { title: 'G1 #9', prompt: g1(9) }, result: 'Started session "G1 #9" (session_id: local_00000000-0000-4000-9000-000000000009, name: g).' }), 'the next gate of #9'],
    ['denied by the safety check', ['the next gate of #9'], fx => fx.call({ name: START, hoursAgo: 0, error: true, input: { title: 'G1 #9', prompt: g1(9) }, result: 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [x].' }), 'G1 #9'],
    ['that failed for another reason', ['the next gate of #9'], fx => fx.call({ name: START, hoursAgo: 0, error: true, input: { title: 'G1 #9', prompt: g1(9) }, result: 'The app is busy.' }), 'the next gate of #9'],
  ]) assert.equal(left([], then, { starts }), right, why);
  // With no transcript to read it says so, and names the last turn end's.
  const lost = startsWait(t, [6]);
  fs.rmSync(lost.transcript);
  assert.match(lost.wind('yes'), /\nThis chat's transcript could not be read, so these are the ones its last turn end named, and a start made or refused since is not counted: G1 #6\. /);
});

// Rule: an answer that names nothing says why wherever the read behind it did not finish.
test('red-first (PR 2338 G2 L2): the answer to a wind-down yes says that the read failed or was cut with no names to give too', t => {
  const CUT = "Only the newest part of this chat's transcript was read, so a start refused before it is not counted.";
  const after = said => said.split('first quiet point.\n')[1];
  const none = then => { const fx = startsWait(t, []); then(fx); return after(fx.wind('yes')); };
  assert.equal(none(fx => fs.rmSync(fx.transcript)), "This chat's transcript could not be read, so the starts that wait now are not known, and its last turn end named none.\n");
  assert.equal(none(() => {}), '', 'read whole, and none waits');
  // Cut: the refused start is older than what is read.
  const cut = numbers => { const fx = startsWait(t, numbers); fx.shell('x', { hoursAgo: 0.1, result: 'x'.repeat(4000) }).writeTranscript(); fx.deps.transcriptWindowBytes = 5000; return fx; };
  assert.equal(after(cut([6]).wind('yes')), `No start that waits was found. ${CUT}\n`, 'none in the part read');
  const some = cut([]);
  refuse(some, 8, 0);
  some.writeTranscript();
  assert.ok(after(some.wind('yes')).startsWith(`Left out from now on, and named again after a \`wind-down no\`: G1 #8. ${CUT} See the refused ones with `));
  // The list the answer points to says it too.
  let listed = '';
  const fx = cut([6]);
  waiting.main(['list'], { environment: { CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: fx.dir }, stdout: { write: text => { listed += text; } }, nowMs: NOW, localAppData: fx.deps.localAppData, home: fx.home, cwd: fx.work, windowBytes: 5000 });
  assert.equal(listed, `No waiting launches.\n${CUT}\n`);
});

test('red-first (PR 2327 G2 L1): a drop, a wind-down answer and a recorded wait say they were not saved while another program holds the memory', t => {
  const fx = startsWait(t, [6]);
  const ref = fx.ref('G1 #6');
  const memory = owedCheck.chatMemory(SESSION, { home: fx.home });
  memory.write({ ...memory.read(), waitable: { abcdef012345: {} } });
  const wait = () => owedCheck.waitMain(['all', '--because', 'a build runs'], { ...fx.deps, env: { CLAUDE_CODE_SESSION_ID: SESSION }, stdout: { write() {} }, stderr: { write() {} } });
  const lock = takeLock(`${owedCheck.stateFile(SESSION, { home: fx.home })}.lock`);
  assert.equal(fx.main('drop', ref, '--because', 'done').code, 1);
  assert.match(fx.wind('yes', 1), /could not be saved/);
  assert.equal(wait(), 1);
  lock.release();
  assert.equal(wait(), 0);
  assert.equal(fx.main('drop', ref, '--because', 'done').code, 0);
});

test('red-first (PR 2327 G2 L6): a look for the last turn end that runs out of time says so beside the starts it could read', t => {
  const fx = startsWait(t, [6]);
  const memory = owedCheck.chatMemory(SESSION, { home: fx.home });
  memory.write({ ...memory.read(), starts: [{ name: 'G2 #9' }] });
  const then = () => { for (let n = 0; n < 5; n += 1) fx.shell('x', { hoursAgo: 0.4, result: 'x'.repeat(300000) }); };
  assert.match(fx.says({ then }), /G1 #6.*G2 #9/, 'with time');
  const said = fx.says({ then, until: performance.now() - 1 });
  assert.match(said, /G1 #6/);
  assert.match(said, /this computer ran out of time checking for session starts/);
  assert.doesNotMatch(said, /G2 #9/);
  assert.match(fx.says({ then, room: false, until: performance.now() - 1 }), /^Toolkit waiting session starts: this computer ran out of time/);
});

test('red-first (#1808 row 280): the controller drops one waiting start with a reason, and only that one', t => {
  const fx = startsWait(t, [6, 7]);
  const ref = fx.ref('G1 #6');
  for (const args of [['drop'], ['drop', ref], ['drop', ref, '--because'], ['drop', ref, '--because', ' '], ['drop', ref, '--because', 'done', 'more']]) assert.equal(fx.main(...args).code, 2, args.join(' '));
  assert.match(fx.main('drop', 'ffffff', '--because', 'x').out, /^Not dropped: no waiting start has the ref ffffff\./);
  assert.deepEqual(fx.main('drop', ref, '--because', 'another build did it'), { code: 0, out: 'Dropped: G1 #6. It is not named or started again; start it anew if it is wanted after all.\n' });
  for (const said of [fx.says(), fx.says({ room: false }), fx.turnEnd(), fx.says({ room: false })]) {
    assert.doesNotMatch(said, /G1 #6/);
    assert.match(said, /G1 #7/);
  }
  assert.match(fx.main('list').out, /Dropped: G1 #6 \(another build did it\)\n$/);
  // The same start tried again and refused waits as its own.
  refuse(fx, 6, 0.2).writeTranscript();
  assert.match(fx.turnEnd(), /G1 #6/);
});

// Every line about waiting starts names these commands. Red on f3749fd: run as a program, `list` always said that this
// chat's transcript could not be read, since the program could not load itself again.
test('red-first (#1808 rows 123 and 280): list and drop work as the controller runs them, each a program of its own', t => {
  // The program reads the real clock, so the refusal is moved to an hour ago.
  const fx = startsWait(t, [6]);
  fx.rows = fx.rows.map(row => ({ ...row, timestamp: iso(Date.now() - HOUR) }));
  fx.writeTranscript();
  const run = (...args) => {
    const { status, stdout, stderr } = require('node:child_process').spawnSync(process.execPath, [require.resolve('../scripts/toolkit-claude-waiting-launches.cjs'), ...args],
      { cwd: fx.work, encoding: 'utf8', env: { ...process.env, HOME: fx.home, USERPROFILE: fx.home, LOCALAPPDATA: fx.deps.localAppData, CLAUDE_CONFIG_DIR: fx.dir, CLAUDE_CODE_SESSION_ID: SESSION } });
    assert.equal(stderr, '');
    return { status, stdout };
  };
  const list = run('list');
  assert.equal(list.status, 0);
  const [, ref] = /- G1 #6 \(refused; ref ([0-9a-f]{6})\)/.exec(list.stdout) || assert.fail(list.stdout);
  assert.match(run('drop', ref, '--because', 'done').stdout, /^Dropped: G1 #6\./);
  assert.deepEqual(run('list'), { status: 0, stdout: 'No waiting launches.\nDropped: G1 #6 (done)\n' });
  assert.equal(run('drop', ref, '--because', 'done').status, 1);
});

test('red-first (#1808 row 123): a prompt hook out of time with no turn end to go by says so and how to see the starts', t => {
  const fx = startsWait(t);
  fs.rmSync(owedCheck.stateFile(SESSION, { home: fx.home }));
  assert.match(fx.says({ room: false }), /^Toolkit waiting session starts: this computer ran out of time checking for session starts that wait for the owner's message, so any there are is not named here\. See them with node "[^"]+toolkit-claude-waiting-launches\.cjs" list /);
  assert.match(fx.says(), /G1 #6/, 'with time it names them');
  assert.equal(fx.says({ room: false, by: 'event' }), '', 'an event\'s turn');
});

test('red-first (#1808 row 188): the last turn end counts however long the turn was, by its number', t => {
  const fx = startsWait(t);
  const long = turns => {
    fx.rows.splice(-1, 0, ...Array.from({ length: 4 * turns }, () => ({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - 0.6 * HOUR), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'x'.repeat(200000) }] } })));
    fx.rows.push(...fx.rows.slice(-1 - 4 * turns, -1));
    fx.writeTranscript();
  };
  long(1);
  fx.run();
  assert.match(fx.says({ room: false }), /G1 #6/);
  assert.equal(fx.says({ room: false }), fx.says(), 'the same words');
});

test('red-first (PR 2327, clock jumps): a dropped start stays dropped, and the last turn end is still found', t => {
  for (const jump of [400 * 24 * HOUR, -HOUR]) {
    const fx = startsWait(t, [6, 7]);
    drop(fx);
    fx.deps.nowMs = NOW + jump;
    fx.run();
    fx.deps.nowMs = NOW;
    fx.run();
    for (const said of [fx.says(), fx.says({ room: false })]) {
      assert.doesNotMatch(said, /G1 #6/, String(jump));
      assert.match(said, /G1 #7/, String(jump));
    }
  }
  // A later turn stamped before the saved one, as after a clock put back, is not taken for an older one.
  const fx = startsWait(t, [6]);
  assert.match(fx.says({ room: false, then: () => turn(fx, 'event', 1.5) }), /G1 #6/, 'an hour back');
  assert.match(fx.says({ room: false, then: () => turn(fx, 'event', -400 * 24) }), /G1 #6/, 'ahead');
});

// ---- break list ----
// Each place in this change that lets something through, leaves it out or settles it, with inputs that meet its
// condition as coded but must still be stopped, asked or shown. `want` is the right answer, written first.
const own = text => () => ownerFormat.replyNote(`**Needs you:**\n\n1. ${text}`)?.outcome === 'START_ASK';
const cardHeld = (rows, options, then = () => {}) => t => { const fx = chat(t, rows, options); then(fx); return fx.card() !== null; };
const named = (then, rows = back()) => t => { const fx = chat(t, AWAY); fx.merge(); then(fx); fx.write(rows); return /owner\/a#618/.test(fx.says('K')); };
const waitsFor = (then, look = fx => fx.says()) => t => { const fx = startsWait(t, [6, 7]); then(fx); return /G1 #7/.test(look(fx)); };
const drop = (fx, title = 'G1 #6') => fx.main('drop', fx.ref(title), '--because', 'done');
const late = fx => fx.says({ room: false });
const BREAK = {
  'the owner is here, so the card goes up (ownerHere true): held': {
    'their last message was six minutes ago': cardHeld([opens(1, 6, 'owner'), ...ends(5.5), opens(2, 5, 'event')]),
    'their turn, then an event\'s turn behind it': cardHeld([opens(1, 90, 'owner'), ...ends(30), opens(2, 29, 'event')]),
    'another session\'s message joined a minute ago': cardHeld([...AWAY, joins(1, 'peer')]),
    'the row of the owner\'s fresh message is another chat\'s': cardHeld([...AWAY, opens(3, 1, 'owner', { sessionId: 'other' })]),
  },
  'a card tap shows the owner is here (tapped), so the card goes up: held where nobody tapped just now': {
    'six minutes ago': cardHeld([...AWAY, taps(6)]),
    'a card closed with no answer': cardHeld([...AWAY, taps(2, {})]),
    'one the app answered when its time ran out': cardHeld([...AWAY, taps(2, undefined, { afkTimeoutMs: 60000 })]),
    'a tap in another chat': cardHeld([...AWAY, taps(2, undefined, {}, { sessionId: 'other' })]),
    'a helper\'s own card': cardHeld([...AWAY, taps(2, undefined, {}, { isSidechain: true })]),
    'a tap copied from another chat': cardHeld([...AWAY, taps(2, undefined, {}, { forkedFrom: { sessionId: 'other' } })]),
  },
  'a row does not say who sent it (senderOf), so the card goes up: held where the rows that count do': {
    'an unmarked turn ten minutes before the event\'s': cardHeld([opens(1, 30, 'nobody'), ...ends(29), opens(2, 20, 'event')]),
    'a turn a scheduled task opened': cardHeld([opens(1, 60, 'owner'), ...ends(58), opens(2, 20, 'nobody', { turnOrigin: 'scheduled' })]),
    'a turn the app carried on by itself': cardHeld([opens(1, 60, 'owner'), ...ends(58), opens(2, 20, 'nobody', { turnOrigin: 'auto_continuation' })]),
    'a row of the app\'s own with a person\'s mark': cardHeld([opens(1, 60, 'owner'), ...ends(58), opens(2, 20, 'owner', { isMeta: true })]),
  },
  'a row in the turn has no mark of who sent it (ownerHere), so the card goes up: held where the turn\'s own row says': {
    'twenty notes in five minutes': cardHeld([...AWAY, ...Array.from({ length: 20 }, (_, index) => note(4 - index / 6))]),
    'in a turn another session opened': cardHeld([opens(1, 60, 'owner'), ...ends(58), opens(2, 20, 'peer'), note(1)]),
    'in a turn a finished task opened': cardHeld([opens(1, 60, 'owner'), ...ends(58), opens(2, 20, 'task'), note(1)]),
    'in the turn before, which an event opened too': cardHeld([...AWAY, note(3), ...ends(2), opens(3, 1, 'event')]),
    'in the owner\'s own turn, long over': cardHeld([opens(1, 90, 'owner'), note(4), ...ends(3), opens(2, 2, 'event')]),
    'a mark not known here': cardHeld([...AWAY, joins(1, 'future')]),
    'a finished task\'s with no origin': cardHeld([...AWAY, note(1, 'x', { commandMode: 'task-notification' })]),
    'an opening that names nobody three minutes ago, then the event\'s': cardHeld([opens(1, 60, 'owner'), ...ends(58), opens(2, 20, 'event'), ...ends(4), opens(3, 3, 'nobody'), ...ends(2), opens(4, 1, 'event')]),
    'the same, a note behind both': cardHeld([opens(1, 60, 'owner'), ...ends(58), opens(2, 3, 'nobody'), note(2.5), ...ends(2), opens(3, 1, 'event'), note(0.5)]),
    'a person\'s of six minutes ago': cardHeld([...AWAY, note(6, 'x', { origin: { kind: 'human' }, textNotTyped: true })]),
    'one with the turn\'s own number': cardHeld([...AWAY, opens(2, 1, 'nobody')]),
    'one with the last turn\'s number': cardHeld([...AWAY, opens(2, 3, 'nobody'), ...ends(2), opens(3, 1, 'event')]),
    'one after the owner\'s message of six minutes ago': cardHeld([...AWAY, joins(6), note(1)]),
    'one after a card the app answered by itself': cardHeld([...AWAY, taps(2, undefined, { afkTimeoutMs: 60000 }), note(1)]),
    'one three megabytes long': cardHeld([...AWAY, note(1, 'x'.repeat(3 * 1024 * 1024))]),
  },
  'the time ran out, so the card goes up (LOOK_MS, deadline): held where the look was made': {
    'the turn opened in the part always read': cardHeld([...LONG, ...AWAY], {}, fx => { fx.options.deadline = performance.now() - 1; }),
    'some time left': cardHeld([...AWAY, ...LONG], {}, fx => { fx.options.deadline = performance.now() + 8000; }),
    'another program holds the held merges': cardHeld(AWAY, {}, fx => takeLock(`${fx.held}.lock`)),
  },
  'who opened the turn cannot be told, so the card goes up (ownerHere null): held where it can': {
    'an event\'s turn three megabytes long': cardHeld([...AWAY, ...Array.from({ length: 3 }, () => at(10, { type: 'user', message: { role: 'user', content: 'x'.repeat(1024 * 1024) } }))]),
    'a last line cut off': cardHeld(`${AWAY.map(row => JSON.stringify(row)).join('\n')}\n{"type":"user","turnPos`),
    'older rows with no turn numbers': cardHeld([at(300, { type: 'user', message: { role: 'user', content: 'K' } }), ...AWAY]),
    'the owner\'s turn long before, past a compaction': cardHeld([opens(1, 600, 'owner'), at(500, { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'summary' } }), opens(2, 20, 'event')]),
  },
  'not a controller\'s chat, so the card goes up: held in one': {
    'its memory cannot be read': cardHeld(AWAY, {}, fx => fs.writeFileSync(fx.memoryFile, '{broken')),
    'its held merges cannot be read': cardHeld(AWAY, {}, fx => fs.writeFileSync(fx.held, '{broken')),
    'another merge is held already': cardHeld(AWAY, {}, fx => fx.merge({ pr: 700 })),
    'a turn another session\'s message opened': cardHeld([opens(1, 60, 'owner'), ...ends(58), opens(2, 20, 'peer')]),
  },
  'a held merge is settled by an answer, or no longer named: still named': {
    'an answer to a card that was never put up': named(fx => fx.tap('Merge', { id: 'toolu_never' })),
    'the card of another pull request answered': named(fx => { fx.write(back()); fx.card({ pr: 61 }); fx.tap('Merge', { pr: 61 }); }),
    'free text in place of a tap': named(fx => { fx.write(back()); fx.card(); fx.tap('later please'); }),
    'a turn end that read another repository\'s open pull requests': named(fx => { const { HeldMerges } = require('../scripts/toolkit-claude-held-merge-store.cjs'); new HeldMerges(fx.memoryFile).keepOpen('owner/b', []); }),
  },
  'the prompt hook names no held merge: still named': {
    'the owner\'s message carries the app\'s reminder': t => { const fx = chat(t, AWAY); fx.merge(); fx.write(back()); return /owner\/a#618/.test(fx.says('<system-reminder>\nLinked sessions now\n</system-reminder>\n\nK')); },
    'a second merge held for an older head too': named(fx => { fx.merge({ sha: NEXT }); fx.merge({ pr: 9 }); }),
    'its row is not written yet': named(() => {}, [...AWAY, ...ends(1)]),
    'the held merges cannot be read': t => { const fx = chat(t, AWAY); fx.merge(); fs.writeFileSync(fx.held, 'x'); fx.write(back()); return /^Toolkit merges waiting for the user: which ones could not be read/.test(fx.says('K')); },
  },
  'a held merge is past its week or misshapen, so it is left out: the others are named': {
    ...Object.fromEntries(Object.entries({
      'held six days ago': [{ repository: 'owner/a', pr: 618, sha: SHA, at: Date.now() - 6 * 24 * HOUR }],
      'beside one held eight days ago': [{ repository: 'owner/a', pr: 5, sha: SHA, at: Date.now() - 8 * 24 * HOUR }, { repository: 'owner/a', pr: 618, sha: SHA, at: Date.now() }],
      'beside one with no pull request number': [{ repository: 'owner/a', sha: SHA, at: Date.now() }, null, { repository: 'owner/a', pr: 618, sha: SHA, at: Date.now() }],
      'the same number in another repository': [{ repository: 'owner/b', pr: 618, sha: SHA, at: Date.now() }, { repository: 'owner/a', pr: 618, sha: SHA, at: Date.now() }],
    }).map(([name, merges]) => [name, t => { const fx = chat(t, back()); fs.writeFileSync(fx.held, JSON.stringify({ schema: 'toolkit.held-merges.v1', merges })); return /owner\/a#618/.test(fx.says('K')); }])),
  },
  'a late hook says nothing (no memory, or an event\'s turn): it says so where starts may wait': {
    'a chat whose turn ends were never saved': t => { const fx = startsWait(t); fs.rmSync(owedCheck.stateFile(SESSION, { home: fx.home })); return /ran out of time/.test(late(fx)); },
    'a turn end saved for an older turn': t => { const fx = startsWait(t); return /ran out of time/.test(fx.says({ room: false, then: () => { turn(fx, 'event', 0.2); refuse(fx, 8, 0.1); } })); },
    'the row of the message is not written yet': t => { const fx = startsWait(t); fs.rmSync(owedCheck.stateFile(SESSION, { home: fx.home })); fx.rows.push({ type: 'assistant', sessionId: SESSION, timestamp: iso(NOW), message: { role: 'assistant', stop_reason: 'end_turn', content: [] } }, { type: 'system', subtype: 'stop_hook_summary', sessionId: SESSION, timestamp: iso(NOW), toolUseID: 's', hookErrors: [] }); fx.writeTranscript(); return /ran out of time.*start none of them now\.$/s.test(waiting.promptContext({ cwd: fx.work, session_id: SESSION, prompt_id: 'q', transcript_path: fx.transcript, prompt: 'K' }, { ...fx.deps, environment: {}, room: false })); },
    'the memory cannot be read': t => { const fx = startsWait(t); fs.writeFileSync(owedCheck.stateFile(SESSION, { home: fx.home }), '{broken'); return /ran out of time/.test(late(fx)); },
  },
  'a start was dropped: the others stay': {
    'the other one, at the owner\'s message': waitsFor(fx => drop(fx)),
    'the other one, with the hook late': waitsFor(fx => drop(fx), late),
    'the other one, at the turn end': waitsFor(fx => drop(fx), fx => fx.turnEnd()),
    'the same one tried again and refused': waitsFor(fx => { drop(fx, 'G1 #7'); refuse(fx, 7, 0.2).writeTranscript(); }),
  },
  'winding down leaves the starts out: still named': {
    'the owner said no': waitsFor(fx => fx.wind('no')),
    'they said yes, then no': waitsFor(fx => { fx.wind('yes'); fx.turnEnd(); fx.wind('no'); }, late),
    'the list while it winds down': waitsFor(fx => fx.wind('yes'), fx => fx.main('list').out),
    'asked, with no answer yet': waitsFor(fx => { const memory = owedCheck.chatMemory(SESSION, { home: fx.home }); memory.write({ ...memory.read(), wind_down: { asked_at: 1 } }); }),
  },
  'the last turn end still counts for a late hook: never what a later start overtook': {
    'a start made since': t => { const fx = startsWait(t, [6]); return /^Toolkit waiting session starts: this computer ran out of time/.test(fx.says({ room: false, then: () => { turn(fx, 'owner', 0.3); refuse(fx, 6, 0.2); } })); },
    'a turn with a start and four long results behind it': t => { const fx = startsWait(t, [6]); return /^Toolkit waiting session starts: this computer ran out of time/.test(fx.says({ room: false, then: () => { turn(fx, 'owner', 0.3); refuse(fx, 6, 0.2); for (let n = 0; n < 4; n += 1) fx.shell('x', { hoursAgo: 0.1, result: 'x'.repeat(200000) }); } })); },
    'two turns since, a start in the first': t => { const fx = startsWait(t, [6]); return /^Toolkit waiting session starts: this computer ran out of time/.test(fx.says({ room: false, then: () => { turn(fx, 'owner', 0.3); refuse(fx, 6, 0.2); turn(fx, 'event', 0.1); } })); },
    'a memory that cannot be read': t => { const fx = startsWait(t, [6]); fs.writeFileSync(owedCheck.stateFile(SESSION, { home: fx.home }), '{broken'); return /ran out of time/.test(late(fx)); },
  },
  'an ask past a full limit or for no more asking (pastLimit, asksNoMore): still sent back': {
    'a lane cap holds no review': own('The lane cap is full. Reply "go" to start the review of PR 5 anyway.'),
    'full last week': own('The lane cap was full last week. Reply "go" to start the build of #7 anyway.'),
    'another pull request\'s round cap': own('PR 9 is at its round cap. Say "go" to start a third review round of PR 5.'),
    'a promise the app denies': own('Reply "go" to start the review of PR 5; the app won\'t let me start each one without asking.'),
  },
  'an owner step, not a start ask (THEIR_LIMIT, STANDING_OK): still sent back': {
    'the cap is not the ask': own('Reply "go" to start the review of PR 5; the lane cap is not full.'),
    'the cap is full, but the start needs no lane': own('The lane cap is full, but a review needs no lane. Reply "go" to start the review of PR 5.'),
    'a cap that is full in another item\'s words, then a plain ask': own('Reply "start" and I\'ll start the G2 review of PR 5. The build cap was full yesterday.'),
    'not at its round cap': own('PR 5 is not at its round cap. Say "go" to start the second review round.'),
    'a promise between two quotes': own('Say "go" to start the review of PR 5, and each review from now on; or say "wait".'),
    'the turn rule in other words': own('Reply "go" to start the G2 review of PR 5: auto mode won\'t let me start it outside your turn.'),
    'a promise after the ask, not a standing OK': own('Say "go" and I\'ll start the review of PR 5; from now on I\'ll say which one is next.'),
    'anyway about something else': own('Reply "go" to start the review of PR 5. The lane cap has room anyway.'),
  },
};
test('break list: what must still be stopped, asked or shown is', async t => {
  for (const [place, inputs] of Object.entries(BREAK)) {
    for (const [name, right] of Object.entries(inputs)) await t.test(`${place}: ${name}`, t => assert.equal(right(t), true));
  }
});
