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
  START_ASK: 'Toolkit owed check: your last reply asks the owner to say "start" or "go" for a gate, and does not say why it is theirs. A start past a full lane or round cap is: say so in one sentence, such as `The lane cap is full: reply "go" to start the build of #7 past it.` Any other is yours. A parked gate gets its go-ahead from you now, as a message, in any turn; a gate nobody started is yours to start in a turn the app allows, and the owner\'s next message opens one whatever it says (this check shows them that line itself). A start the app\'s safety check or auto mode refused waits the same way and needs no yes: the owner\'s next message starts it. A start the owner said No to is held. ' + HELD_START + ' Do what this turn allows now, then reply with the **Needs you:** list without that item (or with it said that way), or with only "." when nothing is left.',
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
// A limit of theirs they raise, a standing OK, or a plan they say is right. A clause that denies one is none
// (PR 2327 G2 L4); past a full limit and a promise to ask no more have their own rules (pastLimit, asksNoMore).
const STANDING_WORDS = /\b(?:from now on|when(?:ever)? they(?:['\u2019]re| are) ready)\b/i;
// The words between two quote marks, each mark used once, so what stands between two quoted words is not quoted.
const QUOTED = /"[^"\n]*"|\u201c[^\u201d\n]*\u201d|`[^`\n]*`/g;
const STANDING_OK = { test: item => (item.match(QUOTED) || []).some(words => STANDING_WORDS.test(words)) };
const DENIED = /\b(?:not|never|no|nothing|none|neither|cannot|without)\b|n['\u2019]t\b/i;
const THEIR_LIMIT = { test: item => clausesOf(item).some(clause => /\b(?:rais(?:e|ing)|lift|increase|bump|change)\b[^()]{0,30}\bcap\b|\bopen (?:a|another|one more)\b.{0,20}\blane\b|\bstanding (?:ok|okay|yes|permission)\b/i.test(clause) && !DENIED.test(clause))
  || /\bif (?:it|that|this|the plan) (?:is|looks) (?:right|fine|good|ok)\b/i.test(item) };
// The sentences of an item, and their clauses. A number's point ("3.336") ends none.
const sentencesOf = item => item.split(/[.!?]+(?=[\s*"'\u201d)]|$)|[;\n]/);
const clausesOf = item => sentencesOf(item).flatMap(sentence => sentence.split(/[,:]|\b(?:so|but|because)\b/));
// One rule for an ask to go past a limit: the item says, as a plain fact now, that a cap is full, and the sentence that
// asks for the start says it goes past it, for the kind of work that cap holds. A round cap holds review rounds, any
// other cap or the lanes hold builds. Words that only stand near a cap prove neither half. Wrong on purpose: a real ask
// that says only one half is sent back, and is asked again with both.
const EMPTY_CAP = /\b(?:not|never|no|nothing|none|neither|rarely|seldom|was|were|until|unless|if|once|when|almost|nearly)\b|n['\u2019]t\b/i;
const FULL_CAP = /\bcap\b.*\b(?:full|reached|hit|used up|(\d+) of \1)\b|\b(?:at|past|over|above|beyond|reached|hit|used|exceeds?)\b.{0,30}\bcap\b/i;
const FULL_LANES = /\b(?:every|all|both)\b.{0,20}\blanes?\b.*\b(?:full|taken|busy|used|in use)\b/i;
const NO_LANE = /\b(?:no|without a) (?:free lane|lanes? (?:is|are) (?:free|left|open))\b/i;
// The work itself takes no place under the cap.
const NOT_HELD = /\b(?:takes?|needs?|uses?|counts? as) no\b|\b(?:does not|doesn['\u2019]t) (?:take|need|use|count)\b/i;
// Going past it. A word that also joins two facts ("while the builds run", "over the weekend") says so only of the cap,
// the lanes or what stands for them (#1808 row 289).
const PAST = /\b(?:any(?:way|how)|regardless|on top)\b|\b(?:past|beyond)\s+(?:it|them|that)\b|\b(?:past|beyond|over)\s+(?:(?:the|its|a|this|that|my|your)\s+)?(?:[\w-]+\s+){0,2}(?:caps?|limits?|lanes?)\b|\b(?:while|though|despite)\b[^.;]{0,30}\b(?:cap|limit|lanes?)\b/i;
// A build beside the ones at work, never one beside a review.
const BESIDE = /\bbeside\s+(?:the\s+|those\s+|these\s+)?(?:\d+|one|two|three|four|five|six|seven|eight|nine|others?|builds?|lanes?)\b/i;
// The starts an ask is for, as [{ kind, text }]: the first gate named in each part of it, since a start joined to another
// ("then the review of PR 5", "and wake the reviewer") is a start of its own (PR 2338 G2 L3). A build or a review that the
// ask only mentions, as one at work beside it, is not what it asks for (PR 2327 G2 L9). Wrong on purpose: a joined part
// that names a gate and starts none is sent back, and is asked again without it.
const GATE_KIND = /\b(?:(re-?checks?\b|checks? of\b|(?:re-?)?review(?:er|ed|ing)?s?\b|rounds?\b|G2\b)|(?:build(?:er)?s?|G1|lanes?)\b)/i;
const JOINED = /\bas well as\b|\b(?:together |along )?with (?=(?:the|an?|another)\b)|\b(?:followed by|after (?:that|it|which)|then|and|plus|or|also|next)\b|[,:&+]/i;
const MENTIONED = /\b(?:while|though|although|despite|beside|because|since|if|when|once|until|unless|after (?!that\b|it\b|which\b))\b.*?(?=,\s*(?:and|then|plus|also)\b|\bthen\b|$)/gi;
// A sentence that goes on with the ask before it, by how it opens or as one more start.
const GOES_ON = { test: sentence => /^[\s*_(]*(?:(?:and|or|plus|also|next|afterwards?|then)\b|after (?:that|it)\b|(?:it|that|this) also\b)/i.test(sentence)
  || (/\b(?:too|also|as well)\b/i.test(sentence) && /\b(?:start|begin|open|launch|wake|resume)(?:s|ing)?\b/i.test(sentence)) };
const startsOf = ask => ask.replace(MENTIONED, ' ').split(JOINED).flatMap(part => { const found = GATE_KIND.exec(part); return found ? [{ kind: found[1] ? 'review' : 'build', text: part }] : []; });
const MORE = '\\b(?:third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|another|extra|one more)\\b[^,]{0,30}\\b';
const MORE_BUILDS = new RegExp(`${MORE}(?:lane|build)\\b`, 'i');
const MORE_ROUNDS = new RegExp(`${MORE}(?:re-?)?(?:round|review|check)s?\\b|\\bnext (?:review )?round\\b`, 'i');
const numbersIn = text => text.match(/#\d+|\b(?:PR|pull request) #?\d+/gi)?.map(word => word.replace(/\D/g, '')) ?? [];
function pastLimit(item) {
  if (NOT_HELD.test(item)) return false;
  // What the start is, up to a remark hung on its end ("..., which starts anyway"), with each sentence that goes on with it.
  const asks = [];
  for (const sentence of sentencesOf(item)) {
    if (START_WORD.test(sentence)) asks.push(sentence.slice(sentence.search(START_WORD)).split(/, (?:which|it|and it|since|as (?!well\b))\b/i)[0]);
    else if (asks.length && GOES_ON.test(sentence)) asks.push(`${asks.pop()}, then ${sentence}`);
  }
  const past = (ask, clause) => {
    const lanes = FULL_LANES.test(clause) || NO_LANE.test(clause);
    if (!NO_LANE.test(clause) && (EMPTY_CAP.test(clause) || !(lanes || FULL_CAP.test(clause)))) return false;
    const rounds = !lanes && /\bround\b/i.test(clause);
    const started = startsOf(ask);
    if (!started.length || started.some(start => start.kind !== (rounds ? 'review' : 'build'))) return false;
    if (!rounds) return PAST.test(ask) || BESIDE.test(ask) || MORE_BUILDS.test(ask);
    // The numbers of what is started, not of what runs beside it: each start of its own is one of that cap.
    const named = numbersIn(clause);
    const others = text => { const asked = numbersIn(text); return named.length > 0 && asked.length > 0 && !asked.some(number => named.includes(number)); };
    return (PAST.test(ask) || MORE_ROUNDS.test(ask)) && ![ask.split(/\b(?:while|beside|though)\b/i)[0], ...started.map(start => start.text)].some(others);
  };
  // Each start asked for, so a plain one behind one that goes past the cap is not let through with it.
  return asks.length > 0 && asks.every(ask => clausesOf(item).some(clause => past(ask, clause)));
}
// One rule for a standing yes: the sentence that asks for the word also promises to start later work too without asking.
// One that says the app or the controller does not do so promises nothing.
const LASTING = /\b(?:from (?:now|here) on|each|every|all|always|again|any more)\b/i;
const UNASKED = /\bwithout (?:asking|a question)\b|\b(?:won['\u2019]t|will not|not|never|stop) ask(?:ing)?\b|\bby myself\b|\bon my own\b/i;
const NOT_PROMISED = /\b(?:not|never|cannot)\b(?! ask)|n['\u2019]t\b(?! ask)/i;
const asksNoMore = item => sentencesOf(item).some(sentence => START_WORD.test(sentence) && LASTING.test(sentence) && UNASKED.test(sentence) && !NOT_PROMISED.test(sentence));
// A step only they can do, which the item opens with.
const THEIR_STEP = /\*\*(?:Update|Install|Sign in|Log in|Trust)\b/i;
// Always the owner's, as their own kinds (#1808 row 169: a standing OK and a short third lane were sent back as start
// asks). A start is never one, whoever refused it: one the app refused waits for the owner's next message, and one the
// owner said No to is held (#1808 rows 214 and 223, PR 2268 G2 M2 and M3).
const OWNERS_CALL = [CHOICE_OR_MONEY, THEIR_CHAT, THEIR_LIMIT, { test: pastLimit }, STANDING_OK, { test: asksNoMore }, THEIR_STEP];
// A Needs-you heading line (emptyNeedsYou): "Needs you" at the start of a line, bold or not, as a Markdown
// heading or not, then a colon inside or after the bold; a Markdown heading may leave the colon out. The
// groups are the heading mark, the bold mark, the colon inside the bold, and the rest of the line.
const NEEDS_YOU = /^ {0,3}(#{1,6}[ \t]+)?(\*\*|__)?needs you(:?)([\s\S]*)$/i;
// The number of a list item, before its bold, inside it or bold on its own ("1. **Title:** what they
// do", "**1. Title:** ...", "**1.** ...").
const NUMBER = /^ {0,3}(?:(?:\*\*|__)\d{1,9}[.)](?:\*\*|__)|(\*\*|__)?\d{1,9}[.)])[ \t]+/;
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
// An all-bold line that ends in a colon, the heading of a list (needsYouItems).
const LIST_HEADING = /^(?:\*\*|__)[^*_]+(?::(?:\*\*|__)|(?:\*\*|__):)[ \t]*$/;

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
    const items = [];
    for (const { line, rest } of needsYouSection(message)) {
      if (rest !== null || numberedItem(line)?.trim()) items.push(rest ?? line);
      else items[items.length - 1] += ` ${line.trim()}`;
    }
    return items.some(item => START_WORD.test(item) && GATE_WORD.test(item) && !OWNERS_CALL.some(pattern => pattern.test(item)) &&(SAYS_START.test(item) || (STARTS_GATE.test(item) && !APPROVAL_WORD.test(item))));
  }

  // The numbered items of the **Needs you:** list, each as its own lines without the number: up to the next item, or
  // to text after an empty line that is neither indented nor a list item (a landing notice goes there). A numbered
  // item after that still counts, unless an all-bold line that ends in a colon ("**Running now:**") began another list.
  needsYouItems(message) {
    if (typeof message !== 'string') return [];
    const items = [];
    let [open, gap, other] = [null, false, false];
    for (const { line, rest } of needsYouSection(message)) {
      if (rest !== null) [open, gap, other] = [null, false, false];
      const text = rest === null ? line : rest.trim();
      if (!text.trim()) { gap = true; continue; }
      if (LIST_HEADING.test(text)) other = gap || !open;
      const item = other ? null : numberedItem(text);
      if (item?.trim()) items.push(open = [item.trim()]);
      else if (open && !other && (!gap || /^(?:[ \t]|[-*+][ \t])/.test(text))) open.push(text.trim());
      else open = null;
      gap = false;
    }
    return items;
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

// The lines under a reply's Needs-you headings, each heading's own first, up to the next Markdown heading and with
// fenced code left out: { line, rest }, `rest` being what needsYouRest reads of it.
function needsYouSection(message) {
  const lines = [];
  let fence = null;
  let open = false;
  for (const line of replyLines(message)) {
    const step = fenceStep(fence, line);
    fence = step.fence;
    if (step.code) continue;
    const rest = needsYouRest(line);
    if (rest !== null || ATX_HEADING.test(line)) open = rest !== null;
    if (open) lines.push({ line, rest });
  }
  return lines;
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
