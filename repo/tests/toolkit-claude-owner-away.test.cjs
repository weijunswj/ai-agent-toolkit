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
  const denied = out => (out.hookSpecificOutput?.permissionDecision === 'deny' ? out.hookSpecificOutput.permissionDecisionReason : null);
  return {
    root, home, write, held: memoryFile.replace(/\.json$/, '.merges.json'), memoryFile,
    // The merge run, and the merge card put up: the refusal each gets, or null.
    merge: ({ pr = 618, sha = SHA } = {}) => denied(send('PreToolUse', { tool_name: 'Bash', tool_input: { command: `gh pr merge ${pr} --repo owner/a --merge --match-head-commit ${sha}` } })),
    card: ({ pr = 618, sha = SHA, repository = 'owner/a' } = {}) => denied(send('PreToolUse', { tool_name: 'AskUserQuestion', tool_use_id: `toolu_card_${calls += 1}`, tool_input: hold.mergeCard(repository, pr, sha) })),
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
const HELD = /The user is not here to answer a merge card .* so show none now and ask no merge question of your own\. Put this merge on the \*\*Needs you:\*\* list with its merge summary: pull request 618 of owner\/a at 62405eb\. Nothing else waits for it: go on with other work and let this turn end\. Toolkit names it at the top of the user's next turn, and the card goes up then, for the newest green head\. A merge line the user types still counts\./;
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
  fx.wind = word => assert.equal(owedCheck.windDownMain([word], { ...fx.deps, env: { CLAUDE_CODE_SESSION_ID: SESSION }, stdout: { write() {} } }), 0);
  // Every line the turn end shows, to the controller or the owner.
  fx.turnEnd = () => { const { output } = fx.run(); return [output?.reason, output?.systemMessage].filter(Boolean).join('\n'); };
  // The prompt hook's line at a message of the owner's that opens a turn; `room` false is a hook that started late.
  fx.says = ({ room = true, by = 'owner', then = () => {} } = {}) => {
    const rows = [...fx.rows];
    then(fx);
    fx.rows.push({ type: 'assistant', sessionId: SESSION, timestamp: iso(NOW), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] } }, { type: 'system', subtype: 'stop_hook_summary', sessionId: SESSION, timestamp: iso(NOW), toolUseID: 'stop', hookErrors: [] });
    turn(fx, by, 0, { promptId: 'p' }).writeTranscript();
    fx.rows = rows;
    const said = waiting.promptContext({ cwd: fx.work, session_id: SESSION, prompt_id: 'p', transcript_path: fx.transcript, prompt: 'K' }, { ...fx.deps, environment: {}, room });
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
  assert.match(fx.says({ room: false }), /^Toolkit waiting session starts: the check for session starts that wait for the owner's message ran out of time, so any there are is not named here\. See them with node "[^"]+toolkit-claude-waiting-launches\.cjs" list /);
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
    'a start made since': t => { const fx = startsWait(t, [6]); return /^Toolkit waiting session starts: the check .* ran out of time/.test(fx.says({ room: false, then: () => { turn(fx, 'owner', 0.3); refuse(fx, 6, 0.2); } })); },
    'a turn with a start and four long results behind it': t => { const fx = startsWait(t, [6]); return /^Toolkit waiting session starts: the check .* ran out of time/.test(fx.says({ room: false, then: () => { turn(fx, 'owner', 0.3); refuse(fx, 6, 0.2); for (let n = 0; n < 4; n += 1) fx.shell('x', { hoursAgo: 0.1, result: 'x'.repeat(200000) }); } })); },
    'two turns since, a start in the first': t => { const fx = startsWait(t, [6]); return /^Toolkit waiting session starts: the check .* ran out of time/.test(fx.says({ room: false, then: () => { turn(fx, 'owner', 0.3); refuse(fx, 6, 0.2); turn(fx, 'event', 0.1); } })); },
    'a memory that cannot be read': t => { const fx = startsWait(t, [6]); fs.writeFileSync(owedCheck.stateFile(SESSION, { home: fx.home }), '{broken'); return /ran out of time/.test(late(fx)); },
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
