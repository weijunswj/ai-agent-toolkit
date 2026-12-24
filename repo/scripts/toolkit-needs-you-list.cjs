'use strict';

// How a controller's reply is read line by line, and its **Needs you:** list with it: the one reader behind the
// reply-format check (toolkit-owner-format.cjs), the owner's questions (toolkit-owner-questions.cjs) and the steps they
// have not done (toolkit-owner-steps.cjs).
//
// An item is everything up to the next item, code blocks, sub-steps and later paragraphs included. Any other heading
// ends the list, and what stands under it is the controller's own report. The failures these prevent: a step kept
// without the command under it, one sign-in kept as three steps, and "The build of #7" shown to the owner as theirs
// (PR 2353 review, December 2026).
//
// Accepted gaps, each the way that loses no step: sub-steps with no indent are items; a list under a plain sentence is
// the owner's still, unless the sentence reads as a report; and text after the last item goes with it.

// The number of a list item, before its bold, inside it or bold on its own ("1. **Title:** what they
// do", "**1. Title:** ...", "**1.** ...").
const NUMBER = /^ {0,3}(?:(?:\*\*|__)\d{1,9}[.)](?:\*\*|__)|(\*\*|__)?\d{1,9}[.)])[ \t]+/;
const BULLET = /^[ \t]*[-*+][ \t]/;
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;

// ---- the Needs-you heading ----

// "Needs you" at the start of a line, bold or not, as a Markdown heading or not, with any emoji before the words. After
// them "now" and a count may stand ("Needs you now (2):"), before the colon or behind the bold.
const EMOJI = String.raw`(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D][ \t]{0,3}){0,8}`;
const NEEDS_YOU = new RegExp(String.raw`^ {0,3}(#{1,6}[ \t]+)?${EMOJI}(\*\*|__)?${EMOJI}needs you(?![\p{L}\p{N}]|_(?!_))`, 'iu');
const AFTER = new RegExp(String.raw`^[ \t]*(?:${EMOJI}(?:(?:right[ \t]+)?now|today|still)(?![\p{L}\p{N}_]))?[ \t]*(?:(?:[-\u2013\u2014][ \t]*)?[([]?\d{1,3}(?:[ \t]+(?:steps?|things?|items?|open|new))?[)\]]?(?=[ \t]*(?:$|[:*_#\p{Extended_Pictographic}])))?[ \t]*${EMOJI}`, 'iu');

// The text after a Needs-you heading on its line, or null when the line is no such heading. A line that holds more needs
// the colon: "Needs you to merge" and "Needs youth:" are no headings.
function needsYouRest(line) {
  const match = NEEDS_YOU.exec(line);
  if (!match) return null;
  const [found, heading, bold] = match;
  let rest = line.slice(found.length);
  const past = () => { rest = rest.slice(AFTER.exec(rest)[0].length); };
  past();
  let colon = rest.startsWith(':');
  if (colon) rest = rest.slice(1);
  if (bold) {
    const own = rest.trimEnd();
    if (rest.startsWith(bold)) rest = rest.slice(bold.length);
    // Bold as a whole, its words after the colon: "**Needs you: nothing right now.**"
    else if (colon && own.endsWith(bold)) return own.slice(0, -bold.length);
    else return null;
    if (!colon) past();
  }
  if (colon) return rest;
  colon = rest.startsWith(':');
  if (colon) return rest.slice(1);
  return (heading ? /^[ \t#]*$/ : /^[ \t]*$/).test(rest) ? '' : null;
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

// Lines as { line, code, part }: `part` is what a step keeps of the line, { text, code }, or null for an empty line and a
// bare fence. A fence's language is kept as "(powershell)", and a line of code without the fence's own indent.
function linesOf(lines) {
  let fence = null;
  let indent = 0;
  return lines.map(line => {
    const inside = fence !== null;
    const step = fenceStep(fence, line);
    fence = step.fence;
    if (!step.code) return { line, code: false, part: line.trim() ? { text: line.trim(), code: false } : null };
    if (!inside) {
      indent = indentOf(line);
      const language = line.replace(/^[ \t]*[`~]+/, '').trim();
      return { line, code: true, part: language ? { text: `(${language})`, code: false } : null };
    }
    const text = line.slice(Math.min(indent, indentOf(line))).trimEnd();
    return { line, code: true, part: fence !== null && text.trim() ? { text, code: true } : null };
  });
}
const partsOf = text => linesOf(replyLines(text)).map(entry => entry.part).filter(Boolean);

// The lines under a reply's Needs-you headings, each heading's own first, up to the next Markdown heading: as linesOf
// gives them, with `rest` as needsYouRest reads it.
function needsYouSection(message) {
  const lines = [];
  let open = false;
  for (const entry of linesOf(replyLines(message))) {
    const rest = entry.code ? null : needsYouRest(entry.line);
    if (rest !== null || (!entry.code && ATX_HEADING.test(entry.line))) open = rest !== null;
    if (open) lines.push({ ...entry, rest });
  }
  return lines;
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

// A reply's **Needs you:** lists, one per heading: { items }, each item its parts ({ text, code }) without the number.
function needsYouLists(message) {
  if (typeof message !== 'string') return [];
  const lines = needsYouSection(message);
  const lists = [];
  // The next line that is not empty, and the next numbered one, for each line.
  const below = [], item = [];
  for (let at = lines.length - 1; at > 0; at -= 1) {
    const entry = lines[at];
    below[at - 1] = entry.line.trim() || entry.code ? entry : below[at];
    item[at - 1] = !entry.code && isItem(entry.line) ? entry : item[at];
  }
  let list, open, gap, other, own, nested, last;
  for (const [at, entry] of lines.entries()) {
    const { code, part, rest } = entry;
    if (rest !== null) {
      lists.push(list = { items: [] });
      [open, gap, other, own, nested, last] = [null, false, NOTHING.test(rest), 0, null, 0];
    }
    // An item on the heading's own line counts, after any space or a break Markdown does not end a line on.
    const line = rest === null ? entry.line : rest.replace(/^[\s\u0085]+/, '');
    if (code) { if (open && !other && part) open.push(part); gap = false; continue; }
    if (!line.trim()) { gap = true; continue; }
    if (other) continue;
    const between = gap;
    gap = false;
    if (rest === null && endsList(lines, at, { gap: between, next: last + 1, below: below[at], item: item[at] })) { other = true; continue; }
    if (isItem(line)) {
      const indent = indentOf(line);
      const deeper = open !== null && indent > own;
      // A sub-step: under the item's own text, or a number of its own order a little further in.
      if (deeper && (indent >= (nested ?? own + 3) || numberOf(line) !== last + 1)) { nested ??= indent; open.push(part); continue; }
      list.items.push(open = [{ text: numberedItem(line).trim(), code: false }]);
      [own, nested, last] = [indent, null, numberOf(line)];
    } else if (RULE.test(line) || /^[ \t]*\.[ \t]*$/.test(line) || AFTER_LIST.test(line)) open = null;
    else if (open) open.push(part);
  }
  return lists;
}

module.exports = Object.freeze({ ATX_HEADING, fenceStep, needsYouLists, needsYouRest, needsYouSection, numberedItem, partsOf, replyLines });
