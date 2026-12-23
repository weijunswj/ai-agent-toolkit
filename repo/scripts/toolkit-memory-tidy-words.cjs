'use strict';

// How memory tidy reads a text: the lines above a line, and whether a text says a quote whole.
//
// A text is read as blocks (blocksOf): a paragraph, a list item, a table row, a heading or a code block.
//
// - linesAbove: the lines above a line that may give it its meaning. It is the one place that decides
//   this, for a rewrite, for MEMORY.md and, in its short form, for the reason a note goes. The failure it
//   prevents: the owner is shown "Push on a Friday" where a line above it says "Never".
// - quoted: whether a text holds a quote as whole sentences of one block. An item under a line that ends
//   with a colon starts with that line's words, so words cut from "this is no longer true: ..." never
//   count. The failure it prevents: a note goes for words that say the opposite where they stand.
// - scriptUnits: the sentences of a script's comments and messages. The failure it prevents: a few words
//   cut from a comment about a retired rule count as that rule.
// - quoteContext and takenBackSince: the paragraph around a quote, and whether new words there take it
//   back. The failures they prevent: a verdict carried over, or a removal that still "holds", although the
//   rule its quote stands in was retired.

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(.*)$/;
// A heading that is indented may stand in a list item, so it is read as an ordinary line: it ends nothing.
const HEADING = /^(#{1,6})(?:\s+(.*?))?\s*$/;
const UNDERLINE = /^ {0,3}(=+|-+)\s*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const ROW = /^\s*\|/;
const LEADS_ON = /[:\uff1a][*_`)"'\]]*$/;
const WHOLLY_BOLD = /^(\*{1,3}|_{1,3})(\S.*?)\1[:.!?]*$/;
const TAKEN_BACK = /\b(?:no longer|not any ?more|retired|outdated|out of date|obsolete|superseded|deprecated|untrue|not true|was true|(?:does|do) not (?:hold|apply))\b/i;
// A quote of fewer words than this ("Restart it.") says nothing on its own: only a block that is just it holds it.
const FEW_WORDS = 4;
// What stands in a script for a value put in at run time, so no quote runs across one.
const VALUE = '\u{fffc}';

const fold = text => String(text).replace(/\s+/g, ' ').trim();
const wordsIn = text => (fold(text).match(/\S+/g) || []).length;
const numbered = (text, from = 1) => String(text).split('\n').map((raw, at) => ({ line: from + at, text: raw.replace(/\r$/, '') }));
// How far a line is indented, a tab counted to the next multiple of 4 as markdown does.
const depthOf = text => { let depth = 0; for (const mark of /^\s*/.exec(text)[0]) depth += mark === '\t' ? 4 - (depth % 4) : 1; return depth; };

// Whether a line or block opens what follows it: it ends with a colon, is wholly bold or italic, or is a
// heading inside a list item. A quote mark, a list mark, a check box and a table's edges do not count.
function opensMore(text) {
  const words = fold(text).replace(/^(?:>\s?)+/, '').replace(/^(?:[-*+]|\d{1,9}[.)]) /, '').replace(/^\[[ xX]\] /, '').replace(/^\|\s*|[|\s]+$/g, '');
  const bold = WHOLLY_BOLD.exec(words);
  return LEADS_ON.test(words) || Boolean(bold && !bold[2].includes(bold[1])) || /^#{1,6} /.test(words);
}

// How many lines the frontmatter of a text takes, 0 with none. A block between two rules that is not all
// fields, lists and nested lines is no frontmatter.
function frontLines(text) {
  const front = FRONT.exec(text);
  if (!front || !/^[A-Za-z_][\w-]*:/.test(front[1]) || /^(?!\s|-\s|[A-Za-z_][\w-]*:)./m.test(front[1])) return 0;
  return front[1].split('\n').length + 2;
}

// The blocks of `lines` ([{ line, text }]) in order, the first `front` of them frontmatter, a block each:
// { kind: front, head, text, item, row, code or rule, lines, depth, words, opens }, with `level` on a
// heading, `table` (the line of its first row) and `bare` (an empty first cell) on a row, and `loose` on an item:
// the lines of it that are not indented under it, which a reader may take for a line of their own.
function blocksOf(lines, front = 0) {
  const blocks = [];
  let open = null;
  const add = (kind, { line, text }, more = {}) => { const block = { kind, lines: [line], depth: depthOf(text), parts: [text], ...more }; blocks.push(block); return block; };
  for (let i = 0; i < lines.length; i += 1) {
    const { line, text } = lines[i];
    const last = blocks[blocks.length - 1];
    if (i < front) { add(text.trim() && text.trim() !== '---' ? 'front' : 'rule', lines[i]); continue; }
    const fence = FENCE.exec(text);
    if (fence) {
      open = null;
      const code = add('code', lines[i], {});
      while (i + 1 < lines.length) {
        i += 1;
        code.lines.push(lines[i].line);
        code.parts.push(lines[i].text);
        if (new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`).test(lines[i].text)) break;
      }
      continue;
    }
    if (!text.trim()) { open = null; continue; }
    const mark = HEADING.exec(text);
    if (mark) { open = null; add('head', lines[i], { level: mark[1].length, parts: [mark[2] || ''] }); continue; }
    if (open && open.kind === 'text' && UNDERLINE.test(text)) { Object.assign(open, { kind: 'head', level: text.trim()[0] === '=' ? 1 : 2 }).lines.push(line); open = null; continue; }
    if (RULE.test(text)) { open = null; add('rule', lines[i]); continue; }
    if (ROW.test(text)) {
      open = null;
      const table = last && last.table && last.lines[0] === line - 1 ? last.table : line;
      add(/^[\s|:-]+$/.test(text) && /-/.test(text) ? 'rule' : 'row', lines[i], { bare: /^\s*\|\s*\|/.test(text), table });
      continue;
    }
    const item = ITEM.exec(text);
    if (item) { open = add('item', lines[i], { parts: [item[1]], loose: [] }); continue; }
    if (open) {
      open.lines.push(line);
      open.parts.push(text);
      if (open.kind === 'item' && depthOf(text) <= open.depth) open.loose.push(line);
    } else open = add('text', lines[i]);
  }
  return blocks.map(({ parts, ...block }) => { const words = fold(parts.join(' ')); return { ...block, words, opens: !['front', 'code', 'head', 'rule'].includes(block.kind) && [words, ...parts].some(opensMore) }; });
}
const blocksIn = text => blocksOf(numbered(text), frontLines(text));

