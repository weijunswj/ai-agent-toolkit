'use strict';

// What the owner needs from a turn reaches them whole, in the same words each time, or is named as missing (#1808 rows
// 324, 326, 327, 330 and 333, December 2026). Through the real turn-end check of a controller's chat, with replies made
// up in the shape of real ones.
//
// `right` is the answer, written before the run. To run the file on another checkout: OWNER_STEPS_ROOT=<its folder>. On
// main before this change (5db5080) every test marked red-first fails.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = process.env.OWNER_STEPS_ROOT || path.join(__dirname, '..', '..');
const { needsYouLists } = require(path.join(ROOT, 'repo/scripts/toolkit-needs-you-list.cjs'));
const { NOW } = require(path.join(ROOT, 'repo/tests/support/owed-check-fixture.cjs'));
const { controller, shown } = require(path.join(ROOT, 'repo/tests/support/owner-lists-fixture.cjs'));

const AGAIN = { stop_hook_active: true };
const needs = (...items) => `**Needs you:**\n${items.map((text, index) => `${index + 1}. ${text}`).join('\n')}`;
const SIGN = '**Sign in to the store:** open store.example.com.';
const listed = fx => fx.step(['list']).text.trim().split('\n');
// The words behind the last step that the stop names.
const asideOf = words => needsYouLists(`${needs(SIGN)}\n\n${words}`).flatMap(list => list.aside);

// ---- row 330: words behind the last step ----

test('red-first (row 330): what the owner needs is named by the stop, though it has the form of a report', t => {
  const fx = controller(t);
  for (const [words, named = words] of [
    ['I need a photo of the meter.'],
    ['Answer "No" if Windows wants to reset the app.'],
    ['The build is running. The code is 471.'],
    ['Wait for PR 9 before signing in.'],
    ['**On hold:**\n- The signature on the contract.', '**On hold:** - The signature on the contract.'],
  ]) {
    const stop = fx.end(`${needs(SIGN)}\n\n${words}`);
    assert.equal(stop.outcome, 'STEP_UNCLEAR', words);
    assert.ok(stop.output.reason.includes(`no step holds them: "${named}"`), `${words}: ${stop.output.reason}`);
    assert.deepEqual(listed(fx), ['N1: Sign in to the store: open store.example.com.'], 'and it is no part of the step');
  }
});

