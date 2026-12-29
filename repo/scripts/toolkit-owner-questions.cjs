'use strict';

// The questions a controller asked the owner that have no answer yet, one list per repository (#1808,
// INT-TK421-1747). The failure it prevents: a question asked once scrolled away, the next turn's reply left it out
// (the owed check itself said never to ask again), and with two open a bare "A" was taken for the wrong one.
//
// Three rules hold it together. A question is the same as another only when its words, its choices and their order
// are the same (sameQuestion); anything else is a question of its own. What was asked but could not be read or
// kept counts as open: it is said, and a bare letter then answers nothing (replyContext). And a question is kept and
// shown whole, as the owner first saw it: `said` holds each choice with its reason and the pick, and any other line of
// its own item. A shorter copy never replaces it, a fuller one does, and one in other words is told to the controller,
// which puts a changed fact in with `question reword`. The failure this prevents: only the start of each choice was kept
// and handed back, so the owner saw one question three times, each time with less to choose by (#1808 row 327).
//
// What a reply asks is read once, in one place (questionsIn), and every check uses that reading: which question joins
// the list, which one the controller is told was not kept, and which ones hold a bare letter. A shape it reads wrong
// is fixed there, with a phrase in the test's table, never in a check of its own.
//
// Where it lives: this computer's Toolkit user-state, beside the repository's gate-session records
// (programme-attention-cache.cjs), so it outlives a compaction, a restart and a controller takeover here. A
// takeover on another computer does not see it. One small file per question, Q<n>.json (toolkit-numbered-files.cjs).
//
// How a question gets in, each way with all the owner was shown of it: `question add` (toolkit-owed-check-hook.cjs), or
// the turn-end check itself, which reads
// the house-format questions of the reply that ends the turn (questionsIn) and the app's end-of-turn box
// (toolkit-claude-owner-questions.cjs). How it leaves: `question close`, with the owner's words or why it is not needed,
// which stay in the chat.
// A question kept by a Toolkit before this one has no `said`: it is shown by its choices until a reply shows it with more.
// Toolkit's own cards (the merge card, the governance questions) keep their own records and never get in.
//
// The turn-end check shows each open one until then (atTurnEnd), and the prompt hook tells the controller how the
// owner's reply reads (replyContext): a bare letter counts only while exactly one question is open.

