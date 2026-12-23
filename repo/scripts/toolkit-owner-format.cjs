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
// The notes the turn-end owed check (toolkit-owed-check-hook.cjs) stops a controller's turn with once, when
// its reply breaks the reply format (replyNote below).
// What to do about a start the owner said No to: the one home of these words, here and at the turn end
// (toolkit-claude-waiting-launches.cjs HELD_STEPS).
const HELD_START = 'Start it only once the owner says yes, and never ask again: name in your closing message, once and in one plain line, the work that waits on their No. If it is no longer needed, say so on its task.';
const REPLY_NOTES = Object.freeze({
  DOT_ADDED: 'Toolkit owed check: your last reply put a lone "." line after other text. The "." stands alone: a turn-end reply is only "." when no step is the owner\'s, only the **Needs you:** list when one is, or a direct answer to the owner\'s question. Now reply with only "." (or only the **Needs you:** list), without restating the rest.',
  EMPTY_NEEDS_YOU: 'Toolkit owed check: your last reply printed a **Needs you:** heading with no numbered item under it. With no owner step the reply is a bare ".", with no heading; with one, each step is a numbered item under the heading. Now reply with only "." (or only the **Needs you:** numbered list), without restating the rest.',
  START_ASK: 'Toolkit owed check: your last reply asks the owner to say "start" or "go" for a gate. That is never their step. A parked gate gets its go-ahead from you now, as a message, in any turn; a gate nobody started is yours to start in a turn the app allows, and the owner\'s next message opens one whatever it says (this check shows them that line itself). A start the app\'s safety check or auto mode refused waits the same way and needs no yes: the owner\'s next message starts it. A start the owner said No to is held. ' + HELD_START + ' Do what this turn allows now, then reply with the **Needs you:** list without that item, or with only "." when nothing is left.',
});
// A Needs-you item that asks the owner to say a starting word for a gate, and for nothing else (asksToStart): it
// gives a starting word to say (START_WORD) about a gate (GATE_WORD), and either the words to say start a gate
// (SAYS_START) or the item says that they do (STARTS_GATE). Checked on 1,013 real
// items of 20 Nov to 20 Dec 2026.
const START_WORD = /\b(?:say|reply|type|write|answer|send|give)\b[^.;\n]{0,60}?\b(?:start|begin|proceed|go)\b/i;
const GATE_WORD = /\b(?:G[012]|gates?|reviews?|reviewers?|rechecks?|builds?|builders?)\b/i;
const GATE_CHAT = '\\b(?:G[012]|gates?|(?:re-?)?reviews?|reviewers?|rechecks?|builds?|builders?|sessions?|chats?)\\b';
const SAYS_START = new RegExp(`["'\`\u201c](?:yes,? )?start\\b[^"\`\u201d\\n]{0,120}?${GATE_CHAT}`, 'i');
const STARTS_GATE = new RegExp(`\\b(?:start|launch|open|park|begin|run|resume)(?:s|es|ing)?\\b:?[^.:;,\\n]{0,80}?${GATE_CHAT}|${GATE_CHAT}[^.:;,\\n]{0,80}?\\b(?:waits?|waiting|starts?|begins?|ready)\\b|\\bgo[- ]ahead (?:for|with|to)\\b[^.:;,\\n]{0,40}?${GATE_CHAT}`, 'i');
// The word also approves something else here: the item is the owner's, unless the words to say name the gate's start.
const APPROVAL_WORD = /\b(?:merg|deploy|releas|publish|delet|remov|approv|confirm)|\bland(?:ing)?\b|\blive\b|\bserver\b/i;
// Lettered choices, a question, or money.
const CHOICE_OR_MONEY = /\*\*[A-H]\.|\([A-H][,)]|\b[A-H](?:\/| or )[B-H]\b|\?(?=[\s*"')]|$)|\$\d|\bcosts?\b|\bpaid\b|\bspend/i;
// A message for another chat, or a chat of their own to open, as in an owner test.
const THEIR_CHAT = /\bin (?:the|another|its) (?!desktop\b|app\b)[^.:;,\n]{0,60}?\b(?:chat|session)\b|\bin a (?:new|fresh) (?:\w+ )?chat,? (?:type|say|send|run|paste)\b|(?:[:.,][\s*]*|\b(?:then|and) )(?:start|open) a (?:new|fresh) (?:\w+ )?chat\b/i;
// A limit of theirs, a standing OK, or a plan they say is right. The ask must be the limit or the OK itself: a cap they
// raise or one the work is past, or "from now on" in the words they say. A cap with room, or a promise of the
// controller's own, is no step of theirs (PR 2225 G2 L1), unless the promise is to ask them no more (L4).
const STANDING_WORDS = /\b(?:from now on|when(?:ever)? they(?:['\u2019]re| are) ready)\b/i;
// The words between two quote marks, each mark used once, so what stands between two quoted words is not quoted.
const QUOTED = /"[^"\n]*"|\u201c[^\u201d\n]*\u201d|`[^`\n]*`/g;
const STANDING_OK = { test: item => (item.match(QUOTED) || []).some(words => STANDING_WORDS.test(words)) };
const THEIR_LIMIT = new RegExp(['\\b(?:raise|raising|lift|increase|bump|change|past|over|above|beyond|reached|hit|exceeds?)\\b[^.:;,()\\n]{0,30}\\bcap\\b',
  // A cap said to be full, where the ask is to start past it (not one the cap does not hold), and work at its round cap.
  '\\bcap (?:is|was|has been) (?:now |already )?(?:full|reached|hit)\\b(?:(?!\\b(?:but|though|needs? no)\\b)[^\\n])*\\b(?:start|open|launch|begin|go)\\b[^.;\\n]*\\banyway\\b', '(?<!\\bnot |n[\'\u2019]t )\\bat (?:its|the|their) (?:review )?round cap\\b',
  '\\bopen (?:a|another|one more)\\b[^.:;\\n]{0,20}\\blane\\b', '\\bstanding (?:ok|okay|yes|permission)\\b', '\\bfrom now on without asking\\b',
  '\\bif (?:it|that|this|the plan) (?:is|looks) (?:right|fine|good|ok)\\b'].join('|'), 'i');
// A step only they can do, which the item opens with.
const THEIR_STEP = /\*\*(?:Update|Install|Sign in|Log in|Trust)\b/i;
// Always the owner's, as their own kinds (#1808 row 169: a standing OK and a short third lane were sent back as start
// asks). A start is never one, whoever refused it: one the app refused waits for the owner's next message, and one the
// owner said No to is held (#1808 rows 214 and 223, PR 2268 G2 M2 and M3).
const OWNERS_CALL = [CHOICE_OR_MONEY, THEIR_CHAT, THEIR_LIMIT, STANDING_OK, THEIR_STEP];
// A Needs-you heading line (emptyNeedsYou): "Needs you" at the start of a line, bold or not, as a Markdown
// heading or not, then a colon inside or after the bold; a Markdown heading may leave the colon out. The
// groups are the heading mark, the bold mark, the colon inside the bold, and the rest of the line.
const NEEDS_YOU = /^ {0,3}(#{1,6}[ \t]+)?(\*\*|__)?needs you(:?)([\s\S]*)$/i;
// The number of a list item, before its bold, inside it or bold on its own ("1. **Title:** what they
// do", "**1. Title:** ...", "**1.** ...").
const NUMBER = /^ {0,3}(?:(?:\*\*|__)\d{1,9}[.)](?:\*\*|__)|(\*\*|__)?\d{1,9}[.)])[ \t]+/;
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;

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

  // What the owner does next (INT-TK421-1738 point 8): one bold line, the last thing a setup or governance
  // screen says, with every side note above it.
  nextLine(text) {
    return `**Next: ${plainLine(text, 'The next step').replace(/\.$/, '')}.**`;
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
    for (const line of replyLines(message)) {
      const step = fenceStep(fence, line);
      fence = step.fence;
      if (!step.code && /^[ \t]*\.[ \t]*$/.test(line)) return text;
      if (line.trim()) text = true;
    }
    return false;
  }

  // Whether a controller's turn-end reply prints a **Needs you:** heading with no numbered item under it
  // (#1808 row 59, owner, 13 Dec 2026): with no owner step the reply is a bare "." with no heading, yet on
  // 13 Dec the heading came over a "." on nearly every automated turn. A heading's items are the numbered
  // list items after it (its own line included) up to the next Markdown heading; lines end as Markdown ends
  // them and fenced code is skipped, as in dotAfterText.
  emptyNeedsYou(message) {
    if (typeof message !== 'string') return false;
    let fence = null;
    let open = false;
    for (const line of replyLines(message)) {
      const step = fenceStep(fence, line);
      fence = step.fence;
      if (step.code) continue;
      const rest = needsYouRest(line);
      if (rest !== null || ATX_HEADING.test(line)) {
        if (open) return true;
        // An item on the heading's own line counts, after any space or a break Markdown does not end a line on.
        open = rest !== null && !numberedItem(rest.replace(/^[\s\u0085]+/, ''))?.trim();
      } else if (open && numberedItem(line)?.trim()) open = false;
    }
    return open;
  }

  // Whether a turn-end reply asks the owner for something in a **Needs you:** list: the heading, with a numbered
  // item under it.
  asksOwner(message) {
    return typeof message === 'string' && replyLines(message).some(line => needsYouRest(line) !== null) && !this.emptyNeedsYou(message);
  }

  // Whether an item of the **Needs you:** list asks the owner to say "start" or "go" for a gate (INT-TK421-1581,
  // -1790). The failure it prevents: in December 2026 ready reviews sat until the owner typed a word nobody needed.
  // An item is its numbered line with the lines under it. Accepted gaps: an ask in other words ("shall I run it?"),
  // and an item that asks for a start beside something of the owner's own.
  asksToStart(message) {
    if (typeof message !== 'string') return false;
    let fence = null;
    let open = false;
    const items = [];
    for (const line of replyLines(message)) {
      const step = fenceStep(fence, line);
      fence = step.fence;
      if (step.code) continue;
      const rest = needsYouRest(line);
      if (rest !== null || ATX_HEADING.test(line)) open = rest !== null;
      if (!open) continue;
      if (rest !== null || numberedItem(line)?.trim()) items.push(rest ?? line);
      else items[items.length - 1] += ` ${line.trim()}`;
    }
    return items.some(item => START_WORD.test(item) && GATE_WORD.test(item) && !OWNERS_CALL.some(pattern => pattern.test(item)) &&(SAYS_START.test(item) || (STARTS_GATE.test(item) && !APPROVAL_WORD.test(item))));
  }

  // The reply-format note the owed check stops a controller's turn with, or null: { outcome, note }. An empty
  // Needs-you heading comes first, since a heading over a lone "." breaks both rules.
  replyNote(message) {
    const outcome = this.emptyNeedsYou(message) ? 'EMPTY_NEEDS_YOU' : this.dotAfterText(message) ? 'DOT_ADDED' : this.asksToStart(message) ? 'START_ASK' : null;
    return outcome ? { outcome, note: REPLY_NOTES[outcome] } : null;
  }
}

// A reply's lines as Markdown ends them (LF, CR, CRLF), after any byte order mark.
const replyLines = message => message.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);

// The text of a numbered list item without its number, its bold kept whole ("**1. Which?**" gives "**Which?**"); ""
// for one with no text, and null when the line is none. Every reader of a reply's numbered items takes them from here,
// so a list numbered inside the bold is not questions to one of them and an empty list to the other.
function numberedItem(line) {
  const number = NUMBER.exec(line);
  return number && (number[1] || '') + line.slice(number[0].length);
}

// One line's effect on fenced code: given the fence open before it (null for none), the fence open after it,
// and whether the line is a fence line or inside one.
function fenceStep(fence, line) {
  const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  if (fence) return { fence: marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && /^ {0,3}[`~]+[ \t]*$/.test(line) ? null : fence, code: true };
  return { fence: marker ? marker[1] : null, code: Boolean(marker) };
}

// The text after a Needs-you heading on its line, or null when the line is no such heading (NEEDS_YOU): a
// bold heading closes its bold, and the colon is needed except after a Markdown heading mark. "Needs you to
// merge" and "Needs youth:" are no headings.
function needsYouRest(line) {
  const match = NEEDS_YOU.exec(line);
  if (!match) return null;
  const [, heading, bold, inside] = match;
  let rest = match[4];
  if (bold) {
    if (!rest.startsWith(bold)) return null;
    rest = rest.slice(bold.length);
  }
  if (inside) return rest;
  if (rest.startsWith(':')) return rest.slice(1);
  return heading && /^[ \t#]*$/.test(rest) ? '' : null;
}

const ownerFormat = Object.freeze(new OwnerFormat());

module.exports = Object.freeze({ ATX_HEADING, HELD_START, LETTERS, MAX_SENTENCES, REPLY_NOTES, OwnerFormat, OwnerFormatError, fenceStep, needsYouRest, numberedItem, ownerFormat, replyLines });
