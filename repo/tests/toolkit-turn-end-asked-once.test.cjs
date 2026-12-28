'use strict';

// The owner and the controller are asked once, for what is still theirs (#1808 row 368, December 2026): a merge on the
// Needs you list shows only what the owner reads, and one that cannot land yet goes to the controller; and the turn-end
// check does not ask for work this chat did or started (row 365). Through the real turn-end check, prompt hook and
// printer, with made-up replies and chats in the shape of real ones.
//
// `right` is the answer, written before the run; `main` is what main gave before this change (0d65b0e), where it differs.
// To run the file on another checkout: OWNER_STEPS_ROOT=<its folder>.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = process.env.OWNER_STEPS_ROOT || path.join(__dirname, '..', '..');
const HERE = !process.env.OWNER_STEPS_ROOT;
const { controller } = require(path.join(ROOT, 'repo/tests/support/owner-lists-fixture.cjs'));
const print = require(path.join(ROOT, 'repo/scripts/toolkit-needs-you-merge-print.cjs'));

const needs = (...items) => `**Needs you:**\n${items.map((text, index) => `${index + 1}. ${text}`).join('\n')}`;
const listed = fx => fx.step(['list']).text.trim().split('\n');
const outcomeOf = result => (/^STEP_/.test(result.outcome) ? result.outcome : 'passes');
const own = (...items) => t => { const fx = controller(t); fx.end(needs(...items)); return fx; };

// ---- row 368: the merge item ----

const SHA = '0123456789abcdef0123456789abcdef01234567', NEXT = 'fedcba9876543210fedcba9876543210fedcba98';
const run = (name, end, { required = false, event = 'pull_request', workflow = 1 } = {}) => ({ __typename: 'CheckRun', name, status: end ? 'COMPLETED' : 'IN_PROGRESS', conclusion: end, startedAt: '2026-12-28T01:00:00Z', isRequired: required, checkSuite: { workflowRun: { databaseId: 10, event, workflow: { databaseId: workflow, name: 'ci' } } } });
const programme = value => ({ object: { text: typeof value === 'string' ? value : JSON.stringify(value) } });
const LISTS = programme({ governance: 'enabled', required_checks: ['validate'] });
// What the printer says of a merge with these checks: 'off the list: <why>', or its Known gaps up to the blank for the rest.
function printed(nodes, { file = null, head = SHA, message = 'Work', total = nodes?.length, fails = false, environment = {} } = {}) {
  let out = '', err = '';
  const repository = { pullRequest: { title: 'Keep steps whole', body: 'UAT: NOT_REQUIRED (x)', headRefOid: head, baseRef: { target: { programme: file } } }, object: { message, statusCheckRollup: nodes && { contexts: { totalCount: total, nodes } } } };
  const code = print.main(['43', '--repo', 'owner/a', '--head', SHA], { cwd: path.parse(ROOT).root, environment, stdout: { write: text => { out += text; } }, stderr: { write: text => { err += text; } },
    transport: () => ({ request: () => { if (fails) throw new Error('away'); return { status: 200, json: { data: { repository } } }; } }) });
  if (code) return `off the list: ${/yet: (.*)\. Put that right/.exec(err)?.[1]}`;
  return /\*\*Known gaps:\*\* (.*)/.exec(out)[1].replace(/ ?\[fill in: each (?:other )?gap [^\]]*\]$/, '') || 'none';
}
const UNREAD = '[fill in: each failed check that is not a required one, and that every required one is green; the checks could not be read]';

test('red-first (row 368): a failed check that is not required stands under the gaps, and a merge that cannot land yet is the controller\'s', () => {
  assert.equal(printed([run('validate', 'SUCCESS', { required: true }), run('lint', 'FAILURE')]), 'Failed, but not required: "lint".');
  assert.equal(printed([run('validate', 'FAILURE', { required: true })]), 'off the list: its required check "validate" is not green');
  assert.equal(printed([run('validate', 'SUCCESS')], { head: NEXT }), `off the list: the head on GitHub is ${NEXT} now`);
});

