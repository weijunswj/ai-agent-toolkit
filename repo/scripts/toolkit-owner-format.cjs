'use strict';

// The one shape every question Toolkit prints for the owner takes, so that no script writes its own
// (the failure it prevents: each card wrote "Turn it on? A. Yes, B. Later, C. No." its own way, run
// together on one line, with no reasons and no recommendation). A question is a real Markdown list:
//
//   1. **Question: Turn on task auto-merge with merge trains?**
//      - **A. Yes (recommended):** a reviewed task PR with green checks lands on its own, in a merge train.
//      - **B. No:** each one waits for your approval.
//
// The question is a numbered list item, fully bold. Each choice is a nested bullet, best first, its
// letter, label and the one "(recommended)" mark in bold, then a short plain reason. No plain indented
// lines, which do not render as a list. The formatter only lays text out: what each choice means and
// how a reply is read stay with the script that asks.

const LETTERS = 'ABCDEFGH';
// A reason is a short plain line: one or two sentences.
const MAX_SENTENCES = 2;

class OwnerFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OwnerFormatError';
  }
}

const sentences = text => (String(text).match(/[.!?](?=\s|$)/g) || []).length;

function plainLine(value, what) {
  const text = String(value ?? '').trim();
  if (!text) throw new OwnerFormatError(`${what} is empty.`);
  if (/[\r\n]/.test(text)) throw new OwnerFormatError(`${what} is more than one line.`);
  if (text.includes('**')) throw new OwnerFormatError(`${what} carries its own bold.`);
  return text;
}

class OwnerFormat {
  // One owner question: { number, text, choices: [{ label, reason, recommended? }] }. The recommended
  // choice, if any, is the first (best first). Returns its lines.
  questionLines({ number = 1, text, choices }) {
    if (!Number.isInteger(number) || number < 1) throw new OwnerFormatError('A question number is a whole number from 1.');
    const question = plainLine(text, 'The question');
    if (!question.endsWith('?')) throw new OwnerFormatError('The question ends with a question mark.');
    if (!Array.isArray(choices) || choices.length < 2 || choices.length > LETTERS.length) throw new OwnerFormatError(`A question offers 2 to ${LETTERS.length} choices.`);
    const marked = choices.filter(choice => choice.recommended).length;
    if (marked > 1) throw new OwnerFormatError('At most one choice is recommended.');
    if (marked === 1 && !choices[0].recommended) throw new OwnerFormatError('The recommended choice comes first.');
    return [`${number}. **Question: ${question}**`, ...choices.map((choice, index) => {
      const label = plainLine(choice.label, `Choice ${LETTERS[index]}'s label`);
      const reason = plainLine(choice.reason, `Choice ${LETTERS[index]}'s reason`);
      if (sentences(reason) > MAX_SENTENCES) throw new OwnerFormatError(`Choice ${LETTERS[index]}'s reason is more than ${MAX_SENTENCES} sentences.`);
      return `   - **${LETTERS[index]}. ${label}${choice.recommended ? ' (recommended)' : ''}:** ${reason}`;
    })];
  }

  // The question as one block of text, its lines joined.
  questionText(spec) { return this.questionLines(spec).join('\n'); }

  // Owner text that is not a question (INT-TK421-1481): an optional one-line bold heading, then one
  // short bullet per point, led by its bold label (the merge summary's shape):
  //
  //   **Governance is off for owner/repo.**
  //   - **Effect:** the programme file and Toolkit's checks are gone from the default branch.
  //   - **Kept:** the store, parent issue and its tasks.
  //
  // { heading?, points: [{ label, text }] }; each text is one or two sentences. Returns its lines.
  pointLines({ heading = null, points }) {
    if (!Array.isArray(points) || !points.length) throw new OwnerFormatError('Owner text has at least one point.');
    const head = heading === null ? [] : [`**${plainLine(heading, 'The heading')}**`];
    return [...head, ...points.map((point, index) => {
      const label = plainLine(point.label, `Point ${index + 1}'s label`).replace(/:$/, '');
      const text = plainLine(point.text, `Point ${index + 1}'s text`);
      if (sentences(text) > MAX_SENTENCES) throw new OwnerFormatError(`Point ${index + 1} is more than ${MAX_SENTENCES} sentences.`);
      return `- **${label}:** ${text}`;
    })];
  }

  // The lines of owner text that break the short-text rule: a line of plain prose (not a heading,
  // bullet, numbered item, table row or code) of more than two sentences, the "huge text chunk" the
  // owner asked never to see. Code blocks are skipped. Returns the lines found ([] when clean).
  longLines(text) {
    const found = [];
    let code = false;
    for (const line of String(text).split(/\r?\n/)) {
      if (/^\s*```/.test(line)) { code = !code; continue; }
      if (code || !line.trim() || /^\s*(?:[-*|#>]|\d+\.\s)/.test(line)) continue;
      if (sentences(line) > MAX_SENTENCES) found.push(line);
    }
    return found;
  }
}

const ownerFormat = Object.freeze(new OwnerFormat());

module.exports = Object.freeze({ LETTERS, MAX_SENTENCES, OwnerFormat, OwnerFormatError, ownerFormat });
