'use strict';

// Whether a text still says something, for memory tidy. The rule it serves: no word leaves memory unless
// the owner was shown it, or it is still said in a place that stays.
//
// A text is read as units: a paragraph, a list item, a table row, a heading or a code block. A unit's
// `text` starts with the line it hangs from when that line ends with a colon ("Never: push on a Friday"),
// and its `head` names the headings and list items above it. A unit says a sentence only whole and under
// the same head, so words cut from "this is no longer true: ..." or moved below "Retired" never count.
//
// - unitsOf and says: that reading, and the one test every caller uses.
// Later words that take a sentence back ("This is no longer true." beside it) count against it too, when
// the caller says which words were there before.
//
// - ownLines: the lines of a note its proof does not hold, which the list counts and the preview shows.
//   The failure it prevents: a removed note takes facts with it that the owner never saw.
// - scriptUnits: the sentences of a script's comments and messages. The failure it prevents: a few words
//   cut from a comment about a retired rule count as that rule.
// - quoteContext and takenBackSince: the paragraph around a quote, and whether new words there take it
//   back. The failure they prevent: a verdict carried over, or a removal that still "holds", although the
//   rule its quote stands in was retired.

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])\s+(.*)$/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*$/;
const UNDERLINE = /^ {0,3}(=+|-+)\s*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const LEADS_ON = /:[*_`)"']*$/;
const TAKEN_BACK = /\b(?:no longer|not any ?more|retired|outdated|out of date|obsolete|superseded|deprecated|untrue|not true|was true|(?:does|do) not (?:hold|apply))\b/i;
const NOTE_TYPES = /^(?:user|feedback|project|reference)$/;
// A sentence of fewer words than this ("Restart it.") says nothing on its own: only the same whole unit holds it.
const FEW_WORDS = 4;
// What stands in a script for a value put in at run time, so no quote runs across one.
const VALUE = '\u{fffc}';

const fold = text => String(text).replace(/\s+/g, ' ').trim();
const wordsIn = text => (fold(text).match(/\S+/g) || []).length;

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

// The units of markdown `lines` ([{ line, text }]), in order: { head, text, sentences, lines, plain, loose }.
// `plain` is a unit's text without the line it hangs from; `loose` marks a paragraph.
function blockUnits(lines) {
  const units = [];
  let heads = [];
  let items = [];
  let lead = '';
  let open = null;
  const add = (text, at, { over = '', under = [], raw = false, loose = false } = {}) => {
    const plain = raw ? text : fold(text);
    const full = over ? `${over} ${plain}` : plain;
    const unit = { head: [...heads.map(item => item.text), ...under].join(' > '), text: full, plain, sentences: raw && !over ? [plain] : sentencesOf(full), lines: at, loose };
    if (plain) units.push(unit);
    return unit;
  };
  // Closes the open paragraph or list item. A list item hangs from its parent items, a first-level one
  // and a paragraph from the paragraph before it, when that ends with a colon.
  const close = () => {
    if (!open) return;
    const { kind, text, at, indent } = open;
    open = null;
    const parents = items.filter(item => item.indent < indent);
    const parent = parents[parents.length - 1];
    const over = parent ? (LEADS_ON.test(parent.unit.plain) ? parent.unit.text : '') : lead;
    const unit = add(text.join(' '), at, { over, loose: kind === 'text', under: parents.filter(item => !LEADS_ON.test(item.unit.plain)).map(item => item.unit.plain) });
    if (kind === 'item') items = [...parents, { indent, unit }];
    else if (!parent) { items = []; lead = LEADS_ON.test(unit.plain) ? unit.text : ''; }
  };
  const heading = (level, text, at) => {
    heads = heads.filter(item => item.level < level);
    items = [];
    lead = '';
    add(text, at);
    heads.push({ level, text: fold(text) });
  };
  let table = null;
  for (let i = 0; i < lines.length; i += 1) {
    const { line, text } = lines[i];
    const fence = FENCE.exec(text);
    if (fence) {
      close();
      const at = [line];
      const code = [text];
      while (i + 1 < lines.length) {
        i += 1;
        at.push(lines[i].line);
        code.push(lines[i].text);
        if (new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`).test(lines[i].text)) break;
      }
      add(code.join('\n'), at, { over: lead, raw: true });
      continue;
    }
    if (!/^\s*\|/.test(text)) table = null;
    if (!text.trim()) { close(); continue; }
    const mark = HEADING.exec(text);
    if (mark) { close(); heading(mark[1].length, mark[2] || '', [line]); continue; }
    if (open && open.kind === 'text' && UNDERLINE.test(text)) { const { text: words, at } = open; open = null; heading(text.trim()[0] === '=' ? 1 : 2, words.join(' '), [...at, line]); continue; }
    if (RULE.test(text)) { close(); continue; }
    if (/^\s*\|/.test(text)) {
      close();
      if (/^[\s|:-]+$/.test(text)) continue;
      add(text, [line], { over: lead, under: table ? [table] : [] });
      if (!table) table = fold(text);
      continue;
    }
    const item = ITEM.exec(text);
    if (item) { close(); open = { kind: 'item', indent: item[1].length, text: [item[2]], at: [line] }; continue; }
    if (open) { open.text.push(text); open.at.push(line); } else open = { kind: 'text', indent: /^\s*/.exec(text)[0].length, text: [text], at: [line] };
  }
  close();
  return units;
}

