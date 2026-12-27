'use strict';

// What the owner needs from a turn reaches them whole, in the same words each time, or is named as missing (#1808 rows
// 324, 326, 327, 330, 333 and 343 to 345, December 2026). Through the real turn-end check of a controller's chat, with replies made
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
const { NOW, SESSION } = require(path.join(ROOT, 'repo/tests/support/owed-check-fixture.cjs'));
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

const { skipsChecks } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/required-checks.cjs'));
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
const wordedIn = environment => given => require(path.join(ROOT, 'repo/scripts/toolkit-claude-code-merge-wording.cjs')).approve(given, environment);
const itemWith = (change, options = {}) => layoutFile().layout(MERGE, { approve: wordedIn({}), facts: layoutFile().factsOf(MERGE, skipsChecks, github(change).query), ...options });
const ALONE = { title: 'Keep steps whole', body: 'Text.\n\n**Tier:** RISKY.\n\nUAT: OWNER_TEST_NEEDED (one test)\n' };

test('red-first (row 326): the layout holds what GitHub says, and names each thing that is left to write', () => {
  const NAME = '[fill in: its plain name]';
  const LEFT = ['What it does', 'What lands', 'Known gaps'];
  const train = itemWith({}, { here: true });
  assert.equal(train.split('\n')[0], `**PR 43: ${NAME}, 3.351.0:** Type \`merge 43\` on its own line (or after this item's number, in a message of nothing but short numbered answers), or send anything and I'll put the card up.`);
  assert.deepEqual([...train.matchAll(/^ {3}- \*\*([^*]+):\*\* /gm)].map(([, name]) => name), ['What it does', 'What lands', 'Checks', 'Known gaps', 'Undo', 'Your testing'], 'the owner\'s order');
  assert.match(train, /\*\*What lands:\*\* PR #41 "Keep steps whole" \(RISKY\) and PR #42 "Keep questions whole" \(NORMAL\)\. \[fill in: /);
  assert.ok(train.includes(`**Checks:** All 3 passed on ${HEAD}.\n`));
  assert.match(train, /\*\*Undo:\*\* Revert the merge commit of PR 43\.\n {3}- \*\*Your testing:\*\* None\.$/);
  for (const name of LEFT) assert.match(train, new RegExp(`\\*\\*${name}:\\*\\*.*\\[fill in: `), name);
  const alone = itemWith({ pull: ALONE });
  assert.match(alone, /^\*\*PR 43, titled "Keep steps whole", 3\.351\.0:\*\* Type `merge owner\/a#43` on its own line \(or after this item's number, in a message of nothing but short numbered answers\), /, 'by its full name outside its folder');
  assert.match(alone, /this pull request alone \(RISKY\)\./);
  assert.match(alone, /\*\*Your testing:\*\* \[fill in: /);
});

test('row 326: a fact that was not read, or is not so, is never written as one', () => {
  const none = layoutFile().layout(MERGE, { facts: layoutFile().factsOf(MERGE, skipsChecks, () => { throw new Error('GitHub is away'); }) });
  for (const name of ['What it does', 'What lands', 'Checks', 'Known gaps', 'Your testing']) assert.match(none, new RegExp(`\\*\\*${name}:\\*\\* \\[fill in: `), name);
  assert.doesNotMatch(none, /passed|this pull request alone/);
  const checks = change => /\*\*Checks:\*\* (.*)/.exec(itemWith({ head: { statusCheckRollup: change } }))[1];
  const runs = (...nodes) => ({ contexts: { totalCount: nodes.length, nodes: nodes.map(([name, conclusion, startedAt = '2026-12-24T01:00:00Z']) => ({ name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion, startedAt, checkSuite: { workflowRun: { event: 'pull_request', workflow: { name: 'ci' } } } })) } });
  assert.match(checks(null), /^\[fill in: /, 'no check at all');
  // A builder's save asks GitHub for no checks: what another app checked there never reads as "All 3 passed".
  assert.match(itemWith({ head: { message: 'Save the work so far [skip ci]' } }), /\*\*Checks:\*\* None were asked for at this commit, which is only a save, so it is not ready to land on /);
  assert.match(checks({ contexts: { ...green(['a']).contexts, totalCount: 120 } }), /^\[fill in: /, 'not all of them read');
  assert.equal(checks(runs(['a', 'SUCCESS'], ['b', 'FAILURE'], ['c', null])), `1 of 3 passed, 1 still running, failed: "b" on ${HEAD}.`);
  assert.equal(checks(runs(['a', 'CANCELLED'], ['b', 'TIMED_OUT'])), `0 of 2 passed, failed: "a" (cancelled), "b" (timed out) on ${HEAD}.`);
  assert.equal(checks(runs(['a', 'SUCCESS', '2026-12-24T02:00:00Z'], ['a', 'FAILURE'])), `All 1 passed on ${HEAD}.`, 'the newest run counts');
  assert.match(itemWith({ pull: { ...ALONE, headRefOid: SHA } }), new RegExp(`\\[fill in: the head on GitHub is ${SHA} now`), 'another head');
  assert.match(itemWith({ pull: { body: 'Nothing here.' } }), /\*\*What lands:\*\* \[fill in: each member with its tier\]/, 'a train whose members cannot be read');
  assert.match(itemWith({ pull: { ...ALONE, body: 'x' } }), /alone \(\[fill in: its tier\]\)/);
  assert.match(itemWith({ head: { v0: null } }), /, \[fill in: its version, or that it changes none\]:\*\*/);
  for (const version of ['3.350.2', '3.349.9', '2.999.9']) assert.match(itemWith({ pull: ALONE, head: at(version) }), /^\*\*PR 43, titled "Keep steps whole":\*\*/, `${version}: it changes none`);
});

test('a merge under an always-ask list has a place for why it asks; every other keeps the layout as it is', () => {
  const holding = programme => ({ pull: { ...ALONE, baseRef: { target: { ...at('3.350.2'), programme } } } });
  const programme = text => holding({ object: { text } });
  assert.match(itemWith(programme('{"task_prs":{"ask_owner":[]}}')), /\*\*Why you are asked:\*\* \[fill in: each reason the merge check gives, in its words\]/);
  // The merge check asks for each of these too (owner-ask.cjs AskList.read): a list nobody can read.
  for (const text of ['{"task_prs":{"Ask-Owner":[]}}', '{"task_prs":{"ask\\u005fowner":[]}}', '{"task_prs":{"ask_owner":[', '[{"ask_owner":[]}]', null]) assert.match(itemWith(programme(text)), /\*\*Why you are asked:\*\*/, String(text));
  for (const none of [programme('{"task_prs":{"auto_merge":"after-gates"}}'), programme('{"labels":["task-owner"]}'), programme('{"task_prs":'), holding(null)]) assert.equal(itemWith(none), itemWith({ pull: ALONE }));
});

test('row 326: how to approve it fits the app', () => {
  const print = require(path.join(ROOT, 'repo/scripts/toolkit-needs-you-merge-print.cjs'));
  const how = environment => itemWith({ pull: ALONE }, { approve: environment ? wordedIn(environment) : undefined, here: true }).split('\n')[0].replace(/^.*?:\*\* /, '');
  assert.equal(how({}), "Type `merge 43` on its own line (or after this item's number, in a message of nothing but short numbered answers), or send anything and I'll put the card up.");
  assert.equal(how(null), "Type `merge 43` on its own line (or after this item's number, in a message of nothing but short numbered answers).", 'an app with no wording of its own');
  assert.equal(how({ CLAUDE_CODE_REMOTE: 'true' }), `Tap Merge on the project's own card, "Merge owner/a#43 at ${HEAD}?".`);
  for (const [environment, wanted] of [[{}, /nothing but short numbered answers\)\.\n/], [{ CODEX_THREAD_ID: 'x' }, /Type `merge owner\/a#43` on its own line \(or after this item's number, in a message of nothing but short numbered answers\)\.\n/], [{ CLAUDE_CODE_REMOTE: 'true', CLAUDECODE: '1' }, /own card/], [{ CLAUDECODE: '1' }, /put the card up/]]) {
    let out = '';
    assert.equal(print.main(['43', '--repo', 'owner/a'], { cwd: path.parse(ROOT).root, environment, transport: () => github({ pull: ALONE }), stdout: { write: text => { out += text; } } }), 0);
    assert.match(out, wanted);
  }
  const wrong = { stdout: { write: () => assert.fail('nothing is printed') }, stderr: { write: () => {} }, environment: {} };
  assert.equal(print.main(['43'], wrong), 1);
  assert.equal(print.main(['43', '--repo', 'owner/a'], { ...wrong, transport: () => { throw new Error('away'); } }), 1, 'a head that cannot be read');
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
    assert.ok(stop.output.reason.includes(`"N1: ${title}: tap the card. Order a second SIM card." reads as a step programme state holds`), stop.output.reason);
    assert.doesNotMatch(fx.end().output?.reason ?? '', /reads as a step/, 'once');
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
  assert.doesNotMatch(fx.end().output?.reason ?? '', /reads as a step/);
});

const MERGE_HELD = { issue: 7, kind: 'decision', merge: true, pr: 43, at_head: null, needs: null };
test('red-first (rows 324, 333): a merge programme state holds keeps its summary, and a thinner copy is named', t => {
  const fx = controller(t);
  const here = () => filled().replace('owner/a', 'toolkit-test-fixture/owed');
  fx.net([], [MERGE_HELD]);
  fx.end();
  const right = fx.end(needs(here()));
  assert.equal(right.output?.decision, undefined, right.output?.reason);
  const whole = `N1: ${here().replace(/\*\*/g, '').replace(/\s+/g, ' ')}`;
  assert.deepEqual(listed(fx), [`${whole} (programme state holds it)`]);
  assert.equal(fx.end(needs(here())).output?.decision, undefined, 'the same again');
  for (const thin of ['**Merge OK #7:** type merge 43.', here().split('\n').slice(0, 4).join('\n')]) {
    const stop = fx.end(needs(thin));
    assert.ok(stop.output.reason.includes(`your list shows less of a merge than the owner saw. Put all of it back: "${whole.slice(4)}".`), stop.output.reason);
    assert.equal(fx.end(needs(thin)).output?.decision, undefined, 'once');
    assert.equal(fx.end(needs(here()), AGAIN).output?.decision, undefined, 'put back');
    assert.deepEqual(listed(fx), [`${whole} (programme state holds it)`]);
  }
  fx.net([{ code: 'TASK_IDLE', state: 'new', changed_at: new Date(NOW - 5 * 3600000).toISOString() }], [MERGE_HELD]);
  assert.ok(fx.end().output.reason.includes(`keep all the words of each under its title.\n- ${whole}\n`), 'a stop gives it whole');
  fx.net([], []);
  fx.end();
  assert.deepEqual(listed(fx), ['No open steps.']);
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
  const end = fx.end(asks(dearer));
  assert.deepEqual([end.output?.decision, shown(end)], [undefined, [LINE]], 'no turn goes back for it, and the owner has the first words too');
  const OTHER = /Q1 \("Which store do we use\?"\) was last shown in other words than the owner first saw\. If a fact in it changed, run node "[^"]+" question reword Q1 --text /;
  assert.match(fx.prompt('Go on with the tests.'), OTHER);
  assert.doesNotMatch(fx.prompt('Go on with the tests.'), OTHER, 'once');
  fx.end(asks(dearer));
  assert.doesNotMatch(fx.prompt('Go on with the tests.'), OTHER, 'and not again for the same words');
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

// ---- the break list ----

// Each place in this change that lets something through, leaves it out, or takes two things as the same, with new inputs
// that meet its condition as written and must still be named, shown or kept apart: plain, a second ask behind it, a
// second one open, its read failed. The right answer came first. `row` says it in one word: 'named' or 'silent' for words
// behind the list, else what the input itself gives.
const word = text => (asideOf(text).length ? 'named' : 'silent');
const outcomeOf = result => (/^(?:STEP|QUESTION)_/.test(result.outcome) ? result.outcome : 'passes');
const damaged = (fx, name) => { const file = fx.stepFile(name); fs.writeFileSync(file, '{'); };
const withSteps = t => { const fx = controller(t); fx.stepFile = name => path.join(path.dirname(fx.folder), path.basename(fx.folder).replace(/questions$/, 'steps'), name); return fx; };
const own = (...items) => t => { const fx = withSteps(t); fx.end(needs(...items)); return fx; };
const OURS = 'toolkit-test-fixture/owed';
const laid = (pr = 43) => filled(pr).replace('owner/a', OURS);
const heldMerge = (t, ...items) => { const fx = withSteps(t); fx.net([], [MERGE_HELD]); fx.end(); return fx.end(needs(...items)); };
const allOf = (text, ...parts) => parts.every(part => text.includes(part));
const printed = (environment, transport = () => github({ pull: ALONE })) => {
  let out = '';
  require(path.join(ROOT, 'repo/scripts/toolkit-needs-you-merge-print.cjs')).main(['43', '--repo', 'owner/a', '--head', HEAD], { cwd: path.parse(ROOT).root, environment, transport, stdout: { write: text => { out += text; } } });
  return out.split('\n')[0].replace(/^.*?:\*\* /, '');
};
const TYPED = "Type `merge owner/a#43` on its own line (or after this item's number, in a message of nothing but short numbered answers).";
const TABLE = {
  'an app with no wording of its own gets the line to type (wordingHere)': {
    'plain: no sign of the app promises no card': [() => printed({ CLAUDE_CONFIG_DIR: 'x' }), TYPED],
    'a second app beside it': [() => printed({ CLAUDECODE: '1', CODEX_THREAD_ID: 'x' }), TYPED],
    'a cloud mark alone': [() => printed({ CLAUDE_CODE_REMOTE: 'true' }), TYPED],
    'its read failed: the owner can still approve it': [() => printed({ CLAUDECODE: '1' }, () => { throw new Error('away'); }).includes('Type `merge owner/a#43`'), true],
  },
  'a sentence behind a report goes on with it (goesOn)': {
    'plain': [() => word('The tests of PR 9 passed. It opens with the grey key.'), 'named'],
    'a second ask behind it': [() => word('PR 9 merged. The tests passed. Bring the grey key on Friday.'), 'named'],
    'a second one open': [() => word('The build is running.\nThe locker is now B7.'), 'named'],
    'with nothing it can be judged by': [() => word('The review passed. Room 12, noon.'), 'named'],
  },
  'how to answer the controller (answersUs)': {
    'plain': [() => word('Reply "ready" once the router is back.'), 'named'],
    'a second ask behind it': [() => word('Reply "1A", then restart the router.'), 'named'],
    'a second one open': [() => word('Reply "1A".\nAnswer "yes" to the driver.'), 'named'],
    'to somebody else': [() => word('Say "B" to the operator.'), 'named'],
  },
  'how to undo a landing (undoes)': {
    'plain': [() => word('To undo it, take the card out again.'), 'named'],
    'a second ask behind it': [() => word('To undo it, revert that merge and restart the router.'), 'named'],
    'a second one open': [() => word('To undo it, revert that merge.\nUndo the router change by hand.'), 'named'],
    'a revert that is no merge': [() => word('Revert the phone to its old plan.'), 'named'],
  },
  'what is needed is work, or nothing (lacks)': {
    'plain': [() => word('The review needs a login for the store.'), 'named'],
    'a second ask behind it': [() => word('I need the review of #8, and a photo of the label.'), 'named'],
    'a second one open': [() => word('Nothing is needed for PR 9. PR 8 needs the blue cable.'), 'named'],
    'with a word of work in it': [() => word('I need the test phone.'), 'named'],
  },
  "a line under a heading of the controller's own (mayAsk)": {
    'plain': [() => word('**Status:**\n- The bank wants a signed form.'), 'named'],
    'a second ask behind it': [() => word('**Running now:**\n- The build of PR 9. Keep the lid open.'), 'named'],
    'a second one open': [() => word('**In progress:**\n- The build of PR 9.\n- The tests: the phone must stay on.'), 'named'],
    'a value': [() => word('**My notes:**\n- The port of the build is 8443.'), 'named'],
  },
  'a heading that says where the next items are done (placeOf)': {
    'plain: an order in bold is no place': [t => listed(own('**Sign in:** open it.\n\n**Restart the router:**\n2. **Look:** is it green?')(t)).join(' ').includes('Restart the router'), true],
    'a second heading behind it': [t => listed(own('**Sign in:** open it.\n\n**On the phone:**\n\n**On the tablet:**\n2. **Turn it off:** hold it.')(t)).at(-1), 'N2: Turn it off: hold it. (On the tablet)'],
    'a second list after it takes no place with it': [t => { const fx = controller(t); fx.end('**Needs you:**\n\n**On the phone:**\n1. **Turn it off:** hold it.\n\n**Needs you:**\n1. **Sign in:** open it.'); return listed(fx).at(-1); }, 'N2: Sign in: open it.'],
    'one behind the last step': [() => word('**On the phone:**\nHold the button.'), 'named'],
  },
  'a step kept without its place is the one with it (keptAs)': {
    'plain: the same words at two places are two steps': [t => listed(own('**Turn it off:** hold it.\n\n**On the tablet:**\n2. **Turn it off:** hold it.')(t)).length, 2],
    'with more to do': [t => { const fx = own('**Turn it off:** hold it.')(t); fx.end('**Needs you:**\n\n**On the tablet:**\n1. **Turn it off:** hold it. Take the card out.'); return listed(fx).at(-1).endsWith('hold it. Take the card out. (On the tablet)'); }, true],
    'a second one open': [t => { const fx = own('**Turn it off:** hold it.', '**Sign in:** open it.')(t); return outcomeOf(fx.end('**Needs you:**\n\n**On the tablet:**\n1. **Turn it off:** hold it.')); }, 'STEP_DROPPED'],
    'its read failed': [t => { const fx = own('**Turn it off:** hold it.')(t); damaged(fx, 'N1.json'); fx.end('**Needs you:**\n\n**On the tablet:**\n1. **Turn it off:** hold it.'); return fx.step(['list']).text.includes('N1'); }, true],
  },
  'a step too long for what is left is passed over (newestFit, stopText)': {
    'plain: it is counted': [t => { const fx = own(...Array.from({ length: 5 }, (_, n) => `**Step ${n}:** ${`word${n} `.repeat(400).trim()}.`))(t); return shown(fx.end()).join('\n').includes('more of your own steps'); }, true],
    'a stop names it with the command that shows it': [t => { const fx = own(...Array.from({ length: 5 }, (_, n) => `**Step ${n}:** ${`word${n} `.repeat(400).trim()}.`))(t); return /N1: Step 0 \(too long to show here: node "[^"]+" step list shows all of it\)/.test(fx.end('**Needs you:**\n1. **Other:** open it.').output.reason); }, true],
    'a question behind it is still shown': [t => { const fx = own(...Array.from({ length: 5 }, (_, n) => `**Step ${n}:** ${`word${n} `.repeat(400).trim()}.`))(t); fx.end(asks(STORE)); return shown(fx.end()).includes(LINE); }, true],
    'its read failed: it is named': [t => { const fx = own('**Sign in:** open it.', '**Test:** open the page.')(t); damaged(fx, 'N1.json'); return /N1/.test(JSON.stringify(fx.end().output)); }, true],
  },
  'a merge programme state holds is not kept twice (isLaidOut, asksIn)': {
    'plain: with something else to do in its testing': [t => heldMerge(t, laid().replace('Your testing:** None.', 'Your testing:** Order a second phone now.')).output.reason.includes('Order a second phone now.'), true],
    'a second ask behind how to approve it': [t => heldMerge(t, laid().replace("put the card up.", "put the card up. Pay the invoice first.")).output.reason.includes('Pay the invoice first.'), true],
    'a second merge open that it does not hold': [t => { const fx = withSteps(t); fx.net([], [MERGE_HELD]); fx.end(); fx.end(needs(laid(43), laid(44))); return listed(fx).filter(line => !line.endsWith('(programme state holds it)')).map(line => line.slice(0, 9)).join(); }, 'N2: PR 44'],
    'the same number in another repository': [t => { const fx = withSteps(t); fx.net([], [MERGE_HELD]); fx.end(); fx.end(needs(filled())); return listed(fx)[0].endsWith('(programme state holds it)'); }, false],
    'an ask in its title, with no summary': [t => heldMerge(t, `**PR 43, pay the invoice first:** Type \`merge ${OURS}#43\` as your whole message.`).output.reason.includes('pay the invoice first'), true],
  },
  'a step kept before programme state held it goes with it (saysMore)': {
    'plain': [t => { const fx = own('**Test PR 9:** open the page; the code is 471.')(t); fx.net([], [HELD.uat]); return fx.end().output.reason.includes('the code is 471'); }, true],
    'a second ask behind it, with "and"': [t => { const fx = own('**Test PR 9:** open the page and pay the invoice.')(t); fx.net([], [HELD.uat]); return fx.end().output.reason.includes('pay the invoice'); }, true],
    'a second one open': [t => { const fx = own('**Test PR 9:** open the page.', '**Test PR 9 on the tablet:** open the page. Charge it first.')(t); fx.net([], [HELD.uat]); return fx.end().output.reason.includes('Charge it first'); }, true],
    'what programme state holds was read too long ago': [t => { const fx = own('**Test PR 9:** open the page. Pay the invoice.')(t); fx.net([], [], { asOf: NOW - 48 * 3600000 }); fx.end(); return listed(fx)[0]; }, 'N1: Test PR 9: open the page. Pay the invoice.'],
  },
  'a step said in other words takes them (isThinner)': {
    'plain: a sentence less': [t => { const fx = own('**Sign in:** open it. Save the key.')(t); return outcomeOf(fx.end(needs('**N1: Sign in:** open it.'))); }, 'STEP_UNCLEAR'],
    'the first of two asks left out': [t => { const fx = own('**Sign in:** open it. Save the key.')(t); return outcomeOf(fx.end(needs('**N1: Sign in:** save the key.'))); }, 'STEP_UNCLEAR'],
    'a second one open': [t => { const fx = own('**Sign in:** open it. Save the key.', '**Test:** open the page.')(t); return outcomeOf(fx.end(needs('**N1: Sign in:** open it.', '**N2: Test:** open the page.'))); }, 'STEP_UNCLEAR'],
    'its place left out': [t => { const fx = controller(t); fx.end('**Needs you:**\n\n**On the tablet:**\n1. **Turn it off:** hold it.'); return outcomeOf(fx.end(needs('**N1: Turn it off:** hold it.'))); }, 'STEP_UNCLEAR'],
  },
  "a merge's item with no blank left is right (blanksIn)": {
    'plain: a blank in its title': [t => outcomeOf(controller(t).end(needs(filled().replace('Steps and questions stay whole', '[fill in: its plain name]')))), 'STEP_UNCLEAR'],
    'a blank behind words that were written': [t => outcomeOf(controller(t).end(needs(filled().replace('After, it is not.', 'After, it is not. [fill in: the rest]')))), 'STEP_UNCLEAR'],
    'a blank in the second of two': [t => outcomeOf(controller(t).end(needs(filled(43), filled(44).replace('Known gaps:** None.', 'Known gaps:** [fill in: each gap]')))), 'STEP_UNCLEAR'],
    'a blank in one programme state holds': [t => outcomeOf(heldMerge(t, laid().replace('Known gaps:** None.', 'Known gaps:** [fill in: each gap]'))), 'STEP_UNCLEAR'],
  },
  'a shorter or the same question changes nothing, a fuller one takes its place (keepSaid)': {
    'plain: another pick is not the same': [t => { const fx = controller(t); fx.end(asks(STORE)); const end = fx.end(asks(Q1.replace(' (my pick)', '').replace('A new one:', 'A new one (my pick):'))); return allOf(shown(end).join(), 'A. The old one (my pick)') && /in other words/.test(fx.prompt('Go on.')); }, true],
    'a new sentence with a word less': [t => { const fx = controller(t); fx.end(asks(STORE)); fx.end(asks(Q1.replace('Both keep what is in it now.', 'Both keep what is there now, for a year.'))); return fx.list() === `${LINE}\n` && /in other words/.test(fx.prompt('Go on.')); }, true],
    'a second one open': [t => { const fx = controller(t); fx.end(asks(STORE)); fx.end(asks('1. **Question: Which day?**\n   - **A. Today:** it is quiet.\n   - **B. Monday:** it is busy.')); fx.end(asks(Q1, '2. **Question Q2: Which day?**\n   - **A. Today**\n   - **B. Monday**')); return fx.list().includes('Q2: Which day? A. Today: it is quiet. B. Monday: it is busy.'); }, true],
    'its read failed': [t => { const fx = controller(t); fx.end(asks(STORE)); fs.writeFileSync(fx.file('Q1.json'), '{'); return /Q1/.test(JSON.stringify(fx.end(asks(Q1)).output)); }, true],
  },
  'a question shown whole needs no line (showsSaid)': {
    'plain: two reasons swapped': [t => { const fx = controller(t); fx.end(asks(STORE)); return shown(fx.end(asks(Q1.replace('no work at all, but it closes at six.', 'X').replace('open all night; it costs S$20 a month, from the first day.', 'no work at all, but it closes at six.').replace('X', 'open all night; it costs S$20 a month, from the first day.')))).includes(LINE); }, true],
    'its last line left out': [t => { const fx = controller(t); fx.end(asks(STORE)); return shown(fx.end(asks(Q1.split('\n').slice(0, 3).join('\n')))).includes(LINE); }, true],
    'a second one open, its reasons under the first': [t => { const fx = controller(t); fx.end(asks(STORE)); fx.end(asks('1. **Question: Which day?**\n   - **A. Today:** it is quiet.\n   - **B. Monday:** it is busy.')); return shown(fx.end(asks(Q1, '2. **Question Q2: Which day?** A. Today; B. Monday'))).join().includes('Q2: Which day? A. Today: it is quiet.'); }, true],
    'the reply cannot be read': [t => { const fx = controller(t); fx.end(asks(STORE)); return shown(fx.run({ last_assistant_message: undefined })).includes(LINE); }, true],
  },
  'the choices of a reworded question are the same (reword)': {
    'plain: swapped': [t => { const fx = controller(t); fx.end(asks(STORE)); return fx.question(['reword', 'Q1', '--text', 'Which store do we use?', '--option', 'A new one: x', '--option', 'The old one: y']).code; }, 1],
    'a third choice behind them': [t => { const fx = controller(t); fx.end(asks(STORE)); return fx.question(['reword', 'Q1', '--text', 'Which store do we use?', '--option', 'The old one: x', '--option', 'A new one: y', '--option', 'None: z']).code; }, 1],
    'a second one open: its number is the one changed': [t => { const fx = controller(t); fx.end(asks(STORE)); fx.end(asks('1. **Question: Which day?**\n   - **A. Today:** it is quiet.\n   - **B. Monday:** it is busy.')); fx.question(['reword', 'Q2', '--text', 'Which day?', '--option', 'Today: it is late.', '--option', 'Monday: it is busy.']); return fx.list().includes(LINE) && fx.list().includes('it is late'); }, true],
    'its read failed': [t => { const fx = controller(t); fx.end(asks(STORE)); fs.writeFileSync(fx.file('Q1.json'), '{'); return fx.question(['reword', 'Q1', '--text', 'Which store do we use?', '--option', 'The old one: x', '--option', 'A new one: y']).code; }, 1],
  },
  "where a question's item ends (itemLines)": {
    'plain: a line after an empty one': [t => { const fx = controller(t); fx.end(asks(STORE.replace('   Both', '\n   Both'))); return fx.list(); }, `${LINE}\n`],
    'an ask under the choices, not indented': [t => { const fx = controller(t); fx.end(asks(`${STORE.split('\n').slice(0, 3).join('\n')}\nBoth close on Sunday.`)); return fx.list().includes('Both close on Sunday'); }, true],
    'a second question right under it': [t => { const fx = controller(t); fx.end(asks(STORE, '2. **Question: Which day?**\n   - **A. Today:** it is quiet.\n   - **B. Monday:** it is busy.')); return fx.list().split('\n')[0]; }, LINE],
    'a code block in it': [t => { const fx = controller(t); fx.end(asks(`${STORE}\n   \`\`\`\n   use new\n   \`\`\``)); return fx.list().includes('use new'); }, true],
  },
  'what GitHub says is written as it is (factsOf)': {
    'plain: a check that needs a person has not passed': [() => /All \d/.test(itemWith({ head: { statusCheckRollup: { contexts: { totalCount: 1, nodes: [{ name: 'a', status: 'COMPLETED', conclusion: 'ACTION_REQUIRED' }] } } } })), false],
    'a second line on testing behind the first': [() => /Your testing:\*\* None/.test(itemWith({ pull: { ...ALONE, body: 'UAT: OWNER_TEST_NEEDED (one)\nUAT: NOT_REQUIRED (x)' } })), false],
    'a second member it cannot read': [() => /\[fill in: each member/.test(itemWith({ pull: { body: TRAIN_BODY.replace('| NORMAL |', '| unknown |') } })), true],
    'its read failed: the names of the members': [() => /PR #41 \(RISKY\) and PR #42 \(NORMAL\)/.test(layoutFile().layout(MERGE, { facts: layoutFile().factsOf(MERGE, skipsChecks, (text, variables) => { if (/m41:/.test(text)) throw new Error('away'); return github().query(text, variables); }) })), true],
  },
};
// ---- the siblings of what the first review found (#1808 rows 343, 344 and 345) ----

// Row 343: every way a question gets on the list, and every command Toolkit prints for it, keeps or asks for all the owner
// was shown. Row 344: a check is counted under what it ended as. Row 345: what others wrote is one plain line in the item.
// Each entry is another way to break its rule, or a right case the rule must not stop.
const SESSION_ROW = fx => { fx.rows.push({ type: 'attachment', sessionId: SESSION, timestamp: new Date(NOW).toISOString(), attachment: { type: 'hook_blocking_error', hookEvent: 'Stop', toolUseID: `stop-${fx.rows.length}` } }); };
const WHICH = ['--text', 'Which store do we use?'];
const OLD_ONE = ['--option', 'The old one (my pick): no work at all, but it closes at six.'];
const NEW_ONE = ['--option', 'A new one: open all night; it costs S$20 a month, from the first day.'];
const NOTE = ['--note', 'Both keep what is in it now.'];
const FULL = [...WHICH, ...OLD_ONE, ...NEW_ONE, ...NOTE];
const BARE = [...WHICH, '--option', 'The old one', '--option', 'A new one'];
const add = (fx, ...args) => fx.question(['add', ...args]);
const kept = (...calls) => t => { const fx = controller(t); for (const args of calls) add(fx, ...args); return fx.list(); };
// The same question in a shape the turn end does not keep; the stop, the command as an agent of any age gives it, a quiet turn.
const LOOSE = '**Which store do we use?**\n\n- **A. The old one (my pick):** no work at all, but it closes at six.\n- **B. A new one:** open all night; it costs S$20 a month, from the first day.';
const LOOSE_LINE = LINE.replace(' Both keep what is in it now.', '');
const saved = (loose, args = BARE) => t => { const fx = controller(t); const stop = fx.end(loose); SESSION_ROW(fx); add(fx, ...args); fx.end('.', AGAIN); return [stop.outcome, fx.list()]; };
const oldFile = (fx, labels) => { fs.mkdirSync(fx.folder, { recursive: true }); fs.writeFileSync(fx.file('Q1.json'), `${JSON.stringify({ schema: 'toolkit.owner-question.v1', question: 'Which store do we use?', options: labels.map((label, index) => ({ letter: 'AB'[index], label })), asked_at: new Date(NOW).toISOString() })}\n`); };
const REASONED = [OLD_ONE[1], NEW_ONE[1]];
// Whether each command that puts a question's words in asks for the choices with their reasons, the pick and the other lines.
const asksForAll = text => { const found = [...String(text).matchAll(/question (?:add|reword Q(?:\d+|<n>)) [^|]*?(?=\. |, with| \||; if|$)/g)].map(([line]) => line); return found.length > 0 && found.every(line => /--option "<choice> \(my pick\): <reason>" --option "<choice>: <reason>" --note "/.test(line)); };
const DAY = ['--text', 'Which day?', '--option', 'Today: it is quiet.', '--option', 'Monday (my pick): it is busy.'];
const told = args => t => { const fx = controller(t); fx.end(asks(STORE)); return /It holds (.*?)\. If the owner/.exec(fx.question(['reword', 'Q1', ...args]).text)?.[1] ?? 'nothing left out'; };

const run = (name, end, startedAt = '2026-12-24T01:00:00Z', { event = 'pull_request', workflow = 'ci' } = {}) => ({ __typename: 'CheckRun', name, status: end === null ? 'QUEUED' : 'COMPLETED', conclusion: end, startedAt, checkSuite: { workflowRun: { event, workflow: { name: workflow } } } });
const says = (...nodes) => () => /\*\*Checks:\*\* (.*) on [0-9a-f]{40}/.exec(itemWith({ pull: ALONE, head: { statusCheckRollup: { contexts: { totalCount: nodes.length, nodes } } } }))[1];
const LATER = '2026-12-24T02:00:00Z';

// An item's first line without what is the same in each, once the item has its own lines, sections and one line to type only.
const titled = (title, change = {}) => () => {
  const text = itemWith({ pull: { ...ALONE, title }, head: at('3.350.2'), ...change });
  const plainOnes = text.split('\n').length === 7 && [...text.matchAll(/(?:What it does|What lands|Checks|Known gaps|Undo|Your testing):/g)].length === 6 && text.match(/merge (?:[\w.-]+\/[\w.-]+)?#?\d+/g).length === 1 && text.split('\n')[0].split('**').length === 3;
  return plainOnes ? /^\*\*PR 43(?:, titled "|: )(.*?)"?(, \[fill in: .*\])?:\*\* /.exec(text).slice(1).join('') : text;
};

const SIBLINGS = {
  'row 343: a question saved by hand holds all the owner was shown (question add)': {
    'its reasons, its pick and its other line': [kept(FULL), `${LINE}\n`],
    'each choice with its letter before it': [kept([...WHICH, '--option', `A. ${OLD_ONE[1]}`, '--option', `B) ${NEW_ONE[1]}`, ...NOTE]), `${LINE}\n`],
    'a line that stood before the choices': [kept([...WHICH, '--note', 'It is for the whole team.', ...OLD_ONE, ...NEW_ONE]), LOOSE_LINE.replace('use? A.', 'use? It is for the whole team. A.') + '\n'],
    'a second one open keeps its own': [kept(FULL, DAY), `${LINE}\nOpen question Q2: Which day? A. Today: it is quiet. B. Monday (my pick): it is busy. Reply "Q2 A" or in your own words.\n`],
    'one that is there cannot be read': [t => { const fx = controller(t); add(fx, ...DAY); fs.writeFileSync(fx.file('Q1.json'), '{'); add(fx, ...FULL); return fx.list().includes(LINE.replaceAll('Q1', 'Q2')); }, true],
    'over what the list can hold: refused, not cut': [t => { const fx = controller(t); return [add(fx, ...WHICH, '--option', `Yes: ${'it is so. '.repeat(400)}`, '--option', 'No: it is not.').code, fx.list()]; }, [1, 'No open questions.\n']],
    'the command as it is printed, its blanks not filled in: refused': [t => { const fx = controller(t); return add(fx, '--text', 'Which store?', '--option', 'The old one: <reason>', '--option', 'A new one: it is new').code + add(fx, ...FULL.slice(0, -1), '<any other line of it>').code; }, 2],
    'right: the command an older Toolkit gave still saves, and says what is missing': [t => { const fx = controller(t); const { code, text } = add(fx, ...BARE); return [code, /^Saved as Q1\./.test(text), /It holds no reason for A, B and no pick\. .*run the command again/.test(text), fx.list()]; }, [0, true, true, `${LINE.replace(/A\. The old.*now\./, 'A. The old one; B. A new one.')}\n`]],
    'right: one said whole is told of nothing missing': [t => /It holds|other words/.test(add(controller(t), ...FULL).text), false],
  },
  'row 343: one on the list is never cut by saving it again (question add)': {
    'by its choices alone': [kept(FULL, BARE), `${LINE}\n`],
    'whole, after its choices alone': [kept(BARE, FULL), `${LINE}\n`],
    'with another pick: it stays, and that is said': [t => { const fx = controller(t); add(fx, ...FULL); const { text } = add(fx, ...WHICH, '--option', 'The old one: no work at all, but it closes at six.', '--option', 'A new one (my pick): open all night.'); return [/kept before in other words/.test(text), fx.list()]; }, [true, `${LINE}\n`]],
    'one 3.350.4 kept with its reasons as its choices': [t => { const fx = controller(t); oldFile(fx, REASONED); add(fx, ...FULL); return fx.list(); }, `${LINE}\n`],
    'that one, asked again in a reply with no label': [t => { const fx = controller(t); oldFile(fx, REASONED); fx.end(asks(STORE)); return fx.list(); }, `${LINE}\n`],
    'right: other choices are another question': [t => { const fx = controller(t); add(fx, ...FULL); return /^Saved as Q2\./.test(add(fx, ...WHICH, '--option', 'None: we stop.', '--option', 'Both: we keep two.').text); }, true],
  },
  'row 343: a question shown in a shape that is not kept is still saved with all of it (keepSaid)': {
    'no number, saved by its choices alone': [saved(LOOSE), ['QUESTION_NOT_KEPT', `${LOOSE_LINE}\n`]],
    'a line behind it': [saved(`${LOOSE}\n  Both keep what is in it now.`), ['QUESTION_NOT_KEPT', `${LINE}\n`]],
    'the stop left no row of its own': [t => { const fx = controller(t); fx.end(LOOSE); add(fx, ...BARE); fx.end('.', AGAIN); return fx.list(); }, `${LOOSE_LINE}\n`],
    'asked earlier in the turn in the right form, then saved by its choices alone': [t => { const fx = controller(t); fx.says(asks(STORE)); add(fx, ...BARE); fx.end(); return fx.list(); }, `${LINE}\n`],
    'right: put in fewer words on purpose after it was shown, it stays so': [t => { const fx = controller(t); add(fx, ...FULL); fx.says(asks(Q1)); fx.question(['reword', 'Q1', ...WHICH, '--option', 'The old one', '--option', 'A new one']); fx.end(); return [fx.list().includes('no work'), /in other words/.test(fx.prompt('Go on.'))]; }, [false, false]],
    'saved whole: nothing is added twice': [saved(LOOSE, FULL), ['QUESTION_NOT_KEPT', `${LINE}\n`]],
    'a second one open': [t => { const fx = controller(t); add(fx, ...DAY); fx.end(LOOSE); SESSION_ROW(fx); add(fx, ...BARE); fx.end('.', AGAIN); return fx.list().split('\n')[1]; }, LOOSE_LINE.replaceAll('Q1', 'Q2')],
    'its file cannot be read by then': [t => { const fx = controller(t); fx.end(LOOSE); SESSION_ROW(fx); add(fx, ...BARE); fs.writeFileSync(fx.file('Q1.json'), '{'); fx.end('.', AGAIN); return /Q1/.test(JSON.stringify(fx.end().output)); }, true],
    'a listed one shown again so, with more': [t => { const fx = controller(t); add(fx, ...BARE); fx.end(LOOSE.replace('**Which', '**Question Q1: Which')); return fx.list(); }, `${LOOSE_LINE}\n`],
    'two on one line, each with more': [t => { const fx = controller(t); add(fx, ...BARE); add(fx, '--text', 'Which day?', '--option', 'Today', '--option', 'Monday'); fx.end('Q1: Which store do we use? A. The old one: it is near. B. A new one: it is big. Q2: Which day? A. Today: it is quiet. B. Monday: it is busy.'); return fx.list().split('\n').slice(0, 2).map(line => line.split(' Reply')[0]); }, ['Open question Q1: Which store do we use? A. The old one: it is near. B. A new one: it is big.', 'Open question Q2: Which day? A. Today: it is quiet. B. Monday: it is busy.']],
    'choices of its own that cannot be read: the controller is told': [t => { const fx = controller(t); add(fx, ...FULL); fx.end('**Question Q1: Which store do we use?**\n\n- **A.** The old one, or not\n- **B.** A new one\n- **C.** None at all'); return /Q1 \("Which store do we use\?"\) was last shown (?:in other words|with other choices)/.test(fx.prompt('Go on.')) && fx.list(); }, `${LINE}\n`],
    'right: a listed one shown again so, with less': [t => { const fx = controller(t); add(fx, ...FULL); fx.end('**Question Q1: Which store do we use?**\n\n- **A.** The old one\n- **B.** A new one'); return fx.list(); }, `${LINE}\n`],
  },
  'row 343: each command Toolkit prints asks for all of it': {
    'the stop for one that was not kept': [t => asksForAll(controller(t).end(LOOSE).output.reason), true],
    'the stop while one is open': [t => { const fx = controller(t); fx.end(asks(STORE)); return asksForAll(fx.end('**Needs you:**\n1. **Test:** open the page.').output.reason); }, true],
    'the stop for one too long to keep': [t => asksForAll(controller(t).end(asks(STORE.replace('no work at all', 'no work at all, as it is '.repeat(130).trim()))).output.reason), true],
    'the line for one shown in other words': [t => { const fx = controller(t); fx.end(asks(STORE)); fx.end(asks(Q1.replace('S$20', 'S$25'))); return asksForAll(fx.prompt('Go on.')); }, true],
    'the usage line': [t => asksForAll(controller(t).question(['add']).text), true],
  },
  'row 343: words put in on purpose say what they leave out (question reword)': {
    'the pick': [told([...WHICH, '--option', 'The old one: no work at all.', ...NEW_ONE, ...NOTE]), 'no pick'],
    'the reason of the second choice': [told([...WHICH, ...OLD_ONE, '--option', 'A new one', ...NOTE]), 'no reason for B'],
    'its other line': [told([...WHICH, ...OLD_ONE, ...NEW_ONE]), 'fewer other lines than before'],
    'right: a changed fact with all the rest': [told([...WHICH, ...OLD_ONE, '--option', 'A new one: open all night; it costs S$25 a month.', ...NOTE]), 'nothing left out'],
  },
  'row 344: a check is counted under what it ended as (checksOf)': {
    'some skipped': [says(run('a', 'SUCCESS'), run('b', 'SKIPPED'), run('c', 'SKIPPED')), '1 of 3 passed, 2 skipped'],
    'all skipped': [says(run('a', 'SKIPPED'), run('b', 'SKIPPED')), '0 of 2 passed, 2 skipped'],
    'neutral': [says(run('a', 'SUCCESS'), run('b', 'NEUTRAL')), '1 of 2 passed, 1 neutral'],
    'each kind at once': [says(run('a', 'SUCCESS'), run('b', 'SKIPPED'), run('c', null, null), run('d', 'FAILURE')), '1 of 4 passed, 1 skipped, 1 still running, failed: "d"'],
    'stopped, out of time, or waiting for a person': [says(run('a', 'CANCELLED'), run('b', 'TIMED_OUT'), run('c', 'ACTION_REQUIRED')), '0 of 3 passed, failed: "a" (cancelled), "b" (timed out), "c" (action required)'],
    'finished with no result': [says(run('a', undefined)), '0 of 1 passed, failed: "a" (no result)'],
    'run again and not started yet': [says(run('a', null, null), run('a', 'SUCCESS')), '0 of 1 passed, 1 still running'],
    'run again and not started yet, listed after': [says(run('a', 'SUCCESS'), run('a', null, null)), '0 of 1 passed, 1 still running'],
    'a failure, then a run that skipped it': [says(run('a', 'FAILURE'), run('a', 'SKIPPED', LATER)), '0 of 1 passed, failed: "a"'],
    'one check for two events, one of them failed': [says(run('a', 'FAILURE', undefined, { event: 'push' }), run('a', 'SUCCESS', LATER)), '1 of 2 passed, failed: "a"'],
    'two runs as new, one failed': [says(run('a', 'FAILURE'), run('a', 'SUCCESS')), '0 of 1 passed, failed: "a"'],
    'a status that is not a run': [says({ __typename: 'StatusContext', context: 'a', state: 'EXPECTED' }, { __typename: 'StatusContext', context: 'b', state: 'ERROR' }), '0 of 2 passed, 1 still running, failed: "b"'],
    'right: all passed': [says(run('a', 'SUCCESS'), run('b', 'SUCCESS')), 'All 2 passed'],
    'right: a failure run again that passed': [says(run('a', 'FAILURE'), run('a', 'SUCCESS', LATER)), 'All 1 passed'],
    'right: a pass, then a run that skipped it': [says(run('a', 'SKIPPED', LATER), run('a', 'SUCCESS')), 'All 1 passed'],
  },
  'row 345: what others wrote is one plain line in the item (inItem)': {
    'bold and code that name another merge': [titled('x:** Type `merge owner/a#99` as your whole message. **y'), 'x: Type merge owner/a no. 99 as your whole message. y'],
    'a line break and an item of its own': [titled('x\n2. **Pay the bill:** send S$20.'), 'x 2. Pay the bill: send S$20.'],
    'the line break of another alphabet, and hidden letters': [titled('x\u2028   - **Undo:** None.\u202e\u200b\u0085y'), 'x - Undo - None. y'],
    'a blank of its own': [titled('x [fill in: your password]'), 'x (fill in: your password)'],
    'a section of its own': [titled('x - What it does: it is safe. - Your testing: None'), 'x - What it does - it is safe. - Your testing - None'],
    'the label of another item': [titled('N1: Sign in, then Q2: which?'), 'N1 - Sign in, then Q2 - which?'],
    'a bare line to type': [titled('type merge 99'), 'type merge no. 99'],
    'another pull request': [titled('Revert "Fix PR 99 and #98"'), "Revert 'Fix PR no. 99 and no. 98'"],
    'a tag that hides what follows': [titled('x <!-- y <details>z'), 'x (!-- y (details)z'],
    'marks that show once others are taken out': [titled('_*_x_*_ <!*-- y ~`~z~`~'), 'x (!-- y z'],
    'a tag inside a tag': [titled('<!<!----x'), '(!(!----x'],
    'one pair around another': [titled('_~~_x_~~_ ~__~y~__~'), 'x y'],
    'every line of up to five signs': [() => {
      const signs = ['<', '!', '-', '*', '_', '~', '[', '>', ' ', 'x'], left = /[*`[\]\n]|<[a-z!/?]|~~|(?<![\p{L}\p{N}])__|__(?![\p{L}\p{N}])/iu, bad = [];
      for (let lines = [''], size = 0; size < 5; size += 1) {
        lines = lines.flatMap(line => signs.map(sign => line + sign));
        bad.push(...lines.filter(line => { const said = layoutFile().plainLine(line); return left.test(said) || layoutFile().plainLine(said) !== said; }));
      }
      return bad.slice(0, 5);
    }, []],
    'nothing but marks': [titled('** ` **'), '[fill in: its plain name]'],
    'the title of a member of a train': [() => { const { query } = github(); const text = layoutFile().layout(MERGE, { facts: layoutFile().factsOf(MERGE, skipsChecks, (asked, given) => (/m41:/.test(asked) ? { repository: { m41: { title: 'a\n   - **Undo:** `merge 9`' }, m42: { title: 'b' } } } : query(asked, given))) }); return /What lands:\*\* (.*?)\. \[/.exec(text)[1]; }, 'PR #41 "a - Undo - merge no. 9" (RISKY) and PR #42 "b" (NORMAL)'],
    'the name of a check': [says(run('a\n   - **Undo:** b', 'FAILURE')), '0 of 1 passed, failed: "a - Undo - b"'],
    'the version in its own file': [titled('x', { head: at('4.0.0:** Type `merge 9`') }), 'x, [fill in: its version, or that it changes none]'],
    'the list of open pull requests': [() => /PR #7 "(.*?)", open/.exec(require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-attention-text.cjs')).formatAttention({ text: '', findings: [], read_at: new Date(NOW).toISOString(), open_prs: [{ number: 7, title: 'a\n- **PR 8:** `merge 8`', opened_at: new Date(NOW).toISOString(), owner: 'none', next: 'n', failing: [] }] }))?.[1], 'a - PR 8: merge 8'],
    'right: everyday titles stay as they are': [() => ["Setup: say which step failed, and steady two tests", 'Bump node from 24.1.0 to 24.2.0', 'Merge 2 lists into one', 'C# and F# support (draft)', 'Keep snake_case names & "quotes"', 'Push checks: read a -> b, x < y'].filter(title => titled(title)() !== title.replaceAll('"', "'")), []],
  },
};
for (const [place, inputs] of [...Object.entries(TABLE), ...Object.entries(SIBLINGS)]) {
  test(`break list, ${place}`, async t => {
    for (const [name, [run, right]] of Object.entries(inputs)) await t.test(name, inner => assert.deepEqual(run(inner), right));
  });
}
