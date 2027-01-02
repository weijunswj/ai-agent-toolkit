'use strict';

// What of a controller's Needs you list is kept as a step of the owner's, and when two are one (#1808 row 308, the first
// review of PR 2353). Four rules, each with every way to break it that was found, and the right cases a rule could stop:
//
// 1. A step is kept with everything it says, and two are one only when all of that is the same.
// 2. A step programme state holds is shown once, under its record, and is gone with it.
// 3. Only what stands on the owner's own list is a step, and what stands under a step is part of it.
// 4. A Needs-you heading is read however it is written.
//
// `right` is the answer, written before the run. The first tests start the real turn-end check, the tables its list.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { needsYouLists } = require('../scripts/toolkit-needs-you-list.cjs');
const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
const { questionsIn } = require('../scripts/toolkit-owner-questions.cjs');
const { OwnerSteps } = require('../scripts/toolkit-owner-steps.cjs');
const { SESSION, NOW, iso } = require('./support/owed-check-fixture.cjs');
const { controller, shown } = require('./support/owner-lists-fixture.cjs');

const T = '```';
const [HAND, TONE, WARN, DOWN] = [[0x1F64B], [0x1F3FD], [0x26A0, 0xFE0F], [0x1F447]].map(points => String.fromCodePoint(...points));
const needs = (...items) => `**Needs you:**\n${items.map((text, index) => `${index + 1}. ${text}`).join('\n')}`;
const code = (command, { language = 'powershell', pad = '   ' } = {}) => `**Run this in your terminal:**\n${pad}${T}${language}\n${command.split('\n').map(line => pad + line).join('\n')}\n${pad}${T}`;
const list = fx => fx.step(['list']).text.trim().split('\n');

// ---- through the real check ----

test('red-first: a step keeps the command in its code block, and two steps with other commands stay two', t => {
  const fx = controller(t);
  fx.end(needs(code('claude login'), code('gh auth refresh')));
  assert.deepEqual(shown(fx.end('.')), ['Waiting on you: N1: Run this in your terminal: (powershell) `claude login`', 'Waiting on you: N2: Run this in your terminal: (powershell) `gh auth refresh`']);
  // Another command under N1's own label and title is another step, and it is said.
  const other = fx.end(needs(code('npm login').replace('**Run', '**N1: Run'), code('gh auth refresh').replace('**Run', '**N2: Run')));
  assert.equal(other.outcome, 'STEP_DROPPED');
  assert.match(other.output.reason, /carries the label N1, which is not its own: N1 is closed, or stands for other words\. It is kept as N3/);
  // The command that adds one by hand keeps its lines too.
  fx.step(['add', '--text', `Copy these: in order\n${T}\nfirst  one\nsecond\n${T}`]);
  assert.equal(list(fx).at(-1), 'N4: Copy these: in order `first  one` `second`');
});

const HELD = {
  uat: { issue: 7, kind: 'uat', pr: 9, at_head: null, needs: null },
  merge: { issue: 7, kind: 'decision', merge: true, pr: 9, at_head: null, needs: null },
  decision: { issue: 7, kind: 'decision', pr: 9, at_head: null, needs: null },
  close_ok: { issue: 7, kind: 'close_ok', pr: 9, at_head: null, needs: null },
};
const TITLES = { uat: 'Test #7', merge: 'Merge OK #7', decision: 'Decide #7', close_ok: 'Close #7' };
for (const [kind, step] of Object.entries(HELD)) test(`red-first: a held step (${kind}) is asked for by its exact title, shown once, and gone once recorded`, t => {
  const fx = controller(t);
  // Named a turn before programme state holds it.
  fx.end(needs(`**${TITLES[kind]}:** as the card says.`), { stop_hook_active: true });
  fx.net([], [step]);
  const stop = fx.end();
  assert.ok(stop.output.reason.includes(`\n- **${TITLES[kind]}:** <what they do>`), stop.output.reason);
  assert.doesNotMatch(stop.output.reason, /in your own words/);
  assert.equal(shown(fx.end(needs(`**${TITLES[kind]}:** as the card says.`), { stop_hook_active: true })).length, 1);
  assert.deepEqual(list(fx), [`N1: ${TITLES[kind]}: as the card says. (programme state holds it)`]);
  fx.net([], []);
  assert.deepEqual(fx.end(), { outcome: 'NOTHING_OWED', output: null });
  assert.deepEqual(list(fx), ['No open steps.']);
});