const SHORT = (gaps = 'The list on the phone still wraps, tracked on #8.', testing = 'Open the list on the phone.', pr = 43) => `**PR ${pr}: Steps stay whole:** Type \`merge owner/a#${pr}\` on its own line, or send anything and I'll put the card up.\n   - **What it does:** Before, a long step was cut. After, it is not. The plugin updates itself.\n   - **Known gaps:** ${gaps}\n   - **Your testing:** ${testing}`;
const LONG = SHORT().replace('   - **Known', `   - **What lands:** this pull request alone (RISKY). The plugin updates itself on the next start of the app, and every open chat goes on as it was.\n   - **Checks:** All 58 passed on ${SHA}.\n   - **Known`).replace('   - **Your', '   - **Undo:** Revert the merge commit of PR 43.\n   - **Your');
const labelled = text => text.replace('**PR', '**N1: PR');

test('red-first (row 368): the short item takes the place of an older long one, with no turn sent back and none shown twice', t => {
  for (const now of [labelled(SHORT()), SHORT()]) {
    const fx = own(LONG)(t);
    assert.equal(outcomeOf(fx.end(needs(now))), 'passes');
    assert.deepEqual(listed(fx), [`N1: ${SHORT().replace(/\*\*/g, '').replace(/\s+/g, ' ')}`]);
  }
  const kept = own(LONG)(t);
  assert.equal(outcomeOf(kept.end(needs(labelled(LONG)))), 'passes', 'the long one stays right too');
});

