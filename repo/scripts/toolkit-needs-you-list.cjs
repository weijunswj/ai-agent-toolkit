'use strict';

// How a controller's reply is read line by line, and its **Needs you:** list with it: the one reader behind the
// reply-format check (toolkit-owner-format.cjs), the owner's questions (toolkit-owner-questions.cjs) and the steps they
// have not done (toolkit-owner-steps.cjs).
//
// An item is everything up to the next item, code blocks, sub-steps and later paragraphs included. After the last item a
// paragraph is the step's only when the step needs it (withLater), and any other heading ends the list: what stands
// there is the controller's own report. The failures these prevent: a step kept without the command under it, one sign-in
// kept as three steps, "The build of #7" shown to the owner as theirs, and "The build is running" shown behind their last
// step at every turn end (PR 2353 reviews, December 2026).
//
// What is left out is named to the controller (`aside`, unreadHeadings) unless it clearly is a report, a question, a
// notice or the sum-up (toolkit-own-words.cjs, toolkit-landing-notice.cjs): it goes under a step, gets a number of its own, or goes.
//
// Accepted gaps: sub-steps with no indent are items; a list under a plain sentence is the owner's still, unless the
// sentence reads as a report; and a paragraph between two items goes with the first. Said by nobody: what the ELI5 line
// asks, the words between the heading and the first item, and a thing of the owner's told as what became of the work
// ("The review moved to the second floor.") or as what a landing changed ("PR 9 merged. The new door opens inwards.").

const { quietLines, startsAsLanded, startsAsWayBack } = require('./toolkit-landing-notice.cjs');
const { headingKind, instructs, isAfterList, isForOwner, isOwnWords, mayAsk, questionsOf, unmarked } = require('./toolkit-own-words.cjs');

// The number of a list item, before its bold, inside it or bold on its own ("1. **Title:** what they
// do", "**1. Title:** ...", "**1.** ...").
const NUMBER = /^ {0,3}(?:(?:\*\*|__)\d{1,9}[.)](?:\*\*|__)|(\*\*|__)?\d{1,9}[.)])[ \t]+/;
const BULLET = /^[ \t]*[-*+][ \t]/;
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;

// ---- the Needs-you heading ----

// "Needs you" at the start of a line, bold or not, as a Markdown heading or not, with any emoji before the words. After
// them "now", a count ("Needs you now (2):") and a remark in brackets or behind a comma or a dash ("(same two as before)",
// ", two things") may stand, before the colon or behind the bold.
const EMOJI = String.raw`(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D][ \t]{0,3}){0,8}`;
const NEEDS_YOU = new RegExp(String.raw`^ {0,3}(#{1,6}[ \t]+)?${EMOJI}(\*{1,3}|__)?${EMOJI}needs you(?![\p{L}\p{N}]|_(?!_))`, 'iu');
const AFTER = new RegExp(String.raw`^[ \t]*(?:${EMOJI}(?:(?:right[ \t]+)?now|today|still)(?![\p{L}\p{N}_]))?[ \t]*(?:(?:[-\u2013\u2014][ \t]*)?[([]?\d{1,3}(?:[ \t]+(?:steps?|things?|items?|open|new))?[)\]]?(?=[ \t]*(?:$|[:*_#\p{Extended_Pictographic}])))?[ \t]*${EMOJI}`, 'iu');

