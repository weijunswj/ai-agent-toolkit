'use strict';

// How memory tidy reads a text: the lines above a line, and whether a text says a quote whole.
//
// A text is read as blocks (blocksOf): a paragraph, a list item, a table row, a heading or a code block.
// Where another reader could take a line for something else, its block is not `sure`.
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
// A backtick fence with a backtick after it on its line is a paragraph that starts with code words.
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/;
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
// A line that may end the paragraph or item it is read with: a quote, HTML, an indented heading or a bare list mark.
// With one of these, a link definition or a table's edge, dashes below may be a rule and make no heading.
const MAY_START = /^\s*(?:[<>]|#{1,6}(?:\s|$)|(?:[-*+]|\d{1,9}[.)])\s*$)/;
const cellsOf = text => text.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).length;
const isSeparator = text => /^[\s|:-]+$/.test(text) && /-/.test(text);

// How far a line is indented, a tab counted to the next multiple of 4 as markdown does.
const depthOf = text => { let depth = 0; for (const mark of /^\s*/.exec(text)[0]) depth += mark === '\t' ? 4 - (depth % 4) : 1; return depth; };

// Where the words of a list item start; with 5 or more spaces after its mark they are code, one space in.
function innerOf(text) {
  const mark = /[-*+]|\d{1,9}[.)]/.exec(text)[0];
  const start = depthOf(text) + mark.length;
  const words = depthOf(text.replace(mark, ' '.repeat(mark.length)));
  return words - start > 4 ? start + 1 : words;
}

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
// heading, `table` (the line of its first row) and `bare` (an empty first cell) on a row, and on an item
// `inner` (the column its words start at), `broken` (they are a heading, a quote, HTML or nothing, so no line
// below goes on with them) and `loose`: the lines of it that are not indented under it, which a reader may take
// for a line of their own. `under` is the level of a heading its last lines may be, and `starts` says that the
// first line of a code block is surely a fence.
//
// `sure` is false where the line may be something else: in HTML or a comment, after a fence that may not close
// where it seems to, a table with no separator row, an item that may be the text or code it stands in, and a
// heading underlined with dashes that may be a rule. linesAbove names such a block and lets it end nothing.
function blocksOf(lines, front = 0) {
  const blocks = [];
  let open = null;
  // The last line of the stretch that may be HTML, a comment or code, as an index.
  let unsure = !front && lines.length && /^---\s*$/.test(lines[0].text) ? lines.findIndex(({ text }, at) => at && /^---\s*$/.test(text)) : -1;
  const add = (kind, { line, text }, more = {}) => {
    const block = { kind, lines: [line], depth: depthOf(text), parts: [text], ...more, sure: line - lines[0].line > unsure && more.sure !== false };
    // An item right above a line that may go on with it may hold it.
    if (!block.sure && !block.starts && open && open.kind === 'item') open.sure = false;
    blocks.push(block);
    return block;
  };
  const until = (from, ends) => { const at = lines.findIndex(({ text }, index) => index >= from && ends(text)); return at < 0 ? lines.length : at; };
  // Whether an item is one for every reader. Below a paragraph only a list that starts at 1 begins, and an
  // item 4 or more columns in is code or text unless it stands less than 4 columns into an item's own words.
  const sureItem = (text, last) => {
    const [, space, mark, gap] = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)/.exec(text);
    const depth = depthOf(text);
    const inText = last && (last.kind === 'text' || !last.sure || (last.kind === 'item' && (last.loose.length || last.depth < depth)));
    if (/[^ \t]/.test(space + gap) || (inText && /^\d/.test(mark) && parseInt(mark, 10) !== 1)) return false;
    if (depth < 4) return true;
    // An item holds only what stands as far in as its words, up to the first line that does not.
    let outer = depth;
    for (let at = blocks.length - 1; at >= 0; at -= 1) {
      const block = blocks[at];
      outer = Math.min(outer, ...(block.loose || block.lines).map(number => depthOf(lines[number - lines[0].line].text)));
      if (block.kind === 'item' && block.inner <= outer) return block.sure && depth < block.inner + 4;
      outer = Math.min(outer, block.depth);
      if (!outer) return false;
    }
    return false;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const { line, text } = lines[i];
    // The block right above this line, with no blank line between.
    const last = blocks.length && blocks[blocks.length - 1].lines[blocks[blocks.length - 1].lines.length - 1] === line - 1 ? blocks[blocks.length - 1] : null;
    if (i < front) { add(text.trim() && text.trim() !== '---' ? 'front' : 'rule', lines[i]); continue; }
    if (i > unsure) {
      const tag = /^\s*<(?:(pre|script|style|textarea)\b|(\?)|(!\[)|[A-Za-z/!])/i.exec(text);
      if (text.lastIndexOf('<!--') > text.lastIndexOf('-->')) unsure = until(i + 1, below => below.includes('-->'));
      else if (tag && !text.includes('<!--')) unsure = until(i, below => (tag[1] || tag[2] || tag[3] ? below.toLowerCase().includes(tag[1] ? `</${tag[1].toLowerCase()}` : tag[2] ? '?>' : ']]>') : !below.trim()));
      else if (/^\s*(?:(?:[-*+]|\d{1,9}[.)]|>)\s*)+(?:`{3}|~{3})/.test(text) && !/^\s*>/.test(text)) unsure = lines.length;
    }
    const fence = FENCE.exec(text);
    if (fence) {
      // A fence surely closes at a line like it, as far in, with nothing further out between the two.
      const close = until(i + 1, below => new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`).test(below));
      const depth = depthOf(text);
      const tidy = close < lines.length && depthOf(lines[close].text) === depth && lines.slice(i, close).every(({ text: inside }) => !inside.trim() || depthOf(inside) >= depth);
      // 4 or more columns in, right below other words, it may be more of those words. Else its first line is surely
      // a fence, whatever the lines below it are.
      const sure = !(last && depth > 3);
      const starts = sure && i > unsure;
      if (!tidy || (i <= unsure && close > unsure)) unsure = lines.length;
      const code = add('code', lines[i], { sure, starts });
      open = null;
      for (; i < close && i + 1 < lines.length; i += 1) {
        code.lines.push(lines[i + 1].line);
        code.parts.push(lines[i + 1].text);
      }
      continue;
    }
    if (!text.trim()) { open = null; continue; }
    const mark = HEADING.exec(text);
    if (mark) { open = null; add('head', lines[i], { level: mark[1].length, parts: [mark[2] || ''], sure: /^#+(?:[ \t]|$)/.test(text) }); continue; }
    if (open && open.kind === 'text' && UNDERLINE.test(text)) { Object.assign(open, { kind: 'head', level: text.trim()[0] === '=' ? 1 : 2, sure: open.sure && !open.depth && !open.parts.some(part => MAY_START.test(part) || /^\s*\[|\|/.test(part)) }).lines.push(line); open = null; continue; }
    // What may be no item, but code, or an item with no paragraph may have an underlined heading right below it.
    if (open && (!open.sure || open.broken) && UNDERLINE.test(text)) open.under = text.trim()[0] === '=' ? 1 : 2;
    if (RULE.test(text)) { open = null; add('rule', lines[i]); continue; }
    if (ROW.test(text)) {
      const goesOn = last && last.table;
      const below = i + 1 < lines.length ? lines[i + 1].text : '';
      const ruled = goesOn ? last.ruled : isSeparator(below) && below.includes('|') && cellsOf(below) === cellsOf(text) && !(last && (!last.sure || last.parts.some(part => MAY_START.test(part)) || depthOf(text) < last.depth || (last.kind === 'item' && depthOf(text) === last.depth)));
      add(isSeparator(text) ? 'rule' : 'row', lines[i], { bare: /^\s*\|\s*\|/.test(text), table: goesOn ? last.table : line, ruled, sure: ruled && !/[\r\u2028\u2029]/.test(text) });
      open = null;
      continue;
    }
    const item = ITEM.exec(text);
    if (item) { open = add('item', lines[i], { parts: [item[1]], loose: [], broken: /^(?:[<>]|#{1,6}(?:\s|$)|$)/.test(item[1]), inner: innerOf(text), sure: sureItem(text, last) }); continue; }
    if (open) {
      open.lines.push(line);
      open.parts.push(text);
      // From the first line that stands further out than the item's words, none is surely in it.
      if (open.kind === 'item' && (open.loose.length || depthOf(text) < open.inner)) open.loose.push(line);
    } else open = add('text', lines[i], { sure: !(last && (last.table || !last.sure)) });
  }
  return blocks.map(({ parts, ...block }) => { const words = fold(parts.join(' ')); return { ...block, words, opens: !['front', 'code', 'head', 'rule'].includes(block.kind) && [words, ...parts].some(opensMore) }; });
}
const blocksIn = text => blocksOf(numbered(text), frontLines(text));

// The lines above a line of a text that may give it its meaning, as a function of the line's number: the
// headings above it and, up to the next heading of the same or a higher level, every line that is no list
// item or table row at its own depth or deeper, and every one of those that opens what follows it. The start
// of its own paragraph, item or table is above it too. Nothing here guesses where an opening line stops, or
// what a line is: only a block that is `sure` ends a section or is left out, and a line of a block that is not
// stands under all that is right above it. So a line too many may be named, but never one too few. A field of
// the frontmatter stands only under the fields it is nested in and the earlier lines of its own value, and
// those above no other line. `short` names only the headings, the lines that open what follows and the items
// the line is indented under.
function linesAbove(text, { short = false } = {}) {
  const raw = numbered(text);
  const blocks = blocksIn(text);
  const depths = raw.map(({ text: words }) => depthOf(words));
  // What may be a heading, but not surely, by its level: a # line a few columns in or in what may be no code, and
  // words above dashes. The lines from it down may stand under it.
  const marks = raw.map(({ text: words }) => (/^\s*(#{1,6})(?:\s|$)/.exec(words) || ['', '#######'])[1].length);
  const mayHead = (block, level) => {
    if (block.level < level || block.under < level) {
      // Its words may start above the block.
      const lines = [...block.lines];
      while (lines[0] > 1 && raw[lines[0] - 2].text.trim() && !HEADING.test(raw[lines[0] - 2].text)) lines.unshift(lines[0] - 1);
      return lines;
    }
    const from = block.kind === 'code' && block.sure ? -1 : block.lines.findIndex(number => marks[number - 1] < level);
    return from < 0 ? [] : block.lines.slice(from).filter(number => !short || marks[number - 1] < level);
  };
  return line => {
    const next = blocks.findIndex(block => block.lines[block.lines.length - 1] >= line);
    const own = next >= 0 && blocks[next].lines[0] <= line ? blocks[next] : { kind: 'none', lines: [], depth: 0 };
    const above = own.lines.filter(number => number < line && (!short || opensMore(raw[number - 1].text)));
    if (own.kind === 'front') return fieldAbove(raw, blocks.slice(0, next).filter(block => block.kind === 'front').map(block => block.lines[0]), line).filter(number => !short || depthOf(raw[number - 1].text) < depthOf(raw[line - 1].text) || opensMore(raw[number - 1].text));
    // A line that may go on with the lines right above it stands under each of them, and as deep as the deepest.
    const unclear = (own.sure === false && !(own.starts && line === own.lines[0])) || (own.loose || []).includes(line) || (own.lines[0] < line && (own.broken || own.lines.some(number => number <= line && (MAY_START.test(raw[number - 1].text) || (own.kind === 'text' && raw[number - 1].text.includes('|'))))));
    const joined = [];
    for (let at = line - 1; unclear && !short && at > 0 && raw[at - 1].text.trim(); at -= 1) joined.push(at);
    for (let at = next - 1; unclear && own.sure === false && !short && at >= 0 && blocks[at].sure === false; at -= 1) if (!joined.length || blocks[at].lines[0] < joined[joined.length - 1]) joined.push(...blocks[at].lines);
    const deep = unclear && !short ? Math.max(own.depth, ...[line, ...joined].map(number => depths[number - 1])) : own.depth;
    let level = own.kind === 'head' && own.sure ? own.level : 7;
    let { depth, bare } = own;
    let held = [];
    for (let at = (next < 0 ? blocks.length : next) - 1; at >= 0; at -= 1) {
      const block = blocks[at];
      if (block.kind === 'front' || block.kind === 'rule') continue;
      if (block.kind === 'head' && block.sure) {
        if (block.level < level) { above.push(...held, ...block.lines); level = block.level; }
        held = [];
        depth = 0;
        continue;
      }
      const heads = mayHead(block, level);
      if (heads.length) above.push(...held, ...heads);
      // A row with an empty first cell goes on with the row above it.
      const goesOn = bare && block.table === own.table;
      if (goesOn) bare = block.bare;
      const takes = block.opens || (short
        ? block.kind === 'head' || (block.kind === 'item' && block.depth < depth)
        : !block.sure || ['text', 'code'].includes(block.kind) || block.depth < deep || block.lines[0] === own.table || goesOn);
      held.push(...(takes ? block.lines : short ? block.lines.filter(number => !block.sure && opensMore(raw[number - 1].text)) : block.loose || []));
      depth = Math.min(depth, block.depth);
    }
    return [...new Set([...above, ...held, ...joined])].sort((a, b) => a - b);
  };
}

// The lines above `line` in the frontmatter, of the given ones: the fields and list entries it is nested in, and
// every earlier line of its own value. Two entries or two fields of one parent that is only a name are not one
// value; any other two lines may be.
function fieldAbove(raw, numbers, line) {
  const read = number => { const { text } = raw[number - 1]; const [, listed, rest] = /^\s*(-(?:\s+|$))?(.*)$/.exec(text); return { number, depth: depthOf(text), listed: Boolean(listed), keyed: /^["']?[\w-]+["']?:(?:\s|$)/.test(rest), bare: /^["']?[\w-]+["']?:\s*$/.test(rest) || (listed && !rest) }; };
  const own = read(line);
  const above = [];
  let below = own;
  let between = [];
  const passed = [];
  for (const block of numbers.map(read).reverse()) {
    if (!below.depth && !below.listed) break;
    const parent = block.depth < below.depth || (block.depth === below.depth && below.listed && !block.listed && block.keyed);
    if (parent) {
      // Below a parent that holds words, or opens a text with | or >, all lines down to this one are one value.
      if (!block.bare) above.push(...passed);
      // Else an entry or field beside `below` is left out, with the lines nested in it, which stand after it.
      let nested = [];
      for (const item of between) {
        nested.push(item);
        if (item.depth > below.depth) continue;
        if (!block.bare || !((item.listed && below.listed) || (item.keyed && below.keyed))) above.push(...nested);
        nested = [];
      }
      above.push(...nested, block);
      below = block;
      between = [];
    } else between.push(block);
    passed.push(block);
  }
  return [...new Set([...above, ...between].map(({ number }) => number))].sort((a, b) => a - b);
}

// The lines of a note's description, as numbers.
function descriptionLines(text) {
  const front = numbered(text).slice(1, Math.max(frontLines(text) - 1, 0));
  const from = front.findIndex(({ text: words }) => /^description:/.test(words));
  if (from < 0) return [];
  const to = front.findIndex(({ text: words }, at) => at > from && /^\S/.test(words));
  return front.slice(from, to < 0 ? front.length : to).map(({ line }) => line);
}

// The words of a note's description, or '' when it has none.
function describedAs(text) {
  return fold(textsAt(text, descriptionLines(text)).join(' ')).replace(/^description: ?(?:[|>][+-]? )?/, '').replace(/^(['"])(.*)\1$/, '$2');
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

module.exports = Object.freeze({ countLines, describedAs, descriptionLines, frontLines, linesAbove, quoteBelow, quoteContext, quoted, saidUnits, scriptUnits, takenBackSince, textsAt });