// Each place in this change that lets something through, leaves it out, or takes two things as the same, with new inputs
// that meet its condition as written and must still be stopped, asked or shown: plain, a second ask behind it, a second one
// open, its read failed. The right answer came first: [what, run, right, main where it differs].
const HELD = { issue: 7, kind: 'decision', merge: true, pr: 43, at_head: null, needs: null };
const OURS = 'toolkit-test-fixture/owed';
const laid = (...given) => SHORT(...given).replace('owner/a', OURS);
const heldMerge = (t, item, held = HELD) => { const fx = controller(t); fx.net([], [held]); fx.end(); return [fx, fx.end(needs(item))]; };
const said = ([, stop], words) => (stop.output?.reason ?? '').includes(words);
const swap = (before, after, words) => t => { const fx = own(before)(t); const stop = fx.end(needs(after)); return words ? (stop.output?.reason ?? '').includes(words) : outcomeOf(stop); };
const BREAKS = {
  'toolkit-needs-you-merge.cjs notReady: a merge that cannot land gets no item': [
    ['plain: an optional check failed', () => printed([run('validate', 'SUCCESS'), run('scan', 'TIMED_OUT')], { file: LISTS }), 'Failed, but not required: "scan" (timed out).', 'none'],
    ['a second one behind a green required one, still running', () => printed([run('validate', 'SUCCESS'), run('scan', null), run('docs', 'FAILURE')], { file: LISTS }), 'Failed, but not required: "docs". Not finished, and not required: "scan".', 'none'],
    ['a required one GitHub counts as passed when skipped', () => printed([run('deploy', 'SKIPPED', { required: true }), run('lint', 'SUCCESS')]), 'none'],
    ['its read failed: the item stands, and says so', () => printed(null, { fails: true }), UNREAD, 'none'],
  ],
  'toolkit-needs-you-merge.cjs checksOf: a check is left out of the owner\'s gaps when it is required': [
    ['plain: only the programme file requires it', () => printed([run('validate', 'FAILURE')], { file: LISTS }), 'off the list: its required check "validate" is not green', 'none'],
    ['a second run of its name, for another event, failed', () => printed([run('validate', 'SUCCESS', { required: true }), run('validate', 'FAILURE', { event: 'push', workflow: 2 })]), 'off the list: its required check "validate" is not green', 'none'],
    ['a second one never ran', () => printed([run('lint', 'SUCCESS')], { file: LISTS }), 'off the list: its required check "validate" has not run', 'none'],
    ['it was skipped, and the programme file asks for a pass', () => printed([run('validate', 'SKIPPED')], { file: LISTS }), 'off the list: its required check "validate" (skipped) is not green', 'none'],
    ['not all of them were read', () => printed([run('validate', 'SUCCESS')], { file: LISTS, total: 2 }), UNREAD, 'none'],
  ],
  'toolkit-needs-you-merge.cjs requiredIn: a repository with no programme file requires what GitHub does': [
    ['plain: governance is off there', () => printed([run('validate', 'FAILURE')], { file: programme({ governance: 'disabled', required_checks: ['validate'] }) }), 'Failed, but not required: "validate".', 'none'],
    ['GitHub requires another one beside it', () => printed([run('validate', 'SUCCESS'), run('sign', 'FAILURE', { required: true })], { file: LISTS }), 'off the list: its required check "sign" is not green', 'none'],
    ['the file is no JSON', () => printed([run('validate', 'FAILURE')], { file: programme('{') }), UNREAD, 'none'],
    ['the file came without its text', () => printed([run('validate', 'FAILURE')], { file: { object: { text: null } } }), UNREAD, 'none'],
  ],
  'toolkit-needs-you-merge.cjs isMerge: two sections and the approval are a merge\'s item': [
    ['plain: a test held for the owner is none', t => { const fx = own('**Test PR 9:** open the page. Known gaps: the lamp is dark. Your testing: order a second lamp.')(t); fx.net([], [{ ...HELD, kind: 'uat', merge: false, pr: 9 }]); return fx.end().output.reason.includes('order a second lamp'); }, true],
    ['its approval left out as well: named', t => { const [fx] = heldMerge(t, laid()); return said([fx, fx.end(needs('**Merge OK #7:** say yes. Known gaps: none.'))], 'shows less of a merge'); }, true, false],
    ['a second merge open that programme state does not hold', t => { const [fx] = heldMerge(t, `${laid()}\n2. ${laid('None.', 'None.', 44)}`); return listed(fx).filter(line => !line.endsWith('(programme state holds it)')).map(line => line.slice(0, 9)).join(); }, 'N2: PR 44'],
    ['an ask in its testing: named once before it can close', t => said(heldMerge(t, laid('None.', 'Order a second phone now.')), 'Order a second phone now.'), true],
  ],
  'toolkit-needs-you-merge.cjs isShorter, owedIn: the sections that went are not missed': [
    ['plain: its gaps go with them', swap(LONG, labelled(SHORT().replace(/\n {3}- \*\*Known.*/, '')), 'N1 took its new words in place of'), true],
    ['a gap goes, behind more words elsewhere', swap(SHORT(), labelled(SHORT('None.').replace('it is not.', 'it is not, however long it is, on every page and in every list of this app.'))), 'STEP_UNCLEAR', 'passes'],
    ['the testing goes, behind more words elsewhere', swap(LONG, labelled(SHORT(undefined, 'None.').replace('it is not.', `it is not. ${'It stays whole on every page. '.repeat(12).trim()}`))), 'STEP_UNCLEAR', 'STEP_UNCLEAR'],
    ['a second gap goes, from a long one', swap(LONG.replace('tracked on #8.', 'tracked on #8. The tablet shows no list yet, tracked on #9.'), labelled(SHORT())), 'STEP_UNCLEAR', 'STEP_UNCLEAR'],
    ['a merge programme state holds loses its testing', t => { const [fx] = heldMerge(t, laid()); return said([fx, fx.end(needs(laid().split('\n').slice(0, 3).join('\n')))], 'shows less of a merge'); }, true, false],
  ],
  'toolkit-needs-you-merge.cjs written: a check that still ran is no word of the step': [
    ['plain: one that failed since is a gap that went', swap(SHORT('Failed, but not required: "lint". None.'), labelled(SHORT('None.'))), 'STEP_UNCLEAR', 'STEP_UNCLEAR'],
    ['a gap behind it goes with it', swap(SHORT('Not finished, and not required: "scan". The phone wraps lines.'), labelled(SHORT('None.'))), 'STEP_UNCLEAR', 'STEP_UNCLEAR'],
    ['the controller\'s own words in its shape', swap(SHORT('Not finished, and not required: the page on the phone.'), labelled(SHORT('None.'))), 'STEP_UNCLEAR', 'STEP_UNCLEAR'],
    ['right: it ended and is gone', swap(SHORT('Not finished, and not required: "scan". None.'), labelled(SHORT('None.'))), 'passes', 'STEP_UNCLEAR'],
  ],
  'toolkit-owner-steps.cjs keptAs: an item with no label is the kept merge of its pull request': [
    ['plain: the same title in another repository', t => { const fx = own(SHORT())(t); fx.end(needs(SHORT().replace('owner/a', 'owner/b'))); return listed(fx).length; }, 2],
    ['an ask in its title that went: both are kept', t => { const fx = own(SHORT().replace('stay whole', 'stay whole, pay the invoice first'))(t); fx.end(needs(SHORT())); return listed(fx).length; }, 2],
    ['a second one open: each keeps its own', t => { const fx = own(LONG, SHORT('None.', 'None.', 44))(t); fx.end(needs(SHORT('None.', 'None.', 44), SHORT())); return listed(fx).map(line => line.slice(0, 9)).join(); }, 'N1: PR 43,N2: PR 44', 'N1: PR 43,N2: PR 44,N3: PR 43'],
    ['with less of its gaps: named', swap(SHORT(), SHORT('None.')), 'STEP_UNCLEAR', 'STEP_DROPPED'],
    ['its file cannot be read: that is said', t => { const fx = own(LONG)(t); fs.writeFileSync(path.join(path.dirname(fx.folder), path.basename(fx.folder).replace(/questions$/, 'steps'), 'N1.json'), '{'); fx.end(needs(SHORT())); return fx.step(['list']).text.includes('N1'); }, true],
  ],
};
// ---- row 365: work the same turn already did or started ----