const REMARK = /^[ \t]*(?:[([]([^()[\]]{1,80})[)\]]|(?:,|[-\u2013\u2014][ \t])[ \t]*([^:*_.!?]{1,60}))[ \t]*(?=$|[:*_#])/;

// The text after a Needs-you heading on its line, or null when the line is no such heading. A line that holds more needs
// the colon: "Needs you to merge" and "Needs youth:" are no headings. A remark that nobody owes a step is that text, and
// one that may say how or when ("not before Friday") is `remark`. Gives { text, remark }.
function needsYouHeading(line) {
  const match = NEEDS_YOU.exec(line);
  if (!match) return null;
  const [found, heading, bold] = match;
  let rest = line.slice(found.length);
  let remark = '';
  const past = () => {
    rest = rest.slice(AFTER.exec(rest)[0].length);
    const said = REMARK.exec(rest);
    // Plain words with a remark are a heading only when nothing stands behind it.
    if (!said || !(bold || heading || /^[ \t]*:?[ \t]*$/.test(rest.slice(said[0].length)))) return;
    remark = said[1] ?? said[2];
    rest = rest.slice(said[0].length);
  };
  past();
  const text = own => (own.trim() || !NOTHING.test(remark) ? { text: own, remark: NOTHING.test(remark) || COUNTS.test(remark) ? '' : remark } : { text: remark, remark: '' });
  let colon = rest.startsWith(':');
  if (colon) rest = rest.slice(1);
  if (bold) {
    const own = rest.trimEnd();
    if (rest.startsWith(bold)) rest = rest.slice(bold.length);
    // Bold as a whole, its words after the colon: "**Needs you: nothing right now.**"
    else if (colon && own.endsWith(bold)) return text(own.slice(0, -bold.length));
    else return null;
    if (!colon) past();
  }
  if (colon) return text(rest);
  colon = rest.startsWith(':');
  if (colon) return text(rest.slice(1));
  return (heading ? /^[ \t#]*$/ : /^[ \t]*$/).test(rest) ? text('') : null;
}
const needsYouRest = line => needsYouHeading(line)?.text ?? null;
// A remark that only counts the steps or says that they are known ("same two as before", "1 step, 2 minutes").
const COUNTS = /^(?:(?:the|same|all|just|about|around|still|now|both|one|two|three|four|five|six|a|few|couple|new|old|open|short|quick|small|each|as|before|above|earlier|unchanged|total|in|order|best|first|and|or|of|more|from|last|time|message|steps?|things?|items?|asks?|answers?|questions?|min(?:ute)?s?|sec(?:ond)?s?|~?\d+)(?:[\s,;/+-]+|$))*$/i;
// What a heading says when nobody owes a step ("**Needs you:** nothing right now."); "nothing but the sign-in" is one.
const NOTHING = /^\W*(?:nothing|none|nobody|no (?:steps?|actions?|one))\b(?!.*\b(?:but|except|besides|other than|new|else|more)\b)/i;

// ---- lines ----

// A reply's lines as Markdown ends them (LF, CR, CRLF), after any byte order mark.
const replyLines = message => message.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);

// The text of a numbered list item without its number, its bold kept whole ("**1. Which?**" gives "**Which?**"); ""
// for one with no text, and null when the line is none. Every reader of a reply's numbered items takes them from here,
// so a list numbered inside the bold is not questions to one of them and an empty list to the other.
function numberedItem(line) {
  const number = NUMBER.exec(line);
  return number && (number[1] || '') + line.slice(number[0].length);
}
const isItem = line => Boolean(numberedItem(line)?.trim());
const numberOf = line => Number(/\d+/.exec(line)[0]);
const indentOf = line => /^ */.exec(line)[0].length;

// One line's effect on fenced code: given the fence open before it (null for none), the fence open after it,
// and whether the line is a fence line or inside one. A fence opens at any indent, since it may stand under an item, but
// not with a backtick behind it ("```npm start```" is words); it ends at most three spaces further in than it began.
function fenceStep(fence, line) {
  const marker = /^([ \t]*)(`{3,}(?=[^`]*$)|~{3,})/.exec(line);
  if (fence) return { fence: marker && marker[2][0] === fence.mark[0] && marker[2].length >= fence.mark.length && marker[1].length <= fence.indent + 3 && /^[ \t]*[`~]+[ \t]*$/.test(line) ? null : fence, code: true };
  return { fence: marker ? { mark: marker[2], indent: marker[1].length } : null, code: Boolean(marker) };
}

// Lines as { line, code, part, at }: `at` is the line's place, and `part` is what a step keeps of the line,
// { text, code }, or null for an empty line and a bare fence. A fence's language is kept as "(powershell)", and a line of
// code without the fence's own indent. A block a gate session ends its return with is for the controller's tools, and
// nothing of it is kept.
function linesOf(lines) {
  let fence = null;
  let indent = 0;
  let kept = true;
  return lines.map((line, at) => {
    const inside = fence !== null;
    const step = fenceStep(fence, line);
    fence = step.fence;
    if (!step.code) return { line, at, code: false, part: line.trim() ? { text: line.trim(), code: false } : null };
    if (!inside) {
      indent = indentOf(line);
      const language = line.replace(/^[ \t]*[`~]+/, '').trim();
      kept = language !== 'toolkit-return';
      return { line, at, code: true, part: language && kept ? { text: `(${language})`, code: false } : null };
    }
    const text = line.slice(Math.min(indent, indentOf(line))).trimEnd();
    return { line, at, code: true, part: kept && fence !== null && text.trim() ? { text, code: true } : null };
  });
}
const partsOf = text => linesOf(replyLines(text)).map(entry => entry.part).filter(Boolean);

