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
// A reason is a short plain line: one or two sentences. The formatter never refuses a long one at run
// time, since reasons carry names read from GitHub: longLines() finds them, and the tests run every
// owner text through it (the failure it prevents: a required check named "Build. Test" made the
// formatter throw, and toolkit governance showed no summary).
const MAX_SENTENCES = 2;

class OwnerFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OwnerFormatError';
  }
}

// Sentences are counted outside quoted names ("...") and code spans (`...`): text read from GitHub,
// such as a ruleset or check name, never makes a reason too long.
const sentences = text => (String(text).replace(/`[^`]*`|"[^"]*"/g, 'X').match(/[.!?](?=\s|$)/g) || []).length;

// A line of owner text as the formatter prints it. Text often carries words read from GitHub (ruleset
// names, branch patterns such as releases/**/*, check names), so nothing in it may change the layout
// or stop the page: any line break (CR, LF, NEL, LS or PS) folds to a space, and every * outside a code
// span that is not already escaped (an odd run of backslashes before it) gets a backslash, so it shows
// as itself and never as emphasis (the failure it prevents: a ** branch pattern in the drift fix's
// reason threw, and toolkit governance showed no summary at all). Only an empty line is refused.
const BREAK = '\r\n\u0085\u2028\u2029';
const BREAKS = new RegExp(`[${BREAK}]+`);
function plainLine(value, what) {
  // Split at the breaks and trim each piece: linear on any input, unlike one whitespace-and-break regex.
  const text = String(value ?? '').split(BREAKS).map(piece => piece.trim()).filter(Boolean).join(' ');
  if (!text) throw new OwnerFormatError(`${what} is empty.`);
  return text.split(/(`[^`]*`)/).map(part => (part.startsWith('`') ? part
    : part.replace(/(\\*)\*/g, (match, slashes) => (slashes.length % 2 ? match : `${slashes}\\*`)))).join('');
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
  // { heading?, points: [{ label, text }] }; each text is one or two sentences (longLines checks it in
  // the tests; a point carrying GitHub data is never refused at run time). Returns its lines.
  pointLines({ heading = null, points }) {
    if (!Array.isArray(points) || !points.length) throw new OwnerFormatError('Owner text has at least one point.');
    const head = heading === null ? [] : [`**${plainLine(heading, 'The heading')}**`];
    return [...head, ...points.map((point, index) => {
      const label = plainLine(point.label, `Point ${index + 1}'s label`).replace(/:$/, '');
      const text = plainLine(point.text, `Point ${index + 1}'s text`);
      return `- **${label}:** ${text}`;
    })];
  }

  // The lines of owner text that break the short-text rule: more than two sentences in a line of prose,
  // a bullet, a numbered item or a question's choice, counted after any list mark and bold label (a
  // bold-led paragraph is checked too). Headings, lines bold as a whole, table rows and code are
  // skipped; quoted names and code spans are not counted. Tests run every owner text through it; it
  // never stops a page at run time. Returns the lines found ([] when clean).
  longLines(text) {
    const found = [];
    let code = false;
    for (const line of String(text).split(/\r?\n/)) {
      if (/^\s*```/.test(line)) { code = !code; continue; }
      if (code || !line.trim() || /^\s*[|#>]/.test(line)) continue;
      const body = line.replace(/^\s*(?:[-*+]\s+|\d+\.\s+)/, '').replace(/^\*\*(?:\\.|[^*\\])*\*\*\s*/, '');
      if (sentences(body) > MAX_SENTENCES) found.push(line);
    }
    return found;
  }

  // Whether a controller's turn-end reply puts a lone "." line after other text (#1467 row 108, owner,
  // 11 Dec 2026): the reply is only ".", only a **Needs you:** list, or a direct answer to the owner, and
  // on 11 Dec status lines came before the ".". Lines end as Markdown ends them (LF, CR, CRLF), fenced
  // code is skipped, and text after the "." (task auto-merge's notice) is allowed.
  dotAfterText(message) {
    if (typeof message !== 'string') return false;
    let fence = null;
    let text = false;
    for (const line of message.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && /^ {0,3}[`~]+[ \t]*$/.test(line)) fence = null;
      } else if (marker) fence = marker[1];
      else if (/^[ \t]*\.[ \t]*$/.test(line)) return text;
      if (line.trim()) text = true;
    }
    return false;
  }
}

const ownerFormat = Object.freeze(new OwnerFormat());

module.exports = Object.freeze({ LETTERS, MAX_SENTENCES, OwnerFormat, OwnerFormatError, ownerFormat });