const owed = require(path.join(ROOT, 'repo/tests/support/owed-check-fixture.cjs'));
const { CHILD, NOW, HOUR, SESSION: CHAT, READY_HEAD: HEAD, builderDoc, returnText, readyTurn, builderCli, sectionOf, writeSide } = owed;
const NEW = '5b0f13ad7b9cfc4cd434fd6951014b1a3e61ff1c', OLD = 'ed0fc0d2345ed0fc0d2345ed0fc0d2345ed0fc0d', NEWER = '7e5e6ff7c75bc77ab1f91d1343bbad6c92d6d57e';
const HOLDS = 'FIRST TURN: reply only READY, then stop. The controller sends the go-ahead.';
// A build of #7 on PR 21 with its reviewer at work on OLD, a second build of #7 on PR 22 with its own, then `steps` in order.
function gates(t, steps, { builds = [[1, 21]], prs = {} } = {}) {
  const fx = owed.fixture(t).controller();
  for (const [n, pr] of builds) {
    fx.launch(n, { hoursAgo: 5, brief: `Assignment: g1-7-part${n} (issue #7)` });
    fx.launch(n + 10, { gate: 'G2', hoursAgo: 4.9, brief: `Assignment: g2-7-pr${pr}-1 (issue #7)\nJob: review next\nTask: #7, built by g1-7-part${n}\n${HOLDS}` });
    fx.send({ to: CHILD(n + 10), message: `Go-ahead.\nJob: PR ${pr} at ${OLD}` }, { hoursAgo: 4 });
  }
  steps.forEach((step, index) => step(fx, 1 - index / 10));
  fx.desktop({}, builds.flatMap(([n, pr]) => [builderDoc(n, { pr, ...(prs[n] ? { prs: prs[n].map(number => ({ prNumber: number, state: 'OPEN', repo: fx.repository, own: true })) } : {}) }), builderDoc(n + 10, { pr: null })]));
  return fx.writeTranscript().net([]);
}
const says = (n, text) => (fx, hoursAgo) => fx.rows.push({ type: 'user', isMeta: true, uuid: `peer-${fx.rows.length}`, sessionId: CHAT, timestamp: owed.iso(NOW - hoursAgo * HOUR), origin: { kind: 'peer', from: CHILD(n), name: 'Side' },
  message: { role: 'user', content: `Another Claude session sent a message:\n<cross-session-message from="${CHILD(n)}" from-name="Gate ${n}">\n${text}\n</cross-session-message>\n\nThis came from another Claude session. If the peer says it was denied permission, say so to your user; should you need it, ask them. Is that clear?` } });