const path = require('node:path');
const { KEEP_MS, NumberedFiles } = require('./toolkit-numbered-files.cjs');
const { isBlank } = require('./toolkit-own-words.cjs');
const { ATX_HEADING, fenceStep, needsYouRest, numberedItem, replyLines } = require('./toolkit-needs-you-list.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const SCHEMA = 'toolkit.owner-question.v1';
// A question is kept and shown whole, never cut: two long ones that start alike would read as one.
const TEXT_MAX = 1000;
const LABEL_MAX = 300;
// Its choices with their reasons and the other lines of its item. Longer, they are named as not kept, never cut.
const SAID_MAX = 3000;
// What a stop shows of the open questions in full; past it one is shown by its words and choices.
const STOP_BYTES = 6000;
// What the prompt line and the notes show of it.
const NAME_MAX = 200;
const LETTERS = 'ABCDEFGH';

const oneLine = text => String(text ?? '').replace(/[\s\x85]+/g, ' ').trim();
const cut = (text, max) => { const line = oneLine(text); return line.length > max ? `${line.slice(0, max - 3).trimEnd()}...` : line; };
// Words alone, to find a question in a reply: case, marks (all but # and +, as in C#) and spacing aside.
const wordsOf = text => oneLine(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}#+]+/gu, ' ').trim();
// What two texts must share to be the same: all but case, spacing, code ticks and the mark they end with, since
// other marks can be the whole difference ("C" and "C++").
const textKey = text => oneLine(text).normalize('NFC').toLowerCase().replace(/`/g, '').replace(/[\s.!?:;,]+$/, '');
const sameWords = (a, b) => textKey(a) === textKey(b);
// A sentence that only says how to reply ("Reply `Q131 A` to confirm.", "(reply A, B or C)"): it names letters and no
// choice. "Reply A for the old one" names one, and so does "Reply A to confirm, or B to cancel". Without "to confirm" or the
// like it ends its line, since "Reply A. Near" is a choice. The failure this prevents: "to confirm" was read as choice A, and
// the owner was to be asked a third time (#1808 row 369).
const LETTER_ONLY = String.raw`["'\x60]?(?:Q\d{1,7}[ :.)=-]{0,3})?[A-H]["'\x60]?`;
const HOW_TO_REPLY = String.raw`(?<=^|[\s(*_])\(?(?:[Pp]lease[ \t]+)?(?:[Rr]eply|[Aa]nswer|[Ss]ay|[Tt]ype|[Ss]end|[Pp]ick|[Cc]hoose)[ \t]+(?:with[ \t]+)?${LETTER_ONLY}(?:(?:,[ \t]*(?:or[ \t]+)?|[ \t]+or[ \t]+)${LETTER_ONLY})*(?:[ \t]+to[ \t]+(?:confirm|answer|choose|decide)(?:[ \t]+(?:it|this|that))?\)?(?:[.!]|(?=[ \t]*$))|\)?[.!]?(?=[ \t]*$))`;
const afterAsk = new RegExp(String.raw`(?<=\?)[ \t*_]*${HOW_TO_REPLY}[ \t*_]*$`);
// Whether two questions ask the same in words, whatever either says after its question mark about how to reply.
const sameAsk = (a, b) => sameWords(oneLine(a).replace(afterAsk, ''), oneLine(b).replace(afterAsk, ''));
const sameQuestion = (a, b) => sameWords(a.question, b.question) && a.options.length === b.options.length
  && a.options.every((option, index) => textKey(unmarked(option.label)) === textKey(unmarked(b.options[index].label)));
// A question asked under a listed one's own label and in its own words: that one, whatever its choices say.
const ownLabel = (entry, ask) => ask.number === entry.number && sameAsk(entry.question, ask.question);
const nameOf = number => `Q${number}`;
const command = args => `node ${quotedPath(path.join(__dirname, 'toolkit-owed-check-hook.cjs'))} question ${args}`;
// All that a question holds, as `question add` and `question reword` take it: the one wording for every text that gives such
// a command, since an agent copies it as it stands. The failure this prevents: a stop asked for the choices alone, so their
// reasons, the pick and the line behind the question were gone from the list with no word (#1808 row 343).
const EVERY_WORD = '--text "<question>?" --option "<choice> (my pick): <reason>" --option "<choice>: <reason>" --note "<any other line of it>"';
const HOW_WHOLE = 'with all the owner was shown: each choice with its reason, the pick mark on its own choice, and a --note for each other line of the question, or none where there is none (single quotes around one with a $ or a backtick)';
// A value that is still one of those blanks.
const UNFILLED = /^(?:<question>\??|<any other line of it>|<choice>.*|.*: <reason>)$/;
const CLOSE_ANY = command('close Q<n> --answer "<the owner\'s words>"');

// Questions Toolkit asks in its own exact words, each with a record of its own (toolkit-merge-hold.cjs,
// toolkit-governance-gate.cjs, toolkit-governance-journey.cjs, toolkit-governance-turnoff.cjs,
// toolkit-governance-summary.cjs, toolkit-remove.cjs): never kept here. Any other question about a merge or
// governance is an ordinary one.
const SLUG = String.raw`[\w.-]{1,100}\/[\w.-]{1,100}`;
const REPOSITORY = String.raw`(?:this repository|${SLUG})`;
const OWN = Object.freeze([
  new RegExp(String.raw`^merge ${SLUG}#[1-9]\d{0,5} at [0-9a-f]{7}\?$`, 'i'),
  new RegExp(String.raw`^turn on github governance(?: \(issues, records, evidence store\))? for ${REPOSITORY}\?$`, 'i'),
  new RegExp(String.raw`^turn github governance back on for ${REPOSITORY}\?$`, 'i'),
  new RegExp(String.raw`^use ${SLUG}, folder [^\n]{1,300} \((?:already there|toolkit creates it)\), as the evidence store\?$`, 'i'),
  /^turn on auto-merge for task pull requests, merge trains and dependabot\?$/i,
  /^make the setup pull request now\?$/i,
  new RegExp(String.raw`^turn off governance for ${REPOSITORY}\?$`, 'i'),
  /^put toolkit's rulesets back\?$/i,
  new RegExp(String.raw`^keep the governance app on ${REPOSITORY}\?$`, 'i'),
  /^turn governance off first\?$/i,
  /^bring the programme file up to date\?$/i,
  /^fix the drifted github settings\?$/i,
]);
// What a question that has choices and no words of its own is called.
const NO_WORDS = 'a question with lettered choices';
const toolkitsOwn = question => OWN.some(shape => shape.test(question));

// A question as it was asked: { question, options: [{ letter, label }], number, whole }. `number` is the label its
// words carry ("Question Q12: ...", "Q12: ...") or null. Not `whole`, it has no 2 to 8 choices that can be read: it
// cannot be kept, its `options` are empty, and `tail` is what followed it, where its choices may be.
function shaped(question, labels, tail = '') {
  const [, own, words] = /^(?:Question[ \t]*:[ \t]*|(?:Question[ \t]+)?(Q\d{1,7})[ \t]*:[ \t]*)?(.*)$/i.exec(oneLine(question));
  const options = labels.map((label, index) => ({ letter: LETTERS[index], label: oneLine(label) }));
  const whole = Boolean(wordsOf(words)) && options.length >= 2 && options.length <= LETTERS.length && options.every(option => wordsOf(option.label));
  return { question: words, options: whole ? options : [], number: own ? Number(own.slice(1)) : null, whole, ...(whole ? {} : { tail }) };
}

// ---- reading a question ----

// The house format (toolkit-owner-format.cjs), and the shape the global rules ask for: a numbered, fully bold
// question, its number before or inside the bold (numberedItem), each lettered choice nested under it, with or without
// a bullet or bold.
const questionLine = line => /^(?:\*\*|__)(.+\?)(?:\*\*|__)[ \t]*$/.exec(numberedItem(line) ?? '');
const CHOICE_LINE = /^[ \t]+(?:[-*+][ \t]+)?(?:\*\*|__)?([A-Z])[.)][ \t]*(.+)$/;
// Near the house format: any bold text that ends in a question mark.
const BOLD_QUESTION = /\*\*([^*]+\?)\*\*|__([^_]+\?)__/g;
const ITEM = /^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+/;
const isItem = line => ITEM.test(line) || numberedItem(line) !== null;
// A text's words without its list or heading mark and its bold.
const plain = text => oneLine((numberedItem(text) ?? text.replace(/^ {0,3}#{1,6}[ \t]+/, '').replace(ITEM, '')).replace(/\*\*|__/g, ''));
const endsAsking = text => /\?[\s*_)"'`]*$/.test(text);

// The pick mark is the asker's, never part of a choice's words, wherever in them it stands.
const pickMark = (most = '') => String.raw`\((?:my pick|recommended)(?:[:;,][^)\n]{0,${most}})?\)`;
// A choice's letter as a reply can show it: "A." or "A)"; `loose`, also "A, near", "A: Near", "**A** - Near",
// "A - Near", "A = near", "[A] near" and "A (my pick): near"; `small`, also "a." and "a)"; and `within` a line, where it
// is not the word "A", also "A for near", "A to go near" and "A (near)". "Option" may come first.
const markOf = (letter, small, loose, within = false) => String.raw`(?:[Oo]ption[ \t]+)?(?:\*\*|__)?\(?(?:[${letter}${small ? letter.toLowerCase() : ''}][.)]${loose ? String.raw`|\[[${letter}]\](?=\s)|[${letter}](?:,(?=\s+[a-z])|:(?=(?:\*\*|__)?\s)|(?:\*\*|__)(?=\s)|[ \t]+(?:[=\u2013\u2014-](?=\s)|${pickMark(200)}:?))` : ''}${loose && within ? String.raw`|["'\x60]?[${letter}]["'\x60]?(?=[ \t]+(?:(?:for|to|if)\b|\())` : ''})`;
// At the start of a line, also as a table cell ("| A |"), and anywhere in one.
const atStart = (letter, small = true) => String.raw`^[ \t]*(?:(?:[-*+]|\d{1,3}[.)])[ \t]+)?(?:${markOf(letter, small, true)}|\|[ \t]*[${letter}][ \t]*\|)`;
const inLine = (letter, loose = true) => String.raw`(?:^|[\s(*_])${markOf(letter, loose, loose, true)}`;
const FIRST_CHOICE = new RegExp(atStart('A'));
const ANY_CHOICE = new RegExp(atStart('A-H'));
const A_IN_LINE = new RegExp(inLine('A'));
// Within a line a letter can also name a thing ("open tab A. Then open tab B.", "run step A) then step B)", "fix (A)").
// Two letters are choices when one stands where a label does, at the start or after a mark, with its words after it,
// or when "or" leads to the second ("keep A. the old one, or take B. a new one", "now (A) or next week (B)").
const WORDS = String.raw`(?=[*_\s]{0,9}(?:[-\u2013\u2014]\s)?\s{0,9}(?!(?:[Oo]r|[Aa]nd|[Tt]hen)\b)[\p{L}\p{N}"'\x60#$(])`;
const asLabel = (letter, loose) => String.raw`(?:^|[:;,.?!)\u2013\u2014][*_"'\x60)]{0,9}\s{0,9}|\s-\s{1,9}|\((?=[A-Za-z][.,:]))${markOf(letter, loose, loose, true)}${WORDS}`;
const ledByOr = loose => String.raw`\b[Oo]r\b(?:\s+[^\s.;:?!]+){0,2}${inLine('B', loose)}${WORDS}`;
const BRACKETS = /\(A[),][^.;?!]{0,200}\bor\s+[^\s(.;?!][^.;?!]{0,200}\(B\)/;
// Whether a text has `first` somewhere before `second`; each is looked for once, so a long text costs no more.
const inOrder = (first, second) => {
  const [head, tail] = [new RegExp(first, 'u'), new RegExp(second, 'gu')];
  return text => { const from = head.exec(text); return Boolean(from) && ([...text.matchAll(tail)].at(-1)?.index ?? -1) >= from.index + from[0].length; };
};
const BOTH_AFTER = inOrder(String.raw`\(A\)`, String.raw`\(B\)`);
const choicePair = loose => {
  const ways = [inOrder(asLabel('A', loose), inLine('B', loose)), inOrder(inLine('A', loose), asLabel('B', loose)), inOrder(`${inLine('A', loose)}${WORDS}`, ledByOr(loose))];
  return text => BRACKETS.test(text) || ways.some(way => way(text));
};
// "Reply A for the old one, or B for a new one" shows two choices in its own words, with one "reply" for both letters
// or one for each.
const SAY = String.raw`\b(?:[Rr]eply|[Aa]nswer|[Ss]ay|[Tt]ype|[Ss]end|[Pp]ick|[Cc]hoose)\s+(?:with\s+)?`;
const REPLY_TWICE = /\b[Rr]eply A\b.*\b[Rr]eply B\b/;
const replyOnce = inOrder(`${SAY}${markOf('A', false, true, true)}${WORDS}`, `${inLine('B')}${WORDS}`);
const replyPair = text => REPLY_TWICE.test(text) || replyOnce(text);
// The ways a text shows choices: one per line; one per line in capitals, since "a." and "b." on the Needs you list
// are steps; within a line that asks; within one that does not, "A." and "A)" only; and, after a question, any A and
// B at all ("reply A. or B." names choices and shows none). "named" is that last one in capitals with "." or ")":
// on the Needs you list it may be a choice or a step, and nothing in the words says which.
const anyPair = loose => inOrder(String.raw`${inLine('A', loose)}(?![*_\s]{0,9}(?:or|and)\b)`, inLine('B', loose));
const lineStart = small => { const mark = new RegExp(atStart('A', small), 'm'); return text => mark.test(text); };
const SHOWS = Object.freeze({ list: lineStart(true), capitals: lineStart(false), asked: choicePair(true), alone: choicePair(false),
  any: anyPair(true), named: anyPair(false) });
// Whether a text shows a second pair of choices after its first.
const twoPairs = text => { const rest = text.split(new RegExp(inLine('B'))).slice(1).join('\nB. '); return SHOWS.any(rest); };
// What asks for a choice without a question mark: a choice marked as the pick, or "Reply A".
const LETTERED = /(?:^|[\s(*_])(?:[A-Ha-h][.),]|[A-H][ \t]+\()/;
const PICK = /\b(?:my pick|recommended)\b[^)\n]{0,80}\)/i;
const picked = text => text.split('\n').some(line => { const at = line.search(LETTERED); return at >= 0 && PICK.test(line.slice(at)); });
const REPLY_LETTER = /\b[Rr]eply (?:with )?(?:\*\*|["'`])?(?:[A-H]|[a-h] or [a-h])\b/;
const cued = text => picked(text) || REPLY_LETTER.test(text) || replyPair(text);
const MARKS = new RegExp(String.raw`\s*(?:\*\*${pickMark()}\*\*|__${pickMark()}__|${pickMark()})`, 'gi');
const unmarked = text => text.replace(MARKS, '');
// What the owner already chose ("you picked A. Near, not B. Far"), to the end of its clause, is no choice of this
// reply's. That is one letter right after the verb, or in brackets where the clause ends, and no other: the clause ends
// as soon as another choice may start, at a second letter, a mark, a dash, the line's end, or "and", "so", "but",
// "then" or "now". One that offers more ("or") stays, and so does all of a text with a "?" or "Reply A".
const CHOSEN = String.raw`(?::?(?:[\s*_"'\x60(]|\b(?:option|choice|with|q\d+)\b)*(?<![A-Za-z])[A-H][.):,])?(?:(?!\s(?:[-\u2013\u2014]\s|(?:and|so|but|then|now|not|over|instead of|rather than)\b)|\(?(?<![A-Za-z])[A-H][.):,])[^.;:,?!\n])*(?:\([A-H]\)(?=[*_]*(?:[.;:!\n]|$|,?[ \t]+(?:and )?(?:not|over|instead of|rather than)\b|\s(?:[-\u2013\u2014]\s|(?:and|so|but|then|now)\b))))?`;
const RECORDED = new RegExp(String.raw`\b(?:you|they|the owner)[ \t]+(?:picked|chose|went with|answered)\b${CHOSEN}(?:,?[ \t]+(?:and )?(?:not|over|instead of|rather than)\b${CHOSEN})?`, 'gi');
const withoutRecorded = text => (text.includes('?') || REPLY_LETTER.test(text) || replyPair(text) ? text : text.replace(RECORDED, clause => (/\bor\b/i.test(clause) ? clause : '')));

// Two people's names with the initials A and B are no choices.
const NAMES = /(?<![A-Za-z])[J-Z]\. ?A\. ?[A-Z][a-z]+ and [J-Z]\. ?B\. ?[A-Z][a-z]+/g;

// The choices' labels. A label is the choice's bold text; with only the letter bold it ends at the first colon, and
// with nothing bold at the first colon or dash between spaces. Where that makes two labels the same ("Mode: fast",
// "Mode: slow"), each choice is its whole line.
function labelsOf(choices) {
  const texts = choices.map(unmarked);
  const labels = texts.map(choice => {
    const [head, ...rest] = choice.split(/\*\*|__/);
    if (!rest.length) return head.split(/:(?:\s|$)|\s[-\u2013\u2014]\s/)[0];
    return wordsOf(head) ? head.replace(/:\s*$/, '') : rest.join('').split(/:(?:\s|$)/)[0];
  });
  return new Set(labels.map(textKey)).size === labels.length ? labels : texts.map(choice => choice.replace(/\*\*|__/g, ' '));
}
// The labels of the choices a text shows by letter, in order from A; with each letter in brackets after its words
// ("the old one (A) or a new one (B)"), those words.
const AFTER_WORDS = /\([A-H]\)(?=[*_]*(?:[\s,;]*$|[.,;:!?]|\s+(?:or|and)\b))/g;
// A text without its lines that only say how to reply, where the choices themselves follow: with no A left, or another
// letter before it ("Reply B to cancel"), those lines may be all it says of the choices, so it stays whole.
const FIRST_A = new RegExp(`${atStart('A')}|${inLine('A')}`, 'm');
const OTHER_LETTER = new RegExp(inLine('B-H'), 'm');
function choicesPart(text) {
  const rest = text.replace(new RegExp(HOW_TO_REPLY, 'gm'), ' ');
  const at = rest === text ? -1 : rest.search(FIRST_A);
  return at < 0 || OTHER_LETTER.test(rest.slice(0, at)) ? text : rest;
}
function labelsIn(whole) {
  const text = choicesPart(whole);
  const after = text.split(AFTER_WORDS);
  if (after.length > 2 && text.match(AFTER_WORDS).every((mark, index) => mark[1] === LETTERS[index])) return after.slice(0, -1).map(words => words.split(/[.;:!?](?=[\s*_])|\n/).at(-1).replace(/^[\s,*_]*(?:or|and)?\b/, ''));
  const found = [];
  for (const letter of LETTERS) {
    const mark = new RegExp(`${atStart(letter)}|${inLine(letter)}`, 'gm');
    mark.lastIndex = found.at(-1)?.end ?? 0;
    const match = mark.exec(text);
    if (!match) break;
    found.push({ at: match.index, end: mark.lastIndex });
  }
  return labelsOf(found.map(({ end }, index) => text.slice(end, found[index + 1]?.at).replace(/[\s;,.]+(?:or)?[\s;,]*$/i, '')));
}

// A reply split into its blocks, fenced code left out: a heading, a paragraph, a list item, or a line that starts
// with a choice's letter, each with the lines that go on with it; one that asks something new right below a nested
// choice, or holds a bold question right below any, stands on its own. `first` is its first line, `said` its whole text, `text` that without what the owner
// already chose, and `recap` whether it says any; `at` is the place of its first line; `owner` says it is on the Needs you list, `gap` that an empty line
// came before it, `indented` that its first line is, `outdented` that any of its lines is not, and `choice` that it
// starts with a letter.
function blocksOf(message) {
  const blocks = [];
  let fence = null;
  let open = null;
  let gap = true;
  let owner = false;
  for (const [at, line] of replyLines(message).entries()) {
    const step = fenceStep(fence, line);
    fence = step.fence;
    if (step.code || !line.trim()) { gap ||= !step.code; open = null; continue; }
    const rest = needsYouRest(line);
    const heading = rest !== null || ATX_HEADING.test(line);
    if (heading) owner = rest !== null;
    const indented = /^[ \t]/.test(line);
    const choice = ANY_CHOICE.test(line);
    if (open && !heading && !choice && !isItem(line) && !(open.choice && (open.indented ? asksAnew(line) : new RegExp(BOLD_QUESTION.source).test(line))) && !/^[ \t]*\|/.test(line)) {
      open.lines.push(line.trim());
      open.outdented ||= !indented;
    } else {
      open = { at, first: line, lines: [rest ?? line], heading, owner, gap, indented, outdented: !indented, choice };
      blocks.push(open);
      // A heading's own line, and a question in the house format, end there.
      if ((heading && !rest?.trim()) || questionLine(line)) open = null;
    }
    gap = false;
  }
  return blocks.map(({ lines, ...block }) => {
    const [said, named] = [lines.join('\n'), lines.join('\n').replace(NAMES, '')];
    const text = withoutRecorded(named);
    return { ...block, said: said.replace(/\n/g, ' '), text: text.replace(/\n/g, ' '), recap: text !== named };
  });
}
// The text of a reply's Needs you list.
const needsYouText = message => (typeof message === 'string' ? blocksOf(message).filter(block => block.owner).map(block => block.said).join('\n') : '');

// Whether a line shows or asks for choices of its own.
const asksAnew = text => cued(text) || SHOWS.any(text) || BRACKETS.test(text) || new RegExp(BOLD_QUESTION.source).test(text);
// A line that says the choices above it again in plain words, as the owner's rules ask for ("ELI5: do we keep the old
// one (A) or buy a new one (B)?"), whatever marks stand before it. It asks nothing new when its letters stand after
// their words, in brackets, with no question before them, or when it starts with a choice and names each letter once.
const PLAIN_WORDS = /^[^\p{L}\p{N}]*ELI5\b[\s:*_]*(.*)$/isu;
const EVERY_A = new RegExp(`${atStart('A')}|${inLine('A')}`, 'gm');
const ANSWERS = new RegExp(`${SAY}$`);
const ANSWER_LINE = new RegExp(`^(?:(?:so|just|please)\\s+)?${SAY}`, 'i');
const STARTS_WITH_A = new RegExp(`^(?:${SAY})?${markOf('A', false, true, true)}`);
function saysAgain(text) {
  const said = PLAIN_WORDS.exec(text)?.[1];
  if (!said) return false;
  if (STARTS_WITH_A.test(said)) return said.match(new RegExp(inLine('A'), 'g')).length === 1;
  const letters = said.search(AFTER_WORDS);
  return letters >= 0 && !said.slice(0, letters).includes('?') && !asksAnew(said.replace(AFTER_WORDS, ''));
}
// Words that answer any question, and the small ones around a choice: they say nothing of which question is meant.
const ANY_ANSWER = new Set('yes no not ok now later wait today tomorrow first next one'.split(' '));
const SMALL = new Set('a an the one it this that of to for if you want with keep take use buy get go have is and or reply answer say type send pick choose please'.split(' '));
// Whether shown labels are a question's choices and say nothing besides: an extra word may be what else is asked.
const onlyChoices = (options, labels) => labels.length === options.length && labels.every((label, index) => sameChoice(options, index, label)
  && wordsOf(label) && wordsOf(unmarked(label)).split(' ').every(word => SMALL.has(word) || wordsOf(options[index].label).split(' ').includes(word)));
// Whether a line below an ask's choices only says them again, so that its letters are theirs. "Reply A for ..., or B for
// ..." does, once, with their words and no more, right below them (`right`: 'choices', or 'words' with only such lines
// between). A line in plain words does right below them, with no mark before it; else only where each letter stands
// with a word that is that choice's alone and answers no other question, and nothing follows the last one.
function repeats(text, { choices, tail }, right) {
  const options = (choices.length ? labelsOf(choices) : labelsIn(tail)).map(label => ({ label }));
  const again = saysAgain(text);
  const labels = labelsIn(text);
  if (!again) return Boolean(right) && ANSWER_LINE.test(plain(text)) && replyPair(text) && !text.includes('?') && text.match(EVERY_A)?.length === 1 && onlyChoices(options, labels);
  if (right === 'choices' && choices.length > 0 && /^(?:\*\*|__)?ELI5\b/i.test(text.trim())) return true;
  const words = options.map(({ label }) => wordsOf(label).split(' ').filter(word => !SMALL.has(word) && !ANY_ANSWER.has(word)));
  return labels.length === options.length && labels.every((label, at) => wordsOf(label).split(' ').some(word => words[at].includes(word) && words.filter(set => set.includes(word)).length === 1))
    && !/[.;:!?][\s*_]+[\p{L}\p{N}]/u.test(labels.at(-1)) && !/[\p{L}\p{N}]/u.test(text.split(AFTER_WORDS).slice(1).at(-1) ?? '');
}

// The lines of an item under its first one (`at`), as they stand but for the item's own indent: those that are indented,
// after an empty line too, and one that goes on with the line right above it.
function itemLines(lines, at) {
  const own = [];
  let fence = null, gap = false;
  for (const line of lines.slice(at + 1)) {
    const step = fenceStep(fence, line);
    if (!step.code && !line.trim()) { gap = true; own.push(''); continue; }
    const indented = /^[ \t]/.test(line);
    if (!fence && (indented ? questionLine(line) : gap || step.code || isItem(line) || ATX_HEADING.test(line) || needsYouRest(line) !== null)) break;
    fence = step.fence;
    gap = false;
    own.push(line.trimEnd());
  }
  const indent = Math.min(...own.filter(line => /^[ \t]/.test(line)).map(line => /^[ \t]*/.exec(line)[0].length));
  return own.map(line => (/^[ \t]/.test(line) ? line.slice(indent) : line)).join('\n').trimEnd();
}

// The questions a reply asks the owner: the one reading every check here uses. Each is as shaped, with `owner`, on
// the Needs you list or not, and `labels`, the choices it shows, and a whole one with `said`, the lines of its item
// (itemLines). Whole ones are in the house format
// (toolkit-owner-format.cjs): a numbered, fully bold question with its lettered choices nested under it, the letters
// in order from A. Any other text with lettered choices is given too, not whole: `lettered` says it shows choices, so
// a bare letter may be meant for it, and `choose` that it also asks for one, so the controller is told it was not
// kept. It asks with a question mark before, among or right after its choices, a pick mark or "Reply A", or by its
// place on the Needs you list. Where that is unsure it only holds the letter: an A and a B on the Needs you list that
// may be steps, or anywhere below a question that shows no choices of its own (`later`).
function questionsIn(message) {
  if (typeof message !== 'string') return [];
  const found = [];
  const lines = replyLines(message);
  const blocks = blocksOf(message);
  const add = (block, given) => { found.push({ last: '', owner: block.owner, recap: block.recap, choices: [], tail: '', later: '', unsure: false, ending: false, marked: false, after: null, before: given.text, ...given }); return found.at(-1); };
  let open = null;
  // A near question whose first choice may still come, the last block that asked anything, the words that lead to the
  // block being read, and the question whose choices ended just before it.
  let near = false;
  let last = '';
  let lead = '';
  let ended = null;
  // The last ask that shows choices, until a heading, a list item, a line that ends in ":" or another "?", and what stands between them and this
  // block: nothing ('choices'), only lines that say them again ('words'), or more (''). A line below may do so too
  // (repeats).
  let above = null;
  let beside = '';
  for (const [index, block] of blocks.entries()) {
    const { first, text } = block;
    const before = ended;
    const right = beside;
    ended = null;
    beside = '';
    const asked = questionLine(first);
    if (asked) {
      open = add(block, { text: asked[1], at: block.at });
      above = null;
      if (before) before.after = open;
      lead = '';
      near = true;
      continue;
    }
    const current = found.at(-1);
    const choice = open && CHOICE_LINE.exec(first);
    if (choice) {
      // A choice past H, or with its letter out of order, is never left out unsaid: its empty label makes the question not whole.
      open.choices.push(choice[1] === LETTERS[open.choices.length] ? choice[2] : '');
      open.tail += `\n${text}`;
      near = false;
      above = open;
      if (block.outdented) open = null;
      else beside = 'choices';
      continue;
    }
    // It says the choices above it again, so its letters are theirs.
    if (above && !block.choice && repeats(text, above, right)) {
      // Below choices that did not ask, it does.
      if (!above.choices.length) above.after = block;
      open = null;
      lead = '';
      beside = right && 'words';
      continue;
    }
    if (block.outdented) open = null;
    if (block.heading || (!block.choice && numberedItem(first) !== null)) near = false;
    if (!block.choice) {
      const starts = block.heading || (!block.indented && (isItem(first) || (block.gap && !lead.endsWith('?'))));
      lead = oneLine(`${starts ? '' : lead} ${plain(block.said)}`);
    }
    const bold = [...text.matchAll(BOLD_QUESTION)];
    const marked = text.includes('?');
    if (bold.length) {
      for (const [at, match] of bold.entries()) add(block, { text: match[1] || match[2], tail: text.slice(match.index + match[0].length, bold[at + 1]?.index) });
      if (before && endsAsking(text)) before.after = found.at(-1);
    } else if (FIRST_CHOICE.test(first) && !near && !(open && !open.choices.length)) {
      ended = add(block, { text: lead, last, tail: text, ending: endsAsking(text) });
    } else if (block.choice && current) {
      current.tail += `\n${text}`;
      Object.assign(current, { ending: endsAsking(text), marked: current.marked || blocks[index - 1].text.includes('?') });
      ended = current;
    } else if (!near && (replyPair(text) || (marked || cued(text) ? SHOWS.any(text) || SHOWS.asked(text) : SHOWS.alone(text)))) {
      // The question is what comes before the first letter, from its own label on where the block holds more than one;
      // with the letters in brackets, or after "reply", it is the whole block.
      const at = /\(A[.,):]/i.test(lead) ? -1 : lead.search(A_IN_LINE);
      const letter = ANSWERS.test(lead.slice(0, at + 1)) ? -1 : at;
      ended = add(block, { text: lead.slice(0, letter < 0 ? lead.length : letter).replace(/^.*\b(?=Q\d{1,7}:)/i, ''), before: lead, tail: text, ending: marked });
      lead = '';
    } else if (near) current.tail += `\n${text}`;
    else {
      // A question right after the choices asks for one of them, unless choices of its own follow.
      if (before && endsAsking(text) && !blocks[index + 1]?.choice) before.after = block;
      // So does what follows an answer the owner gave, where its letters stand as labels.
      if ((block.owner && SHOWS.named(text)) || (block.recap && (SHOWS.asked(text) || BOTH_AFTER(text)))) add(block, { text: lead, tail: text, unsure: true });
      else if (current) current.later += `\n${text}`;
    }
    near = bold.length > 0 || (near && !FIRST_CHOICE.test(first));
    beside = ended || (bold.length > 0 && SHOWS.any(text)) ? 'choices' : '';
    if (beside) above = ended || found.at(-1);
    else if (block.heading || marked || /:[\s*_]*$/.test(text) || (!block.indented && isItem(first))) above = null;
    if (marked) last = plain(block.said);
  }
  const shows = ({ text, choices, tail, owner }, asks) => {
    const all = `${text}\n${tail}`;
    return choices.length > 0 || replyPair(all) || [owner && !asks ? SHOWS.capitals : SHOWS.list, asks ? SHOWS.asked : SHOWS.alone].some(shape => shape(all));
  };
  return found.map(entry => {
    const { text, last: earlier, owner, choices, tail, later: below, unsure, ending, marked, after, before, recap } = entry;
    const all = `${text}\n${tail}`;
    const first = text.includes('?') || cued(all);
    // The mark that ends the last choice asks for them all; a list with one in an earlier choice too is a check list.
    const later = (ending && !marked) || Boolean(after && !(found.includes(after) && shows(after, true)));
    const asks = first || later;
    const ask = { ...shaped(asks || owner ? text : earlier || text, labelsOf(choices), tail), owner };
    if (ask.whole) return { ...ask, said: itemLines(lines, entry.at), labels: ask.options.map(({ label }) => label) };
    if (unsure) return { ...ask, before, recap, labels: labelsIn(tail), question: ask.question || NO_WORDS, lettered: true, choose: false };
    const shown = shows(entry, asks);
    const lettered = shown || (asks && SHOWS.any(all));
    const far = !lettered && SHOWS[owner && !asks ? 'named' : 'any'](`${all}\n${below}`);
    return { ...ask, before, recap, below: far ? below : '', followed: Boolean(after), labels: labelsIn(far ? `${tail}\n${below}` : tail), question: ask.question || NO_WORDS, lettered: lettered || far, choose: first ? lettered : shown && (later || owner || Boolean(earlier)) };
  });
}

// ---- the list ----

// What a question's file holds: its words and its choices, two or more while it is open.
const wholeQuestion = value => typeof value.question === 'string' && (value.said === undefined || typeof value.said === 'string') && Array.isArray(value.options) && (Boolean(value.closed_at) || value.options.length >= 2)
  && value.options.every((option, index) => option?.letter === LETTERS[index] && typeof option.label === 'string');

const tooLong = ({ question, options }) => question.length > TEXT_MAX || options.some(option => option.label.length > LABEL_MAX);
// What is kept of a question's item: its lines, or the mark that they are too long to keep.
const keptWords = (said, over = true) => (!said ? {} : said.length > SAID_MAX ? { over } : { said });
// A text's words with its reasons, without the pick mark's own two words, which may stand anywhere in a choice; and the
// letter of the choice that carries that mark, or ''.
const PICKED = /(?<=\(\W{0,4})(?:my pick|recommended)\b/i;
const allWords = text => wordsOf(text.replace(new RegExp(PICKED.source, 'gi'), ' '));
const pickOf = text => { const at = text.search(PICKED); return at < 0 ? '' : [...text.slice(0, at).matchAll(/(?<![\p{L}\p{N}.])([A-H])[.)]/gu)].at(-1)?.[1] ?? ''; };
// Whether `many` holds each line of `few`, whatever the order of the lines; and all its words, in their order.
const holdsLines = (many, few) => few.split('\n').every(line => ` ${allWords(many)} `.includes(` ${allWords(line)} `) || !allWords(line));
const inOrderWords = (many, few) => { let at = 0; const words = many.split(' '); return few.split(' ').filter(Boolean).every(word => { at = words.indexOf(word, at) + 1; return at > 0; }); };

// What is known of a question given by hand: `choices` in full, each a label with its reason and the pick, and the other
// lines of its item, those before its choices (`lead`) and those after (`notes`). As shaped, with `lines`, the choices as
// given, `said`, and `more`, whether that is more than the choices alone.
function byHand(question, choices, { lead = [], notes = [] }) {
  const lines = choices.map((choice, index) => choice.replace(new RegExp(`^${LETTERS[index]}[.)]\\s+`), ''));
  const ask = shaped(question, labelsOf(lines));
  const said = [...lead, ...lines.map((choice, index) => `- **${LETTERS[index]}.** ${choice}`), ...notes].join('\n');
  const more = lead.length + notes.length > 0 || pickOf(said) || lines.some((line, index) => wordsOf(line) !== wordsOf(ask.options[index]?.label));
  if (tooLong(ask) || said.length > SAID_MAX) throw Object.assign(new Error('too long'), { code: 'TOO_LONG' });
  return { ...ask, lines, said, more };
}
// What a kept question holds none of, in words: the reasons of its choices, its pick and, where `before` had some, its
// other lines.
function lackOf(entry, before = {}) {
  const choiceIn = line => CHOICE_LINE.exec(` ${line}`);
  const linesOf = said => (said ?? '').split('\n').filter(line => line.trim());
  const said = new Map(linesOf(entry.said).map(choiceIn).filter(Boolean).map(([, letter, text]) => [letter, text]));
  const bare = entry.options.filter(({ letter, label }) => { const text = said.get(letter) ?? label; return wordsOf(unmarked(text)) === wordsOf(labelsOf([text])[0]); }).map(({ letter }) => letter);
  const others = text => linesOf(text).filter(line => !choiceIn(line)).length;
  return [...(bare.length ? [`no reason for ${bare.join(', ')}`] : []), ...(pickOf(entry.said ?? choicesOf(entry)) ? [] : ['no pick']), ...(others(before.said) > others(entry.said) ? ['fewer other lines than before'] : [])];
}

// Whether a listed question is this one, also where an older Toolkit kept its reasons as its choices.
function isKept(entry, ask) {
  const whole = (ask.said ?? '').split('\n').map(line => CHOICE_LINE.exec(` ${line}`)?.[2]).filter(Boolean).map(text => ({ label: text.replace(/\*\*|__/g, '') }));
  return sameQuestion(entry, ask) || sameQuestion(entry, { question: ask.question, options: whole });
}

class OwnerQuestions {
  #files;
  constructor({ folder, nowMs = Date.now() }) { this.#files = new NumberedFiles({ folder, letter: 'Q', schema: SCHEMA, whole: wholeQuestion, nowMs }); }

  // The list of one repository on this computer; `deps.home` as in programme-attention-cache.cjs.
  static of(repository, deps = {}) { return new OwnerQuestions({ folder: NumberedFiles.folderOf(repository, 'questions', deps.home), nowMs: deps.nowMs }); }

  get folder() { return this.#files.folder; }

  // { open, closed, unread }: the open and the closed questions, oldest first, and the labels of those that could
  // not be read, each of which may be open.
  read() { return this.#files.read(); }

  // Keeps a question and returns it with its number. The same question still open (sameQuestion) keeps the number it
  // has. A label it was asked under that is not its own is kept in `asked_as`, since the owner may answer by it.
  add({ question, options, number: label = null, said = '' }) {
    if (tooLong({ question, options })) throw Object.assign(new Error('too long'), { code: 'TOO_LONG' });
    const same = this.read().open.find(entry => isKept(entry, { question, options, said }));
    const under = number => (label && label !== number ? [label] : []);
    if (same) {
      const asked = [...new Set([...(same.asked_as || []), ...under(same.number)])];
      return asked.length > (same.asked_as || []).length ? this.#files.save({ ...same, asked_as: asked }) : same;
    }
    return this.#files.add(number => ({ question, options, ...keptWords(said), ...(under(number).length ? { asked_as: under(number) } : {}) }));
  }

  // Keeps a question said by hand (byHand). One still open takes what more is said of it, and is never cut: also one an older
  // Toolkit kept with its reasons as its choices. Gives { entry, other }, `other` when it is kept in other words than these.
  keep({ more, ...given }) {
    const ask = more ? given : { ...given, said: undefined };
    const listed = this.read().open.find(entry => isKept(entry, ask));
    if (!listed) return { entry: this.add(ask), other: false };
    if (ask.said) this.#keepSaid(listed, { options: ask.options, said: ask.said }, { note: false });
    const entry = this.#files.load(listed.number);
    const has = entry.said ?? choicesOf(entry);
    return { entry, other: Boolean(ask.said) && (!holdsLines(has, ask.said) || Boolean(pickOf(ask.said) && pickOf(ask.said) !== pickOf(has))) };
  }

  // Closes an open question; false when none has that number. The owner's answer, or why it is not needed, stays in
  // the chat that closed it: what is kept is what the list reads back, the question, its choices and when it closed
  // (a question closed since it was asked is not asked again). A damaged file is closed too, so it does not count as
  // open for good.
  close(number) {
    return this.#files.close(number, { kept: ({ question, options }) => ({ question, options }), blank: { question: '', options: [] } });
  }

  // Keeps what a reply showed of a listed question's choices (shownAs).
  #noteShown(entry, ask) {
    const shown = shownAs(entry, ask);
    return shown === entry.shown ? entry : this.#files.save({ ...entry, shown });
  }
  // Keeps what a reply said of a listed question when it says all that is kept and more; what is kept never gets shorter.
  // Said in other words, it is kept as it was with a mark (`other`), and the controller is told once, with the owner's
  // next message and without a stop (replyContext): the owner sees the kept words at that same turn end.
  // One shown in a shape that is not kept is still that question: what more it says (`tail`) is kept as well, or, where its
  // choices could not be read, told.
  #keepSaid(entry, { whole = true, tail = '', said = ownPart(tail, entry), options, labels = labelsIn(said) }, { note = true } = {}) {
    const has = entry.said ?? choicesOf(entry);
    if (!whole && !(labels.length === entry.options.length && said && !twoPairs(said) && showsChoices(said, { options: labels.map((label, index) => ({ letter: LETTERS[index], label })) }))) {
      const words = allWords(said);
      if (note && labels.length > 1 && !inOrderWords(allWords(has), words) && entry.other?.words !== words) this.#files.save({ ...entry, other: { words } });
      return;
    }
    if (!(whole ? options.map(({ label }) => label) : labels).every((label, index) => sameChoice(entry.options, index, label))) return;
    const [kept, now] = [has, said].map(allWords);
    const picks = [has, said].map(pickOf);
    const otherPick = picks.every(Boolean) && picks[0] !== picks[1];
    if (!otherPick && (holdsLines(has, said) ? !picks[1] || picks[0] : inOrderWords(kept, now))) return;
    if (!otherPick && inOrderWords(now, kept) && (picks[1] || !picks[0])) { const { over, ...rest } = entry; this.#files.save({ ...rest, ...keptWords(said, over) }); return; }
    const words = `${picks[1]} ${now}`;
    if (note && entry.other?.words !== words) this.#files.save({ ...entry, other: { words } });
  }
  // Puts other words in an open question on purpose, a fact that changed: `choices` in full, each still the choice its
  // letter stood for (code OTHER_CHOICES), and `lead` and `notes`, the other lines of its item. Gives the entry, or null for none.
  reword(number, { question, choices, lead = [], notes = [] }) {
    const entry = this.#files.load(number);
    if (!entry || entry.closed_at) return null;
    const ask = byHand(question, choices, { lead, notes });
    if (!ask.whole || ask.lines.length !== entry.options.length || !ask.options.every(({ label }, index) => sameChoice(entry.options, index, label))) throw Object.assign(new Error('other choices'), { code: 'OTHER_CHOICES' });
    const { shown, over, other, said, ...rest } = entry;
    return this.#files.save({ ...rest, question: ask.question, options: ask.options, said: ask.said });
  }
  // A stop told the controller that the reasons of these are too long to keep.
  toldLong(entries) {
    for (const { number } of entries) try {
      const entry = this.#files.load(number);
      if (entry && !entry.closed_at) this.#files.save({ ...entry, over: 'told' });
    } catch { /* told again at the next stop */ }
  }
  // The controller was told that these questions were shown with other choices or in other words, so it is told once.
  told(entries) {
    for (const { number, shown, other } of entries) {
      const entry = this.#files.load(number);
      if (entry && !entry.closed_at) this.#files.save({ ...entry, ...(shown ? { shown: { ...shown, told: true } } : {}), ...(other ? { other: { ...other, told: true } } : {}) });
    }
  }

  // What a turn end does with the list: keeps the questions its reply asks and the one in the app's box (`box`, with
  // `at`, when it was asked; `before`, all this turn asked so far), then gives { open, missing, dropped, relabelled, twins, unread, failed }: the open ones;
  // those of them the owner does not see whole in this reply; those a Needs-you list in it left out, though they were
  // open before it; those this reply asked under a label that is not their own ({ entry, label }); those it asked
  // in the words of another open one with other choices ([older, newer]); `cutShort`, those whose reasons are too long to keep, that no stop has named yet; the ones that cannot be read; and the
  // questions that could not be kept ({ question, why }).
  atTurnEnd({ reply, box = null, needsYou = false, before: said = [] }) {
    const before = this.read();
    const inReply = questionsIn(reply);
    // The same box is read again at every stop of its turn: one closed since it was shown stays closed.
    const settled = box && before.closed.some(entry => sameQuestion(entry, box) && Date.parse(entry.closed_at) >= box.at);
    const asked = [...inReply, ...(box && !settled ? [box] : [])];
    const failed = [], relabelled = [], twins = [];
    for (const ask of asked.filter(entry => !toolkitsOwn(entry.question))) {
      try {
        const earlier = this.read().open;
        // An open question shown under its own label in its own words is that question, whatever its choices say:
        // the owner answers it by that label.
        const own = earlier.find(entry => ownLabel(entry, ask));
        if (own) { const noted = this.#noteShown(own, ask); if (ask.whole) this.#keepSaid(noted, ask); }
        if (own || !ask.whole) continue;
        const entry = this.add(ask);
        const known = earlier.find(({ number }) => number === entry.number);
        if (known) { const noted = this.#noteShown(entry, ask); if (ask !== box) this.#keepSaid(noted, ask); }
        if ((entry.asked_as || []).length > (known?.asked_as || []).length) relabelled.push({ entry, label: ask.number });
        const twin = known ? null : earlier.find(({ question }) => textKey(question) === textKey(entry.question));
        if (twin) twins.push([twin, entry]);
      } catch (error) { failed.push({ question: ask.question, why: error.code === 'TOO_LONG' ? `over ${TEXT_MAX} characters, or ${LABEL_MAX} in a choice` : error.code || 'error' }); }
    }
    // One shown in a shape that is not kept, though the list has it by now, from the app's box or by its choices alone: what
    // more it says, in this reply or earlier in this turn (`said`). What was said earlier only fills in one that has its
    // choices alone: words put in on purpose since then stay.
    const bare = entry => entry.said === undefined && !entry.over;
    for (const ask of said.filter(entry => entry.whole && entry.said)) {
      const entry = this.read().open.find(item => ownLabel(item, ask) || isKept(item, ask));
      try { if (entry && bare(entry)) this.#keepSaid(entry, ask, { note: false }); } catch (error) { failed.push({ question: ask.question, why: error.code || 'error' }); }
    }
    for (const ask of [...said, ...inReply].filter(entry => !entry.whole && entry.lettered)) {
      const note = inReply.includes(ask);
      const { tail } = ask;
      try { for (const entry of this.read().open.filter(item => ownLabel(item, ask) || (ask.number === null && sameWords(item.question, ask.question)) || headed(tail, item)).filter(item => note || bare(item))) this.#keepSaid(entry, { whole: false, tail }, { note }); } catch (error) { failed.push({ question: ask.question, why: error.code || 'error' }); }
    }
    const { open, closed, unread } = this.read();
    // The only open question needs no label to be answered, so one just asked alone and without a label is seen whole.
    const alone = open.length === 1 && !unread.length && asked.length === 1 && asked[0].number === null && isKept(open[0], asked[0]);
    const missing = alone && (open[0].said ? asked[0].said && allWords(asked[0].said) === allWords(open[0].said) && pickOf(asked[0].said) === pickOf(open[0].said) : true) ? [] : open.filter(entry => !showsWhole(reply, entry));
    const was = new Set(before.open.map(entry => entry.number));
    // A Needs you list that names one by its label and its own words, or asks the only one again as the app's box
    // may, left nothing out, though the owner's line still shows its choices as kept. Only the list itself counts:
    // a status line above it names nothing on it.
    const listed = needsYouText(reply);
    const again = alone && (asked[0] === box || asked[0].owner);
    return { open, closed, unread, failed, missing, relabelled, twins, cutShort: open.filter(entry => entry.over === true), dropped: needsYou && !again ? open.filter(entry => was.has(entry.number) && !afterHead(listed, entry).length) : [] };
  }

  // `question add --text "<question>" --option "<choice: reason>"... --note "<another line of it>"... | close Q<n> --answer "<the owner's
  // words>" | close Q<n> --because "<why it is not needed>" | reword Q<n> --text "<question>" --option "<choice: reason>"... --note
  // "<another line of it>"... | list`. Returns the exit code.
  static command(args, { questions, stdout, stderr }) {
    const usage = 'Usage: toolkit-owed-check-hook.cjs question add ' + EVERY_WORD + ' | question close Q<n> --answer "<the owner\'s words>" | question close Q<n> --because "<why it is not needed>" | question reword Q<n> ' + EVERY_WORD + ' | question list';
    const fail = text => { stderr.write(`${text}\n`); return 1; };
    const [verb, ...rest] = args;
    const label = ['close', 'reword'].includes(verb) ? rest.shift() : null;
    const number = Number(/^Q([1-9]\d{0,6})$/i.exec(String(label))?.[1]);
    // A note given before the first choice stands before them.
    const given = { text: [], option: [], lead: [], note: [], answer: [], because: [] };
    while (rest.length) {
      const name = /^--(text|option|note|answer|because)$/.exec(rest.shift())?.[1];
      const value = oneLine(rest.shift());
      if (!name || !value) return fail(usage);
      if (['text', 'option', 'note'].includes(name) && UNFILLED.test(value)) return fail(`Not saved: "${value}" is a blank of the command. Write in what the owner was shown, or leave a --note out.`);
      given[name === 'note' && !given.option.length ? 'lead' : name].push(value);
    }
    const only = (...names) => Object.entries(given).every(([name, values]) => names.includes(name) || !values.length);
    try {
      if (verb === 'list' && only()) {
        const { open, unread } = questions.read();
        if (unread.length) stderr.write(`Could not be read: ${unread.join(', ')} in ${questions.folder}.\n`);
        stdout.write(open.length ? `${open.map(lineOf).join('\n')}\n` : 'No open questions.\n');
        return unread.length ? 1 : 0;
      }
      const lacks = (entry, before) => { const lack = lackOf(entry, before); return lack.length ? `It holds ${lack.join(' and ')}. If the owner was shown more than this, run the command again with it: ${EVERY_WORD}.\n` : ''; };
      if (verb === 'add' && only('text', 'option', 'lead', 'note') && given.text.length === 1) {
        const asked = byHand(given.text[0], given.option, { lead: given.lead, notes: given.note });
        if (!asked.whole || !given.text[0].endsWith('?')) return fail(`Not saved: a question ends with a question mark and has 2 to ${LETTERS.length} choices.\n${usage}`);
        if (toolkitsOwn(asked.question)) return fail('Not saved: Toolkit keeps its own record of that question (the merge card, governance).');
        const twin = questions.read().open.find(entry => textKey(entry.question) === textKey(asked.question) && !isKept(entry, asked));
        const { entry: kept, other } = questions.keep(asked);
        stdout.write(`Saved as ${nameOf(kept.number)}. This is all that is kept of it, so check it against what the owner was shown, and ask it with that label:\n${inFull(kept)}\n${other ? `${nameOf(kept.number)} was kept before in other words than these, and stays as it was. If a fact in it changed, run ${command(`reword ${nameOf(kept.number)} ${EVERY_WORD}`)}.\n` : lacks(kept)}${twin ? `${nameOf(twin.number)} asks the same words with other choices, or in another order, and is still open: close it if this one takes its place.\n` : ''}`);
        return 0;
      }
      if (verb === 'close' && only('answer', 'because') && given.answer.length + given.because.length === 1) {
        if (!number) return fail(usage);
        if (isBlank([...given.answer, ...given.because][0])) return fail(`Not closed: those are the words this command prints as a blank. Put the owner's answer, or why it is not needed, in their place.\n${usage}`);
        if (!questions.close(number)) return fail(`Not saved: no open question ${nameOf(number)}.`);
        stdout.write(`Closed ${nameOf(number)}.\n`);
        return 0;
      }
      if (verb === 'reword' && only('text', 'option', 'lead', 'note') && given.text.length === 1 && number) {
        const before = questions.read().open.find(entry => entry.number === number);
        const kept = questions.reword(number, { question: given.text[0], choices: given.option, lead: given.lead, notes: given.note });
        if (!kept) return fail(`Not saved: no open question ${nameOf(number)}.`);
        stdout.write(`Saved. This is all of it now, so show it so:\n${inFull(kept)}\n${lacks(kept, before)}`);
        return 0;
      }
    } catch (error) {
      if (error.code === 'OTHER_CHOICES') return fail(`Not saved: these are not the choices of ${label}, so its letters would mean something else. Close it, then ask a new question.`);
      if (error.code === 'TOO_LONG') return fail(`Not saved: a question is at most ${TEXT_MAX} characters, a choice ${LABEL_MAX}, and its choices with their reasons ${SAID_MAX}.`);
      return fail(`Not saved: the question list in ${questions.folder} could not be read or written (${error.code || 'error'}). Check that folder, then run the command again.`);
    }
    return fail(usage);
  }
}

// ---- showing them ----

// A choice's words, or a text's, with the pick marks left out.
const choiceWords = text => wordsOf(unmarked(String(text)));
const NEGATED = /\b(?:no|not|never|without|cannot|don t|can t|won t)\b/;
// Whether `shown`, a choice as a reply shows it under a listed question's letter, is still that choice, only shorter,
// longer or with its reason in other words. Its first part, up to a full stop, semicolon, colon, bracket or dash, says
// what is done: one holds all the other's words in their order, so a word put in another's place ("start", "stop") makes
// another choice, however long the rest is, and so does a "not" in only one of them. Of the whole, more than nine in
// ten of the shorter one's words are the other's, with no number of its own, and no other choice of the question is
// closer to it. Anything less sure is another choice, so its letter is held. One with no words says nothing. A choice
// added by hand can hold its own letter ("A. Yes").
const partsOf = text => unmarked(String(text)).replace(/^\s*[A-H][.)]\s+/, '').replace(/^([\s*_]*(?:yes|no|ok)):(?=[\s*_])/i, '$1').split(/[.;:](?=[\s*_]|$)|\(|\s[-\u2013\u2014]\s/).map(choiceWords).filter(Boolean);
const firstPart = text => partsOf(text)[0] || '';
// Whether one of two showings of a choice adds a step to the other: its first part goes on with "and" or the like, or
// a later part starts with one ("Merge now", then "Merge now and deploy").
const STEP = /^(?:and|then|also|plus|without)\b/;
const grows = (short, long) => STEP.test(` ${long[0]} `.split(` ${short[0]} `).slice(1).join(' ')) || (long[0] === short[0] && long.slice(1).some(part => STEP.test(part) && !short.includes(part)));
const grown = (own, shown) => { const [a, b] = [own, shown].map(partsOf); return a.length > 0 && b.length > 0 && (grows(a, b) || grows(b, a)); };
// Whether a word of one stands turned round in the other, wherever in the choice ("add" for "remove").
const OPPOSITES = [['start', 'stop'], ['on', 'off'], ['before', 'after'], ['keep', 'drop'], ['keep', 'delete'], ['keep', 'remove'], ['add', 'remove'], ['add', 'drop'], ['allow', 'block'], ['allow', 'refuse'], ['with', 'without'], ['all', 'none'], ['first', 'last'], ['more', 'fewer'], ['more', 'less'], ['merge', 'close'], ['open', 'close'], ['now', 'later'], ['only', 'also'], ['yes', 'no'], ['up', 'down'], ['in', 'out'], ['public', 'private'], ['old', 'new'], ['both', 'neither'], ['one', 'two'], ['always', 'never'], ['enable', 'disable'], ['show', 'hide'], ['include', 'exclude']];
function turned(own, said) {
  const [a, b] = [own, said].map(text => text.split(' '));
  const less = (from, to, word) => to.filter(item => item === word).length < from.filter(item => item === word).length;
  return OPPOSITES.some(([one, other]) => (less(a, b, one) && less(b, a, other)) || (less(a, b, other) && less(b, a, one)));
}
function sameChoice(options, index, shown) {
  const said = choiceWords(shown);
  if (!said) return true;
  if (!options[index]) return false;
  const [own, ...others] = [options[index], ...options.filter((option, at) => at !== index)].map(option => choiceWords(option.label));
  if (own === said) return true;
  if (others.includes(said) || grown(options[index].label, shown) || turned(own, said)) return false;
  if (`${said} `.startsWith(`${own} `) || `${own} `.startsWith(`${said} `)) return true;
  const holds = (many, few) => few.split(' ').reduce((at, word) => (at < 0 ? at : many.split(' ').indexOf(word, at) + 1 || -1), 0) >= 0;
  const [does, shows] = [options[index].label, shown].map(firstPart);
  const words = text => new Set(text.split(' '));
  const share = text => { const [a, b] = [words(text), words(said)]; return [...a].filter(word => b.has(word)).length / Math.min(a.size, b.size); };
  return (holds(does, shows) || holds(shows, does)) && NEGATED.test(does) === NEGATED.test(shows) && ![...words(said)].some(word => /\d/.test(word) && !words(own).has(word))
    && share(own) > 0.9 && others.every(other => share(other) <= share(own));
}
// The choices a listed question was last shown with, where they are not only shorter or in other words but really
// others: { options, told }, `told` once the controller knows. The owner's letter may mean either, so it is held.
function shownAs(entry, ask, before = entry.shown) {
  const labels = ask.whole ? ask.options.map(({ label }) => label) : ask.labels || [];
  if (labels.length < 2) return entry.shown;
  if (labels.every((label, index) => sameChoice(entry.options, index, label))) return undefined;
  const options = labels.map((label, index) => ({ letter: LETTERS[index], label: oneLine(label) }));
  return JSON.stringify(before?.options) === JSON.stringify(options) ? before : { options, told: false };
}

const choicesOf = entry => entry.options.map(option => `${option.letter}. ${option.label}`).join('; ');
// All that is kept of a question, on one line: each line of its item without its list mark and bold, or its choices.
const BOLD = /(?<![\p{L}\p{N}_])(\*\*|__)(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu;
const wordsLine = entry => (entry.said ? entry.said.split('\n').map(line => oneLine(line.replace(ITEM, '').replace(BOLD, '$2').replace(/\*\*/g, ''))).filter(Boolean)
  .map(line => (/[.!?:;,]$/.test(line) ? line : `${line}.`)).join(' ').replace(/[.;,\s]+$/, '') : `${choicesOf(entry)}${entry.over ? '. Its reasons were too long to keep: ask for them' : ''}`);
// The same as it stood in the reply, to be put on the list again.
const inFull = entry => (entry.said ? `**Question ${nameOf(entry.number)}: ${entry.question}**\n${entry.said.split('\n').map(line => (line ? `   ${line}` : '')).join('\n')}` : `${nameOf(entry.number)}: ${entry.question} ${choicesOf(entry)}`);
// One open question, on one line, as the owner reads it at a turn end and the controller in a stop.
const lineOf = entry => `Open question ${nameOf(entry.number)}: ${entry.question} ${wordsLine(entry)}. Reply "${nameOf(entry.number)} A" or in your own words.`;

// Whether a text holds every choice of a question with its letter, in order.
function showsChoices(text, entry) {
  const words = choiceWords(text);
  let at = 0;
  return entry.options.every(option => {
    const choice = ` ${choiceWords(`${option.letter} ${option.label}`)} `;
    const found = ` ${words} `.indexOf(choice, at);
    at = found + choice.length - 1;
    return found >= 0;
  });
}

// A label that starts a question ("Q4:", "Question Q4:"); one inside a choice or a reason ("In Q4") starts none.
const LABEL_START = /(?=(?<![\p{L}\p{N}])Q\d{1,7}[ \t]*:)/iu;
// The part of what follows a question's words in a reply that is said of it: up to the next question's label, or behind its
// own label and words where the reply gives several on one line.
const headed = (text, entry) => text.split(LABEL_START).find(piece => ` ${choiceWords(piece)} `.startsWith(` ${choiceWords(`${nameOf(entry.number)} ${entry.question}`)} `));
function ownPart(tail, entry) {
  const piece = headed(tail, entry) ?? tail.split(LABEL_START)[0];
  const at = piece.indexOf(entry.question);
  return (at < 0 ? piece : piece.slice(at + entry.question.length)).trim();
}
// What follows an open question's label and its own words, up to the label that starts the next question, as
// choiceWords gives it: one for each place the reply shows them.
function afterHead(reply, entry) {
  if (typeof reply !== 'string') return [];
  const head = ` ${choiceWords(`${nameOf(entry.number)} ${entry.question}`)} `;
  return reply.split(LABEL_START).flatMap(piece => {
    const said = ` ${choiceWords(piece)} `;
    const at = said.indexOf(head);
    return at < 0 ? [] : [said.slice(at + head.length - 1).trim()];
  });
}
// Whether a reply shows an open question whole: its label with its own words right after it, then all that is kept of its
// item; or, of one with its choices alone, every choice with its letter, in order, before the label that starts the
// next question.
const showsWhole = (reply, entry) => (entry.said ? showsSaid(reply, entry) : showsHead(reply, entry));
function showsSaid(reply, entry) {
  if (typeof reply !== 'string') return false;
  const [all, own] = [allWords(reply), allWords(`${nameOf(entry.number)} ${entry.question} ${entry.said}`)];
  const pick = pickOf(entry.said);
  return ` ${all} `.includes(` ${own} `) && (!pick || reply.split(LABEL_START).some(piece => allWords(piece).startsWith(allWords(`${nameOf(entry.number)} ${entry.question}`)) && pickOf(piece) === pick));
}
const showsHead = (reply, entry) => afterHead(reply, entry).some(rest => showsChoices(rest, entry));

// The places in `open` of the questions a stop shows in full, the newest first.
function shownInStop(open) {
  let room = STOP_BYTES;
  return new Set([...open.keys()].reverse().filter(at => { const size = Buffer.byteLength(open[at].said ?? ''); if (size > room) return false; room -= size; return true; }));
}
// What a stop tells the controller while questions are open, or ''.
const stopText = open => (open.length ? [`Questions the owner has not answered (${open.length}):`, ...open.map((entry, at) => `- ${shownInStop(open).has(at) ? inFull(entry) : `${nameOf(entry.number)}: ${entry.question} ${choicesOf(entry)} (its reasons are too long to show here: ${command('list')} shows them)`}`),
  `Each is the owner's step until it is closed: put every one on the Needs you list with its label, its words and all its lettered choices, each with its reason and the pick, unchanged and never shorter, however often it was shown. A fact that changed goes in with ${command(`reword Q<n> ${EVERY_WORD}`)}. Once the owner answers one, record the answer and run ${CLOSE_ANY}; close one no longer needed with --because "<why>".`].join('\n') : '');

// The faults of a reply against the list (atTurnEnd), as ownerFormat.replyNote gives its own: a question in a shape
// that cannot be kept (unshaped), and one whose reasons are too long to keep; one asked
// under a label that is not its own; one asked again with other choices; and a Needs-you list that leaves one out;
// or null.
function listFault({ open = [], dropped = [], relabelled = [], twins = [], unkept = [], cutShort = [] }) {
  const listedUnder = ask => open.find(entry => (ask.asked_as || []).includes(entry.number));
  const fresh = unkept.filter(ask => !listedUnder(ask));
  const said = [
    ...unkept.filter(ask => listedUnder(ask)).map(ask => { const listed = listedUnder(ask); return `your question "${cut(ask.question, NAME_MAX)}" is shown under ${nameOf(listed.number)}, which the list holds as "${cut(listed.question, NAME_MAX)}": show ${nameOf(listed.number)} in those words, with its choices, or ask a new question under no label.`; }),
    ...fresh.map(({ question }) => `your question "${cut(question, NAME_MAX)}" was not kept on the list of open questions: that reads only a numbered, fully bold question that ends in "?", each lettered choice nested under it, or the app's box with two reply buttons or more. Keep it with ${command(`add ${EVERY_WORD}`)}, ${HOW_WHOLE}.`),
    ...relabelled.map(({ entry, label }) => `your question "${cut(entry.question, NAME_MAX)}" carries the label ${nameOf(label)}, which is not its own. It is kept as ${nameOf(entry.number)}: ask it under that label, so the owner's answer reaches it.`),
    ...twins.map(([older, newer]) => `${nameOf(older.number)} and ${nameOf(newer.number)} ask the same words with other choices, or in another order, and both are open: close the one no longer needed.`),
    ...cutShort.map(entry => `the choices of ${nameOf(entry.number)} with their reasons are over ${SAID_MAX} characters, so only its words and choices are kept: put it in fewer words with ${command(`reword ${nameOf(entry.number)} ${EVERY_WORD}`)}, ${HOW_WHOLE}.`),
    ...(dropped.length ? [`your Needs you list left out ${dropped.map(entry => nameOf(entry.number)).join(', ')}, which the owner has not answered.`] : []),
  ];
  return said.length ? { outcome: dropped.length ? 'QUESTION_DROPPED' : fresh.length ? 'QUESTION_NOT_KEPT' : 'QUESTION_UNCLEAR', note: `Toolkit owed check: ${said.join(' Also, ')} Now reply with only the whole **Needs you:** list, with every open question on it whole: "Q<n>: <question>", then each lettered choice with its reason and the pick, as the list of them gives it.` } : null;
}

// ---- reading the owner's reply ----

const LABELLED_ANSWER = /^Q\d{1,7}[ :.)=-]{0,3}[A-H](?:(?:[ ,;.&]{1,3}|,? and )Q\d{1,7}[ :.)=-]{0,3}[A-H])*$/i;
const answerText = prompt => oneLine(prompt).replace(/[.!]+$/, '');
const letterOf = text => /^\(?([A-H])\)?$/i.exec(text)?.[1].toUpperCase();
// Whether a message is only a letter, or letters by label.
const answerShaped = prompt => { const text = answerText(prompt); return Boolean(letterOf(text)) || LABELLED_ANSWER.test(text); };

// What the controller is told when what is open could not be read at all: `why` in a few words.
const unreadContext = why => `Toolkit owner questions: ${why}, so which questions to the owner are open is not known. Apply a letter to none of them: ask the owner, in one line, which question it answers.`;

// A status line that says only that a question, by its label, waits for the owner.
const WAITS = /^(?:(?:Q\d{1,7}|(?:still|only|just|waiting|waits|awaiting|pending|unanswered|open|is|remains|on|for|the|you|your|owner|question|reply|answer|pick|with)\b|not answered\b|yet\b)[\s:*_"'(.,-]*)+$/i;

// Of the questions this chat's last turn asked (`asks`, as shaped, each with `at`, when, and `last`, whether the turn
// ended with it), those open and not on the list, so no question counts as answered or missing because it was never
// kept: the turn end did not run, could not save it, or cannot keep its shape. Each as { question, options, number:
// null, asked_as, remind }: `remind` is false for one that only makes a letter unclear (Toolkit's own, one that is
// not whole, or one from the middle of a turn). A listed one asked under another label gets that label too. Text that
// shows no lettered choices (bold words that end in "?") asks nothing; one that shows them holds a letter wherever its "?"
// is; the app's box always asks. A listed one gets the choices it was last shown with (shownAs).
function notKept(asks, { open, closed }) {
  const loose = [];
  const before = new Map(open.map(entry => [entry, entry.shown]));
  // One that says only that a listed one waits, by its label, with that one's choices and no more, in short or whole
  // ("Q1 waits (A. old, B. new)"), is that one; with any other word before or after them, or a question right below, it
  // may ask something else. One whose choices were not read is the listed one with its words, unless it shows lettered
  // choices of its own, right there or further below; and one that only names a listed one's choices, and asks nothing,
  // is that one, unless it is an item of its own on the Needs you list, stands beside what the owner already chose or
  // shows a second pair.
  const cites = (entry, { before = '', tail = '', labels = [], followed }) => {
    const said = before.split(A_IN_LINE)[0];
    return WAITS.test(said) && [...new Set(said.match(/Q\d+/gi))].join() === nameOf(entry.number) && !followed && !tail.includes('?') && tail.match(EVERY_A)?.length === 1 && onlyChoices(entry.options, labels);
  };
  const shown = ({ tail, below = '' }) => `${tail}\n${below}`;
  const same = (entry, ask) => ownLabel(entry, ask) || (!ask.whole && cites(entry, ask)) || (ask.whole ? isKept(entry, ask)
    : sameAsk(entry.question, ask.question) ? !A_IN_LINE.test(shown(ask)) || showsChoices(shown(ask), entry)
      : ask.lettered && !ask.choose && !ask.owner && !ask.recap && !ask.tail.includes('?') && !twoPairs(ask.tail) && entry.options.length > 1 && showsChoices(ask.tail, entry));
  for (const ask of asks.filter(entry => entry.whole || entry.lettered || 'box' in entry)) {
    const listed = open.find(entry => same(entry, ask));
    if (listed) {
      if (ask.number && ask.number !== listed.number) listed.asked_as = [...(listed.asked_as || []), ask.number];
      listed.shown = shownAs(listed, ask, before.get(listed));
      continue;
    }
    if (closed.some(entry => same(entry, ask) && Date.parse(entry.closed_at) >= ask.at)) continue;
    const again = loose.find(entry => sameQuestion(entry, ask));
    const remind = ask.whole && ask.last && !toolkitsOwn(ask.question);
    if (again) again.remind ||= remind;
    else loose.push({ question: ask.question, options: ask.options, number: null, asked_as: ask.number ? [ask.number] : [], remind });
  }
  return loose;
}

// Of `asks` (as questionsIn gives them; `box` marks the app's box), the questions that ask for a choice, in a shape
// that cannot be kept, and are not on the list: the controller is told of each once, with how to keep it (listFault).
const unshaped = (asks, list) => notKept(asks.filter(ask => !ask.whole && (ask.box ? ask.question.includes('?') || cued(ask.question) : ask.choose) && !toolkitsOwn(ask.question)
  && !list.open.some(entry => ownLabel(entry, ask))), list);

// What the controller is told when the owner's message arrives while questions are open: which one it answers, where
// its shape alone says so, and how to close it. Only exact shapes are read: "Q12 A" (one or more), a letter alone, or
// one choice's own words (a tapped button sends those); any other message gets a reminder of what is open. A letter,
// or a choice's words, answers a question only when nothing else may be open: not `unread` (labels of the list that
// could not be read), not `unkept` (notKept), not `governance` (Toolkit's own question, which read this message
// first), and not `blind` (this chat's last turn could not be read). '' when there is nothing to say. It is advice:
// the controller reads every reply itself.
// Whether the controller is still to be told that a question was shown with other choices, or in other words.
const isUntold = ({ shown, other }) => Boolean((shown && !shown.told) || (other && !other.told));
function replyContext(prompt, open, { unread = [], unkept = [], governance = false, blind = false } = {}) {
  if (!open.length && !unread.length && !unkept.some(entry => entry.remind)) return '';
  const text = answerText(prompt);
  const all = [...open, ...unkept];
  const named = entry => `${entry.number ? nameOf(entry.number) : 'one not found on the list'} ("${cut(entry.question, NAME_MAX)}")`;
  const unsure = [...(unread.length ? [`${unread.join(', ')} could not be read and may be open too.`] : []), ...(blind ? ['The end of this chat could not be read, so it may have asked another.'] : [])];
  const changed = entry => `${named(entry)} was last shown with other choices (${choicesOf(entry.shown)}) than the list holds (${choicesOf(entry)}): close it with ${command(`close ${nameOf(entry.number)} --because "<why>"`)}, then ask it again as a new question, so that a letter means one thing.`;
  const reworded = entry => `${named(entry)} was last shown in other words than the owner first saw. If a fact in it changed, run ${command(`reword ${nameOf(entry.number)} ${EVERY_WORD}`)}, ${HOW_WHOLE}; if not, show it as ${command('list')} gives it.`;
  // The ones to tell of that; one this reply answers needs it no more.
  const untold = new Set(open.filter(isUntold));
  const say = (...parts) => `Toolkit owner questions: ${[...parts, ...[...untold].map(entry => (entry.shown && !entry.shown.told ? changed(entry) : reworded(entry))), ...unsure].join(' ')}`;
  const answered = (entry, letter) => {
    untold.delete(entry);
    const option = entry.options.find(item => item.letter === letter);
    const shown = entry.shown?.options.find(item => item.letter === letter);
    if (shown && !sameChoice(entry.options, LETTERS.indexOf(letter), shown.label)) return `${changed(entry)} Apply ${letter} to neither: ask the owner, in one line, which choice they mean.`;
    if (!option) return `${named(entry)} has no choice ${letter}: ask in one line which of ${choicesOf(entry)} they mean.`;
    return `${named(entry)}: ${letter}, ${option.label}. If the owner sent this, record the answer, act on it and ${entry.number ? `run ${command(`close ${nameOf(entry.number)} --answer "<the owner's words>"`)}` : 'close nothing, since it is not on the list'}.`;
  };
  if (LABELLED_ANSWER.test(text)) {
    const said = [...text.matchAll(/Q(\d{1,7})[ :.)=-]{0,3}([A-H])/gi)].map(([, digits, letter]) => {
      const number = Number(digits);
      const meant = all.filter(entry => entry.number === number || entry.asked_as?.includes(number));
      if (unread.includes(nameOf(number))) return `${nameOf(number)} could not be read: ask in one line what they mean.`;
      if (meant.length > 1) return `${nameOf(number)} was shown for ${meant.length} open questions: ${meant.map(named).join('; ')}. Apply it to none of them: ask the owner, in one line, which question it answers.`;
      return meant.length ? answered(meant[0], letter.toUpperCase()) : `${nameOf(number)} is not open: say so in one line.`;
    });
    return say('this reply answers by label.', ...said);
  }
  const list = [...all.map(named), ...unread.map(name => `${name} (not read)`), ...(governance ? ['Toolkit\'s own governance question'] : [])];
  const only = list.length === 1 && !unread.length && !blind && !governance;
  const none = `Apply it to none of them${governance ? ', the governance question included' : ''}: ask the owner, in one line, which question it answers`;
  const letter = letterOf(text);
  if (letter && only) { const said = answered(all[0], letter); return say('one question is open, so this letter answers it.', said); }
  if (letter) return say(`"${letter}" names no question${unsure.length ? ', and these may be open' : ` and ${list.length} are open`}: ${list.join('; ')}. ${none}${open.length ? ` (they can reply "${nameOf(open[0].number)} ${letter}")` : ''}.`);
  const chosen = all.flatMap(entry => entry.options.filter(option => textKey(option.label) === textKey(text)).map(option => ({ entry, option })));
  if (chosen.length === 1 && !unsure.length && !governance && unkept.every(entry => entry.options.length)) return say('this reply is one choice\'s own words.', answered(chosen[0].entry, chosen[0].option.letter));
  if (chosen.length) return say(`"${cut(text, NAME_MAX)}" is a choice of ${chosen.map(({ entry }) => named(entry)).join(' and ')}, and others may be open too. ${none}.`);
  const reminded = [...open, ...unkept.filter(entry => entry.remind)].map(named);
  return say(...(reminded.length ? [`still open: ${reminded.join('; ')}.`] : []), `If the owner sent this message and it answers one, record it, act on it and run ${CLOSE_ANY}; if one is no longer needed, close it with --because "<why>" instead.`);
}

module.exports = Object.freeze({ KEEP_MS, NAME_MAX, OwnerQuestions, answerShaped, isUntold, lineOf, listFault, notKept, questionsIn, replyContext, shaped, stopText, unreadContext, unshaped });
