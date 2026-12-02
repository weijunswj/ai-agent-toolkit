'use strict';

// The one owner question shape (toolkit-owner-format.cjs): a numbered, bold question as a real Markdown
// list item, then one nested bullet per choice, best first, letter, label and "(recommended)" in bold,
// then a short plain reason. It refuses a question that would break that shape.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { OwnerFormat, OwnerFormatError, ownerFormat } = require(path.join(__dirname, '..', 'scripts', 'toolkit-owner-format.cjs'));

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
    [{ ...AUTO_MERGE, choices: [AUTO_MERGE.choices[0], { label: 'No', reason: 'One. Two. Three.' }] }, /more than 2 sentences/],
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
  for (const [spec, message] of [
    [{ points: [] }, /at least one point/],
    [{ points: [{ label: 'One', text: 'One. Two. Three.' }] }, /more than 2 sentences/],
  ]) assert.throws(() => ownerFormat.pointLines(spec), error => error instanceof OwnerFormatError && message.test(error.message), JSON.stringify(spec));
});

test('a line of plain prose over two sentences is found; headings, bullets, numbered items, tables and code are not', () => {
  const long = 'Nothing changed. Type it again. Then wait.';
  assert.deepEqual(ownerFormat.longLines(['**Heading.** One. Two.', long, '- **A:** One. Two. Three.', '1. **Question: x?**', '| a. b. c. |', '```', 'one. two. three.', '```', 'One. Two.'].join('\n')), [long]);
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