test('red-first: a copy of a held step is shown while what programme state holds cannot be read, and still ends with it', t => {
  const fx = controller(t);
  fx.end(needs('**Merge PR #9:** tap Merge on the card.'), { stop_hook_active: true });
  fx.net([], [HELD.merge]);
  fx.end('.', { stop_hook_active: true });
  fx.net([], null);
  assert.deepEqual(shown(fx.end('.', { stop_hook_active: true })), ['Waiting on you: N1: Merge PR #9: tap Merge on the card.']);
  fx.net([], []);
  assert.deepEqual(shown(fx.end()), []);
});

test('red-first: an item that only points at the app\'s question box is the question, kept once', t => {
  const fx = controller(t);
  const box = { type: 'assistant', sessionId: SESSION, timestamp: iso(NOW), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'w', name: 'mcp__ccd_turn__wrap_up', input: { recap: 'x', ask: 'Which store do we use?', actions: [{ label: 'The old one' }, { label: 'A new one' }] } }] } };
  fx.end(needs('**Pick a store:** tap a button below.'), {}, box);
  assert.deepEqual(list(fx), ['No open steps.']);
  assert.match(fx.list(), /^Open question Q1: Which store do we use\?/);
});

// ---- the tables ----

// The steps kept after a turn end of each reply, without their labels; `held` as programme state has them.
function kept(...replies) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-steps-'));
  try {
    const steps = new OwnerSteps({ folder, repository: 'acme/app', nowMs: NOW });
    for (const reply of replies) steps.atTurnEnd(typeof reply === 'string' ? { reply } : reply);
    return steps.read().open.map(entry => entry.step);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}
const items = (...texts) => kept(needs(...texts));
const holds = (...held) => item => kept({ reply: needs(item), held }).length;
const [uat, merge, decision, close] = [HELD.uat, HELD.merge, HELD.decision, HELD.close_ok].map(step => holds(step));
const S = '**Sign in:** open it.';
const under = (heading, lines = '1. The build of #7.', gap = '\n\n') => kept(`${needs(S)}${gap}${heading}\n${lines}`);
const headed = heading => kept(`${heading}\n1. ${S}`).length;
const ONE = ['Sign in: open it.'];
const each = (texts, run) => texts.map(text => run(text));

