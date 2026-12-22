'use strict';

// The one owner question shape (toolkit-owner-format.cjs): a numbered, bold question as a real Markdown
// list item, then one nested bullet per choice, best first, letter, label and "(recommended)" in bold,
// then a short plain reason. It refuses a question that would break that shape.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { OwnerFormat, OwnerFormatError, REPLY_NOTES, ownerFormat } = require(path.join(__dirname, '..', 'scripts', 'toolkit-owner-format.cjs'));
const hostile = require('./support/hostile-inputs.cjs');

const AUTO_MERGE = {
  text: 'Turn on task auto-merge with merge trains?',
  choices: [
    { label: 'Yes', recommended: true, reason: 'a reviewed task pull request with green checks lands on its own in a merge train, and you get a notice after.' },
    { label: 'No', reason: 'each one waits for your approval.' },
  ],
};

test('a question is a numbered bold list item with one bold-lettered bullet per choice and its reason', () => {
  assert.deepEqual(ownerFormat.questionLines(AUTO_MERGE), [
    '1. **Question: Turn on task auto-merge with merge trains?**',
    '   - **A. Yes (recommended):** a reviewed task pull request with green checks lands on its own in a merge train, and you get a notice after.',
    '   - **B. No:** each one waits for your approval.',
  ]);
  assert.equal(ownerFormat.questionText({ ...AUTO_MERGE, number: 2 }).split('\n')[0], '2. **Question: Turn on task auto-merge with merge trains?**');
  // No recommendation is allowed; then no choice is marked.
  assert.doesNotMatch(ownerFormat.questionText({ ...AUTO_MERGE, choices: AUTO_MERGE.choices.map(({ recommended, ...choice }) => choice) }), /recommended/);
  // No line is a plain indented line: each is the question item or a nested bullet.
  for (const line of ownerFormat.questionLines(AUTO_MERGE)) assert.match(line, /^(?:\d+\. \*\*Question: |   - \*\*[A-H]\. )/);
  assert.ok(new OwnerFormat().questionLines(AUTO_MERGE).length === 3, 'a fresh formatter gives the same shape');
});

test('a question that would break the shape is refused, never printed', () => {
  const refused = [
    [{ ...AUTO_MERGE, text: 'Turn it on' }, /question mark/],
    [{ ...AUTO_MERGE, number: 0 }, /whole number/],
    [{ ...AUTO_MERGE, choices: [AUTO_MERGE.choices[0]] }, /2 to 8 choices/],
    [{ ...AUTO_MERGE, choices: [AUTO_MERGE.choices[1], AUTO_MERGE.choices[0]] }, /recommended choice comes first/],
    [{ ...AUTO_MERGE, choices: [AUTO_MERGE.choices[0], { ...AUTO_MERGE.choices[1], recommended: true }] }, /At most one/],
    [{ ...AUTO_MERGE, choices: [AUTO_MERGE.choices[0], { label: 'No', reason: '' }] }, /reason is empty/],
  ];
  for (const [spec, message] of refused) assert.throws(() => ownerFormat.questionLines(spec), error => error instanceof OwnerFormatError && message.test(error.message), JSON.stringify(spec));
});

test('owner text that is not a question is short bold-labelled bullets under an optional bold heading (INT-TK421-1481)', () => {
  assert.deepEqual(ownerFormat.pointLines({ heading: 'Governance is off for example-owner/example-repo.', points: [
    { label: 'Effect', text: 'the programme file and the Toolkit checks are gone from the default branch.' },
    { label: 'Kept:', text: 'the store, parent issue and its tasks.' },
  ] }), [
    '**Governance is off for example-owner/example-repo.**',
    '- **Effect:** the programme file and the Toolkit checks are gone from the default branch.',
    '- **Kept:** the store, parent issue and its tasks.',
  ]);
  assert.deepEqual(ownerFormat.pointLines({ points: [{ label: 'One', text: 'a. b.' }] }), ['- **One:** a. b.'], 'no heading, two sentences');
  // A long point is printed, never refused at run time; longLines finds it for the tests.
  const long = ownerFormat.pointLines({ points: [{ label: 'Checks', text: 'One. Two. Three.' }] });
  assert.deepEqual(ownerFormat.longLines(long.join('\n')), long);
  for (const [spec, message] of [
    [{ points: [] }, /at least one point/],
  ]) assert.throws(() => ownerFormat.pointLines(spec), error => error instanceof OwnerFormatError && message.test(error.message), JSON.stringify(spec));
});

