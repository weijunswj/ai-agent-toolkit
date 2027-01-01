'use strict';

// The break list of what the controller is told of a chat (#1808 rows 444, 445, 450 to 455, 457 and 460, #1807 row 213): for each
// place that leaves something out, passes it over, takes two things as the same or calls one done, inputs that meet its
// condition as written and must still be told, held or read. Each writes chat logs as the app does and reads them through the real
// waiter or turn-end check. The place is named by its function; the answer was written before the input was run, and a last value is
// what main (3.360.4) answered where that was another.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { contextProblems, expectErrors } = require('../scripts/toolkit-hook-pack-expectations.cjs');
const { CHILD, NOW, PUSH, READY_HEAD, SESSION, WAITED, builderCli, iso, sectionOf } = require('./support/owed-check-fixture.cjs');
const { HANDED, LOOK, MINUTE, ORDER, OTHER, PEER, QUESTION, bindTo, chat, inOrder, judged, long, ownFolder, plain, post, queue, recordReview, returned, sentBy, stillClock, turn, waiterOf } = require('./support/chat-standing.cjs');

const [READY, NEW] = [READY_HEAD, OTHER].map(head => `ready ${head.slice(0, 7)}`);
const REVIEW = 'look at its review';
// What one line says of the builder or its review, in short.
function short({ section, text, session }) {
  if (/has its verdict/.test(text)) return `verdict ${/verdict, (\w+)/.exec(text)[1]}`;
  if (session === CHILD(51)) return REVIEW;
  if (/could not be told/.test(text) && !/whether GitHub holds it/.test(text)) return /ran out of time/.test(text) ? 'no time' : 'not known';
  if (section === 'ready') return `ready ${/ at ([0-9a-f]{7})/.exec(text)[1]}${/your message/.test(text) ? ', yours unread' : /another chat/.test(text) ? ', another\'s unread' : ''}`;
  if (section === 'checksdone') return 'not handed over';
  const unsure = /whether GitHub holds it could not be told: (.*)$/.exec(text)?.[1];
  return `result${unsure ? `, a commit unsure: ${unsure}` : /it made a commit/.test(text) ? ', a commit only here' : ''}`;
}
function says(fx) {
  const { items, working } = waiterOf(fx).read({ checks: true });
  return items.map(short).join('; ') || (working.length ? 'at work' : '');
}
const minutes = ago => ({ hoursAgo: ago / 60 });
const REFUSED = { error: true, result: 'refused' };
const closes = (text, options = {}) => t => says(chat(t, turn(5, text), { checks: 2, ...options }));
// The builder's chat after `then` of this chat's calls; `lags`: the app's file shows none of them.
const after = (then, { lags = false } = {}) => t => { const fx = chat(t, turn(5, HANDED), { checks: 2 }); fx.appLags = lags; then(fx); return says(fx.writeTranscript()); };
const asksClose = then => t => { const fx = chat(t, turn(5, HANDED), { checks: 2 }); then(fx); return sectionOf(fx.writeTranscript().run(WAITED), 'Archived gate sessions with no close record').split('\n').filter(line => /^- /.test(line)).length; };
// How many messages the turn end lists of the rows `rows`, written the last minutes.
const messages = (...rows) => t => {
  const fx = chat(t, turn(30, QUESTION, { calls: [] }));
  rows.forEach((row, index) => fx.rows.push({ sessionId: SESSION, uuid: `m-${index}`, timestamp: iso(NOW - (3 - index) * MINUTE), ...row }));
  return Number(/^Session messages not acted on \((\d+)\)/.exec(sectionOf(fx.writeTranscript().run(WAITED), 'Session messages not acted on'))?.[1] ?? 0);
};
const opened = (origin, content = QUESTION) => ({ type: 'user', isMeta: true, sentAtMs: NOW - 4 * MINUTE, origin: { kind: 'peer', name: 'Gate 1', from: CHILD(1), ...origin }, message: { role: 'user', content } });
const given = (origin, prompt = QUESTION) => ({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt, origin: { kind: 'peer', name: 'Gate 1', from: CHILD(1), ...origin } } });
const HELPER = { from: 'a1b2c3', senderTaskId: 'a1b2c3', handback: true };
const block = (...lines) => HANDED.replace('blockers: none', ['blockers: none', ...lines].join('\n'));
// A git call of the builder: its command, or what makes one of its folder; `failed`, or the folder it ran in (`cwd`).
const git = (command, failed = false, cwd = null) => ({ name: 'Bash', input: { command }, failed, cwd });
// The builder ran `calls` after its hand-over, in its own folder as `set` left it (null: this computer knows none).
const ran = (set, ...calls) => t => {
  stillClock(t);
  const folder = set === null ? null : set === one ? one() : ownFolder(t);
  if (set && set !== one) set(folder);
  const words = made => (typeof made === 'function' ? made(folder) : made);
  const rows = turn(30, 'One more thing.', { calls: [LOOK, ...calls.map(({ name, input }) => ({ name, input: { command: words(input.command) } }))] });
  for (const { cwd } of calls) if (cwd) for (const row of rows) row.cwd = words(cwd);
  for (const [index, { failed }] of calls.entries()) if (failed) for (const row of rows) if (row.message?.content?.[0]?.tool_use_id === `t30_${index + 1}`) row.message.content[0].is_error = true;
  const fx = chat(t, [...turn(120, HANDED), ...rows], { checks: 2 });
  return says(folder ? bindTo(fx, folder) : fx);
};
// Its folder with one commit after the hand-over that GitHub does not hold, made once: each look at it only reads.
let shared = null;
const one = () => { if (!shared) { shared = ownFolder({ after: undo => process.on('exit', undo) }); shared.commit(35); } return shared; };
const COMMIT = git('git commit -am x');
const HERE = 'result, a commit only here', QUIET = 'result', unsure = why => `result, a commit unsure: ${why}`;
// A second worktree of the builder's repository on a branch of its own, with a commit made after the hand-over.
const second = folder => path.join(folder.dir, 'second');
const bashPath = folder => folder.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
const inSecond = (folder, ago = 35) => { folder.git('worktree', 'add', '--quiet', '-b', 'feat/second', second(folder), 'HEAD'); if (ago) { const own = folder.git('rev-parse', 'HEAD').trim(); folder.commit(ago); folder.git('-C', second(folder), 'reset', '--quiet', '--hard', 'feat/build-9'); folder.git('reset', '--quiet', '--hard', own); } };
const held = (rows, options = {}) => t => says(chat(t, inOrder([...turn(options.ended ?? 5, HANDED), ...rows]), { checks: 2, ...options }));
const NOTICE = '<task-notification>\n<tool-use-id>x</tool-use-id>\n</task-notification>';
const slow = make => t => { const fx = make(t); const real = performance.now; let at = 0; performance.now = () => { at += 6000; return at; }; try { return says(fx); } finally { performance.now = real; } };
const verdict = options => t => says(judged(t, options));
const records = (command, more = minutes(6)) => verdict({ then: fx => fx.shell(command, more) });
const RETURN = id => `node programme.cjs return --issue 1 --assignment ${id} --session ctl --controller`;
// The builder's review is on record, and this chat wrote to `to` (the builder) `ago`.
const wrote = (ago = 33, { to = 'gate-1', message = 'Only the description was wrong. The commit may stay.', ...more } = {}) => fx => { recordReview(fx); fx.send({ to, message }, { ...minutes(ago), ...more }); };
const both = (...steps) => fx => steps.forEach(step => step(fx));
const consumed = ago => fx => fx.shell('node programme.cjs return --issue 1 --consume g1-1-r1 --session ctl --controller', minutes(ago));
// What the turn end says of it, which reads the pull request as well.
const ends = options => t => {
  const stop = judged(t, options).run(WAITED);
  const lines = [['Ready for the next gate', 'ready'], ['Session results not acted on', 'result']].flatMap(([title, section]) => sectionOf(stop, title).split('\n').filter(line => /^- /.test(line)).map(text => short({ section, text, session: text.includes(`(session_id ${CHILD(51)})`) || !text.includes(`session_id ${CHILD(51)}`) ? null : CHILD(51) })));
  return lines.filter(line => line !== REVIEW).join('; ');
};
// Another chat gave the builder a job after the verdict, and it came back from that with its hand-over.
const BY_OTHER = turn(25, 'I begin.', { calls: [LOOK], sent: 36 }).map((row, index) => (index ? row : { ...row, origin: { ...row.origin, from: PEER }, message: { role: 'user', content: ORDER } }));
const ofReview = rows => rows.map(row => ({ ...row, sessionId: builderCli(51) }));
const LATE = 'the look: this computer ran out of time for it';
const LATE_ROW = { context_contains: ['what the look found'], context_late: LATE };