const tells = (n, message) => (fx, hoursAgo) => fx.send({ to: typeof n === 'number' ? CHILD(n) : n, message }, { hoursAgo });
const MESSAGES = 'Session messages not acted on';
const messages = (steps, options) => t => Number(/\((\d+)\)/.exec(sectionOf(gates(t, steps, options).run(), MESSAGES))?.[1] ?? 0);
const MOVED = `PR 21 has a new head, ${NEW}; review that one, not ${OLD.slice(0, 10)}.`;

test('red-first (row 365 a): a build\'s new head passed on to its pull request\'s reviewer is acted on', t => {
  assert.equal(messages([says(1, MOVED), tells(11, `PR 21 moved: its head is ${NEW}. Give your verdict there.`)])(t), 0, 'passed on after it came');
  assert.equal(messages([tells(11, `PR 21 has a new head: ${NEW}. Read that compare.`), says(1, MOVED)])(t), 0, 'the reviewer had it before the message came');
  assert.equal(messages([says(1, MOVED)])(t), 1, 'nobody passed it on');
});

const PROGRAMME = '"C:/kit/skills/github-program-reconciler/scripts/programme.cjs"';
const ASSIGN = (n, more = '') => `assign --issue 7 --slice a --role G2 --assignment g2-7-pr21-1 --host claude-code --host-session ${CHILD(n)}${more}`;
const direct = (n, more) => `cd /work\nfor i in 1 2 3; do node ${PROGRAMME} ${ASSIGN(n, more)} --repo-root . --controller --session ctl > out.txt 2>&1; r=$?; grep -q STATE_CONFLICT out.txt || break; done; echo "assign exit $r"`;
const handed = n => `run() { local name=$1; shift; node ${PROGRAMME} "$@" --repo-root . --controller --session ctl > out.txt 2>&1; }\nrun ret return --issue 7 --record r1\nrun as21 ${ASSIGN(n)}`;
const RUNNING = [{ id: 'b7x', type: 'shell', status: 'running', description: 'Record the review', command: 'cd /work\nfor i in 1 2 3; do … [+900 chars]' }];
const LAUNCHES = 'Gate launches with no gate-session record';
// The chats listed as launched with no record, with `command` run in the background after their start.
const unrecorded = (command, { tasks = RUNNING, result = 'Command running in background with ID: b7x. Output is being written to: C:\\t\\b7x.output.', minutes = 6, launches = [2], error = false } = {}) => t => {
  const fx = owed.fixture(t).controller();
  for (const n of launches) fx.launch(n, { gate: 'G2', hoursAgo: 2, brief: `Assignment: g2-7-pr21-${n} (issue #7)` });
  if (command) fx.call({ name: 'Bash', input: { command, run_in_background: true }, hoursAgo: minutes / 60, result, error });
  fx.writeTranscript().net([]);
  return [...sectionOf(fx.run({ background_tasks: tasks }), LAUNCHES).matchAll(/session_id local_[\w-]*?(\d+)(?=[\s:]|$)/g)].map(match => Number(match[1])).join();
};

test('red-first (row 365 b): a launch whose assign still runs in the background is not listed, and is once it ended or failed', t => {
  for (const command of [direct(2), handed(2)]) {
    assert.equal(unrecorded(command)(t), '', 'at work');
    assert.equal(unrecorded(command, { tasks: [] })(t), '2', 'ended with no record');
  }
  assert.equal(unrecorded(null)(t), '2', 'nobody records it');
});