// The lines from a reply's first Needs-you heading on, as linesOf gives them, with `rest` as needsYouRest reads it and
// `under`, whether no other Markdown heading stands between the line and its Needs-you heading.
function linesFrom(message) {
  const lines = [];
  let under = null;
  for (const entry of linesOf(replyLines(message))) {
    const heading = entry.code ? null : needsYouHeading(entry.line);
    const rest = heading?.text ?? null;
    if (heading) under = true;
    else if (under && !entry.code && ATX_HEADING.test(entry.line)) under = false;
    if (under !== null) lines.push({ ...entry, rest, remark: heading?.remark, under });
  }
  return lines;
}
// The lines under a reply's Needs-you headings, each heading's own first, up to the next Markdown heading.
const needsYouSection = message => linesFrom(message).filter(entry => entry.under);

// The lines that start as a Needs-you heading does and are not read as one, with a numbered item right under them, or
// close by when they end as a heading does.
function unreadHeadings(message) {
  if (typeof message !== 'string') return [];
  const lines = linesOf(replyLines(message)).filter(entry => !entry.code && entry.line.trim()).map(entry => entry.line.trim());
  return lines.filter((line, at) => NEEDS_YOU.test(line) && needsYouRest(line) === null
    && lines.slice(at + 1, at + (ALL_BOLD.test(line) || COLON_END.test(unmarked(line)) ? 4 : 2)).some(isItem));
}

// The lists for the owner that stand under another heading ("Waiting on you"), each { heading, list }: `list` is the same list as
// it would stand under **Needs you:**, its bullets as numbers. The heading ends its line and the list starts right under it,
// at most two lines of words between; under a heading that is a list item itself it stands further in. One whose items a
// Needs you list holds is none. Accepted gap: an ask on the heading's own line ("Waiting on you: sign in."), which is no list.
function otherLists(message, found = needsYouLists(message)) {
  if (typeof message !== 'string') return [];
  const lines = linesOf(replyLines(message));
  const isHead = ({ line, code }) => {
    // One blank for each run of them, which the two patterns below would read over and over.
    const text = line.replace(BULLET, '').replace(/^[\s\p{Extended_Pictographic}\u200d\ufe0f]+/u, '').trimEnd().replace(/[ \t]{2,}/g, ' ');
    return !code && (ATX_HEADING.test(text) || ALL_BOLD.test(text) || COLON_END.test(unmarked(text))) && !NEEDS_YOU.test(text) && isForOwner(text);
  };
  const starts = lines.flatMap((entry, at) => (isHead(entry) ? [at] : []));
  if (!starts.length) return [];
  const kept = new Set(found.flatMap(list => list.items).flat().map(part => part.text));
  const isListed = ({ line, code }) => !code && (isItem(line) || BULLET.test(line));
  return starts.flatMap((at, index) => {
    const rest = lines.slice(at + 1, starts[index + 1]);
    const first = rest.findIndex(isListed);
    if (first < 0 || rest.slice(0, first).filter(({ line }) => line.trim()).length > 2 || rest.slice(0, first).some(({ line }) => ATX_HEADING.test(line))) return [];
    const { line } = rest[first], indent = indentOf(line);
    if (kept.has(line.trim()) || kept.has(numberedItem(line)?.trim()) || (BULLET.test(lines[at].line) && indent <= indentOf(lines[at].line))) return [];
    const end = rest.findIndex((entry, next) => next > first && !entry.code && entry.line.trim() && (indentOf(entry.line) < indent || (!isListed(entry) && indentOf(entry.line) === indent && !rest[next - 1].line.trim())));
    const own = rest.slice(first, end < 0 ? undefined : end).map(({ line: text }) => text.slice(Math.min(indent, indentOf(text))).replace(/^[-*+](?=[ \t])/, '1.'));
    return [{ heading: lines[at].line.trim(), list: ['**Needs you:**', ...own].join('\n') }];
  });
}