const numbered = (text, from = 1) => text.split('\n').map((raw, at) => ({ line: from + at, text: raw.replace(/\r$/, '') }));

// The units of a note or a document. Its frontmatter's description is a unit of its own words, and every
// other frontmatter line one as written, but for the ones that hold no words of the note (its own file
// name, its type, a section's opening).
function unitsOf(text, { file = '' } = {}) {
  const front = FRONT.exec(text);
  if (!front) return blockUnits(numbered(text));
  const units = [];
  for (const { line, text: raw } of numbered(front[1], 2)) {
    const field = /^\s*([A-Za-z_][\w-]*):[ \t]*(.*?)\s*$/.exec(raw);
    const value = field ? field[2].replace(/^(['"])(.*)\1$/, '$2') : raw;
    if (!raw.trim() || (field && (!value || (field[1] === 'name' && `${value}.md` === file) || (field[1] === 'type' && NOTE_TYPES.test(value))))) continue;
    const words = fold(field && field[1] === 'description' ? value : raw);
    units.push({ head: '', text: words, plain: words, sentences: sentencesOf(words), lines: [line] });
  }
  return [...units, ...blockUnits(numbered(text.slice(front[0].length), front[0].split('\n').length))];
}

// The units a note or document says to its reader: what stands in an HTML comment does not count.
const saidUnits = text => unitsOf(String(text).replace(/<!--[\s\S]*?(?:-->|$)/g, found => found.replace(/[^\n]+/g, '')));

const runIn = (all, part) => part.length > 0 && all.some((_, at) => part.every((sentence, step) => all[at + step] === sentence));

// Whether a unit says something new, in itself or in the paragraph beside it, that takes its other words
// back: a sentence that is neither in `part` nor in the text known before (`since`, folded).
function takenBack(units, at, part, since) {
  const beside = [units[at - 1], units[at + 1]].filter(unit => unit && unit.loose && unit.head === units[at].head);
  return [units[at], ...beside].flatMap(unit => unit.sentences).some(sentence => TAKEN_BACK.test(sentence) && !part.includes(sentence) && !since.includes(fold(sentence)));
}

// Whether `units` say `item` ({ head, text }): all its sentences whole, in a row, in one unit under the
// same head (any head when `head` is null). With `since`, not where new words beside it take it back.
function says(units, item, since = null) {
  const part = sentencesOf(item.text);
  const few = wordsIn(item.text) < FEW_WORDS;
  return units.some((unit, at) => (item.head === null || unit.head === item.head) && (unit.text === item.text || (!few && runIn(unit.sentences, part)))
    && (since === null || !takenBack(units, at, part, since)));
}

// The parts of `units` a quote is, as `says` takes them later, or [] when the quote is no whole sentence
// of them.
function quoted(units, quote) {
  const text = fold(quote).replace(/^(?:[-*+]|\d{1,9}[.)]) /, '');
  const unit = units.find(item => says([item], { head: null, text }));
  return unit ? [{ head: unit.head, text }] : [];
}

// A removed note's lines against its proof: { shown: [{ line, text }], held: [[from, to]] }. `proof` is
// { texts } for the note that stays (every text must hold a line for it to stay hidden: the note now and
// as proposed), { quote } for a quoted Toolkit line or a move's line, or null. `held` are the lines the
// proof holds, as ranges; every other line with words is in `shown`.
function ownLines(text, proof, file) {
  const holders = proof && proof.texts ? proof.texts.map(saidUnits) : null;
  const words = proof && proof.quote ? sentencesOf(proof.quote) : [];
  const since = fold(text);
  const holds = unit => (holders ? holders.every(units => says(units, unit, since)) : unit.head === '' && (runIn(words, unit.sentences)));
  const raw = numbered(text);
  const shown = new Set();
  const held = [];
  for (const unit of unitsOf(text, { file })) {
    if (holds(unit)) held.push([unit.lines[0], unit.lines[unit.lines.length - 1]]);
    else unit.lines.forEach(line => shown.add(line));
  }
  return { shown: [...shown].sort((a, b) => a - b).map(line => ({ line, text: raw[line - 1].text })), held };
}

// What the lines in `held` (ranges) of a removed note's text say, as items for `says`.
const heldItems = (text, held) => unitsOf(text).filter(unit => held.some(([from, to]) => unit.lines[0] >= from && unit.lines[0] <= to)).map(unit => ({ head: unit.head, text: unit.text }));

// The units of a script a person reads: its comments, and its messages (a quoted text that is not joined
// to another). `file` names the script, for its comment mark.
function scriptUnits(text, file) {
  const hash = /\.(?:ps1|sh)$/.test(file);
  const units = [];
  let block = [];
  const flush = () => { units.push(...blockUnits(block)); block = []; };
  for (const { line, text: raw } of numbered(text)) {
    const comment = (hash ? /^\s*#+ ?(.*)$/ : /^\s*(?:\/\/+|\/\*+|\*+(?!\/)) ?(.*?)(?:\s*\*\/)?$/).exec(raw);
    if (comment) { block.push({ line, text: comment[1] }); continue; }
    flush();
    for (const found of raw.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
      const joined = /\+\s*$/.test(raw.slice(0, found.index)) || /^\s*\+/.test(raw.slice(found.index + found[0].length));
      if (!joined) units.push(...blockUnits([{ line, text: found[2].replace(/\$\{[^}]*\}+/g, VALUE).replace(/\\(['"`])/g, '$1') }]));
    }
    const after = /(?:^|[\s;{}),])(?:\/\/|#)\s+(.*)$/.exec(raw.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, ' '));
    if (after && (hash ? / #\s/ : /\/\/\s/).test(raw)) units.push(...blockUnits([{ line, text: after[1] }]));
  }
  flush();
  return units;
}

// The paragraph around each place a text holds a quote, with the headings and list items above it and a
// paragraph or heading right before it, as one string to compare; '' when the text does not hold it. In a
// script (`file` names one) it is the comment or message, with the comment right before it.
function quoteContext(text, quote, file = '') {
  const wanted = fold(quote);
  if (!file.endsWith('.md') && file) {
    const units = scriptUnits(String(text), file);
    const found = units.flatMap((unit, at) => (unit.text.includes(wanted) ? [[at && units[at - 1].lines[units[at - 1].lines.length - 1] >= unit.lines[0] - 2 ? units[at - 1].text : '', unit.head, unit.text]] : []));
    return found.length ? JSON.stringify(found) : '';
  }
  let folded = '';
  const lineOf = [];
  for (const { line, text: raw } of numbered(String(text))) for (const word of raw.split(/\s+/).filter(Boolean)) { const next = folded ? ` ${word}` : word; folded += next; for (let i = 0; i < next.length; i += 1) lineOf.push(line); }
  const spans = [];
  for (let at = wanted ? folded.indexOf(wanted) : -1; at >= 0; at = folded.indexOf(wanted, at + 1)) spans.push([lineOf[at + (folded[at] === ' ' ? 1 : 0)], lineOf[at + wanted.length - 1]]);
  if (!spans.length) return '';
  const raw = numbered(String(text));
  const units = unitsOf(String(text));
  return JSON.stringify(spans.map(([from, to]) => {
    const inside = units.filter(unit => unit.lines.some(line => line >= from && line <= to));
    const before = units[units.indexOf(inside[0]) - 1];
    const beside = before && !ITEM.test(raw[before.lines[0] - 1].text) && !/^\s*\|/.test(raw[before.lines[0] - 1].text) ? before.text : '';
    return [beside, ...inside.map(unit => [unit.head, unit.text])];
  }));
}

// Whether every place a text holds a quote now takes it back, in words that were not around it before.
// `before` gives the earlier { text, file }, read only when such words are there, or null when it cannot be
// read: then nothing is said about it.
function takenBackSince(text, quote, file, before) {
  const spans = context => (context ? JSON.parse(context).map(span => span.flat().flatMap(part => part.split(' > ')).flatMap(sentencesOf)) : []);
  const backs = spans(quoteContext(text, quote, file)).map(span => span.filter(sentence => TAKEN_BACK.test(sentence.replace(fold(quote), ''))));
  if (!backs.length || backs.some(span => !span.length)) return false;
  const was = before();
  const then = was ? spans(quoteContext(was.text, quote, was.file)).flat() : [];
  return then.length > 0 && backs.every(span => span.some(sentence => !then.includes(sentence)));
}

module.exports = Object.freeze({ fold, heldItems, ownLines, quoteContext, quoted, says, saidUnits, scriptUnits, sentencesOf, takenBackSince, unitsOf });