const BREAK = {
  'a chat is left out as archived (ArchivedChats.shown)': {
    'plain: archived here, and the owner brought it back by hand': [after(fx => fx.archive(1, minutes(90)), { lags: true }), READY, ''],
    'behind it: brought back, and a second archive was refused': [after(fx => fx.archive(1, minutes(90)).unarchive(1, minutes(60)).archive(1, { ...minutes(30), ...REFUSED })), READY, ''],
    'a second one: only another chat was archived': [after(fx => fx.archive(2, minutes(5))), READY],
    'its read failed: the archive call never got an answer': [after(fx => { fx.archive(1, minutes(30)); fx.rows.pop(); }, { lags: true }), READY, ''],
  },
  'no close is asked for (ArchivedChats.ownSince)': {
    'plain: archived, and the app\'s file does not say when': [asksClose(fx => { fx.archive(1, minutes(90)).writeTranscript(); const file = path.join(fx.sessions, `${CHILD(1)}.json`); const { archiveSetAtMs, ...doc } = JSON.parse(fs.readFileSync(file, 'utf8')); fs.writeFileSync(file, JSON.stringify(doc)); fx.appLags = true; }), 1],
    'behind it: archived, brought back, archived again': [asksClose(fx => fx.archive(1, minutes(90)).unarchive(1, minutes(60)).archive(1, minutes(30))), 1],
    'a second one: both were archived': [asksClose(fx => { fx.launch(3, { gate: 'G1', brief: 'Assignment: g1-3-a1', hoursAgo: 5 }).record(3, 'g1-3-a1', { issue: 3 }); fx.archive(1, minutes(90)).archive(3, minutes(80)); }), 2],
    'its read failed: the app\'s file is cut short': [asksClose(fx => { fx.archive(1, minutes(90)).writeTranscript(); fs.writeFileSync(path.join(fx.sessions, `${CHILD(1)}.json`), '{"sess'); fx.appLags = true; }), 1],
  },
  'a row is no message of a chat (messageIn)': {
    'plain: its words speak of a helper': [messages(opened({}, 'My helper is done (senderTaskId a1b2c3).')), 1],
    'behind it: a helper\'s report, then the chat\'s own': [messages(given(HELPER), given({})), 1, 0],
    'a second one: the same words twice, by a pipe and by its id': [messages(given({}), given({ from: 'uds:\\\\.\\pipe\\x-1', fromSession: CHILD(1) })), 2, 0],
    'its words came in parts, not as one text': [messages(opened({}, [{ type: 'text', text: QUESTION }])), 1],
  },
  'a line of a return block is passed over (parseReturnBlock)': {
    'plain: a line more that sounds like one of its own': [closes(block(`new_head: ${OTHER}`, 'verdict_now: FAIL')), READY, 'result'],
    'behind it: a second block with a line more lacks its commit': [closes(`${HANDED}\n\n${block('pr: 21').replace(/at_head.*\n/, '')}`), 'result'],
    'a second one: its own verdict stands there again in other letters': [closes(block('Verdict-Requested: none')), 'result'],
    'it cannot be read: a line more runs on to the next': [closes(block('note: waits for the', 'owner to choose')), 'result'],
    'with the line ends of Windows': [closes(block('pr: 21').replace(/\n/g, '\r\n')), READY, 'result'],
  },
  'a commit was pushed, or none was made (sideTurns kept)': {
    'plain: the push behind the commit failed': [ran(one, COMMIT, git('git push origin feat/build-9', true)), HERE, 'result'],
    'behind it: pushed first, then a commit in the same call': [ran(one, git('git push origin feat/build-9 && git commit -am y')), HERE, 'result'],
    'a second one: pushed, and a second commit was not': [ran(one, COMMIT, git('git push origin feat/build-9'), COMMIT), HERE],
    'its call failed behind the commit': [ran(one, git('git commit -am x && node --test y', true)), HERE],
  },
  'GitHub holds what it did, or it is none of its own (UnsavedWork.made)': {
    'plain: a commit written anew after its hand-over': [ran(folder => { folder.commit(35); folder.git('commit', '--quiet', '--amend', '--no-edit'); }, git('git commit --amend --no-edit')), HERE],
    'behind it: one is pushed, the next is not': [ran(folder => { folder.commit(38); folder.push(); folder.commit(35); }, COMMIT), HERE],
    'a second one: main was merged in as well': [ran(folder => { folder.commit(35); folder.git('merge', '--quiet', '--no-edit', 'origin/main'); }, git('git merge origin/main')), HERE],
    'its read failed: the folder is gone': [ran(folder => fs.rmSync(folder.work, { recursive: true, force: true, maxRetries: 5 }), COMMIT), unsure('its folder is gone'), HERE],
    'its read failed: git cannot read the folder': [ran(folder => fs.writeFileSync(path.join(folder.work, '.git', 'HEAD'), 'x'), COMMIT), unsure('git could not read it'), HERE],
    'its read failed: no folder is known': [ran(null, COMMIT), unsure('its folder is not known here'), HERE],
    'its branch is another now, and it was left with the commit': [ran(folder => { folder.commit(35); folder.git('switch', '--quiet', '-c', 'feat/other', 'origin/main'); }, git('git commit -am x && git switch -c feat/other origin/main')), HERE],
    'its branch is another now, and nothing knows the one it left': [ran(folder => { folder.git('switch', '--quiet', '-c', 'feat/other'); folder.commit(35); folder.git('switch', '--quiet', '-c', 'feat/third', 'origin/main'); }, COMMIT), unsure('its folder is on another branch now'), HERE],
    'no turn end of it ever looked at its folder': [ran(folder => fs.rmSync(path.join(folder.home, '.ai-agent-toolkit'), { recursive: true, force: true }), COMMIT), unsure('which branch is its own is not known here'), HERE],
  },
  'a commit was made in its own folder, or in none of this repository (lastCall, checkoutOf)': {
    'plain: in a second worktree, named by git -C': [ran(inSecond, git(folder => `git -C "${second(folder)}" commit -am x`)), HERE],
    'behind it: after a cd, from a folder inside it': [ran(folder => { inSecond(folder); fs.mkdirSync(path.join(second(folder), 'docs')); }, git(folder => `cd '${second(folder)}/docs' && git add . && git commit -m x`)), HERE],
    'a second one: a fetch elsewhere, then the commit where the call ran': [ran(inSecond, git('git fetch origin; git commit -am x', false, second)), HERE],
    'then a merge in that folder, named the way Git Bash does': [ran(inSecond, git(folder => `git -C ${bashPath(second(folder))} commit -am x`), git(folder => `git -C ${second(folder)} merge origin/main`)), HERE],
    'then one in its own folder, pushed from there': [ran(inSecond, git(folder => `git -C ${second(folder)} commit -am x`), git('git commit -am y && git push origin feat/build-9')), HERE, 'result'],
    'then a commit in a third folder that is of another repository': [ran(inSecond, git(folder => `git -C ${second(folder)} commit -am x`), git(folder => `cd ${folder.dir}/remote.git && git commit -am y`)), HERE],
    'in the folder of the call, behind a look at another by -C': [ran(inSecond, git(folder => `git -C ${folder.work} fetch; git commit -am x`, false, second)), HERE],
    'its folder is gone now': [ran(() => {}, git(folder => `git -C ${folder.dir}/none commit -am x`)), unsure('the folder of that commit cannot be reached now'), HERE],
    'it cannot be read: its folder is a variable': [ran(() => {}, git('cd "$W" && git commit -am x')), unsure('its command names the folder of that commit by a variable'), HERE],
  },
  'a line leads in the builder\'s own return (OWN_LEAD)': {
    'plain: another gate handed it over': [closes(plain({ lead: 'Here is the return Gate 2 handed me:' })), 'result'],
    'behind it: its own, and not given yet': [closes(plain({ lead: 'My return, to give when the rows pass:' })), 'result'],
    'a second one: the return of a second pull request': [closes(plain({ lead: 'The return for PR 22:' })), 'result'],
    'whose it is cannot be told': [closes(plain({ lead: 'This is the return I refused:' })), 'result'],
  },
  'a note says nothing against a hand-over (NO_NOTE)': {
    'plain: expected, but later': [closes(plain({ id: ' (as expected tomorrow)' })), 'result'],
    'behind it: a condition': [closes(plain({ head: ' (as expected, once CI is green)' })), 'result'],
    'a second one: no draft, if somebody agrees': [closes(plain({ head: ' (no longer a draft if the owner agrees)' })), 'result', READY],
    'a draft behind words about the checks': [closes(plain({ head: ' (CI green; draft)' })), 'result', READY],
  },
  'a message was taken out of the queue (queuedIn)': {
    'plain: a notice of its own job was taken out, the message was not': [held([queue('enqueue', 9, NOTICE), queue('enqueue', 8, sentBy(PEER, QUESTION)), queue('dequeue', 7)]), 'at work', READY],
    'behind it: the same words again': [held([queue('enqueue', 9, sentBy(PEER, QUESTION)), queue('enqueue', 8, sentBy(PEER, QUESTION)), queue('remove', 7, sentBy(PEER, QUESTION))]), 'at work', READY],
    'a second one: of two chats, one was read': [held([queue('enqueue', 9, sentBy(CHILD(78), QUESTION)), queue('enqueue', 8, sentBy(PEER, QUESTION)), queue('remove', 7, sentBy(CHILD(78), QUESTION))]), 'at work', READY],
    'a row without words stands before it': [held([queue('enqueue', 9), queue('enqueue', 8, sentBy(PEER, QUESTION)), queue('dequeue', 7)]), 'at work', READY],
  },
  'an unread message is this chat\'s own (whereStands)': {
    'plain: another chat wrote the words this one sent before': [held([queue('enqueue', 8, sentBy(PEER, `${QUESTION} And the rest?`))], { sent: [[15, QUESTION]] }), 'at work', READY],
    'behind it: yours was read, another\'s was not': [held([queue('enqueue', 16, sentBy('uds:pipe', QUESTION)), queue('remove', 15, sentBy('uds:pipe', QUESTION)), queue('enqueue', 8, sentBy(PEER, 'And the rest?'))]), 'at work', READY],
    'a second one: both wait, another\'s is the newer': [held([queue('enqueue', 24, sentBy(PEER, 'And the rest?'))], { ended: 20, sent: [[28, QUESTION]] }), `${READY}, another's unread`, `${READY}, yours unread`],
    'whose it is cannot be told: a pipe this chat did not write to': [held([queue('enqueue', 24, sentBy('uds:other', 'And the rest?'))], { ended: 20 }), `${READY}, another's unread`, READY],
  },
  'a build is called ready with its turn not read whole (readyNow)': {
    'plain: time ran out, and an order of yours may be unread': [slow(t => chat(t, long(turn(5, HANDED)), { sent: [[150, ORDER]], checks: 2 })), 'no time', 'not known'],
    'behind it: another chat\'s waits as well': [slow(t => chat(t, long(turn(5, HANDED), [queue('enqueue', 190, sentBy(PEER, QUESTION))]), { sent: [[150, ORDER]], checks: 2 })), 'no time', 'not known'],
    'a second one: it was read, and another chat\'s waits before the part read': [t => says(chat(t, long(turn(5, HANDED), [queue('enqueue', 195, sentBy(PEER, 'One.')), queue('remove', 194, sentBy(PEER, 'One.')), queue('enqueue', 190, sentBy(PEER, 'Two.'))]), { checks: 2 })), 'at work', READY],
    'time ran out with no order of yours before it: it is told, never dropped': [slow(t => chat(t, long(turn(5, HANDED)), { checks: 2 })), READY],
  },
  'a commit has its verdict (ParkedGates.judged)': {
    'plain: the review speaks of another pull request': [verdict({ says: 'PR 22 fails: **Verdict: FAIL**', brief: 'Job: PR 21, PR 22' }), `${READY}; ${REVIEW}`],
    'behind it: the commit was given to it only after its verdict': [verdict({ given: OTHER, then: fx => fx.send({ to: CHILD(51), message: `Also look at ${READY_HEAD}` }, minutes(30)) }), READY],
    'a second one: a newer commit is handed over': [verdict({ again: returned('g1-1-r2', OTHER) }), `${NEW}; ${REVIEW}`],
    'its closing words were not written': [verdict({ log: rows => rows.map((row, index) => (index < rows.length - 1 ? row : { ...row, message: { ...row.message, content: [] } })) }), READY],
    'its read failed: the app no longer shows the review\'s chat': [t => { const fx = judged(t); fs.rmSync(path.join(fx.sessions, `${CHILD(51)}.json`)); return says(fx); }, READY],
    'the same, and the builder only repeats its return': [t => { const fx = judged(t, { again: HANDED }); fs.rmSync(path.join(fx.sessions, `${CHILD(51)}.json`)); return says(fx); }, ''],
    'its read failed: the review\'s log is cut': [verdict({ log: () => 'not json\n{\n' }), REVIEW],
    'its pull requests stand in its id, and the last machine line is the other\'s': [verdict({ id: 'g2-1-pr21-pr22-1', says: 'PR 21\nToolkit-G2: PASS\nPR 22\nToolkit-G2: FAIL' }), `${READY}; ${REVIEW}`],
  },
  'words of a review are none of its own, or of another commit (QUOTED, lastWord)': {
    'plain: its own line stands under a quote of the last round': [verdict({ says: `> Toolkit-G2: PASS ${OTHER}\n\nToolkit-G2: FAIL ${READY_HEAD}` }), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
    'behind it: two pull requests, each with its own commit': [verdict({ says: `Toolkit-G2: FAIL ${READY_HEAD}\nToolkit-G2: PASS ${OTHER}`, brief: 'Job: PR 21, PR 22' }), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
    'a second one: a short line leads it in, and the commit is cut short': [verdict({ says: `My verdict:\n\nToolkit-G2: FAIL ${READY_HEAD.slice(0, 9)}` }), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
    'its machine line lacks the commit, its return has it': [verdict({ says: `Toolkit-G2: FAIL\nbase: ${OTHER}\nat_head: ${READY_HEAD}` }), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
  },
  'a commit is said to have a verdict (lastWord)': {
    'plain: it names the verdict of another commit and gives none': [verdict({ says: `I had to stop. The round before closed so:\n\nToolkit-G2: FAIL ${OTHER}` }), `${READY}; ${REVIEW}`],
    'behind it: taken back in a later turn that did no work': [verdict({ log: rows => [...rows, ...ofReview(turn(30, 'I take that verdict back.', { calls: [] }))] }), `${READY}; ${REVIEW}`],
    'behind it: taken back in a later turn that worked': [verdict({ log: rows => [...rows, ...ofReview(turn(30, 'I take that verdict back.', { calls: [LOOK] }))] }), `${READY}; ${REVIEW}`],
    'a second one: two verdicts on the one commit': [verdict({ says: `Toolkit-G2: PASS ${READY_HEAD}\nToolkit-G2: FAIL ${READY_HEAD}` }), `${READY}; ${REVIEW}`],
    'it quotes the first review of the same commit': [verdict({ says: `What the first review said:\n\nToolkit-G2: FAIL ${READY_HEAD}\n\nMine follows.` }), `${READY}; ${REVIEW}`],
    'which of its two pull requests it means cannot be told': [verdict({ id: 'g2-1-pr21-pr22-1', says: `PR 21 and PR 22 fail.\n\n**Verdict: FAIL**\nat_head: ${READY_HEAD}` }), `${READY}; ${REVIEW}`],
    'which commit it means cannot be told': [verdict({ says: 'Toolkit-G2: FAIL' }), `${READY}; ${REVIEW}`],
    'its return names another commit': [verdict({ says: `PR 21 fails.\nat_head: ${OTHER}\nSeen before: ${READY_HEAD}` }), `${READY}; ${REVIEW}`],
  },
  // M1
  'a verdict answers a hand-over (anew)': {
    'plain: on record, sent back in plain words, handed over again': [verdict({ then: wrote() }), READY],
    'behind it: under the same return id': [verdict({ then: wrote(), again: HANDED }), READY, ''],
    'a second one: two messages, the last one not read yet': [verdict({ then: both(wrote(40), wrote(25, { to: CHILD(1), message: 'And the title.' })) }), `${READY}, yours unread`],
    'another chat sent the job it came back from': [verdict({ rest: BY_OTHER }), `${READY}; ${REVIEW}`],
    'the same, with the verdict on the pull request alone': [ends({ rest: BY_OTHER, says: 'Half of the probes ran.', then: fx => post(fx, 'FAIL', 44) }), READY],
    'not on record, and its pull request cannot be read here': [verdict({ then: fx => fx.send({ to: 'gate-1', message: 'Only the description was wrong.' }, minutes(33)) }), `${READY}; ${REVIEW}`],
    'and the other way round: a second verdict since that message': [ends({ then: both(wrote(), fx => { post(fx, 'FAIL', 44); post(fx, 'PASS', 22); }) }), 'verdict PASS', ''],
  },
  'a return was recorded, or its review began (consumed, begun)': {
    'plain: recorded before it was sent back, and handed over again under the same id': [verdict({ then: both(consumed(48), wrote()), again: HANDED }), READY, ''],
    'behind it: its first review had its go-ahead after the first hand-over': [verdict({ then: both(wrote(), consumed(58)), again: HANDED }), READY, ''],
    'a second one: another return was recorded since': [verdict({ then: both(wrote(), fx => fx.shell('node programme.cjs return --issue 1 --consume g1-1-r10 --session ctl --controller', minutes(5))), again: HANDED }), READY, ''],
    'its write was refused': [verdict({ then: both(wrote(), fx => fx.shell('node programme.cjs return --issue 1 --consume g1-1-r1 --session ctl --controller', { ...minutes(5), ...REFUSED })), again: HANDED }), READY, ''],
  },
  // Row 465
  'an unread message holds a hand-over no longer (whereStands waits)': {
    'plain: yours was sent long after the hand-over': [held([], { ended: 70, sent: [[10, QUESTION]] }), 'at work'],
    'behind it: yours, and an older one of another chat': [held([queue('enqueue', 50, sentBy(PEER, QUESTION))], { ended: 70, sent: [[10, 'And the rest?']] }), 'at work'],
    'a second one: a job of yours, 40 minutes ago': [held([], { ended: 70, sent: [[40, ORDER]] }), 'at work'],
    'a job of another chat soon after the hand-over': [held([queue('enqueue', 20, sentBy(PEER, ORDER))], { ended: 30 }), 'at work', READY],
  },
  'a verdict is on record (recorded)': {
    'plain: the record is another review\'s, whose name starts the same': [records(RETURN('g2-1-pr21-10')), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
    'behind it: the record is the builder\'s': [records(RETURN('g1-1-a1')), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
    'a second one: it was written before the verdict': [records(RETURN('g2-1-pr21-1'), minutes(48)), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
    'its write was refused': [records(RETURN('g2-1-pr21-1'), { ...minutes(6), ...REFUSED }), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
  },
  'a pack row takes the words that time ran out (contextProblems)': {
    'plain: something else ran out of time': [() => contextProblems(LATE_ROW, 'the push: this computer ran out of time for it').length, 1],
    'behind it: a text the row forbids stands there too': [() => contextProblems({ ...LATE_ROW, context_excludes: ['wrong'] }, `${LATE}; wrong`).length, 1, 2],
    'a second one: the words stand there twice': [() => contextProblems(LATE_ROW, `${LATE}\n${LATE}`).length, 1],
    'the hook said nothing': [() => contextProblems(LATE_ROW, '').length, 1],
    'a row names words that say nothing of time': [() => expectErrors({ decision: 'deny', ...LATE_ROW, context_late: 'any other answer' }, 'expect').length, 1],
  },
};
// Every place that makes a line of a chat go quiet, with an input that is rightly quiet, or said no louder, and that the repairs above could
// have made noisy.
const SIBLINGS = {
  'a verdict: on record, and the builder repeats its return by itself': [verdict({ then: recordReview }), '', READY],
  'a verdict: your message was before it': [verdict({ then: wrote(47) }), '', READY],
  'a verdict: your message went to the review alone': [verdict({ then: wrote(33, { to: CHILD(51) }) }), '', READY],
  'a verdict: your message to the builder was refused': [verdict({ then: wrote(33, REFUSED) }), '', READY],
  'a verdict: your message was after its hand-over, and it only answered': [verdict({ then: wrote(12), rest: turn(1, 'The title is set.', { calls: [LOOK], sent: 12 }) }), '', READY],
  'a verdict that passed and is on record, with a message before it': [ends({ says: `Toolkit-G2: PASS ${READY_HEAD}`, then: both(wrote(47), fx => post(fx, 'PASS', 44)) }), '', READY],
  'a review at work: the recheck has its go-ahead': [verdict({ then: both(wrote(), fx => fx.send({ to: CHILD(52), message: `Go ahead.\nJob: PR 21 at ${READY_HEAD}` }, minutes(10))) }), ''],
  'an archive: sent back, then archived': [verdict({ then: both(wrote(), fx => fx.archive(1, minutes(12))) }), ''],
  'a record: the new hand-over is recorded': [verdict({ then: both(wrote(), consumed(10)), again: HANDED }), ''],
  'a message: another chat\'s, read': [held([queue('enqueue', 9, sentBy(PEER, QUESTION)), queue('dequeue', 8)]), READY],
  'a head that moved: the review was given the new one': [verdict({ again: returned('g1-1-r2', OTHER), then: fx => fx.send({ to: CHILD(51), message: `The head is ${OTHER} now.` }, minutes(15)) }), NEW, NEW],
  'a commit: saved on GitHub under another name': [ran(folder => { folder.commit(35); folder.git('push', '--quiet', 'origin', 'HEAD:refs/heads/feat/other-name'); }, COMMIT), QUIET, HERE],
  'a branch that is gone: merged and deleted there, and nothing new here': [ran(folder => { folder.git('push', '--quiet', 'origin', 'HEAD:refs/heads/main'); folder.git('push', '--quiet', 'origin', '--delete', 'feat/build-9'); }, git('git merge origin/main')), QUIET, HERE],
  'a commit: only here since before the hand-over, and nothing new': [ran(folder => folder.commit(150), git('git merge origin/main')), QUIET, HERE],
  'a commit: in a second worktree, and saved': [ran(folder => { inSecond(folder); folder.git('-C', second(folder), 'push', '--quiet', 'origin', 'feat/second'); }, git(folder => `git -C ${second(folder)} commit -am x`)), QUIET, HERE],
  'a commit: a trial merge in a second worktree': [ran(inSecond, git(folder => `git -C ${second(folder)} merge --no-edit origin/main`)), QUIET, HERE],
  'a commit: in a second worktree, and pushed from there': [ran(folder => { inSecond(folder); folder.git('-C', second(folder), 'push', '--quiet', 'origin', 'feat/second'); }, git(folder => `git -C ${second(folder)} commit -am x`), git(folder => `cd ${second(folder)} && git push origin feat/second`)), QUIET, QUIET],
  'a commit: another repository\'s, in a folder of the same name as one here': [ran(folder => { const other = path.join(folder.dir, 'other'); fs.cpSync(folder.work, other, { recursive: true }); inSecond(folder); folder.git('-C', other, 'worktree', 'add', '--quiet', '-b', 'feat/theirs', path.join(folder.dir, 'theirs', 'second')); }, git(folder => `git -C ${path.join(folder.dir, 'theirs', 'second')} commit -am x`)), QUIET, HERE],
  'a commit: another repository\'s': [ran(folder => { fs.cpSync(folder.work, second(folder), { recursive: true }); fs.writeFileSync(path.join(second(folder), '.git', 'packed-refs'), ''); }, git(folder => `git -C ${second(folder)} commit -am x`)), QUIET, HERE],
};
for (const [what, [run, right]] of Object.entries(SIBLINGS)) test(`sibling, ${what}`, t => assert.equal(run(t), right));
for (const [place, inputs] of Object.entries(BREAK)) for (const [what, [run, right]] of Object.entries(inputs)) test(`${place}: ${what}`, t => assert.equal(run(t), right));