const TABLE = {
  'a step says less than it did (shapedStep, needsYouLists)': [
    ['a code block after an empty line', () => items(`**Run it:**\n\n   ${T}\n   claude login\n   ${T}`), ['Run it: `claude login`']],
    ['a code block with no indent', () => items(`**Run it:**\n${T}bash\nclaude login\n${T}`), ['Run it: (bash) `claude login`']],
    ['a tilde fence, and one never closed', () => [...items('**Run it:**\n~~~\na b\n~~~'), ...items(`**Run it:**\n${T}\na b`)], ['Run it: `a b`', 'Run it: `a b`']],
    ['two commands, then words', () => items(`${code('npm  ci\nnpm start', { language: '' })}\n\n   Then tap Allow.`), ['Run this in your terminal: `npm  ci` `npm start` Then tap Allow.']],
    ['a command that ends in a backtick, or holds bold marks', () => items(code('a `\n  --b\npython __init__.py **x**', { language: '' })), ['Run this in your terminal: `` a ` `` `  --b` `python __init__.py **x**`']],
    ['a number inside the code, and an item after it', () => items(`**Paste it:**\n   ${T}\n1. x\n   ${T}`, S), ['Paste it: `1. x`', ...ONE]],
    ['its words as a paragraph after an empty line', () => items('**Sign in:**\n\nOpen store.example.com and sign in.'), ['Sign in: Open store.example.com and sign in.']],
    ['two paragraphs, one with a colon and an address', () => items('**Sign in:**\n\nThe address:\n\nstore.example.com\n\nThen tap Allow.'), ['Sign in: The address: store.example.com Then tap Allow.']],
    ['a paragraph that leads to a block', () => items(`**Sign in:**\n\nIn PowerShell:\n\n${T}\nx\n${T}`), ['Sign in: In PowerShell: `x`']],
    ['bullets and a quote after an empty line', () => items('**Bring these:**\n\n- your card\n- your phone\n\n> not the old one'), ['Bring these: - your card - your phone > not the old one']],
    ['names with double underscores and stars', () => items('Set MY__KEY and __x__ in releases/** and v1/**.'), ['Set MY__KEY and x in releases/** and v1/**.']],
    ['a code block four spaces in, and one under a sub-step', () => items(code('claude login', { pad: '    ' }), `**Sign in:**\n   1. Run it:\n      ${T}\n      gh  auth\n      ${T}\n   2. Tap Allow.`), ['Run this in your terminal: (powershell) `claude login`', 'Sign in: 1. Run it: `gh  auth` 2. Tap Allow.']],
    ['a line break Markdown does not end a line on, inside code', () => items(code([0x85, 0x2028, 0xB, 9].map(point => `a${String.fromCodePoint(point)}b`).join(''), { language: '' })), ['Run this in your terminal: `a ba ba ba b`']],
    ['three ticks around words open no block', () => items('**Run it:**\n```npm start```', S), ['Run it: ```npm start```', ...ONE]],
    ['spaces inside backticks', () => items('Type `a  b`.'), ['Type `a  b`.']],
  ],
  'two steps become one (keptAs)': [
    ['letter case', () => items('Set apiKey.', 'Set APIKEY.').length, 2],
    ['letter case in a title under one label', () => kept(needs('**Set apiKey:** in Settings.'), needs('**N1: Set APIKEY:** in Settings.')).length, 2],
    ['a command, over two turns', () => kept(needs(code('claude login')), needs(code('gh auth refresh'))).length, 2],
    ['one line more of code', () => items(code('a'), code('a\nb')).length, 2],
    ['the same command for another shell', () => items(code('a'), code('a', { language: 'bash' })).length, 2],
    ['a later paragraph', () => items('**Sign in:** open it.\n\n   Use the work account.', '**Sign in:** open it.\n\n   Use your own account.').length, 2],
    ['inline code against plain words', () => items('Type `ON`.', 'Type ON.').length, 2],
    ['spaces inside code', () => items(code('a  b'), code('a b')).length, 2],
    ['one label on two items of a list', () => kept(needs('**Sign in:** open a.'), needs('**N1: Sign in:** open a.', '**N1: Sign in:** open b.')), ['Sign in: open a.', 'Sign in: open b.']],
    ['one label on two items, both in new words', () => kept(needs('**Sign in:** open a.'), needs('**N1: Sign in:** open b.', '**N1: Sign in:** open c.')), ['Sign in: open b.', 'Sign in: open c.']],
    ['one step under another\'s label, their titles the same', () => kept(needs('**Sign in:** open a.', '**Sign in:** open b.'), needs('**N1: Sign in:** open b.')), ['Sign in: open a.', 'Sign in: open b.']],
    ['right: the same step again, its lines and bold laid out another way', () => kept(needs('**Sign in:** open\n   it.'), needs('Sign in: open it.')).length, 1],
    ['right: the same command again, indented another way', () => kept(needs(code('a\n  b')), needs(code('a\n  b', { pad: '' }))).length, 1],
    ['right: its own label and title, in new words', () => kept(needs(S), needs('**N1: Sign in:** use the new page.')), ['Sign in: use the new page.']],
    ['right: relisted as the stop prints it', () => kept(needs(code('claude login')), needs('**N1: Run this in your terminal:** (powershell) `claude login`')).length, 1],
  ],
  'a held step is kept as well (toolkit-owner-held-steps.cjs)': [
    ['a merge', () => each(['**Merge PR #9:** tap Merge on the card.', '**Merge PR 9**', 'Merge https://github.com/acme/app/pull/9.', '**Your merge OK for PR 9:** tap Merge.', '**Merge OK owed on #7 (PR #9):** tap Merge.', '**PR #9:** tap Merge on the card.', '**PR 9 is ready to merge:** say yes.', '**Approve PR #9:** tap Merge.', '**Say yes to merging pull request 9:** on the card.', '**Merge OK #7 (PR #9):** open the page and sign in.', '**Land PR 9:** tap Merge.'], merge), Array(11).fill(0)],
    ['a test', () => each(['**Test the new installer (#7):** type setup toolkit in a new chat.', '**Your test of #7 on PR #9:** sign in, then open the page.', '**Try PR 9:** open the page.', '**The installer test (#7):** open it.', '**The new installer (#7):** try it in a new chat.', '**Test the installer:** open it (#7).', '**PR 9 needs your test:** open it.', '**Test the sign-in page (#7):** open it.'], uat), Array(8).fill(0)],
    ['a decision', () => each(['**Decide #7:** pick a store.', '**A decision on #7 (PR #9):** old or new.', '**Pick a store (#7):** old or new.', '**Decide between the old and the new store for #7**', '**Your call on #7:** old or new.'], decision), Array(5).fill(0)],
    ['a close', () => each(['**Close #7:** say yes.', '**Your OK to close #7 (PR #9 merged):** say yes.', '**OK to close task 7:** say yes.', '**Close issue #7**'], close), Array(4).fill(0)],
    ['right: an own step that only mentions it', () => each(['**Sign in to the store so PR 9 can deploy:** open it.', '**Sign in for the #7 test:** open it.', '**Pay the bill for #7:** use the card.', '**Turn on Sync:** PR 9 needs it to merge.', '**Unlock the #7 test:** open it.'], item => merge(item) + uat(item)), Array(5).fill(2)],
    ['right: the same words for another thing', () => [
      ...each(['**Undo the PR 9 merge:** tap Revert.', '**Do not merge PR 9:** leave it.', '**Merge conflict on PR 9:** say which side wins.', '**Merge settings for PR 9:** open them.', '**Merge PR 9 in the shop repository:** tap Merge.', '**Merge https://github.com/other/shop/pull/9:** tap Merge.', '**Merge other/shop#9:** tap Merge.', '**Approve the deploy of PR 9:** say yes.'], merge),
      ...each(['**Test account for #7:** make one.', '**Test key for #7:** type it in the app.', '**Try again to sign in for #7:** open it.', '**The sign-in for #7:** open it.'], uat),
      ...each(['**Call the bank about #7:** ask for the code.', '**Answer the email about #7:** say yes.', '**Pick up the card for #7:** at the desk.', '**Check the #7 decision:** read it.', '**The account for #7:** pick the work one.'], decision),
      ...each(['**Close the old store account (#7):** open it.', '**Close the tab for #7:** then tell me.'], close)], Array(19).fill(1)],
    ['the held one, in more words', () => [
      ...each(['**Merge the login fix (PR #9):** tap Merge on the card.', '**Merge login fix (PR 9):** tap Merge.', '**Merge acme/app#9:** tap Merge.', '**The login fix (PR 9):** tap Merge on the card.', '**Merge PR 9 now:** tap Merge.'], merge),
      ...each(['**Test the installer and the page (#7):** open both.', '**Test login page (#7):** open it.', '**Test PR 9 on your phone:** open it.'], uat),
      ...each(['**Close the installer task (#7):** say yes.', '**Close #7 as done:** say yes.'], close),
      ...each(['**The store for #7:** pick one.', '**Choose the store for #7:** old or new.'], decision)], Array(12).fill(0)],
    ['right: more than the held one', () => each(['**Merge PR 9 and sign in:** open it.', '**Merge PR 9:** sign in to the host first, then tap Merge.', '**Merge PR 9, then test #7:** open it.', '**Merge PR 9 and PR 10:** tap Merge.', '**Merge PRs 9 and 10:** tap Merge.', '**Merge PR 9:** then install the update.'], merge), Array(6).fill(1)],
    ['right: another number, or none', () => each(['**Merge PR 10:** tap Merge.', '**Merge PR #7:** tap Merge.', '**Merge the page:** tap Merge.', '**Merge PR 90:** tap Merge.', '**Merge task 9:** tap Merge.'], merge), Array(5).fill(1)],
    ['right: another kind', () => [merge('**Test PR 9:** open it.'), uat('**Merge PR 9:** tap Merge.'), decision('**Close #7:** say yes.'), close('**Decide #7:** old or new.')], [1, 1, 1, 1]],
    ['a copy ends with its record, beside an own step that stays', () => kept(needs('**Merge PR 9:** tap Merge.', S), { reply: '.', held: [HELD.merge] }, { reply: '.', held: [] }), ONE],
    ['a copy ends though another step is held for the task', () => kept(needs('**Merge PR 9:** tap Merge.'), { reply: '.', held: [HELD.merge, HELD.uat] }, { reply: '.', held: [HELD.uat] }), []],
    ['right: a copy no record came for stays', () => kept(needs('**Merge PR 9:** tap Merge.'), { reply: '.', held: [] }, { reply: '.', held: [HELD.uat] }).length, 1],
    ['the question box in other words', () => each(['**Pick a store:** choose one of the options below.', '**The store:** answer the question below.', '**Pick a store:** use the box at the end of this turn.', '**Which store:** pick one in the card below.'], item => items(item).length), Array(4).fill(0)],
    ['right: a button that is no question box', () => each(['**Allow it:** tap the button in the app.', '**Sign in:** open it, then tap a button below.', '**Pay:** tap the button below the amount.'], item => items(item).length), [1, 1, 1]],
  ],
  'what is no step is kept (needsYouLists, endsList)': [
    ['sub-steps, indented three, two and four, and under a bold number', () => [items('**Sign in:**\n   1. Open it.\n   2. Tap it.', '**Pay:** use the card.').length, items('**Sign in:**\n  1. Open it.\n  2. Tap it.', '**Pay:** x.').length, items('**Sign in:**\n    1. Open it.', '**Pay:** x.').length, kept('**Needs you:**\n**1. Sign in:**\n   1) Open it.\n   2) Tap it.\n**2. Pay:** x.').length], [2, 2, 2, 2]],
    ['a sub-step is kept with its step', () => items('**Sign in:**\n   1. Open it.\n\n   2. Tap it.'), ['Sign in: 1. Open it. 2. Tap it.']],
    ['eleven steps with sub-steps', () => kept(`**Needs you:**\n${Array.from({ length: 11 }, (_, at) => `${at + 1}. Do ${at}.\n   1. Open it.`).join('\n')}`).length, 11],
    ['a plain heading', () => each(['What I did:', 'Running now:', 'Running now (2):', 'What landed this week:', 'Done while you slept:', 'Still open:', 'Open pull requests:', 'What I did'], heading => under(heading).length), Array(8).fill(1)],
    ['a bold heading', () => each(['**Running now**', '**Running now** (1):', '**Running now (1)**', '__Running now__', '**Running now**:', '**What landed today:** two things.', '**Status:** all green.'], heading => under(heading).length), Array(7).fill(1)],
    ['no empty line before it', () => each(['What I did:', '**Running now:**', '**What landed today:** two things.'], heading => under(heading, '1. The build.', '\n').length), [1, 1, 1]],
    ['an empty line behind it, bullets, or a number that goes on', () => [under('**Running now**', '\n1. The build.'), under('What I did:', '- Built it.\n- Tested it.'), under('**Running now:**', '2. The build.')], [ONE, ONE, ONE]],
    ['words behind it', () => under('What I did:', '\nBuilt the page and tested it.'), ONE],
    ['an underlined heading', () => [under('What I did\n---'), under('What I did\n===')], [ONE, ONE]],
    ['a report in a sentence', () => under('Here is what landed today.'), ONE],
    ['nothing is owed', () => each(['**Needs you:** nothing right now.\n\nWhat I did:\n1. Built it.', '**Needs you:** nothing.\n1. Built it.', '**Needs you: nothing right now.**\n\n1. Built it.', 'Needs you: none\n\n**Done:**\n1. Built it.', '**Needs you:** no steps today.\n1. Built it.'], reply => kept(reply).length), Array(5).fill(0)],
    ['the landing notice, the sum-up, and a lone dot', () => each(['**ELI5:** you sign in, then I ship it.', 'PR 2061 landed under task auto-merge: undo with a revert.', '**Landed:** PR 2061, the lane rule.', 'Merge train 2350 landed: two fixes.', '.'], text => under(text, '')), Array(5).fill(ONE)],
    ['right: a heading that reads as the step\'s own is named, not taken for a report', () => each(['**Careful:** use the work account.', '**Then run this:**', 'Once you are in, do this:', 'What you need:'], text => needsYouLists(`${needs(S)}\n\n${text}\n\n   - x`)[0].aside.join(' ')), ['**Careful:** use the work account. - x', '**Then run this:** - x', 'Once you are in, do this: - x', 'What you need: - x']],
    ['right: a heading inside the owner\'s list', () => [under('**Later today:**', '2. **Pay:** x.').length, under('For the store:', '2. **Pay:** x.').length, kept('**Needs you:**\n\n**Today:**\n1. **Sign in:** open it.').length], [2, 2, 1]],
    ['right: details under a heading of their own, then the next item', () => each(['**Details:**', 'Done when:', '**What it changes:** two keys.'], heading => under(heading, '- One.\n- Two.\n\n2. **Pay:** use the card.').length), [2, 2, 2]],
    ['right: "nothing but" is a list', () => kept(`**Needs you:** nothing but this:\n1. ${S}`), ONE],
    ['right: a sloppy indent that goes on with the numbers', () => kept(`**Needs you:**\n1. ${S}\n 2. **Pay:** x.`).length, 2],
    ['right: every item numbered 1', () => kept(`**Needs you:**\n1. ${S}\n1. **Pay:** x.\n\n1. **Read:** y.`).length, 3],
  ],
  'a heading is not read (needsYouRest)': [
    ['a count', () => each(['**Needs you (1):**', '**Needs you** (1):', '**Needs you (2 steps):**', '## Needs you (1)', 'Needs you (1):', '**Needs you: 1**', '**Needs you - 2:**', '**Needs you [2]**'], headed), Array(8).fill(1)],
    ['"now"', () => each(['**Needs you now:**', '**Needs you right now:**', '**Needs you now (2):**', '### Needs you now', 'Needs you now:', '**Needs you today:**'], headed), Array(6).fill(1)],
    ['no colon', () => each(['**Needs you**', '__Needs you__', 'Needs you', '**NEEDS YOU**'], headed), Array(4).fill(1)],
    ['an emoji', () => each([`## ${HAND} Needs you`, `${HAND} **Needs you:**`, `**${HAND}${TONE} Needs you:**`, `**${WARN} Needs you now**`, `**Needs you ${DOWN}:**`], headed), Array(5).fill(1)],
    ['right: words that only start so', () => each(['Needs you to merge it.', '**Needs you to merge it**', 'Needs youth:', '**Needs you** to merge it.', 'The **Needs you:** list', 'Needs you now to merge.', 'Needs you 2 days a week.'], headed), Array(7).fill(0)],
    ['one of them with nothing under it goes back', () => each(['**Needs you now:**\n.', '**Needs you (0)**', '**Needs you: nothing right now.**', '**Needs you:**\n\n**Running now:**\n1. The build.'], text => ownerFormat.emptyNeedsYou(text)), Array(4).fill(true)],
    ['its questions are on the owner\'s list', () => each(['**Needs you now (1)**', `${HAND} **Needs you:**`], heading => questionsIn(`${heading}\n1. **Question: Which store?**\n   - **A. Old:** simpler.\n   - **B. New:** faster.`)[0].owner), [true, true]],
  ],
};
for (const [place, inputs] of Object.entries(TABLE)) for (const [what, run, right] of inputs) test(`${place}: ${what}`, () => assert.deepEqual(run(), right));

test('the list is read in time however long a line or a reply is', () => {
  const size = 60000;
  const hostile = { headings: `**Needs you:**\n${'What I did:\n\n'.repeat(size / 10)}`, 'empty lines': `${needs(S)}${'\n'.repeat(size)}x`, stars: needs('**'.repeat(size)), ticks: needs('` '.repeat(size)), emoji: `${HAND.repeat(size)}x`,
    spaces: `**Needs you:**${' '.repeat(size)}x`, 'spaces behind another heading': `**Waiting on you:**${' '.repeat(size)}x\n- ${S}`, 'tabs behind another heading': `**Your steps:**${'\t'.repeat(size)}x\n- ${S}`, numbers: needs(`Merge ${'#7 '.repeat(size)}`), words: needs('Merge PR 9 then '.repeat(60)) };
  for (const [name, reply] of Object.entries(hostile)) {
    const started = process.hrtime.bigint();
    kept({ reply, held: [HELD.merge] });
    assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 5000, name);
  }
});