// ---- where the list ends ----

// A line that tells the owner what to do, or a remark on it: part of the step, whatever its shape ("Then run this:").
const TO_OWNER = new RegExp([
  String.raw`^\W*(?:note|careful|important|warning|tip|heads[ -]up|reminder|optional|or|then|and|if|once|when|first|second)\b`,
  String.raw`^\W*to (?:sign|log|open|do|get|turn|set|pay|finish|start)\b`,
  String.raw`^\W*(?:run|type|paste|go|tap|click|sign|log|use|pick|choose|copy|enter|select|press|set|turn|install|add|say|reply|scan|visit|do|follow|open(?!\s+(?:now|questions?|pull|prs?|issues?|items?|findings?|tasks?|rows?|work|builds?|reviews?)\b))\b`,
  String.raw`\b(?:this|these|following|here)\W*$`].join('|'), 'i');
const YOURS = /\b(?:you|your)\b/i;
// The words of a controller's own report.
const REPORT = /\b(?:running|landed|done|did|merged|built|shipped|finished|completed|progress|in review|status|queued?|fixed|changed|tested|reviewed|ran|so far)\b/i;
const toOwner = text => TO_OWNER.test(text) || (YOURS.test(text) && !REPORT.test(text));
// Bold as a whole, a count or a colon behind it aside; led by bold; and ending in a colon, a count aside.
const ALL_BOLD = /^(\*\*|__)(?:(?!\1).)+\1[ \t]*(?:[([]\d{1,4}[^)\]]{0,20}[)\]])?[ \t]*:?$/;
const LED_BY_BOLD = /^(\*\*|__)(?:(?!\1).)+\1/;
const COLON_END = /:(?:[ \t]*[([]?\d{1,4}[)\]]?)?$/;
const FEW_WORDS = /^[\p{Lu}\p{N}\p{Extended_Pictographic}](?:(?![.!?,;]$).){0,60}$/u;
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
// Whether the line at `at` is another heading, which ends the owner's list. `below` is the next line that is not empty,
// `item` the next numbered one, and `next` the number the list goes on with: a heading before that number stands inside
// the list, unless it reads as a report right over it. Unsure, it is none.
function endsList(lines, at, { gap, next, below, item }) {
  const { line } = lines[at];
  if (!/^\S/.test(line) || isItem(line) || BULLET.test(line) || /^[>|]/.test(line)) return false;
  const text = line.trim();
  if (below && below === lines[at + 1] && !below.code && /^(?:={2,}|-{2,})[ \t]*$/.test(below.line)) return true;
  if (below?.code || toOwner(text.replace(/[*_]{2}/g, ''))) return false;
  const report = REPORT.test(text);
  const numbered = Boolean(below) && isItem(below.line);
  const goesOn = Boolean(item) && numberOf(item.line) === next && !(report && numbered);
  const list = Boolean(below) && (numbered || BULLET.test(below.line));
  const heads = ALL_BOLD.test(text) || COLON_END.test(text.replace(/(?:\*\*|__)$/, ''));
  if (goesOn) return false;
  if (heads) return list || (gap && !(below && !/\s/.test(below.line.trim())));
  if (!list) return false;
  return LED_BY_BOLD.test(text) || (gap && FEW_WORDS.test(text)) || (report && numbered);
}