test('a line of plain prose over two sentences is found; headings, bullets, numbered items, tables and code are not', () => {
  const long = 'Nothing changed. Type it again. Then wait.';
  assert.deepEqual(ownerFormat.longLines(['**Heading.** One. Two.', long, '- **A:** One. Two. Three.', '1. **Question: x?**', '| a. b. c. |', '```', 'one. two. three.', '```', 'One. Two.'].join('\n')), [long, '- **A:** One. Two. Three.']);
  assert.deepEqual(ownerFormat.longLines('Version 3.223.0 is on https://example.com/a.b. It runs.'), [], 'dots inside words and versions are not sentence ends');
});

test('text read from GitHub never breaks the shape: a ** pattern shows as itself, a line break folds, a quoted name is no sentence', () => {
  const reason = 'Toolkit changes the repository\'s own ruleset "Release. Rules" (it covers the default branch and releases/**/*), then reads each one back. Nothing else changes.';
  const lines = ownerFormat.questionLines({ number: 2, text: 'Fix the drifted\nGitHub settings?', choices: [{ label: 'Yes', recommended: true, reason }, { label: 'No', reason: 'nothing is written.' }] });
  assert.equal(lines[0], '2. **Question: Fix the drifted GitHub settings?**');
  assert.equal(lines[1], '   - **A. Yes (recommended):** Toolkit changes the repository\'s own ruleset "Release. Rules" (it covers the default branch and releases/\\*\\*/\\*), then reads each one back. Nothing else changes.');
  // A code span keeps its text; bold written by hand is escaped, never rendered.
  assert.deepEqual(ownerFormat.questionLines({ text: 'Keep `a/**` as it is?', choices: [{ label: '**Yes**', reason: 'x.' }, { label: 'No', reason: 'y.' }] }),
    ['1. **Question: Keep `a/**` as it is?**', '   - **A. \\*\\*Yes\\*\\*:** x.', '   - **B. No:** y.']);
  // Points take outside text the same way: a quoted name is no sentence, ** is escaped, a line break folds.
  assert.deepEqual(ownerFormat.pointLines({ heading: 'Two\nlines', points: [{ label: '**Check**', text: '"lint. test" is required. It runs first.' }] }),
    ['**Two lines**', '- **\\*\\*Check\\*\\*:** "lint. test" is required. It runs first.']);
});

test('a long reason is never refused at run time; longLines finds it for the tests, quoted names and code spans aside', () => {
  // A required check named "Build. Test" (data from GitHub) never stops the page.
  const lines = ownerFormat.questionLines({ text: 'Bring the programme file up to date?', choices: [
    { label: 'Yes', recommended: true, reason: 'one pull request adds the "Build. Test" check. Nothing else changes, and it applies only after you merge it.' },
    { label: 'No', reason: 'One. Two. Three.' },
  ] });
  assert.deepEqual(ownerFormat.longLines(lines.join('\n')), ['   - **B. No:** One. Two. Three.']);
  assert.deepEqual(ownerFormat.longLines(['**Programme file:** One. Two. Three.', '- **A:** One. Two. Three.', '**Heading. With. Dots.**', '| a. b. c. |', '# A. B. C.', '```', 'one. two. three.', '```', 'One. Two.', 'Name `a. b. c.` here.'].join('\n')),
    ['**Programme file:** One. Two. Three.', '- **A:** One. Two. Three.'], 'a bold-led paragraph is checked; a line bold as a whole, a table, a heading and code are not');
});

test('every line break folds, an escaped backslash before ** stays plain, and a long run of spaces is read in linear time', () => {
  const cp = code => String.fromCharCode(code);
  const choices = [{ label: 'Yes', reason: 'x.' }, { label: 'No', reason: 'y.' }];
  for (const code of [0x0d, 0x0a, 0x85, 0x2028, 0x2029]) {
    assert.equal(ownerFormat.questionLines({ text: `Fix${cp(code)}it?`, choices })[0], '1. **Question: Fix it?**', code.toString(16));
  }
  // Two backslashes then **: each * still gets its own escape, so nothing turns into emphasis.
  assert.equal(ownerFormat.questionLines({ text: 'Keep it?', choices: [{ label: 'Yes', reason: 'a \\\\**b\\\\** c.' }, choices[1]] })[1], '   - **A. Yes:** a \\\\\\*\\*b\\\\\\*\\* c.');
  // An already escaped * keeps its one backslash.
  assert.equal(ownerFormat.questionLines({ text: 'Keep it?', choices: [{ label: 'Yes', reason: 'a \\*b.' }, choices[1]] })[1], '   - **A. Yes:** a \\*b.');
  hostile.quick(assert, text => ownerFormat.questionLines({ text, choices }), `a${" ".repeat(100000)}b?`, 1000);
});

