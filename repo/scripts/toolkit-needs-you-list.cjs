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
// What is left out and still reads as the owner's is named to the controller (`aside`, unreadHeadings), never dropped in
// silence: it goes under a step, gets a number of its own, or goes.
//
// Accepted gaps: sub-steps with no indent are items; a list under a plain sentence is the owner's still, unless the
// sentence reads as a report; a paragraph between two items goes with the first; and a plain fact after the last item
// ("The code is 4471.") reads as the controller's own words.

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
// the colon: "Needs you to merge" and "Needs youth:" are no headings. A remark that nobody owes a step is that text.
function needsYouRest(line) {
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
  const text = own => (own.trim() || !NOTHING.test(remark) ? own : remark);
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
// code without the fence's own indent.
function linesOf(lines) {
  let fence = null;
  let indent = 0;
  return lines.map((line, at) => {
    const inside = fence !== null;
    const step = fenceStep(fence, line);
    fence = step.fence;
    if (!step.code) return { line, at, code: false, part: line.trim() ? { text: line.trim(), code: false } : null };
    if (!inside) {
      indent = indentOf(line);
      const language = line.replace(/^[ \t]*[`~]+/, '').trim();
      return { line, at, code: true, part: language ? { text: `(${language})`, code: false } : null };
    }
    const text = line.slice(Math.min(indent, indentOf(line))).trimEnd();
    return { line, at, code: true, part: fence !== null && text.trim() ? { text, code: true } : null };
  });
}
const partsOf = text => linesOf(replyLines(text)).map(entry => entry.part).filter(Boolean);

// The lines from a reply's first Needs-you heading on, as linesOf gives them, with `rest` as needsYouRest reads it and
// `under`, whether no other Markdown heading stands between the line and its Needs-you heading.
function linesFrom(message) {
  const lines = [];
  let under = null;
  for (const entry of linesOf(replyLines(message))) {
    const rest = entry.code ? null : needsYouRest(entry.line);
    if (rest !== null) under = true;
    else if (under && !entry.code && ATX_HEADING.test(entry.line)) under = false;
    if (under !== null) lines.push({ ...entry, rest, under });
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
// What goes after the list: the one-line notice of a pull request that landed, and the sum-up of the reply.
const AFTER_LIST = /^\W*(?:eli5\b|(?:task )?auto-merge\b[^.]{0,40}\blanded\b|(?:(?:merge )?trains?|PRs?|pull requests?)\b[^.]{0,80}\b(?:landed|merged)\b|landed\b|merged\b)/i;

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

const SUM_UP = /^\W*eli5\b/i;

// ---- what stands after the last item ----

const QUESTION_END = /\?\W{0,9}$/;
const unmarked = text => text.replace(/\*{1,3}|__/g, '');
// What the owner does with their hands, and what may also be a word of a report ("Set the flag").
const HANDS = 'tap|click|press|type|paste|scan|sign|log ?in|plug|unlock|pay|buy|trust|allow|restart|open(?!\\s+(?:now|questions?|pull|prs?|issues?|items?|findings?|tasks?|rows?|work|builds?|reviews?)\\b)|(?:tell|send|give|show|forward) me|(?:reply|answer) with(?!\\W*["\u201c`])';
const VERBS = `${HANDS}|run|go to|use|pick|choose|copy|enter|select|set|turn|switch|install|update|upgrade|add|visit|do|don['\u2019]t|never|follow|enable|disable|close|create|make|bring|share|give|get|put|call|check|download|upload|delete|remove|change|confirm|approve|accept|raise|lower|lift|move|rename|connect|verify|invite|fill|register|renew|rotate|grant|revoke|reset|save|write|keep`;
const LEAD = String.raw`^\W*(?:(?:and|or|then|next|now|also|first|second|finally|last|please|optional|you|must|need to|have to|should|can)\b[\s:,]*)*(?:(?:once|when|after|if|before|on|in|as soon as|to)\b[^,.;:]{1,80}[,:]\s*(?:then\s+)?)?(?:please\s+)?`;
const [BY_HAND, INSTRUCTS] = [HANDS, VERBS].map(verbs => new RegExp(`${LEAD}(?:${verbs})\\b|^\\W*(?:can|could|would|will) you\\b`, 'i'));
// Whether a sentence of a line, or what stands behind its title, tells the owner to do something. Another question does
// not, and nor does how to answer ('Reply "1A"').
function instructs(line, pattern = INSTRUCTS) {
  return unmarked((numberedItem(line) ?? line).replace(BULLET, '')).split(/(?<=[.!?;:])\s+/)
    .some(sentence => pattern.test(sentence) && (!QUESTION_END.test(sentence) || /^\W*(?:can|could|would|will) you\b/i.test(sentence)));
}
// One of a question's choices, and a line the question list reads.
const CHOICE = /^\s*(?:[-*+][ \t]+)?(?:\*\*)?[(]?[A-H][.):][ \t*]/;
const isQuestion = line => QUESTION_END.test(unmarked(line)) || /\bquestion\b/i.test(line);
// A heading over a report, not one that says when the owner's part comes ("Once the build landed:").
const reports = heading => REPORT.test(heading) && !/^\W*(?:after|once|when|as soon as|if)\b/i.test(heading);
// A heading over more of a step ("**Details:**").
const OF_STEP = /\b(?:details?|how to|where to|what (?:you|to|it (?:changes|needs|asks))|address|link|code|password|notes?)\b/i;

// Words that wait for what comes next: they end in a colon, or in "this" and the like with no full stop.
const waitsForMore = text => {
  const words = unmarked(text).trim();
  return COLON_END.test(words) || /\b(?:this|these|following|here|below)[^\p{L}\p{N}.!?]*$/iu.test(words);
};

// A heading that says where the next items of the list are done ("**On the phone:**"): part of no step. Any other line
// between two items stays with the first, since it may be all that says it ("**Restart the PC**").
const PLACE = /^\W*on (?:the|your) \p{L}+(?: \p{L}+)?(?<! (?:only|first|instead)):?\W*$/iu;
const isLabel = block => block?.lines.length === 1 && !block.indented && !block.bullets && PLACE.test(block.lines[0])
  && (ALL_BOLD.test(block.lines[0].trim()) || COLON_END.test(unmarked(block.lines[0]).trim()));
// The words of a report, more of them than end a list: they only keep a line off a step.
const NEWS = new RegExp(`${REPORT.source}|\\b(?:pass(?:ed|es)|fail(?:ed|s)|held|holding|waits?|waiting|started|closed|moved|updated)\\b`, 'i');

// An item's parts with those of `later`, the blocks after an empty line that stand under it, that are its own. Behind the
// last item (`last`) a paragraph is the step's when the step's words wait for more, when it is indented, or when it leads
// to a code block; one more that goes on with it is too ("Then tap Allow."). The rest is `aside`, by what tells the owner
// to do something.
function withLater({ parts, took, later }, last) {
  if (!last) return { parts: [...parts, ...later.slice(0, isLabel(later.at(-1)) ? -1 : undefined).flatMap(block => block.parts)], aside: [] };
  const own = [...parts], aside = [];
  let before = { mine: true };
  for (const [at, block] of later.entries()) {
    const { lines, code, indented, bullets } = block;
    const report = lines.some(line => NEWS.test(line));
    let mine = before.mine;
    if (indented) mine ||= !bullets && !before.bullets;
    else if (!code) mine = (!own.at(-1).code && waitsForMore(own.at(-1).text)) || Boolean(later[at + 1]?.code) || (mine && (bullets ? took || !report : took && instructs(lines[0])));
    if (mine) { own.push(...block.parts); took ||= !indented; }
    else if (!code) {
      // What tells the owner to do something, and a line that leads to more ("The address:").
      const told = lines.filter(line => instructs(line));
      if (!told.length && !report && COLON_END.test(unmarked(lines[0]).trim())) told.push(lines.join(' '));
      aside.push(...told.map(line => line.trim()));
    }
    before = { mine, bullets };
  }
  return { parts: own, aside };
}

// A reply's **Needs you:** lists, one per heading: { items, aside }, each item its parts ({ text, code }) without the
// number, the first with `at`, the place of its line in the reply, and `aside` the lines after the list that read as the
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
  let list, open, gap, other, own, nested, last;
  const settle = isLast => {
    if (!open) return;
    const { parts, aside } = withLater(open, isLast);
    list.items.push(parts);
    list.aside.push(...aside);
    open = null;
  };
  // Another heading, and the lines under it that read as the owner's, the heading with the first of them.
  const headed = line => ({ line: line.trim(), report: reports(line) || isQuestion(line) });
  const outside = (line, over) => {
    if (CHOICE.test(line) || /^\s*[|]/.test(line)) return;
    if (!(over.report ? instructs(line, BY_HAND) : (isItem(line) && !isQuestion(line)) || instructs(line))) return;
    list.aside.push([over.line, line.trim()].filter(Boolean).join(' '));
    over.line = '';
  };
  for (const [at, entry] of lines.entries()) {
    const { code, part, rest, under } = entry;
    if (rest !== null) {
      settle(true);
      lists.push(list = { items: [], aside: [] });
      [gap, other, own, nested, last] = [false, NOTHING.test(rest) ? { line: '', report: false } : null, 0, null, 0];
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
      }
      gap = false;
      continue;
    }
    if (!line.trim()) { gap = true; continue; }
    const between = gap;
    gap = false;
    if (!under && ATX_HEADING.test(line)) { settle(true); other = headed(line.replace(/^[ #]+/, '')); continue; }
    if (rest === null && under && !isItem(line) && endsList(lines, at, { gap: between, next: last + 1, below: below[at]?.under ? below[at] : undefined, item: item[at] })) {
      settle(true);
      other = headed(line);
      if (!other.report && ((below[at]?.under && OF_STEP.test(line)) || instructs(line))) { list.aside.push(other.line); other.line = ''; }
      continue;
    }
    // The notice of a landing and the sum-up are read as a report, whatever stands around them.
    const notice = AFTER_LIST.test(line);
    if (other) { if (!SUM_UP.test(line)) outside(line, notice ? { line: '', report: true } : other); continue; }
    if (isItem(line)) {
      const indent = indentOf(line);
      const deeper = Boolean(open) && indent > own;
      // A sub-step: under the item's own text, or a number of its own order a little further in.
      if (!(deeper && (indent >= (nested ?? own + 3) || numberOf(line) !== last + 1))) {
        settle(false);
        open = { parts: [{ text: numberedItem(line).trim(), code: false, at: entry.at }], took: false, later: [] };
        [own, nested, last] = [indent, null, numberOf(line)];
        continue;
      }
      nested ??= indent;
    } else if (RULE.test(line) || /^[ \t]*\.[ \t]*$/.test(line) || notice) {
      settle(true);
      if (notice && !SUM_UP.test(line)) outside(line, { line: '', report: true });
      continue;
    }
    if (!open) { if (list.items.length) outside(line, { line: '', report: false }); continue; }
    const [indented, bullets] = [/^\s/.test(line), BULLET.test(line) || /^\s*[>|]/.test(line)];
    const block = open.later.at(-1);
    if (between && (!indented || block)) open.later.push({ parts: [part], lines: [line], indented, bullets });
    else if (block && !block.code) { block.parts.push(part); block.lines.push(line); }
    else if (block) open.later.push({ parts: [part], lines: [line], indented, bullets });
    else open.parts.push(part);
  }
  settle(true);
  return lists;
}

module.exports = Object.freeze({ ATX_HEADING, fenceStep, instructs, needsYouLists, needsYouRest, needsYouSection, numberedItem, partsOf, replyLines, unreadHeadings });