// ---- what stands after the last item ----

// Words that wait for what comes next: they end in a colon, or in "this" and the like with no full stop.
const waitsForMore = text => {
  const words = unmarked(text).trim();
  return COLON_END.test(words) || /\b(?:this|these|following|here|below)[^\p{L}\p{N}.!?]*$/iu.test(words);
};

// A heading that says where the next items of the list are done ("**On the phone:**"): it goes with each item under it
// (`place`), up to the next such heading. The failure this prevents: "Turn the box off" kept without the "On the spare
// phone" that said which one (#1808 row 330). Any other line between two items stays with the first, since it may be all
// that says it ("**Restart the PC**").
const PLACE = /^\W*on (?:the|your) \p{L}+(?: \p{L}+)?(?<! (?:only|first|instead)):?\W*$/iu;
const isLabel = block => block?.lines.length === 1 && !block.indented && !block.bullets && PLACE.test(block.lines[0])
  && (ALL_BOLD.test(block.lines[0].trim()) || COLON_END.test(unmarked(block.lines[0]).trim()));
const placeOf = line => unmarked(line).replace(/[\s:]+$/, '').trim();

// An item's parts with those of `later`, the blocks after an empty line that stand under it, that are its own. Behind the
// last item (`last`) a paragraph is the step's when the step's words wait for more, when it is indented, or when it leads
// to a code block; one more that goes on with it is too ("Then tap Allow."). The rest is `aside`, but for what is clearly
// the controller's own (isOwnWords).
function withLater({ parts, took, later }, last) {
  if (!last) return { parts: [...parts, ...later.slice(0, isLabel(later.at(-1)) ? -1 : undefined).flatMap(block => block.parts)], aside: [] };
  const own = [...parts], aside = [];
  const seen = { asked: parts.some(part => !part.code && /\?(?:\W|$)/.test(part.text)), after: false };
  let before = { mine: true };
  for (const [at, block] of later.entries()) {
    const { lines, code, indented, bullets } = block;
    if (!bullets && !indented) seen.after = false;
    const report = lines.some(line => REPORT.test(line) || isOwnWords(line, seen));
    let mine = before.mine;
    if (indented) mine ||= !bullets && !before.bullets;
    else if (!code) mine = (!own.at(-1).code && waitsForMore(own.at(-1).text)) || Boolean(later[at + 1]?.code) || (mine && (bullets ? took || !report : took && instructs(lines[0])));
    if (mine) { own.push(...block.parts); took ||= !indented; }
    else if (code) aside.push(codeWords(block.parts));
    else aside.push(...lines.filter(line => !passes(line, seen)).map(line => line.trim()));
    before = { mine, bullets };
  }
  return { parts: own, aside };
}
const codeWords = parts => parts.map(part => part.text.trim()).join(' ');
// Whether a line is clearly the controller's own, with what stood before it (isOwnWords), which it then becomes.
function passes(line, seen) {
  const own = isOwnWords(line, seen);
  seen.asked ||= /\?(?:\W|$)/.test(line);
  seen.after = own;
  return own;
}