// The lines above a line of a text that may give it its meaning, as a function of the line's number: the
// headings above it and, up to the next heading of the same or a higher level, every line that is no list
// item or table row at its own depth or deeper, and every one of those that opens what follows it. Nothing
// here guesses where an opening line stops. The start of its own paragraph, item or table is above it too.
// A field of the frontmatter stands only under the fields it is nested in, and those above no other line.
// `short` names only the headings, the lines that open what follows and the items the line is indented under.
function linesAbove(text, { short = false } = {}) {
  const raw = numbered(text);
  const blocks = blocksIn(text);
  return line => {
    const next = blocks.findIndex(block => block.lines[block.lines.length - 1] >= line);
    const own = next >= 0 && blocks[next].lines[0] <= line ? blocks[next] : { kind: 'none', lines: [], depth: 0 };
    const above = own.lines.filter(number => number < line && (!short || opensMore(raw[number - 1].text)));
    const listed = block => /^\s*-(?:\s|$)/.test(raw[block.lines[0] - 1].text);
    let level = own.kind === 'head' ? own.level : 7;
    let { depth, bare } = own;
    let below = own;
    let held = [];
    for (let at = (next < 0 ? blocks.length : next) - 1; at >= 0; at -= 1) {
      const block = blocks[at];
      if (own.kind === 'front') {
        if (block.kind === 'front' && (block.depth < below.depth || (block.depth === below.depth && listed(below) && !listed(block)))) { above.push(...block.lines); below = block; }
        continue;
      }
      if (block.kind === 'front' || block.kind === 'rule') continue;
      if (block.kind === 'head') {
        if (block.level < level) { above.push(...held, ...block.lines); level = block.level; }
        held = [];
        depth = 0;
        continue;
      }
      // A row with an empty first cell goes on with the row above it.
      const goesOn = bare && block.table === own.table;
      if (goesOn) bare = block.bare;
      const takes = block.opens || (short
        ? block.kind === 'item' && block.depth < depth
        : ['text', 'code'].includes(block.kind) || block.depth < own.depth || block.lines[0] === own.table || goesOn);
      held.push(...(takes ? block.lines : (!short && block.loose) || []));
      depth = Math.min(depth, block.depth);
    }
    return [...above, ...held].sort((a, b) => a - b);
  };
}