const READY = 'Ready for the next gate';
// A build and three reviews briefed for #7: 1 builds, 2 waits for its go-ahead, 3 has it. `records` say what each is on now.
const paired = (records, { job = `Job: PR 21 at ${HEAD}`, brief = {}, third = true, spoil = null } = {}) => t => {
  const fx = owed.fixture(t).controller();
  fx.launch(1, { hoursAgo: 5, brief: `Assignment: g1-7-tidy (issue #7)\n${brief[1] || ''}` });
  fx.launch(2, { gate: 'G2', hoursAgo: 4.9, brief: `Assignment: g2-7-tidy (issue #7)\nTask: #7 ${brief[2] || ''}\n${HOLDS}` });
  if (third) {
    fx.launch(3, { gate: 'G2', hoursAgo: 4.8, brief: `Assignment: g2-7-pr15-1 (issue #7)\nTask: #7, PR 15: the recheck ${brief[3] || ''}\n${HOLDS}` });
    fx.send({ to: CHILD(3), message: `Go-ahead, with a changed task.\n${job}` }, { hoursAgo: 1 });
  }
  for (const [n, assignment, issue, closed = false] of records) fx.record(n, assignment, { issue, closed });
  fx.desktop({}, [builderDoc(1, { pr: 21 }), builderDoc(2, { pr: null }), ...(third ? [builderDoc(3, { pr: null, lastTurnEdgeAt: NOW - 0.2 * HOUR, latestUserFrameAt: NOW - 0.1 * HOUR })] : [])]);
  writeSide(fx, readyTurn({ n: 1, text: returnText() }), { cli: builderCli(1), folder: 'b1' });
  if (spoil) spoil(fx);
  fx.writeTranscript().net([]);
  const line = sectionOf(fx.run(), READY);
  return !line ? 'none' : `${/PR #21 \((#\d+)/.exec(line)?.[1]}: ${/Gate \d/.exec(line)?.[0] ?? (line.includes('has not started') ? 'not started' : 'no match')}`;
};
const GIVEN = [[1, 'g1-9-words', 9], [3, 'g2-9-words', 9]];

test('red-first (row 365 c): the recorded assignment says what a chat works on, its first message only where there is none', t => {
  assert.equal(paired(GIVEN)(t), 'none', 'its own review is at work');
  assert.equal(paired([GIVEN[0]], { third: false })(t), '#9: not started', 'the review parked for the other task is not its own');
  assert.equal(paired([], { third: false })(t), '#7: Gate 2', 'no record: the first messages pair them');
});

// What the check itself lists of a chat whose record lacks a part the hook always reads (`more` stands in for it): review 2
// was launched, #9's own assignment g1-9-late never was, and `records` were written for it.
const os = require('node:os');
const attention = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-attention-cache.cjs'));
const owedKeys = (more, { tasks = RUNNING, records = [] } = {}) => t => {
  const attentionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-asked-once-'));
  t.after(() => fs.rmSync(attentionDir, { recursive: true, force: true }));
  for (const record of [{ issue: 9, assignment: 'g1-9-late', host: null }, ...records]) assert.equal(attention.writeGateSession('acme/app', record, { attentionDir, now: () => new Date(NOW - 2 * HOUR).toISOString() }), true);
  const transcript = { launches: [{ session: CHILD(2), gate: 'G2', title: 'Review', held: false, assignment: 'g2-7-x' }], archived: [], ...more };
  return require(path.join(ROOT, 'repo/scripts/toolkit-owed-check-hook.cjs')).owedList({ repository: 'acme/app', transcript, tasks, cache: { net: [] }, cacheModule: attention, env: {}, deps: { attentionDir, nowMs: NOW } }).items.map(item => item.key).sort().join();
};
const BOTH = `record:${CHILD(2)},unlaunched:9:g1-9-late`;

test('red-first (row 365 d): with no list of what the turn started, the check still names each launch and assignment owed', t => {
  assert.equal(owedKeys({})(t), BOTH);
  assert.equal(owedKeys({ assigns: [{ task: 'b7x', at: NOW - HOUR / 10, sessions: [CHILD(2)] }] })(t), 'unlaunched:9:g1-9-late', 'with the list, the one at work is left out alone');
});