// #1808 row 59 (owner, 13 Dec 2026): with no owner step the turn-end reply is a bare "." with no heading; the
// controller printed a **Needs you:** heading over a "." on nearly every automated turn.
test('row 59: a Needs-you heading with no numbered item under it is found; one with items, prose and code are not', () => {
  const empty = [
    ['the heading over a "."', '**Needs you:**\n.'],
    ['the heading alone', '**Needs you:**'],
    ['the heading and a word on its line', '**Needs you:** nothing.'],
    ['the colon after the bold', '**Needs you**: none'],
    ['a plain heading', 'Needs you: nothing right now.'],
    ['a Markdown heading without a colon', '## Needs you\n\nNothing is yours.'],
    ['underscore bold, any case', '__needs you:__\n\n.'],
    ['status, then the heading with bullets only', 'PR 2061 merged.\n\n**Needs you:**\n- **Merge PR 2061:** tap Merge.'],
    ['items under a later heading do not count', '**Needs you:**\n\n## Done\n1. **Landed:** PR 2061.'],
    ['a number inside the bold with no text', '**Needs you:**\n**1.** '],
    ['a second, empty heading', '**Needs you:**\n1. **Merge PR 2061:** tap Merge.\n\n**Needs you:**'],
  ];
  for (const [why, message] of empty) assert.equal(ownerFormat.emptyNeedsYou(message), true, why);
  const fine = [
    ['a Needs you list', '**Needs you:**\n1. **Merge PR 2061:** tap Merge on the card.'],
    ['an item on the heading line', '**Needs you:** 1. **Merge PR 2061:** tap Merge.'],
    ['a ")" item after a blank line', '**Needs you:**\n\n1) **Test it:** open the page.'],
    ['the number inside the bold (row 249)', '**Needs you:**\n**1. Merge PR 2061:** tap Merge.'],
    ['the number inside underscores, ")"', '**Needs you:**\n__1) Merge PR 2061:__ tap Merge.'],
    ['the number bold on its own', '**Needs you:**\n**1.** Merge PR 2061: tap Merge.'],
    ['the number inside the bold, on the heading line', '**Needs you:** **1. Merge PR 2061:** tap Merge.'],
    ['a bare "."', '.'],
    ['prose that starts with the words', 'Needs you to tap Merge once CI is green.'],
    ['the words inside a line', 'The reply is only a **Needs you:** list or a ".".'],
    ['a longer word', 'Needs youth: no.'],
    ['an unclosed bold', '**Needs you to merge it**'],
    ['the heading inside fenced code', 'The shape:\n```\n**Needs you:**\n```'],
    ['no reply text', undefined],
  ];
  for (const [why, message] of fine) assert.equal(ownerFormat.emptyNeedsYou(message), false, why);
  // replyNote: the empty heading first (it breaks both rules over a "."), then a "." after other text.
  assert.deepEqual(ownerFormat.replyNote('**Needs you:**\n.'), { outcome: 'EMPTY_NEEDS_YOU', note: REPLY_NOTES.EMPTY_NEEDS_YOU });
  assert.deepEqual(ownerFormat.replyNote('Status.\n.'), { outcome: 'DOT_ADDED', note: REPLY_NOTES.DOT_ADDED });
  assert.equal(ownerFormat.replyNote('**Needs you:**\n1. **Merge PR 2061:** tap Merge.'), null);
  assert.match(REPLY_NOTES.EMPTY_NEEDS_YOU, /^Toolkit owed check: your last reply printed a \*\*Needs you:\*\* heading with no numbered item under it\. With no owner step the reply is a bare "\.", with no heading/);
});

test('row 59: the Needs-you reader reads every line break Markdown renders as one, and in linear time', () => {
  // CR and CRLF end a line, as LF does; after NEL, LS or PS the text stays on the heading's line, and a "1." item
  // there counts, as it does on a heading's own line.
  for (const { id, text } of hostile.variants('**Needs you:**\n.')) assert.equal(ownerFormat.emptyNeedsYou(text), true, id);
  for (const { id, text } of hostile.variants('**Needs you:**\n1. **Merge PR 2061:** tap Merge.')) {
    assert.equal(ownerFormat.emptyNeedsYou(text), false, id);
  }
  for (const build of [size => `**Needs you:**${' '.repeat(size)}x`, size => `**Needs you:**\n${'\n'.repeat(size)}.`, size => 'Needs you'.repeat(size)]) {
    const timed = hostile.timing(text => ownerFormat.emptyNeedsYou(text), build);
    assert.ok(timed.ok, timed.message);
  }
});