test('row 330: a report, how to answer and how to undo a landing send no turn back', t => {
  const fx = controller(t);
  fx.end(needs(SIGN));
  for (const words of ['The build is running.', 'Reply like "1A".', '**Landed:** PR 9, the lane rule. It gets the order right, and nothing in the app calls it yet. To undo it, revert that merge.']) {
    assert.notEqual(fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\n${words}`).outcome, 'STEP_UNCLEAR', words);
  }
});

test('red-first (row 330): a heading between two steps stays with the steps it stands over', t => {
  const fx = controller(t);
  const list = `${needs('**Sign in:** open it.')}\n\n**On the spare phone:**\n\n2. **Turn it off:** hold the button.\n3. **Take the card out:** use the pin.\n\n**On the laptop:**\n4. **Close it:** shut the lid.`;
  assert.notEqual(fx.end(list).outcome, 'STEP_UNCLEAR');
  const kept = ['N1: Sign in: open it.', 'N2: Turn it off: hold the button. (On the spare phone)', 'N3: Take the card out: use the pin. (On the spare phone)', 'N4: Close it: shut the lid. (On the laptop)'];
  assert.deepEqual(listed(fx), kept);
  assert.notEqual(fx.end(list, AGAIN).outcome, 'STEP_DROPPED');
  assert.deepEqual(listed(fx), kept, 'the same list again keeps the same steps');
});

test('red-first (row 330): a step kept before its place was read is the same step with its place', t => {
  const fx = controller(t);
  fx.end(needs('**Turn it off:** hold the button.'));
  assert.notEqual(fx.end('**Needs you:**\n\n**On the spare phone:**\n1. **Turn it off:** hold the button.').outcome, 'STEP_DROPPED');
  assert.deepEqual(listed(fx), ['N1: Turn it off: hold the button. (On the spare phone)']);
});

// Every form a needed line took: named. `quiet` ones are reports: silent.
const NAMED = {
  'what the controller needs': ['I need a photo of the meter.', 'I still need the signed form.', 'We need the serial number of the router.', "I'm waiting for the photo of the door.", 'The build is missing a certificate.', 'I can only finish it with the old phone.'],
  'a value behind a report': ['The build is running. The code is 471.', 'PR 9 merged. The code is 471.', 'The tests passed and the room is now B12.', 'The review of #7 is done. It is at counter 3.'],
  'an answer to somebody else': ['Answer "No" if Windows wants to reset the app.', 'Say "yes" when the bank calls.', 'Reply "stop" to the text message.'],
  'a wait': ['Wait for PR 9 before signing in.', 'Wait until the light is green.', 'Wait for the build.'],
  'an undo that is not of a merge': ['Undo the setting on the phone first.', 'To undo it, hold the button for ten seconds.'],
  'under a heading of a report': ['**Status:**\n- The code is 471.', '**Running now:**\n- The build. It needs the work account.', '**In progress:**\n1. Signature on the contract, page 3.', '**What changed:**\n1. Two SIM cards, not one.'],
  "under a heading of the controller's own": ['**My notes:**\n1. The code is 471.', '**What I found:**\n1. The account is locked: the bank unlocks it by phone.'],
};
const QUIET = [
  'The build is running.', 'Reply like "1A".', 'Reply "1 ok, 2A".', 'To undo it, revert that merge.', 'Undo by reverting merge commit 5db5080.', '#198 and #334: Wait for PR 504.', 'PR 8: passed.',
  'I need the review of #8 to finish first.', 'I archived the review chat of PR 9. PR 8 needed another update from main, so its tests run again.', 'The tests of #7 are green, and nothing on it is left.',
  '**Running now:**\n- The build of PR 9.\n- Review of #8, second round.', '**Landed:** PR 9, the size helper. Nothing in the app calls it yet, so staff see no change. To undo it, revert that merge.',
];
test('red-first (row 330): every form is named, and a report stays silent', () => {
  for (const [form, lines] of Object.entries(NAMED)) for (const line of lines) assert.notDeepEqual(asideOf(line), [], `${form}: ${line}`);
  for (const line of QUIET) assert.deepEqual(asideOf(line), [], line);
});

// ---- row 324: a merge with its whole summary ----

const SHA = '0123456789abcdef0123456789abcdef01234567';
const MERGE_ITEM = [
  '**Merge train 12 (PR #41, PR #42), Toolkit 3.351.0:** Type `merge 43` as your whole message, or send anything and I\'ll put the card up.',
  '   - **What it does:** Before, a step longer than a screen was cut when it was kept, and a question came back without its reasons. After, both stay in the words you first saw, on every turn, until you answer or do them.',
  '   - **What lands:** PR #41 (steps kept whole, risky tier, reviewed twice) and PR #42 (questions kept whole, risky tier, reviewed once). On your computers the plugin updates itself on the next start; nothing else changes, and nothing needs a restart of a chat that is open.',
  `   - **Checks:** all 38 passed on ${SHA}, the tests on Windows, Linux and Mac among them, and the review of that commit says pass with no open finding.`,
  '   - **Known gaps:** a step over 3,000 characters is named, not kept (tracked on #30, row 12). A question asked in a language without question marks is still not read (tracked on #30, row 15).',
  '   - **Undo:** revert the merge commit of the train; both parts go together, and what was kept meanwhile is still read by the older version, without its reasons.',
  '   - **Your testing:** after the merge, ask any controller chat for a choice with reasons, answer something else twice, and see that the question comes back in the same words. I will put that on your list when it can be done.',
].join('\n');
test('red-first (row 324): a merge step with a real-sized summary is kept whole, and shown whole', t => {
  const fx = controller(t);
  assert.ok(MERGE_ITEM.length > 1300, `${MERGE_ITEM.length} characters`);
  assert.equal(fx.end(needs(MERGE_ITEM)).output?.decision, undefined);
  const whole = MERGE_ITEM.replace(/\*\*/g, '').replace(/\s+/g, ' ');
  assert.deepEqual(listed(fx), [`N1: ${whole}`]);
  assert.deepEqual(shown(fx.end()), [`Waiting on you: N1: ${whole}`]);
});

test('red-first (row 324): a long step hides no short one, and what is not shown is counted', t => {
  const fx = controller(t);
  const long = number => MERGE_ITEM.replace('12', number).replace('nothing else changes', 'nothing else changes at all '.repeat(50).trim());
  fx.end(needs('**Sign in:** open it.', long('12'), long('13'), long('14')));
  const lines = shown(fx.end());
  assert.ok(lines.includes('Waiting on you: N1: Sign in: open it.'), lines.join('\n'));
  assert.match(lines.at(-1), /^Waiting on you: \d more of your own steps; the controller lists them\.$/);
  assert.equal(lines.length - 1 + Number(/\d/.exec(lines.at(-1).slice(16))[0]), 4, 'every one is shown or counted');
});

test('row 324: a step too long to keep is named, never cut', t => {
  const stop = controller(t).end(needs(`${MERGE_ITEM} ${'More of it. '.repeat(150)}`));
  assert.match(stop.output.reason, /could not be kept in .* \(over 3000 characters\): "Merge train 12 /);
});

// ---- row 326: the one layout of a merge that waits ----

const layoutFile = () => require(path.join(ROOT, 'repo/scripts/toolkit-needs-you-merge.cjs'));
const oneOf = fx => listed(fx).filter(line => /^N\d+:/.test(line));
const HEAD = 'fedcba9876543210fedcba9876543210fedcba98';
const green = names => ({ contexts: { totalCount: names.length, nodes: names.map(name => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-12-24T01:00:00Z' })) } });
const at = version => ({ v0: { object: { text: JSON.stringify({ version }) } } });
// GitHub's answers for a merge train with two members, then for a pull request alone; `change` puts other facts in.
const TRAIN_BODY = `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #41 | \`${SHA}\` | RISKY | [r](https://example.com/1) |\n| #42 | \`${SHA}\` | NORMAL | [r](https://example.com/2) |\n\nTier: RISKY\nUAT: NOT_REQUIRED (internal)\n`;
const github = (change = {}) => {
  const asked = [];
  const pull = { title: 'Merge train: #41, #42', body: TRAIN_BODY, headRefOid: HEAD, baseRefName: 'main', baseRef: { target: at('3.350.2') }, ...change.pull };
  const query = (text, variables) => {
    asked.push(variables);
    if (/m41:/.test(text)) return { repository: { m41: { title: 'Keep steps whole' }, m42: { title: 'Keep questions whole' } } };
    return { repository: { pullRequest: pull, object: { ...at('3.351.0'), statusCheckRollup: green(['a', 'b', 'c']), ...change.head } } };
  };
  return { asked, query, request: (method, endpoint, body) => (endpoint === 'graphql' ? { status: 200, json: { data: query(body.query, body.variables) } } : { status: 200, json: { head: { sha: HEAD } } }) };
};
const MERGE = { repository: 'owner/a', pr: 43, sha: HEAD };
const itemWith = (change, options = {}) => layoutFile().layout(MERGE, { facts: layoutFile().factsOf(MERGE, github(change).query), ...options });
const ALONE = { title: 'Keep steps whole', body: 'Text.\n\n**Tier:** RISKY.\n\nUAT: OWNER_TEST_NEEDED (one test)\n' };

test('red-first (row 326): the layout holds what GitHub says, and names each thing that is left to write', () => {
  const NAME = '[fill in: its plain name]';
  const LEFT = ['What it does', 'What lands', 'Known gaps'];
  const train = itemWith({}, { here: true });
  assert.equal(train.split('\n')[0], `**PR 43: ${NAME}, 3.351.0:** Type \`merge 43\` as your whole message, or send anything and I'll put the card up.`);
  assert.deepEqual([...train.matchAll(/^ {3}- \*\*([^*]+):\*\* /gm)].map(([, name]) => name), ['What it does', 'What lands', 'Checks', 'Known gaps', 'Undo', 'Your testing'], 'the owner\'s order');
  assert.match(train, /\*\*What lands:\*\* PR #41 Keep steps whole \(RISKY\) and PR #42 Keep questions whole \(NORMAL\)\. \[fill in: /);
  assert.ok(train.includes(`**Checks:** All 3 passed on ${HEAD}.\n`));
  assert.match(train, /\*\*Undo:\*\* Revert the merge commit of PR 43\.\n {3}- \*\*Your testing:\*\* None\.$/);
  for (const name of LEFT) assert.match(train, new RegExp(`\\*\\*${name}:\\*\\*.*\\[fill in: `), name);
  const alone = itemWith({ pull: ALONE });
  assert.match(alone, /^\*\*PR 43: Keep steps whole, 3\.351\.0:\*\* Type `merge owner\/a#43` as your whole message, /, 'by its full name outside its folder');
  assert.match(alone, /this pull request alone \(RISKY\)\./);
  assert.match(alone, /\*\*Your testing:\*\* \[fill in: /);
});

test('row 326: a fact that was not read, or is not so, is never written as one', () => {
  const none = layoutFile().layout(MERGE, { facts: layoutFile().factsOf(MERGE, () => { throw new Error('GitHub is away'); }) });
  for (const name of ['What it does', 'What lands', 'Checks', 'Known gaps', 'Your testing']) assert.match(none, new RegExp(`\\*\\*${name}:\\*\\* \\[fill in: `), name);
  assert.doesNotMatch(none, /passed|this pull request alone/);
  const checks = change => /\*\*Checks:\*\* (.*)/.exec(itemWith({ head: { statusCheckRollup: change } }))[1];
  const runs = (...nodes) => ({ contexts: { totalCount: nodes.length, nodes: nodes.map(([name, conclusion, startedAt = '2026-12-24T01:00:00Z']) => ({ name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion, startedAt })) } });
  assert.match(checks(null), /^\[fill in: /, 'no check at all');
  assert.match(checks({ contexts: { ...green(['a']).contexts, totalCount: 120 } }), /^\[fill in: /, 'not all of them read');
  assert.equal(checks(runs(['a', 'SUCCESS'], ['b', 'FAILURE'], ['c', null])), `1 of 3 passed, 1 still running, failed: b on ${HEAD}.`);
  assert.equal(checks(runs(['a', 'CANCELLED'], ['b', 'TIMED_OUT'])), `0 of 2 passed, failed: a, b on ${HEAD}.`);
  assert.equal(checks(runs(['a', 'SUCCESS', '2026-12-24T02:00:00Z'], ['a', 'FAILURE'])), `All 1 passed on ${HEAD}.`, 'the newest run counts');
  assert.match(itemWith({ pull: { ...ALONE, headRefOid: SHA } }), new RegExp(`\\[fill in: the head on GitHub is ${SHA} now`), 'another head');
  assert.match(itemWith({ pull: { body: 'Nothing here.' } }), /\*\*What lands:\*\* \[fill in: each member with its tier\]/, 'a train whose members cannot be read');
  assert.match(itemWith({ pull: { ...ALONE, body: 'x' } }), /alone \(\[fill in: its tier\]\)/);
  assert.match(itemWith({ head: { v0: null } }), /, \[fill in: its version, or that it changes none\]:\*\*/);
  for (const version of ['3.350.2', '3.349.9', '2.999.9']) assert.match(itemWith({ pull: ALONE, head: at(version) }), /^\*\*PR 43: Keep steps whole:\*\*/, `${version}: it changes none`);
});

test('row 326: how to approve it fits the app', () => {
  const how = app => itemWith({ pull: ALONE }, { app, here: true }).split('\n')[0].replace(/^.*?:\*\* /, '');
  assert.equal(how('claude-code'), "Type `merge 43` as your whole message, or send anything and I'll put the card up.");
  assert.equal(how('codex'), 'Type `merge 43` as your whole message.');
  assert.equal(how('unknown'), 'Type `merge 43` as your whole message.');
  assert.equal(how('projects'), `Tap Merge on the project's own card, "Merge owner/a#43 at ${HEAD}?".`);
  for (const [environment, wanted] of [[{ CODEX_THREAD_ID: 'x' }, /Type `merge owner\/a#43` as your whole message\.\n/], [{ CLAUDE_CODE_REMOTE: 'true', CLAUDECODE: '1' }, /own card/], [{ CLAUDECODE: '1' }, /put the card up/]]) {
    let out = '';
    assert.equal(layoutFile().main(['43', '--repo', 'owner/a'], { cwd: path.parse(ROOT).root, environment, transport: () => github({ pull: ALONE }), stdout: { write: text => { out += text; } } }), 0);
    assert.match(out, wanted);
  }
  const wrong = { stdout: { write: () => assert.fail('nothing is printed') }, stderr: { write: () => {} }, environment: {} };
  assert.equal(layoutFile().main(['43'], wrong), 1);
  assert.equal(layoutFile().main(['43', '--repo', 'owner/a'], { ...wrong, transport: () => { throw new Error('away'); } }), 1, 'a head that cannot be read');
});

// The layout filled in, as the controller lists it.
const filled = (pr = 43) => itemWith({}).replaceAll('43', String(pr)).replace(/\[fill in: its plain name\]/, 'Steps and questions stay whole').replace(/\[fill in: what is different[^\]]*\]/, 'Before, a long step was cut. After, it is not.')
  .replace(/\[fill in: what updates[^\]]*\]/, 'The plugin updates itself on the next start.').replace(/\[fill in: each gap[^\]]*\]/, 'None.');

test('red-first (row 326): a blank left on the list is named each time, and one filled in is not', t => {
  const fx = controller(t);
  const blank = fx.end(needs(filled().replace('None.\n   - **Undo', '[fill in: each gap and where it is tracked, or none]\n   - **Undo')));
  assert.equal(blank.outcome, 'STEP_UNCLEAR');
  assert.match(blank.output.reason, /"PR 43: Steps and questions stay whole, 3\.351\.0" still has blanks to fill in: each gap and where it is tracked, or none\. /);
  assert.equal(fx.end(needs(filled().replace('**PR', '**N1: PR').replace('None.\n   - **Undo', '[Fill in: the gaps]\n   - **Undo'))).outcome, 'STEP_UNCLEAR', 'again');
  assert.notEqual(fx.end(needs(filled().replace('**PR', '**N1: PR'))).outcome, 'STEP_UNCLEAR', 'filled in');
  assert.equal(oneOf(fx).length, 1);
});

test('row 326: two merges that wait are an item each, whole', t => {
  const fx = controller(t);
  assert.notEqual(fx.end(needs(filled(43), filled(44))).outcome, 'STEP_UNCLEAR');
  const kept = oneOf(fx);
  assert.equal(kept.length, 2);
  for (const [index, pr] of [43, 44].entries()) for (const words of [`PR ${pr}: Steps`, `merge owner/a#${pr}`, 'Known gaps: None.', 'Your testing: None.']) assert.ok(kept[index].includes(words), words);
});

test('red-first (rows 324, 326): a step that comes back thinner is named with all it said', t => {
  const fx = controller(t);
  fx.end(needs(filled(), '**Sign in:** open store.example.com, then save the key.'));
  const [merge, sign] = oneOf(fx);
  const less = filled().split('\n').filter(line => !line.includes('Known gaps')).join('\n').replace('**PR', '**N1: PR').replace('was cut', 'was shortened');
  const stop = fx.end(needs(less, '**N2: Sign in:** open store.example.com.'));
  assert.equal(stop.outcome, 'STEP_UNCLEAR');
  assert.ok(stop.output.reason.includes(`N1 took its new words in place of "${merge.slice(4)}"`), stop.output.reason);
  assert.ok(stop.output.reason.includes(`N2 took its new words in place of "${sign.slice(4)}"`), stop.output.reason);
  assert.notEqual(fx.end(needs(less, '**N2: Sign in:** open store.example.com.')).outcome, 'STEP_UNCLEAR', 'named once');
  assert.notEqual(fx.end(needs(less, '**N2: Sign in:** open shop.example.com and save the key.')).outcome, 'STEP_UNCLEAR', 'other words are the controller\'s to choose');
});

// ---- row 333: a copy of a step programme state holds ----

const HELD = { uat: { issue: 7, kind: 'uat', pr: 9, at_head: null, needs: null }, merge: { issue: 7, kind: 'decision', merge: true, pr: 9, at_head: null, needs: null } };
test('red-first (row 333): a kept copy that says more is shown whole before it can close', t => {
  for (const [kind, title] of [['uat', 'Test PR 9'], ['merge', 'Merge OK #7']]) {
    const fx = controller(t);
    fx.end(needs(`**${title}:** tap the card. Order a second SIM card.`));
    fx.net([], [HELD[kind]]);
    const stop = fx.end();
    assert.ok(stop.output.reason.includes(`In full: "N1: ${title}: tap the card. Order a second SIM card.".`), stop.output.reason);
    assert.doesNotMatch(fx.end().output?.reason ?? '', /In full/, 'once');
    fx.net([], []);
    assert.equal(fx.step(['list']).text, `N1: ${title}: tap the card. Order a second SIM card. (programme state holds it)\n`);
    fx.end();
    assert.equal(fx.step(['list']).text, 'No open steps.\n', 'then it closes with the record');
  }
});

test('row 333: a kept copy that says no more closes with nobody asked', t => {
  const fx = controller(t);
  fx.end(needs('**Test PR 9:** open the page.'));
  fx.net([], [HELD.uat]);
  assert.doesNotMatch(fx.end().output?.reason ?? '', /In full/);
});

// ---- row 327: an open question, whole, each time ----

const STORE = [
  '1. **Question: Which store do we use?**',
  '   - **A. The old one (my pick):** no work at all, but it closes at six.',
  '   - **B. A new one:** open all night; it costs S$20 a month, from the first day.',
  '   Both keep what is in it now.',
].join('\n');
const Q1 = STORE.replace('Question: Which', 'Question Q1: Which');
const LINE = 'Open question Q1: Which store do we use? A. The old one (my pick): no work at all, but it closes at six. B. A new one: open all night; it costs S$20 a month, from the first day. Both keep what is in it now. Reply "Q1 A" or in your own words.';
const asks = (...items) => `**Needs you:**\n${items.join('\n')}`;

test('red-first (row 327): one question over three turn ends and a shortened chat comes back whole and the same each time', t => {
  const fx = controller(t);
  const before = fx.rows.length;
  fx.end(asks(STORE));
  for (const turn of ['the second', 'the third']) assert.deepEqual(shown(fx.end()), [LINE], turn);
  // The chat was shortened: nothing the agent wrote before is in it any more.
  fx.rows.length = before;
  fx.writeTranscript();
  assert.deepEqual(shown(fx.end()), [LINE], 'after the chat was shortened');
  const stop = fx.end('**Needs you:**\n1. **Test:** open the page.');
  assert.equal(stop.outcome, 'QUESTION_DROPPED');
  assert.ok(stop.output.reason.includes(`\n- ${Q1.slice(3)}\n`), stop.output.reason);
  assert.match(stop.output.reason, /each with its reason and the pick, unchanged and never shorter/);
  assert.equal(fx.end(asks(Q1, '2. **Test:** open the page.'), AGAIN).output, null, 'put back as the stop gave it, nothing is missing');
});

test('red-first (row 327): a shorter copy never replaces a question, and the owner still gets it whole', t => {
  const fx = controller(t);
  fx.end(asks(STORE));
  for (const thin of ['1. **Question Q1: Which store do we use?**\n   - **A. The old one**\n   - **B. A new one**', '1. **Q1:** Which store do we use? A. The old one; B. A new one', STORE.replace(' (my pick)', ''), STORE.split('\n').slice(0, 3).join('\n')]) {
    const end = fx.end(asks(thin));
    assert.equal(end.output?.decision, undefined, thin);
    assert.deepEqual(shown(end), [LINE], thin);
  }
  assert.equal(fx.list(), `${LINE}\n`);
});

test('red-first (row 327): other words are named once, and a changed fact goes in on purpose', t => {
  const fx = controller(t);
  fx.end(asks(STORE));
  const dearer = Q1.replace('S$20 a month', 'S$25 a month');
  const stop = fx.end(asks(dearer));
  assert.equal(stop.outcome, 'QUESTION_UNCLEAR');
  assert.match(stop.output.reason, /you show Q1 in other words than the owner first saw\. If a fact in it changed, run node "[^"]+" question reword Q1 --text /);
  assert.notEqual(fx.end(asks(dearer)).outcome, 'QUESTION_UNCLEAR', 'once');
  assert.equal(fx.list(), `${LINE}\n`, 'and nothing changed yet');
  const args = ['reword', 'Q1', '--text', 'Which store do we use?', '--option', 'A. The old one (my pick): no work at all, but it closes at six.', '--option', 'A new one: open all night; it costs S$25 a month, from the first day.', '--note', 'Both keep what is in it now.'];
  assert.equal(fx.question(args).code, 0);
  assert.equal(fx.list(), `${LINE.replace('S$20', 'S$25')}\n`);
  assert.equal(fx.end(asks(dearer)).output, null);
  // A letter keeps its meaning: other choices are another question.
  const other = fx.question(['reword', 'Q1', '--text', 'Which store do we use?', '--option', 'A new one', '--option', 'The old one']);
  assert.equal(other.code, 1);
  assert.match(other.text, /its letters would mean something else/);
  assert.match(fx.prompt('A'), /Q1 \("Which store do we use\?"\): A, The old one\. If the owner sent this, record the answer/, 'a letter reads as before');
});

test('red-first (row 327): a question whose reasons are too long is named, and its words and choices stay', t => {
  const fx = controller(t);
  const long = STORE.replace('no work at all', 'no work at all, as it is '.repeat(130).trim());
  const stop = fx.end(asks(long));
  assert.equal(stop.outcome, 'QUESTION_UNCLEAR');
  assert.match(stop.output.reason, /the choices of Q1 with their reasons are over 3000 characters, so only its words and choices are kept/);
  assert.deepEqual(shown(fx.end()), ['Open question Q1: Which store do we use? A. The old one; B. A new one. Its reasons were too long to keep: ask for them. Reply "Q1 A" or in your own words.']);
});

test('row 327: a question an older Toolkit kept is still read, answered and closed, and takes its reasons when it is shown with them', t => {
  const fx = controller(t);
  fs.mkdirSync(fx.folder, { recursive: true });
  fs.writeFileSync(fx.file('Q1.json'), `${JSON.stringify({ schema: 'toolkit.owner-question.v1', question: 'Which store do we use?', options: [{ letter: 'A', label: 'The old one' }, { letter: 'B', label: 'A new one' }], asked_at: new Date(NOW).toISOString() })}\n`);
  const bare = 'Open question Q1: Which store do we use? A. The old one; B. A new one. Reply "Q1 A" or in your own words.';
  assert.deepEqual(shown(fx.end()), [bare]);
  assert.match(fx.prompt('Q1 B'), /B, A new one/);
  assert.equal(fx.end(asks(Q1)).output, null);
  assert.deepEqual(shown(fx.end()), [LINE]);
  assert.equal(fx.question(['close', 'Q1', '--answer', 'the old one']).code, 0);
});