// A reply's **Needs you:** lists, one per heading: { items, aside }, each item its parts ({ text, code }) without the
// number, the first with `at`, the place of its line in the reply, `number` as the list has it, and `place`, the words of a heading that says where it
// is done, and `aside` the lines after the list that read as the
// owner's and are in no item.
function needsYouLists(message) {
  if (typeof message !== 'string') return [];
  const lines = linesFrom(message);
  const lists = [];
  // The next line that is not empty, and the next numbered one, for each line.
  const below = [], item = [];
  for (let at = lines.length - 1; at > 0; at -= 1) {
    const entry = lines[at];
    below[at - 1] = entry.line.trim() || entry.code ? entry : below[at];
    item[at - 1] = !entry.code && isItem(entry.line) ? entry : item[at];
  }
  let list, open, gap, other, own, nested, last, place, fenced = false;
  const settle = isLast => {
    if (!open) return;
    const { parts, aside } = withLater(open, isLast);
    if (!isLast && isLabel(open.later.at(-1))) place = placeOf(open.later.at(-1).lines[0]);
    list.items.push(parts);
    list.aside.push(...aside);
    open = null;
  };
  // Another heading, by its kind (headingKind), and the lines under it that may be the owner's, the heading with the first
  // of them. A heading is named by itself when nothing under it is and it is no label of a report.
  const PLAIN = 'plain';
  const headed = (line, colon = COLON_END.test(unmarked(line).trim())) => ({ line: line.trim(), kind: headingKind(line), colon, quiet: 0, seen: { asked: headingKind(line) === 'question', after: false } });
  const leave = () => {
    if (other?.line && other.kind === PLAIN && !(other.colon && other.quiet) && !isOwnWords(other.line)) list.aside.push(other.line);
    other = null;
  };
  const outside = (line, over, { apart = false } = {}) => {
    const kind = apart && over.quiet ? PLAIN : over.kind;
    if (apart) over.seen.after = false;
    const own = passes(line, over.seen);
    if (own || !mayAsk(line, kind)) { over.quiet += 1; return; }
    list.aside.push([over.kind === kind ? over.line : '', line.trim()].filter(Boolean).join(' '));
    over.line = '';
  };
  const loose = { line: '', kind: PLAIN, quiet: 0, seen: { asked: false, after: false } };
  // The landing notice at a line, with the lines right under it and a way back in the next paragraph: the line it ends
  // before, and its lines that somebody must be told of (quietLines).
  let past = 0;
  const isText = ({ line, code, rest }) => line.trim() && !code && rest === null && !isItem(line) && !ATX_HEADING.test(line);
  const endOfBlock = from => { let end = from; while (end < lines.length && isText(lines[end])) end += 1; return end; };
  const noticeAt = at => {
    if (!startsAsLanded(lines[at].line)) return null;
    const read = end => { const within = lines.slice(at, end).map(entry => entry.line), quiet = quietLines(within); return quiet && { end, asks: within.filter((line, index) => !quiet[index]) }; };
    const end = endOfBlock(at + 1);
    const next = lines.findIndex((entry, index) => index >= end && entry.line.trim());
    return read(end) ?? (next > end && isText(lines[next]) && startsAsWayBack(lines[next].line) ? read(endOfBlock(next)) : null);
  };
  for (const [at, entry] of lines.entries()) {
    const { code, part, rest, under } = entry;
    if (at < past) continue;
    if (rest !== null) {
      settle(true);
      if (other) leave();
      lists.push(list = { items: [], aside: entry.remark ? [`Needs you (${entry.remark.trim()})`] : [] });
      [gap, other, own, nested, last, place] = [false, NOTHING.test(rest) ? { ...headed(''), kind: 'nothing' } : null, 0, null, 0, ''];
      if (other) continue;
    }
    // An item on the heading's own line counts, after any space or a break Markdown does not end a line on.
    const line = rest === null ? entry.line : rest.replace(/^[\s\u0085]+/, '');
    if (code) {
      if (open && !other && part) {
        const block = open.later.at(-1);
        if (!block) { open.parts.push(part); open.took ||= gap && !/^\s/.test(entry.line); }
        else if (block.code) block.parts.push(part);
        else open.later.push({ parts: [part], lines: [], code: true });
      } else if (part && list.items.length && (!other || other.kind === PLAIN || other.kind === 'report')) {
        // One command, under the heading it stands behind.
        if (fenced) list.aside.push(`${list.aside.pop()} ${part.text.trim()}`);
        else list.aside.push([other?.kind === PLAIN ? other.line : '', part.text.trim()].filter(Boolean).join(' '));
        if (other) other.line = '';
        fenced = true;
      }
      gap = false;
      continue;
    }
    fenced = false;
    if (!line.trim()) { gap = true; continue; }
    const between = gap;
    gap = false;
    // The notice of a landing with its way back stands behind the list, whatever stands around it.
    const landed = rest === null && !isItem(line) ? noticeAt(at) : null;
    if (landed) {
      if (!other) settle(true);
      const over = other ?? loose;
      list.aside.push(...landed.asks.map(text => text.trim()));
      over.quiet += landed.asks.length ? 0 : 1;
      over.seen.after = !landed.asks.length;
      past = landed.end;
      continue;
    }
    if (!under && ATX_HEADING.test(line)) { settle(true); if (other) leave(); other = headed(line.replace(/^[ #]+/, ''), true); continue; }
    if (rest === null && under && !isItem(line) && endsList(lines, at, { gap: between, next: last + 1, below: below[at]?.under ? below[at] : undefined, item: item[at] })) {
      settle(true);
      if (other) leave();
      other = headed(line);
      continue;
    }
    const listed = isItem(line) || BULLET.test(line) || /^\s*[>|]|^\s/.test(line);
    if (other) { outside(line, other, { apart: between && !listed }); continue; }
    // So does one with no way back, and the sum-up.
    const notice = isAfterList(line);
    if (isItem(line)) {
      const indent = indentOf(line);
      const deeper = Boolean(open) && indent > own;
      // A sub-step: under the item's own text, or a number of its own order a little further in.
      if (!(deeper && (indent >= (nested ?? own + 3) || numberOf(line) !== last + 1))) {
        settle(false);
        open = { parts: [{ text: numberedItem(line).trim(), code: false, at: entry.at, number: numberOf(line), ...(place ? { place } : {}) }], took: false, later: [] };
        [own, nested, last] = [indent, null, numberOf(line)];
        continue;
      }
      nested ??= indent;
    } else if (RULE.test(line) || /^[ \t]*\.[ \t]*$/.test(line) || notice) {
      settle(true);
      if (notice) outside(line, loose);
      continue;
    }
    if (!open) {
      if (list.items.length) outside(line, loose, { apart: between && !listed });
      else if (isLabel({ lines: [line] })) place = placeOf(line);
      continue;
    }
    const [indented, bullets] = [/^\s/.test(line), BULLET.test(line) || /^\s*[>|]/.test(line)];
    const block = open.later.at(-1);
    if (between && (!indented || block)) open.later.push({ parts: [part], lines: [line], indented, bullets });
    else if (block && !block.code) { block.parts.push(part); block.lines.push(line); }
    else if (block) open.later.push({ parts: [part], lines: [line], indented, bullets });
    else open.parts.push(part);
  }
  settle(true);
  if (other) leave();
  return lists;
}

// The questions behind the first item of a reply's Needs you lists that stand in no item, and that `aside` does not name.
function closingQuestions(message, lists = needsYouLists(message)) {
  const from = lists.find(list => list.items.length)?.items[0][0].at;
  if (from === undefined) return [];
  const said = new Set(lists.flatMap(list => [...list.items.flat().map(part => part.text), ...list.aside]));
  return linesOf(replyLines(message)).filter(({ line, at, code }) => at > from && !code && !said.has(line.trim()) && !said.has(numberedItem(line)?.trim())).flatMap(({ line }) => questionsOf(line));
}

module.exports = Object.freeze({ ATX_HEADING, closingQuestions, fenceStep, needsYouLists, needsYouRest, needsYouSection, numberedItem, otherLists, partsOf, replyLines, unreadHeadings });