Object.assign(BREAKS, {
  'toolkit-owed-builds.cjs passedOn: a message to the other gate chat of its pull request acts on this one': [
    ['plain: the reviewer was told of the old head only', messages([says(1, MOVED), tells(11, `Carry on with PR 21 at ${OLD}.`)]), 1],
    ['a second message with a newer head came after', messages([says(1, MOVED), tells(11, `PR 21 is at ${NEW} now.`), says(1, `PR 21 has a new head, ${NEWER}.`)]), 1, 2],
    ['a second head of its other pull request behind it', messages([says(1, `${MOVED}\nPR 22 has a new head, ${NEWER}.`), tells(11, `PR 21 is at ${NEW} now.`)], { prs: { 1: [21, 22] } }), 1],
    ['the send to the reviewer failed', messages([says(1, MOVED), (fx, hoursAgo) => fx.send({ to: CHILD(11), message: `PR 21 is at ${NEW} now.` }, { hoursAgo, result: '{"success":false,"message":"No such chat"}' })]), 1],
    ['it names no commit, and the reviewer was written to before it only', messages([tells(11, 'Read the notes too.'), says(1, 'PR 21: the fixture is gone, so row 3 is left out.')]), 1],
  ],
  'toolkit-owed-builds.cjs ASKS: only an answer settles a message that asks': [
    ['plain: a question behind the new head', messages([says(1, `${MOVED} Do I drop the Windows test?`), tells(11, `PR 21 is at ${NEW} now.`)]), 1],
    ['blocked, in its return block', messages([says(1, `PR 21 has a new head, ${NEW}.\n\nblockers: no key for the store`), tells(11, `PR 21 is at ${NEW} now.`)]), 1],
    ['an ask with no question mark', messages([says(1, `${MOVED} Tell me which of the two tables to keep.`), tells(11, `PR 21 is at ${NEW} now.`)]), 1],
    ['right: the question is only in the note the app adds', messages([says(1, `${MOVED}\n\nblockers: none; CI still runs`), tells(11, `PR 21 is at ${NEW} now.`)]), 0, 1],
  ],
  'toolkit-owed-builds.cjs passedOn: a new head the reviewer had already': [
    ['plain: an old head it speaks of again is news', messages([tells(11, `PR 21 is at ${NEW} now.`), says(1, `The head ${NEW} fails on Windows, and row 3 is still open.`)]), 1],
    ['another commit was given before', messages([tells(11, `PR 21 is at ${NEWER} now.`), says(1, MOVED)]), 1],
    ['the other pull request\'s reviewer had it, not this one\'s', messages([tells(12, `See ${NEW} on PR 21.`), says(1, MOVED)], { builds: [[1, 21], [2, 22]] }), 1],
    ['an ask behind it', messages([tells(11, `PR 21 is at ${NEW} now.`), says(1, `${MOVED} Shall I go on with row 4?`)]), 1],
  ],
  'toolkit-owed-parked-gates.cjs passedOn: which chat is the other gate of the pull request': [
    ['plain: the reviewer of the task\'s other build', messages([says(1, MOVED), tells(12, `PR 21 is at ${NEW} now.`)], { builds: [[1, 21], [2, 22]] }), 1],
    ['the task\'s other builder', messages([says(1, MOVED), tells(2, `PR 21 is at ${NEW} now.`)], { builds: [[1, 21], [2, 22]] }), 1],
    ['a title two chats share', messages([(fx, hoursAgo) => fx.launch(11, { hoursAgo, brief: 'Assignment: g1-8-x (issue #8)' }), says(1, MOVED), tells('Gate 11', `PR 21 is at ${NEW} now.`)]), 1],
    ['the app shows no pull request of the build yet', messages([says(1, `I pushed ${NEW}.`), tells(11, `Head ${NEW}.`)], { prs: { 1: [] } }), 1],
    ['right: a review\'s finding sent to its builder', messages([says(11, `PR 21: FAIL at ${OLD}, one Medium.`), tells(1, `Fix round for PR 21: M1 at ${OLD}.`)]), 0, 1],
  ],
  'toolkit-controller-runs.cjs assignsIn: a background command that writes a chat\'s assignment': [
    ['plain: it only tries it out', unrecorded(direct(2, ' --dry-run')), '2'],
    ['it prints the command', unrecorded(`node ${PROGRAMME} status --controller; echo "run: node ${PROGRAMME} ${ASSIGN(2)} --controller"`), '2'],
    ['a second launch beside the one it names', unrecorded(direct(2), { launches: [2, 3] }), '3', '2,3'],
    ['a function of its own that runs something else', unrecorded(`log() { echo "$@"; }\nnode ${PROGRAMME} status --controller\nlog ${ASSIGN(2)}`), '2'],
    ['a chat it names in a reason only', unrecorded(direct(3, ` --reason "after ${CHILD(2)}"`)), '2'],
    ['right: its wrapper stands in a file the command reads in', unrecorded(`O=/work/tmp; . $O/rec.sh; run as21 ${ASSIGN(2)}`), '', '2'],
  ],
  'toolkit-controller-runs.cjs beingAssigned: it is still at work': [
    ['plain: the host lists no tasks', unrecorded(direct(2), { tasks: null }), '2'],
    ['another command of this chat runs', unrecorded(direct(2), { tasks: [{ ...RUNNING[0], id: 'b8y' }] }), '2'],
    ['it is listed as failed', unrecorded(direct(2), { tasks: [{ ...RUNNING[0], status: 'failed' }] }), '2'],
    ['it hangs: over an hour', unrecorded(direct(2), { minutes: 61 }), '2'],
    ['it never started: the call was refused', unrecorded(direct(2), { error: true, result: 'Command was denied, ID: b7x' }), '2'],
  ],
  'toolkit-owed-builds.cjs recordedWork: the record goes before the first message': [
    ['plain: the review recorded for the other task is not the one parked', paired([GIVEN[0], [2, 'g2-9-words2', 9]], { third: false }), '#9: Gate 2', '#7: Gate 2'],
    ['a review recorded for another pull request leaves this one waiting', paired([GIVEN[0], [3, 'g2-9-pr22-1', 9]]), '#9: not started', '#7: Gate 2'],
    ['an open record goes before a closed one written later', paired([[1, 'g1-9-words', 9], [1, 'g1-8-old', 8, true]], { third: false }), '#9: not started', '#7: Gate 2'],
    ['the records cannot be read: the first messages stand, and that is said', paired(GIVEN, { third: false, spoil: fx => { const cache = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-attention-cache.cjs')); const folder = cache.cacheFile(fx.repository, { home: fx.home }).replace(/\.json$/, '.gates'); fs.rmSync(folder, { recursive: true }); fs.writeFileSync(folder, 'no folder'); } }), '#7: Gate 2'],
  ],
  'toolkit-owed-builds.cjs idsOf: a chat keeps the ids it had on its task': [
    ['plain: a fix round\'s new id still finds the review its brief gave to the first', paired([[1, 'g1-7-tidy', 7, true], [1, 'g1-7-tidy2', 7]], { third: false, brief: { 2: 'built by g1-7-tidy' } }), '#7: Gate 2'],
    ['the id it had on another task is not its own any more', paired([GIVEN[0]], { third: false, brief: { 2: 'built by g1-7-tidy' } }), '#9: not started', '#7: Gate 2'],
    ['a second build has that id now', t => { const fx = gates(t, [fx => fx.record(1, 'g1-7-part2', { issue: 7, closed: true }).record(1, 'g1-7-part1b', { issue: 7 }).record(2, 'g1-7-part2', { issue: 7 }), says(1, MOVED), tells(12, `PR 21 is at ${NEW} now.`)], { builds: [[1, 21], [2, 22]] }); return Number(/\((\d+)\)/.exec(sectionOf(fx.run(), MESSAGES))?.[1] ?? 0); }, 1],
    ['a review parked for the new id is found too', paired([[1, 'g1-7-tidy', 7, true], [1, 'g1-7-more', 7]], { third: false, brief: { 2: 'built by g1-7-more' } }), '#7: Gate 2', '#7: not started'],
  ],
  'toolkit-controller-runs.cjs beingAssigned and toolkit-owed-builds.cjs recordedWork: a part of the chat was not read': [
    ['plain: the list of what it started is null', owedKeys({ assigns: null }), BOTH],
    ['the host lists no tasks either', owedKeys({}, { tasks: undefined }), BOTH],
    ['a second launch beside it', owedKeys({ launches: [2, 3].map(n => ({ session: CHILD(n), gate: 'G2', title: 'Review', held: false, assignment: 'g2-7-x' })) }), `record:${CHILD(2)},record:${CHILD(3)},unlaunched:9:g1-9-late`],
    ['its messages were not read, and its record names another assignment, now archived', owedKeys({ archived: [CHILD(2)] }, { records: [{ issue: 9, assignment: 'g2-9-other', host: 'claude-code', session: CHILD(2) }] }), 'closed:g2-9-other,unlaunched:9:g1-9-late'],
  ],
});
for (const [place, inputs] of Object.entries(BREAKS)) {
  test(`break list, ${place}`, async t => {
    for (const [name, judge, right, main = right] of inputs) await t.test(name, inner => assert.deepEqual(judge(inner), HERE ? right : main));
  });
}