// The words of a note's description, or '' when it has none.
function describedAs(text) {
  const front = numbered(text).slice(1, Math.max(frontLines(text) - 1, 0)).map(({ text: words }) => words);
  const from = front.findIndex(words => /^description:/.test(words));
  if (from < 0) return '';
  const to = front.findIndex((words, at) => at > from && /^\S/.test(words));
  return fold(front.slice(from, to < 0 ? front.length : to).join(' ')).replace(/^description: ?(?:[|>][+-]? )?/, '').replace(/^(['"])(.*)\1$/, '$2');
}

// How many lines with words a text has, and how many of them another text lacks word for word: a plain
// comparison of lines. `others` are that text's versions (as it is and as proposed); each must hold a line.
function countLines(text, others) {
  const lines = words => numbered(words).map(({ text: line }) => fold(line)).filter(Boolean);
  const held = others.map(other => new Set(lines(other)));
  const mine = lines(text);
  return { lines: mine.length, apart: held.length ? mine.filter(line => !held.every(set => set.has(line))).length : null };
}

// A folded text as its sentences, each without its last full stop. A stop ends a sentence only before a
// capital, a number or an opening mark, and never after a short form such as "e.g.": where it is unclear
// the sentence is the longer one.
function sentencesOf(text) {
  const out = [];
  for (const part of fold(text).split(/(?<=[.!?]["')\]*_`]*) (?=["'([*_`]*[\p{Lu}\p{N}])/u)) {
    if (out.length && /(?:^|[\s("'])(?:e\.g|i\.e|etc|vs|cf|approx|no)\.$/i.test(out[out.length - 1])) out[out.length - 1] += ` ${part}`;
    else out.push(part);
  }
  return out.map(part => part.replace(/\.$/, '')).filter(Boolean);
}

// The blocks that hold words, each with its `text` and `sentences`. A list item hangs from its parent item,
// and a first-level one, a table row and a paragraph from the paragraph before it, when that ends with a
// colon: its text then starts with that one's.
function unitsFrom(blocks) {
  const units = [];
  let items = [];
  let lead = '';
  for (const block of blocks.filter(({ kind, words }) => kind !== 'rule' && words)) {
    const words = block.kind === 'front' ? block.words.replace(/^[A-Za-z_][\w-]*: (['"]?)(.*)\1$/, '$2') : block.words;
    const parents = items.filter(item => item.depth < block.depth);
    const parent = parents[parents.length - 1];
    const over = ['front', 'head'].includes(block.kind) ? '' : parent ? (LEADS_ON.test(parent.words) ? parent.text : '') : lead;
    const text = over ? `${over} ${words}` : words;
    const unit = { ...block, text, sentences: sentencesOf(text) };
    units.push(unit);
    if (block.kind === 'item') items = [...parents, unit];
    else if (block.kind === 'head' || (block.kind === 'text' && !parent)) { items = []; lead = block.kind === 'text' && LEADS_ON.test(words) ? text : ''; }
  }
  return units;
}
const unitsOf = text => unitsFrom(blocksIn(text));

// The units a note or document says to its reader: what stands in an HTML comment does not count.
const saidUnits = text => unitsOf(String(text).replace(/<!--[\s\S]*?(?:-->|$)/g, found => found.replace(/[^\n]+/g, '')));

// Whether `units` hold a quote as whole sentences, in a row, of one unit.
function quoted(units, quote) {
  const text = fold(quote).replace(/^(?:[-*+]|\d{1,9}[.)]) /, '');
  const part = sentencesOf(text);
  return units.some(unit => fold(unit.text) === text
    || (wordsIn(text) >= FEW_WORDS && unit.sentences.some((_, at) => part.every((sentence, step) => unit.sentences[at + step] === sentence))));
}

// The units of a script a person reads: its comments, and its messages (a quoted text that is not joined
// to another). `file` names the script, for its comment mark.
function scriptUnits(text, file) {
  const hash = /\.(?:ps1|sh)$/.test(file);
  const units = [];
  let block = [];
  const flush = () => { units.push(...unitsFrom(blocksOf(block))); block = []; };
  for (const { line, text: raw } of numbered(text)) {
    const comment = (hash ? /^\s*#+ ?(.*)$/ : /^\s*(?:\/\/+|\/\*+|\*+(?!\/)) ?(.*?)(?:\s*\*\/)?$/).exec(raw);
    if (comment) { block.push({ line, text: comment[1] }); continue; }
    flush();
    for (const found of raw.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
      const joined = /\+\s*$/.test(raw.slice(0, found.index)) || /^\s*\+/.test(raw.slice(found.index + found[0].length));
      if (!joined) units.push(...unitsFrom(blocksOf([{ line, text: found[2].replace(/\$\{[^}]*\}+/g, VALUE).replace(/\\(['"`])/g, '$1') }])));
    }
    const after = /(?:^|[\s;{}),])(?:\/\/|#)\s+(.*)$/.exec(raw.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, ' '));
    if (after && (hash ? / #\s/ : /\/\/\s/).test(raw)) units.push(...unitsFrom(blocksOf([{ line, text: after[1] }])));
  }
  flush();
  return units;
}

// Each place a text holds a quote, over line ends or not, as [first line, last line].
function placesOf(text, quote) {
  const wanted = fold(quote);
  let folded = '';
  const lineOf = [];
  for (const { line, text: raw } of numbered(text)) for (const word of raw.split(/\s+/).filter(Boolean)) { const next = folded ? ` ${word}` : word; folded += next; for (let i = 0; i < next.length; i += 1) lineOf.push(line); }
  const places = [];
  for (let at = wanted ? folded.indexOf(wanted) : -1; at >= 0; at = folded.indexOf(wanted, at + 1)) places.push([lineOf[at], lineOf[at + wanted.length - 1]]);
  return places;
}

// What a quote stands below in a text's body, as written: the short form of linesAbove, for every place that
// holds it, so a "Never" above the second place is named too.
function quoteBelow(text, quote) {
  const places = placesOf(text, quote).map(([from]) => from);
  const body = places.filter(from => from > frontLines(text));
  const lines = new Set((body.length ? body : places).flatMap(linesAbove(text, { short: true })));
  return textsAt(text, [...lines].sort((a, b) => a - b));
}
const textsAt = (text, lines) => { const raw = numbered(text); return lines.map(line => fold(raw[line - 1].text)); };

// The paragraph around each place a text holds a quote, with what it stands below (linesAbove, short) and
// a paragraph or heading right before or a paragraph right after it, as one string to compare; '' when the
// text does not hold it. In a script (`file` names one) it is the comment or message, with the comment
// right before it.
function quoteContext(text, quote, file = '') {
  if (!file.endsWith('.md') && file) {
    const units = scriptUnits(String(text), file);
    const found = units.flatMap((unit, at) => (fold(unit.text).includes(fold(quote)) ? [[at && units[at - 1].lines[units[at - 1].lines.length - 1] >= unit.lines[0] - 2 ? units[at - 1].text : '', unit.text]] : []));
    return found.length ? JSON.stringify(found) : '';
  }
  const places = placesOf(text, quote);
  if (!places.length) return '';
  const units = unitsOf(text);
  const above = linesAbove(text, { short: true });
  const beside = (unit, kinds) => (unit && kinds.includes(unit.kind) ? unit.text : '');
  return JSON.stringify(places.map(([from, to]) => {
    const inside = units.filter(unit => unit.lines[0] <= to && unit.lines[unit.lines.length - 1] >= from);
    return [...textsAt(text, above(from)), beside(units[units.indexOf(inside[0]) - 1], ['text', 'head', 'code']), ...inside.map(unit => unit.text), beside(units[units.indexOf(inside[inside.length - 1]) + 1], ['text'])];
  }));
}

// Whether every place a text holds a quote now takes it back, in words that were not around it before.
// `before` gives the earlier { text, file }, read only when such words are there, or null when it cannot be
// read: then nothing is said about it.
function takenBackSince(text, quote, file, before) {
  const spans = context => (context ? JSON.parse(context).map(span => span.flatMap(sentencesOf)) : []);
  const backs = spans(quoteContext(text, quote, file)).map(span => span.filter(sentence => TAKEN_BACK.test(sentence.replace(fold(quote), ''))));
  if (!backs.length || backs.some(span => !span.length)) return false;
  const was = before();
  const then = was ? spans(quoteContext(was.text, quote, was.file)).flat() : [];
  return then.length > 0 && backs.every(span => span.some(sentence => !then.includes(sentence)));
}

module.exports = Object.freeze({ countLines, describedAs, frontLines, linesAbove, quoteBelow, quoteContext, quoted, saidUnits, scriptUnits, takenBackSince, textsAt });
