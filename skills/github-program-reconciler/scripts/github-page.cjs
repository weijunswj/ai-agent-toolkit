'use strict';

// One reader of a GitHub page (a task page or a pull request body) that answers, for every source line,
// what GitHub draws of it. Every reader of rows, accepted limits, rows lines and Agent UAT lines reads through
// it. The failure it prevents: each of those readers approximated GitHub's Markdown on its own, so a fence, a
// comment or a heading in an unusual place made one of them skip a row the page shows or count one it hides,
// and a task could read as all done when it was not (PR 1987 G2 and G2d, PR 2026 G2).
//
// It works in GitHub's own two steps, each checked against GitHub's Markdown API:
//   1. Blocks (BlockReader): the CommonMark block structure with GitHub's tables and footnotes: quotes, list
//      items, fenced and indented code, headings, rules, HTML blocks and paragraphs, with a quote's lazy
//      lines. LF, CRLF and a lone CR end a line; one leading byte order mark is dropped.
//   2. What shows (HtmlStream): the HTML that comes out is read as a browser reads it, so a comment an HTML
//      block leaves open hides everything up to the next `-->` or `--!>` written as HTML, whatever the
//      Markdown in between says, and a `-->` in page text or code ends nothing.
//
// When a page cannot be read for certain, `unsure` is { line, why } and no line from there on is `sure`: a tag
// left open, a comment that never ends, a tag whose content GitHub drops or moves (`<video>`, `<select>`, `<svg>`, `<math>`), a link
// definition over several lines, a link or footnote form this reader does not resolve, nesting past
// MAX_DEPTH, or more work than MAX_WORK. Callers read an unsure line as not done, never as done.
// Pure: nothing here reads GitHub or writes anything.

const MAX_DEPTH = 60;
// The characters the reader may look at twice before it gives up (a page is at most 65,536 characters; this
// keeps a hostile body of 512 KB under a second or two on a busy computer).
const MAX_WORK = 40e6;

const BLOCK_TAGS = 'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul';
const ATTRIBUTE = '[ \\t\\n\\r\\f\\v]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \\t\\n\\r\\f\\v]*=[ \\t\\n\\r\\f\\v]*(?:[^ \\t\\n\\r\\f\\v"\'=<>`]+|\'[^\']*\'|"[^"]*"))?';
const TAG = `<(?:[A-Za-z][A-Za-z0-9-]*(?:${ATTRIBUTE})*[ \\t\\n\\r\\f\\v]*\\/?|\\/[A-Za-z][A-Za-z0-9-]*[ \\t\\n\\r\\f\\v]*)>`;
// The HTML block kinds: how each starts and what a line that ends it holds, in any letter case (null: a blank line
// ends it). A `--!>` does not end the block, though the comment it holds ends there (see What shows).
const HTML_BLOCKS = Object.freeze([
  [/^<(?:script|pre|style|textarea)(?:[ \t>]|$)/i, ['</script>', '</pre>', '</style>', '</textarea>']],
  [/^<!--/, ['-->']],
  [/^<\?/, ['?>']],
  [/^<![A-Za-z]/, ['>']],
  [/^<!\[CDATA\[/, [']]>']],
  [new RegExp(`^<\\/?(?:${BLOCK_TAGS})(?:[ \\t]|\\/?>|$)`, 'i'), null],
]);
const endsBlock = (until, text) => Boolean(until?.some(end => text.toLowerCase().includes(end)));
const HTML_ALONE = new RegExp(`^${TAG}[ \\t]*$`);
const FENCE = /^(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_END = /^(`{3,}|~{3,})[ \t]*$/;
const ATX = /^(#{1,6})(?:[ \t]+(?![ \t])(.*)|)$/;
const SETEXT = /^(=+|-+)[ \t]*$/;
const RULE = /^(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,})$/;
const TABLE_MARKS = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?$/;
const FOOTNOTE = /^\[\^[^\] \t\r\n]+\]:[ \t]*/;
const LINK_DEFINITION = /^\[((?:[^[\]\\]|\\.)+)\]:[ \t]*(?:<[^<>]*>|(?!<)(?:[^ \t()\\]|\\(?:[^ \t]|(?![^ \t]))|\((?:[^ \t()\\]|\\[^ \t])*\)|\()+)([ \t]+(?:"[^"]*(?<!\\)"|'[^']*(?<!\\)'|\([^()]*(?<!\\)\)))?[ \t]*$/;
// Where a link's title that starts at a place ends, as GitHub reads it: at the next sign of its kind with no backslash before it, else at the last one with one.
const TITLE = /"(?:\\"|[^"])*"|'(?:\\'|[^'])*'|\((?:\\[()]|[^()])*\)/y;
const LINE_END = /[ \t]*(?:\n|$)/y; // behind a title on the lines after its definition nothing else may stand
const BLANKS = /[ \t\n\v\f\r]*/y;
const past = (pattern, text, at) => { pattern.lastIndex = at; return pattern.test(text) ? pattern.lastIndex : at; };
// Where the round brackets behind the `]` at `at` end, if an address, a title behind it or not, and nothing else stands in them, else -1. An
// address without `<` ends at a blank, whatever brackets are open in it then, or at a bracket that it did not open.
const ANGLED = /<(?:\\[^]|[^<>\n\\])*>/y;
const BRACKETS = 32; // the most that GitHub lets an address open
function targetEnd(text, at) {
  if (text[at + 1] !== '(') return -1;
  let end = past(BLANKS, text, at + 2);
  if (text[end] === '<') {
    const from = end;
    end = past(ANGLED, text, from);
    if (end === from) return -1;
  } else {
    for (let deep = 0; end < text.length && !/[ \t\n\r]/.test(text[end]); end += 1) {
      if (text[end] === '\\' && PUNCTUATION.test(text[end + 1] ?? '')) end += 1;
      else if (text[end] === '(') { deep += 1; if (deep > BRACKETS) return -1; } else if (text[end] === ')') { if (!deep) break; deep -= 1; }
    }
  }
  const blank = past(BLANKS, text, end);
  if (blank > end) end = past(BLANKS, text, past(TITLE, text, blank));
  return text[end] === ')' ? end + 1 : -1;
}
// A definition's name as a link that uses it finds it.
const nameOf = words => words.trim().replace(/\s+/g, ' ').toLowerCase().toUpperCase();
const DEFINITION_SHAPED = /^\[(?:[^[\]\\]|\\.)+\]:/;
// GitHub draws a task box for `[ ]` or `[x]` that opens a list item's text with a space after it on the same
// line (any Unicode space, in either place).
const BOX = /^\s*\[(\s|[xX])\](?=\s)/u;

// ---- Blocks ----

class BlockReader {
  constructor(text) {
    const source = String(text ?? '');
    this.lines = [];
    const body = source.charCodeAt(0) === 0xfeff ? 1 : 0;
    let start = body;
    for (const match of source.slice(body).matchAll(/\r\n|\n|\r/g)) {
      const end = body + match.index;
      this.lines.push({ start, text: source.slice(start, end), ending: match[0] });
      start = end + match[0].length;
    }
    if (start < source.length || !this.lines.length) this.lines.push({ start, text: source.slice(start), ending: '' });
    this.leaves = [];
    this.names = new Set();
    this.unsure = null;
    this.root = { type: 'page', parent: null, depth: 0, children: 0 };
    // The innermost open container and the open leaf in it.
    this.tip = this.root;
    this.leaf = null;
    this.lines.forEach((line, index) => this.#read(line, index));
  }

  doubt(line, why) { if (!this.unsure || line < this.unsure.line) this.unsure = { line, why }; }

  // ---- One line's cursor: columns count a tab to the next multiple of four. ----

  #move(count, columns) {
    while (count > 0 && this.at < this.text.length) {
      if (this.text[this.at] === '\t') {
        const toTab = 4 - (this.column % 4);
        if (columns) {
          this.partTab = toTab > count;
          const step = Math.min(count, toTab);
          this.column += step;
          this.at += this.partTab ? 0 : 1;
          count -= step;
        } else { this.partTab = false; this.column += toTab; this.at += 1; count -= 1; }
      } else { this.partTab = false; this.at += 1; this.column += 1; count -= 1; }
    }
  }

  #look() {
    let at = this.at, column = this.column;
    for (; at < this.text.length; at += 1) {
      if (this.text[at] === ' ') column += 1;
      else if (this.text[at] === '\t') column += 4 - (column % 4);
      else break;
    }
    this.next = at;
    this.nextColumn = column;
    this.blank = at >= this.text.length;
    this.indent = column - this.column;
  }

  #toNext() { this.at = this.next; this.column = this.nextColumn; this.partTab = false; }
  get #rest() { return this.text.slice(this.next); }

  // Whether an open container goes on with this line, its prefix taken off.
  #goesOn(container) {
    this.#look();
    if (container.type === 'quote') {
      if (this.indent > 3 || this.text[this.next] !== '>') return false;
      this.#toNext();
      this.#move(1);
      if (this.text[this.at] === ' ' || this.text[this.at] === '\t') this.#move(1, true);
      return true;
    }
    if (container.type === 'item') {
      if (this.blank) { if (!container.children) return false; this.#toNext(); return true; }
      if (this.indent < container.width) return false;
      this.#move(container.width, true);
      return true;
    }
    if (container.type === 'footnote') {
      if (this.indent >= 4) { this.#move(4, true); return true; }
      return this.text === '';
    }
    return true; // a list: its items decide
  }

  #read({ text }, index) {
    Object.assign(this, { text, index, at: 0, column: 0, partTab: false });
    const open = [];
    for (let node = this.tip; node.parent; node = node.parent) open.unshift(node);
    let container = this.root, matched = true;
    for (const node of open) {
      if (!this.#goesOn(node)) { matched = false; break; }
      container = node;
    }
    let leaf = matched ? this.leaf : null;
    this.#look();
    if (leaf?.type === 'code' && leaf.fence) {
      const end = this.indent <= 3 && FENCE_END.exec(this.#rest);
      if (end && end[1][0] === leaf.fence[0] && end[1].length >= leaf.fence.length) { this.#mark(leaf, 'fence'); this.leaf = null; return; }
      for (let left = leaf.offset; left > 0 && (this.text[this.at] === ' ' || this.text[this.at] === '\t'); left -= 1) this.#move(1, true);
      this.#add(leaf);
      return;
    }
    if (leaf?.type === 'code') {
      if (this.indent >= 4) { this.#move(4, true); this.#add(leaf); return; }
      if (this.blank) { this.#add(leaf); return; }
      leaf = null;
    }
    if (leaf?.type === 'html') {
      if (leaf.until || !this.blank) { this.#add(leaf); if (endsBlock(leaf.until, this.text.slice(this.at))) this.leaf = null; return; }
      leaf = null;
    }
    if (this.blank && leaf) leaf = null;

    const lazy = this.leaf?.type === 'paragraph' ? this.leaf : null;
    let opened = false; // a container or a leaf started on this line
    const enter = (type, extra = {}) => {
      if (!opened) this.#close(container);
      opened = true;
      leaf = this.leaf = null;
      if (container.type === 'list' && type !== 'item') container = container.parent;
      container.children += 1;
      container = { type, parent: container, depth: container.depth + 1, children: 0, ...extra };
      this.tip = container;
      if (container.depth > MAX_DEPTH) this.doubt(index, `its lists and quotes nest more than ${MAX_DEPTH} deep`);
    };
    const start = (type, extra = {}) => {
      if (!opened) this.#close(container);
      opened = true;
      if (container.type === 'list') container = container.parent;
      this.tip = container;
      const first = container.children === 0;
      container.children += 1;
      this.leaf = { type, container, first, rows: [], ...extra };
      this.leaves.push(this.leaf);
      return this.leaf;
    };

    for (;;) {
      this.#look();
      const rest = this.#rest;
      const free = this.indent <= 3;
      const inParagraph = leaf?.type === 'paragraph';
      if (container.depth > MAX_DEPTH) break;
      if (free && rest[0] === '>') {
        enter('quote');
        this.#toNext();
        this.#move(1);
        if (this.text[this.at] === ' ' || this.text[this.at] === '\t') this.#move(1, true);
        continue;
      }
      const atx = free && ATX.exec(rest);
      if (atx) {
        const heading = start('heading', { level: atx[1].length });
        const words = (atx[2] || '').replace(/^#+[ \t]*$/, '').replace(/(?<![ \t])[ \t]+#+[ \t]*$/, '').trim();
        this.#mark(heading, 'text', words);
        this.leaf = null;
        return;
      }
      const fence = free && FENCE.exec(rest);
      if (fence) { this.#mark(start('code', { fence: fence[1], offset: this.indent }), 'fence'); return; }
      if (free && rest[0] === '<') {
        let until = HTML_BLOCKS.find(([begins]) => begins.test(rest));
        if (!until && !inParagraph && HTML_ALONE.test(rest)) until = [null, null];
        if (until) {
          const html = start('html', { until: until[1], comment: rest.startsWith('<!--') });
          this.#add(html, this.text.slice(this.at));
          if (endsBlock(html.until, rest)) this.leaf = null;
          return;
        }
      }
      const under = free && inParagraph && SETEXT.exec(rest);
      if (under) {
        this.#settle(leaf);
        if (leaf.rows.some(row => row.kind === 'text')) {
          leaf.type = 'heading';
          leaf.level = under[1][0] === '=' ? 1 : 2;
          this.#mark(leaf, 'fence');
          this.leaf = null;
          return;
        }
        this.doubt(index, 'a heading line stands under a link definition');
      }
      // A rule under a quote's or item's open paragraph is a rule, as GitHub draws it.
      if (free && RULE.test(rest)) { this.#mark(start('rule'), 'fence'); this.leaf = null; return; }
      const footnote = free && FOOTNOTE.exec(rest);
      if (footnote) {
        enter('footnote');
        this.#toNext();
        this.#move(footnote[0].length);
        continue;
      }
      const marker = free && /^(?:([-+*])|(\d{1,9})([.)]))(?=[ \t]|$)/.exec(rest);
      if (marker && !(inParagraph && (!rest.slice(marker[0].length).trim() || (marker[2] && Number(marker[2]) !== 1)))) {
        const before = this.indent, column = this.nextColumn;
        this.#toNext();
        this.#move(marker[0].length);
        const { at, column: from, partTab } = this;
        let spaces = 0;
        while (spaces <= 5 && (this.text[this.at] === ' ' || this.text[this.at] === '\t')) { this.#move(1, true); spaces = this.column - from; }
        const bare = this.at >= this.text.length;
        if (spaces >= 5 || spaces < 1 || bare) {
          Object.assign(this, { at, column: from, partTab });
          if (this.text[this.at] === ' ' || this.text[this.at] === '\t') this.#move(1, true);
          spaces = 1;
        }
        const kind = marker[1] || marker[3];
        if (container.type !== 'list' || container.marker !== kind) enter('list', { marker: kind });
        enter('item', { width: before + marker[0].length + spaces, column, line: index });
        continue;
      }
      if (this.indent >= 4 && !this.blank && !(lazy && !opened)) {
        this.#move(4, true);
        this.#add(start('code', { fence: null }));
        return;
      }
      // A table: a row of marks under a paragraph line with as many cells.
      if (inParagraph && TABLE_MARKS.test(rest) && leaf.rows.at(-1).index === index - 1) {
        const head = leaf.rows.at(-1);
        if (cellsOf(head.text).length === cellsOf(rest).length) {
          leaf.rows.pop();
          if (!leaf.rows.length) { this.leaves.splice(this.leaves.indexOf(leaf), 1); container.children -= 1; } else this.#settle(leaf);
          const table = start('table', { cells: cellsOf(rest).length });
          table.rows.push(head);
          this.#mark(table, 'fence');
          return;
        }
      }
      break;
    }

    // A plain line goes on with an open paragraph, a quote's or item's included (a lazy line).
    if (lazy && !opened && !this.blank) {
      lazy.rows.push({ index, kind: 'text', text: this.#rest, lazy: !leaf });
      return;
    }
    if (!opened) this.#close(container);
    if (this.blank) { if (!opened) this.leaf = null; return; }
    if (leaf?.type === 'table' && this.#rest.trim() !== '|') { this.leaf = leaf; leaf.rows.push({ index, kind: 'text', text: this.#rest }); return; }
    this.#mark(start('paragraph'), 'text', this.#rest);
  }

  // The containers below `container` end here, and so does the open leaf.
  #close(container) {
    if (this.leaf && this.tip !== container) this.leaf = null;
    this.tip = container;
  }

  #mark(leaf, kind, text = '') { leaf.rows.push({ index: this.index, kind, text }); }
  #add(leaf, text = `${this.partTab ? ' '.repeat(4 - (this.column % 4)) : ''}${this.text.slice(this.at + (this.partTab ? 1 : 0))}`) { this.#mark(leaf, 'text', text); }

  // A paragraph's leading link definitions draw nothing. Only a definition on one line is read, with its title there or on the lines after it.
  #settle(leaf) {
    if (leaf.settled) return;
    leaf.settled = true;
    const whole = leaf.rows.map(row => row.text).join('\n');
    let from = 0, title = 0; // where the row starts, and where a title that began above it ends
    for (const row of leaf.rows) {
      const start = from;
      from += row.text.length + 1;
      if (start < title) { row.kind = 'definition'; continue; }
      const found = LINK_DEFINITION.exec(row.text);
      if (!found) {
        if (row.text[0] === '[' && (DEFINITION_SHAPED.test(row.text) || (!/\]/.test(row.text) && /\]:/.test(whole)))) this.doubt(row.index, 'a link definition there runs over several lines');
        return;
      }
      row.kind = 'definition';
      this.names.add(nameOf(found[1]));
      const below = found[2] ? from : past(TITLE, whole, from);
      LINE_END.lastIndex = below;
      if (below > from && LINE_END.test(whole)) title = LINE_END.lastIndex;
      // `[x]: ...` turns every `[x]` on the page into a link, so no box there is a box.
      if (/^\s*x\s*$/i.test(found[1])) this.doubt(0, 'it defines a link named `x`, so `[x]` is no box on it');
    }
  }

  settle() { for (const leaf of this.leaves) if (leaf.type === 'paragraph') this.#settle(leaf); return this; }
}

// A table row's cells, split at each `|` not escaped.
function cellsOf(text) {
  const inner = text.trim().replace(/^\|/, '');
  const cells = [];
  let from = 0;
  for (let at = 0; at < inner.length; at += 1) {
    if (inner[at] === '\\') at += 1;
    else if (inner[at] === '|') { cells.push(inner.slice(from, at)); from = at + 1; }
  }
  if (from < inner.length && inner.slice(from).trim() || !cells.length) cells.push(inner.slice(from));
  return cells;
}

// ---- What shows ----

// The end of the comment an inline `<!--` at `at` opens, as GitHub's Markdown takes it, or -1 when it is
// text: `<!-->` and `<!--->` are whole, and a run of hyphens is read three at a time, so `--->` ends nothing.
function inlineCommentEnd(text, at) {
  if (text.startsWith('>', at + 4)) return at + 5;
  if (text.startsWith('->', at + 4)) return at + 6;
  for (let i = text.indexOf('-', at + 4); i >= 0; i = text.indexOf('-', i)) {
    if (text[i + 1] !== '-') i += 2;
    else if (text[i + 2] === '>') return i + 3;
    else i += 3;
  }
  return -1;
}

// A line's text less the comments that begin and end on it. One that GitHub's Markdown and the page it draws end at
// different places (`--->`) stays, as words inside it show.
function withoutComments(text) {
  let out = '', from = 0;
  for (let at = text.indexOf('<!--'); at >= 0; at = text.indexOf('<!--', from)) {
    const end = inlineCommentEnd(text, at);
    if (end < 0) break;
    const whole = end <= at + 6 || !/--!?>/.test(text.slice(at + 4, end - 1));
    out += text.slice(from, whole ? at : end);
    from = end;
  }
  return out + text.slice(from);
}

// The tags GitHub writes out as text, the ones whose content it drops or moves, the ones that hold nothing, and
// the ones that draw what they hold as a quote, code, struck out, a link, a heading or a table, not as the page's own
// line. GitHub leaves out any other tag (`<home>`) and shows what it holds.
const FILTERED = /^(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext)$/;
const UNREADABLE = /^(?:video|select|svg|math)$/;
const VOID = /^(?:area|base|basefont|br|col|embed|frame|hr|image|img|input|link|meta|param|source|track|wbr|keygen|bgsound)$/;
// The character references that draw as a space, as nothing, or as a mark a reader looks for.
const SPACES = 'nbsp NonBreakingSpace ensp emsp emsp13 emsp14 numsp puncsp thinsp ThinSpace hairsp VeryThinSpace MediumSpace Tab NewLine'.split(' ');
const NOTHING = 'ZeroWidthSpace NegativeVeryThinSpace NegativeThinSpace NegativeMediumSpace NegativeThickSpace zwnj zwj lrm rlm NoBreak shy InvisibleTimes it InvisibleComma ic ApplyFunction af'.split(' ');
const REFERENCES = new Map([...SPACES.map(name => [name, ' ']), ...NOTHING.map(name => [name, '\u200b']), ...Object.entries({ lsqb: '[', lbrack: '[', rsqb: ']', rbrack: ']',
  colon: ':', lpar: '(', rpar: ')', ast: '*', midast: '*', lowbar: '_', UnderBar: '_', num: '#', plus: '+', period: '.', comma: ',', sol: '/', bsol: '\\', excl: '!', hyphen: '-', dash: '-' })]);
const REFERENCE = /\\([!-/:-@[-`{-~])|&(?:#(\d{1,7})|#[xX]([0-9A-Fa-f]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));/g;

// Page text with its backslash escapes and character references read as what they draw. A name not listed stays as written.
function asDrawn(text) {
  return text.replace(REFERENCE, (whole, escaped, decimal, hex, name) => {
    if (escaped) return escaped;
    if (name) return REFERENCES.get(name) ?? whole;
    const point = decimal ? Number(decimal) : parseInt(hex, 16);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '\ufffd';
  });
}

const CONTAINER = /^(?:blockquote|ul|ol|li|section|div|details|article|main|center|table)$/;
// The tags that draw what they hold as struck out or as a block of code, and the ones that draw it as code.
const STRUCK = /^(?:del|s|strike|pre)$/;
const CODED = /^(?:code|tt|kbd|samp)$/;
const KEYS = /^(?:kbd|samp)$/; // a key or a program's words: still words of the page, in a type of their own
// Behind these alone is it certain that a struck tag still holds and that GitHub draws a formula: another one (`<p>`, `<li>`, `<b>`) may end the first or keep the second from being drawn.
const PLAIN = /^(?:del|s|strike|pre|code|tt|kbd|samp|div|details|summary)$/;
// Of those, the ones that a browser opens again behind the block they were left open in, and the ones that end with their paragraph, unless a block in it ended that first, and that no end tag in another paragraph, item or block ends.
const LASTING = /^(?:s|strike|code|tt)$/;
const PASSING_NAMES = ['del', 'kbd', 'samp'];
const PASSING = new RegExp(`^(?:${PASSING_NAMES.join('|')})$`);
const BLOCK_TAG = /^(?:blockquote|ul|ol|li|dl|dt|dd|section|div|details|summary|figure|figcaption|article|main|center|table|pre|hr|h[1-6])$/;
const ODD = /^(?:blockquote|q|cite|del|s|strike|pre|code|tt|kbd|samp|a|h[1-6]|table|caption|thead|tbody|tfoot|tr|td|th)$/;

// The raw tags that are open, in the order in which they opened. Each is counted as it opens and as it ends. Tags end from the last one back, and no more
// than three of a name go on behind that, so a tag is not looked at again for each tag, paragraph or item that comes after it.
class OpenTags {
  constructor() { Object.assign(this, { plain: true, list: [], names: new Map(), struck: new Set(), coded: new Set(), odds: 0, quotes: 0, items: 0, blocks: 0 }); }

  of(word) { return this.names.get(word) ?? []; }

  open(entry) {
    entry.blocks = this.blocks; // how many that open a block stand before it
    this.plain &&= PLAIN.test(entry.word);
    this.list.push(entry);
    if (this.names.has(entry.word)) this.names.get(entry.word).push(entry); else this.names.set(entry.word, [entry]);
    this.#count(entry, 1);
  }

  // Ends the tags from the last one back for as long as `goes` says so, less those that `stays` names.
  end(goes, stays) {
    const left = [];
    while (this.list.length && goes(this.list.at(-1))) {
      const entry = this.list.pop();
      if (stays(entry)) { left.push(entry); continue; }
      const same = this.of(entry.word);
      same.splice(same.lastIndexOf(entry), 1);
      this.#count(entry, -1);
    }
    while (left.length) this.list.push(left.pop());
  }

  // Ends `last` and, less those that `stays` names, all that opened after it.
  close(last, stays) { let found = false; this.end(() => !found, entry => { found = entry === last; return !found && stays(entry); }); }

  #count(entry, by) {
    const { word } = entry;
    if (ODD.test(word)) this.odds += by;
    if (BLOCK_TAG.test(word)) this.blocks += by;
    if (word === 'blockquote') this.quotes += by;
    if (word === 'li') this.items += by;
    for (const [kind, held] of [[STRUCK, this.struck], [CODED, this.coded]]) if (kind.test(word)) { if (by > 0) held.add(entry); else held.delete(entry); }
  }
}

// The page's HTML as a browser reads it, fed in page order: text Markdown wrote (its `<` and `>` escaped, so it
// opens and ends nothing) and raw HTML as written. It keeps what each source line shows.
class HtmlStream {
  constructor(lines, doubt, names) {
    Object.assign(this, { lines, doubt, names, comment: false, tags: new OpenTags(), container: null, from: null, began: 0, work: 0, part: 0, cut: 0, cell: false, head: false, loose: 0 });
  }

  // The start of a paragraph or a heading, or of a `cell` or other `block` that holds no paragraph which a tag in it could end.
  begins(block, cell = false, head = false) { this.part += 1; this.cut = block ? this.part : 0; this.cell = cell; this.head = head; }

  // The raw tags open where `container` stands: one opened inside a quote or item ends with it, if it is not a lasting one.
  within(container) {
    if (container === this.container) return;
    this.container = container;
    if (!this.tags.list.length) return;
    const holds = new Set();
    for (let node = container; node; node = node.parent) holds.add(node);
    this.tags.end(entry => LASTING.test(entry.word) || !holds.has(entry.container), entry => LASTING.test(entry.word));
  }

  // The end of a paragraph, or of a heading or a table's cell, with which all that was opened in it ends, blocks included.
  ends() {
    const open = this.loose === this.part && PASSING_NAMES.map(name => this.tags.of(name).at(-1)).find(entry => entry?.part === this.part);
    if (open) this.doubt(open.index, 'a tag left open there stands behind an end tag that ends no block');
    if (this.cell || this.cut !== this.part) this.tags.end(entry => entry.part === this.part, entry => !this.cell && !PASSING.test(entry.word) && !(this.head && BLOCK_TAG.test(entry.word)));
  }

  // Page text on line `index`; `code` when Markdown draws it as inline code that runs over lines.
  text(index, text) {
    if (!text) return;
    const line = this.lines[index];
    if (this.comment) { if (text.trim()) line.covered = true; return; }
    const { odds, quotes, items, struck, coded } = this.tags, words = text.trim(), above = coded.values().next().value;
    if (words && !line.begun) { line.begun = true; line.odd = odds > 0; line.quote ||= quotes > 0; if (struck.size > 0 || above?.index < index) line.aside ||= this.tags.plain && !this.signs && (struck.size > 0 || !KEYS.test(above.word)) || 'unsure'; }
    if (items && words) line.listed = true;
    line.parts[line.parts.length - 1] += text;
    line.shown += text;
  }

  spend(index, count) {
    this.work += count;
    if (this.work > MAX_WORK) this.doubt(index, 'it takes too long to read');
    return this.work <= MAX_WORK;
  }

  // Raw HTML over one or more lines: `rows` are [line index, text] in order; `block` when it is an HTML block.
  raw(rows, block = false) {
    const whole = rows.map(([, text]) => text).join('\n');
    let at = 0, row = 0, rowEnd = rows[0][1].length;
    const write = (end, how) => {
      while (at < end) {
        const stop = Math.min(end, rowEnd);
        if (stop > at) how(rows[row][0], whole.slice(at, stop));
        at = stop;
        if (at < end) { at += 1; row += 1; rowEnd = at + rows[row][1].length; }
      }
    };
    const cover = (index, text) => { if (text.trim()) this.lines[index].covered = true; };
    const lineNow = () => rows[Math.min(row + (at > rowEnd ? 1 : 0), rows.length - 1)][0];
    while (at < whole.length) {
      if (this.comment) {
        const end = /--!?>/g;
        end.lastIndex = at;
        const found = end.exec(whole);
        write(found ? found.index + found[0].length : whole.length, cover);
        if (!found) return;
        this.comment = false;
        // The quotes and lists that ended or began inside a comment left open are swallowed with it.
        if (this.container !== this.from) { this.doubt(lineNow(), 'a comment that ends there began in another list or quote'); return; }
        continue;
      }
      const tag = whole.indexOf('<', at);
      write(tag < 0 ? whole.length : tag, (index, text) => this.text(index, text));
      if (tag < 0) return;
      const index = lineNow();
      if (!this.spend(index, 1)) return;
      if (whole.startsWith('<!--', at)) {
        const short = /^<!--(?:>|->)/.exec(whole.slice(at, at + 6));
        const line = this.lines[index];
        if (block && !line.comments && !line.covered && !line.tags && line.text.trimStart().startsWith('<!--')) line.opens = true;
        line.comments = true;
        if (short) write(at + short[0].length, cover);
        else { write(at + 4, cover); this.comment = true; this.from = this.container; this.began = index; }
        continue;
      }
      const name = /^<(\/?)([A-Za-z][^\s/>]*)/.exec(whole.slice(at, at + 80));
      if (!name) {
        if (!/^<[!?/]/.test(whole.slice(at, at + 2))) { write(at + 1, (line, text) => this.text(line, text)); continue; }
        const end = whole.indexOf('>', at);
        if (end < 0) { this.doubt(index, 'an HTML mark there is left open'); return; }
        write(end + 1, cover);
        continue;
      }
      const word = name[2].toLowerCase();
      if (FILTERED.test(word)) { write(at + 1, (line, text) => this.text(line, text)); continue; }
      const end = tagEnd(whole, at + name[0].length);
      if (end < 0) { this.doubt(index, 'an HTML tag there is left open'); return; }
      if (!this.spend(index, end - at)) return;
      if (UNREADABLE.test(word)) { this.doubt(index, `GitHub drops or moves what a \`<${word}>\` holds`); return; }
      write(end, (line, text) => { if (text.trim()) this.lines[line].tagged = true; });
      this.#tag(word, Boolean(name[1]), index);
      // A tag splits the line for a reader that looks at how each piece starts; what it draws stays on it.
      for (const line of new Set([index, lineNow()])) this.lines[line].parts.push('');
      this.lines[index].tags += whole.slice(tag, end);
    }
  }

  #tag(word, closes, index) {
    // Whether one that ends no open block ends the paragraph, and with it a tag left open there, hangs on what comes later in it.
    const loose = closes && BLOCK_TAG.test(word) && !this.tags.of(word).length;
    if (loose && PASSING_NAMES.some(name => this.tags.of(name).at(-1)?.part === this.part)) this.doubt(index, `a \`</${word}>\` there ends no block`);
    if (this.cut !== this.part && !this.head && (BLOCK_TAG.test(word) || closes && word === 'p')) { this.ends(); this.begins(true); if (loose) this.loose = this.part; }
    if (!closes) {
      if (VOID.test(word)) return;
      // A browser opens no more than three of a name again behind their paragraph, and no end tag then ends one of an earlier paragraph.
      const same = this.tags.of(word);
      if (LASTING.test(word) && same.length > 2) { if (same[0].part !== this.part) this.doubt(index, `too many \`<${word}>\` are open there`); this.tags.close(same[0], () => true); }
      this.tags.open({ word, container: this.container, index, part: this.part });
      return;
    }
    const entry = this.tags.of(word).at(-1), own = entry?.part === this.part;
    if (entry && (this.cell && !own || PASSING.test(word) && (!own && this.cut !== this.part || entry.container !== this.container || this.tags.blocks > entry.blocks))) return;
    // An end tag inside a quote or item that nothing in it opened may end the quote or item itself.
    if (this.container.parent && entry?.container !== this.container && CONTAINER.test(word)) this.doubt(index, `a \`</${word}>\` there may end a quote or a list`);
    if (entry) this.tags.close(entry, other => LASTING.test(other.word) || BLOCK_TAG.test(other.word) && !BLOCK_TAG.test(word)); // a block stays open behind what was opened before it
  }
}

// Where the tag whose name ends at `at` ends (past its `>`), or -1 when a quote or the tag is left open.
function tagEnd(text, at) {
  for (let i = at; i < text.length; i += 1) {
    if (text[i] === '>') return i + 1;
    if (text[i] !== '=') continue;
    while (/\s/.test(text[i + 1] || '')) i += 1;
    const quote = text[i + 1];
    if (quote !== '"' && quote !== "'") continue;
    const end = text.indexOf(quote, i + 2);
    if (end < 0) return -1;
    i = end;
  }
  return -1;
}

const INLINE_TAG = new RegExp(TAG, 'y');
const AUTOLINK = /<(?:[A-Za-z][A-Za-z0-9.+-]{1,31}:[^\s<>]*|[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)>/y;
// An address that GitHub makes a link of without any sign around it: a page's behind no square bracket, or a mail address.
const ADDRESS = /^[^[]*(?:(?<![a-z])https?:\/\/[a-z0-9]|(?<![^\s*_~(])www\.)[a-z0-9.-]*(?![a-z0-9._-])|(?<![a-z0-9._+-])[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z0-9-]*[a-z](?![a-z0-9_-]|\.[a-z0-9_-])/i;
const INSTRUCTION = /<\?|<!\[CDATA\[|<![A-Za-z]/y;
// What makes a link or a picture of the words before it, when no address does: the name of a definition.
const NAME = /\]\[((?:\\[^]|[^[\]\\])*)\]/y;
const MAX_NAME = 999; // the longest name GitHub's Markdown takes
const PUNCTUATION = /[!-/:-@[-`{-~]/;
const SIGN = /[\p{P}$+<=>^`|~]/u;

// What one paragraph over several lines draws otherwise than as its own words: a link's address and title, a picture's words, struck-out text and a
// formula. `inline` gives it each mark it reads as text, in order; `done` then marks every line that starts within one of them (`aside`). `formulas`: whether
// GitHub draws one in this paragraph, 'unsure' where the reader cannot tell. `loose` holds what it may draw as plain words: a picture's, which a browser shows in its place, and what stands struck out round a tag, which may end that.
class AsideMarks {
  constructor(text, names, unread, formulas) { Object.assign(this, { text, names, unread, spans: [], loose: [], brackets: [], tags: [], dead: 0, runs: [], only: formulas }); }

  // Reads the mark at `at` and gives where to read on.
  read(at) {
    const { text, brackets, runs } = this; const sign = text[at];
    if (sign === ']') return this.#closes(at);
    if (sign === '[' || text[at + 1] === '[' && sign === '!') { brackets.push({ at, picture: sign === '!', runs: runs.length }); return at + (sign === '!' ? 2 : 1); }
    if (sign === '!') return at + 1;
    let end = at; while (text[end] === sign) end += 1;
    const [before, after] = [text[at - 1] ?? ' ', text[end] ?? ' ']; const [blank, mark] = [/\s/, SIGN].map(kind => [before, after].map(one => kind.test(one)));
    const left = !blank[1] && (!mark[1] || blank[0] || mark[0]), right = !blank[0] && (!mark[0] || blank[1] || mark[1]); const word = sign === '_';
    if (sign !== '~' || end - at < 3) runs.push({ sign, at, end, size: end - at, opens: left && (!word || !right || mark[0]), closes: right && (!word || !left || mark[1]) });
    return end;
  }

  #closes(at) {
    const { text, names, brackets, spans, loose } = this; const open = brackets.pop(), place = brackets.length;
    // No link holds another one: the brackets below `dead` opened before a link that has ended, so they can only be a picture's.
    const live = open && (open.picture || place >= this.dead); this.dead = Math.min(this.dead, place); if (!live) return at + 1;
    let end = targetEnd(text, at); const target = end > 0; let known = target;
    if (!target) {
      const from = open.at + (open.picture ? 2 : 1), name = (NAME.lastIndex = at, NAME.exec(text)); const words = name?.[1] ? name[1] : at - from <= MAX_NAME ? text.slice(from, at) : ''; end = name ? NAME.lastIndex : at + 1;
      known = names.has(nameOf(words));
      if (!words.trim() || !(known || open.picture && this.unread())) return at + 1;
    }
    if (open.picture) loose.push([open.at, at + 1]);
    (known ? spans : loose).push([at, end]); this.#strikes(open.runs);
    if (!open.picture) { this.only = false; this.dead = brackets.length; }
    // A `<` in the address or the title is left to the reader of tags, which then says that it cannot tell.
    return target && text.slice(at, end).includes('<') ? at + 1 : end;
  }

  // Pairs the marks of `runs` from `first` on as GitHub does: each that closes with the nearest one of its sign that opens, and what stands between two that pair is text.
  #strikes(first) {
    const runs = this.runs.splice(first); if (runs.filter(({ sign }) => sign === '~').length < 2) return;
    const open = [], none = new Map(); // `none`: below which place no mark opens for one of that kind, so no text is searched twice
    for (const run of runs) {
      const kind = `${run.sign}${run.opens}${(run.end - run.at) % 3}`;
      while (run.closes && run.size > 0) {
        const floor = none.get(kind) ?? 0; const fits = one => one.sign === run.sign && !((run.opens || one.closes) && (one.end - one.at + run.end - run.at) % 3 === 0 && (run.end - run.at) % 3);
        let at = open.length - 1; while (at >= floor && !fits(open[at])) at -= 1;
        if (at < floor) { none.set(kind, open.length); break; }
        const [one] = open.splice(at); for (const [other, place] of none) if (place > at) none.set(other, at);
        if (run.sign === '~') { if (one.size === run.size) (this.tags.length ? this.loose : this.spans).push([one.at, run.end]); run.size = 0; } else { const used = Math.min(2, one.size, run.size); one.size -= used; run.size -= used; if (one.size) open.push(one); }
      }
      if (run.opens && run.size > 0) open.push(run);
    }
  }

  // `rows` are [line index, text], `rowAt` tells which of them holds a place; `mark` is told each line that starts within a mark and whether GitHub surely draws it otherwise, `doubt` one in a
  // formula with a tag: the tag may split the paragraph, and which ones GitHub draws a formula round hangs on the tag.
  done(rows, rowAt, mark, doubt) {
    this.#strikes(0); const change = rows.concat([0]).map(() => [0, 0]);
    for (const [kind, spans] of [this.spans, this.loose].entries()) for (const [from, to] of spans) { change[rowAt(from) + 1][kind] += 1; change[rowAt(to - 1) + 1][kind] -= 1; }
    // GitHub draws a formula only in a paragraph that starts and ends with its sign and holds no code, link or address. In a list with no blank
    // line between its items it draws none, and behind some raw tags: this reader does not tell those apart, so a line there is in doubt.
    let plain = '', from = 0; for (const [at, end] of this.tags) { plain += this.text.slice(from, at) + this.text.slice(at, end).replace(/[^\n]+/g, ''); from = end; } plain += this.text.slice(from);
    const drawn = this.only && (this.tags.length ? /\$\$[^]*\$\$/ : /^[*_\s\\]*\$\$[^]*\$\$[*_\s]*$/).test(asDrawn(plain)) && !ADDRESS.test(plain) ? plain.split('\n').map(words => asDrawn(words).split('$$').length - 1) : [];
    rows.reduce(({ deep, loose, formula }, [index], row) => {
      deep += change[row][0]; loose += change[row][1];
      if (deep > 0 || loose > 0 || formula && !this.tags.length) mark(index, loose <= 0 && (deep > 0 || this.only === true)); else if (formula) doubt(index, 'a formula there holds a tag');
      return { deep, loose, formula: formula !== (drawn[row] % 2 === 1) };
    }, { deep: 0, loose: 0, formula: false });
  }
}

// One paragraph, heading or table cell read as GitHub reads its inline marks, first come first served: an escaped
// character, a code span, an autolink, then raw HTML; the rest is text. `rows` are [line index, text] in order.
function inline(rows, stream, doubt, formulas = false) {
  const text = rows.map(([, words]) => words).join('\n');
  const starts = [];
  let total = 0;
  for (const [, words] of rows) { starts.push(total); total += words.length + 1; }
  const rowAt = at => {
    let low = 0, high = rows.length - 1;
    while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle] <= at) low = middle; else high = middle - 1; }
    return low;
  };
  const each = (from, to, how) => {
    for (let at = from; at < to;) {
      const here = rowAt(at);
      const end = Math.min(to, starts[here] + rows[here][1].length);
      if (end > at) how(rows[here][0], text.slice(at, end));
      at = end + 1;
    }
  };
  const show = (from, to) => each(from, to, (index, words) => stream.text(index, words));
  const aside = rows.length > 1 && new AsideMarks(text, stream.names, () => stream.unsure(), formulas);
  const leave = () => aside && aside.done(rows, rowAt, (index, sure) => { stream.lines[index].aside = sure || stream.lines[index].aside || 'unsure'; }, doubt);
  // Each run of backticks by its length, so a run with no partner is found at once.
  const runs = new Map();
  for (const { 0: { length }, index } of text.matchAll(/`+/g)) if (runs.has(length)) runs.get(length).push(index); else runs.set(length, [index]);
  const used = new Map();
  // Where the last address and title that began before the reading point ends and how far any of them goes, and the marks with no end left on the text.
  let at = 0, from = 0, ended = 0, reach = 0, nextLink = text.indexOf('](');
  const endless = new Set(), bracket = text.indexOf('[');
  const lastComment = text.lastIndexOf('-->');
  while (at < text.length) {
    const next = aside ? /[\\`<[\]!~*_]/g : /[\\`<]/g;
    next.lastIndex = at;
    const found = next.exec(text);
    if (!found) break;
    at = found.index;
    if (!/[\\`<]/.test(found[0])) { at = aside.read(at); continue; }
    if (found[0] === '\\') { at += PUNCTUATION.test(text[at + 1] || '') ? 2 : 1; continue; }
    if (found[0] === '`') {
      const size = /^`+/.exec(text.slice(at, at + 4096))[0].length;
      const list = runs.get(size) || [];
      let place = used.get(size) || 0;
      while (place < list.length && list[place] <= at) place += 1;
      used.set(size, place);
      if (place >= list.length) { at += size; continue; }
      const end = list[place] + size;
      // Inline code that runs over lines is drawn as one run of code, so no line of it is a line of its own.
      if (text.slice(at, end).includes('\n')) each(at, end, index => { stream.lines[index].code = true; });
      if (aside) { aside.only = false; aside.spans.push([at, end]); }
      at = end;
      continue;
    }
    AUTOLINK.lastIndex = at;
    const auto = AUTOLINK.exec(text);
    if (auto) { if (aside) aside.only = false; at += auto[0].length; continue; }
    let end = -1;
    if (text.startsWith('<!--', at)) {
      end = at < lastComment || /^<!--(?:>|->)/.test(text.slice(at, at + 6)) ? inlineCommentEnd(text, at) : -1;
      if (!stream.spend(rows[rowAt(at)][0], end < 0 ? Math.max(1, lastComment - at) : 1)) { show(from, at); leave(); return; }
    }
    else {
      INLINE_TAG.lastIndex = at;
      const tag = INLINE_TAG.exec(text);
      if (tag) end = at + tag[0].length;
      else {
        INSTRUCTION.lastIndex = at;
        const kind = INSTRUCTION.exec(text)?.[0];
        if (kind && !endless.has(kind[2])) { const close = kind === '<?' ? '?>' : kind === '<![CDATA[' ? ']]>' : '>'; end = text.indexOf(close, at); if (end >= 0) end += close.length; else endless.add(kind[2]); }
      }
    }
    if (end < 0) { at += 1; continue; }
    if (aside) aside.tags.push([at, end]);
    // A `<` inside a link's own brackets is part of the link: only a link that clearly ended is read past.
    for (; nextLink >= 0 && nextLink < at; nextLink = text.indexOf('](', nextLink + 1)) { ended = targetEnd(text, nextLink); reach = Math.max(reach, ended); }
    if (ended < 0 || reach > at) { show(from, at); doubt(rows[rowAt(at)][0], 'HTML there may be part of a link'); leave(); return; }
    show(from, at);
    if (bracket >= 0 && bracket < at) stream.tags.plain = false; // a link ends what opened in its words, and a picture holds no tag at all
    const pieces = [];
    each(at, end, (index, words) => pieces.push([index, words]));
    stream.raw(pieces);
    at = end;
    from = end;
  }
  show(from, text.length);
  leave();
}

// ---- The page ----

// What GitHub draws of each source line, in order. `lines[i]`:
//   text      the source line as written; `start` its offset and `ending` its line ending;
//   kind      'blank', 'text' (a paragraph's line), 'heading', 'code', 'html', 'table' or 'mark' (a fence, a rule,
//             a setext underline, a link definition: nothing of its own to read);
//   shown     what shows of it: the text outside comments and raw tags, Markdown marks left in;
//   source    the same with raw tags left in, for a reader that judges tags itself;
//   parts     `shown` split where a raw tag stands and between a table's cells;
//   hidden    the line holds words and an HTML comment or an unused footnote hides them all;
//   covered   a comment hides some of it; `comments` a comment starts on it; `comment` it is part of an HTML block that opens
//             with a comment; `tagged` some of it is a raw tag, its values included; `aside` GitHub draws the words it starts with, and not as a line of the page: in a link's title or a
//             picture's words, as code or a formula over lines, struck out, or not at all, in a link definition ('unsure' where GitHub may still draw them as plain words); `opens` a comment starts it, in an HTML block and in no other comment; `level` a heading's level;
//   depth     how many quotes, lists, items and footnotes hold it (a top list's item is at 2); `odd` a raw tag
//             that changes how words read (ODD) holds its first words; `top` neither; `quote` it is in a quote, Markdown's or a raw one; `lazy` it goes on the
//             quote or item above it with no mark of its own; `starts` it is its block's first line with words;
//   code      part of inline code that runs over lines;
//   listed    some of its words stand in a raw `<li>`, which draws a task box as a list item does;
//   item      the list item that starts here or whose text starts here: { column, depth, line, quote, box: ' ', 'x'
//             or null, text }, the box only as GitHub draws it (a hidden one is null), `text` what follows it;
//   sure      whether GitHub certainly draws it so (`unsure` above).
class GitHubPage {
  constructor(text) {
    const blocks = new BlockReader(text).settle();
    this.unsure = blocks.unsure;
    const doubt = (line, why) => { if (!this.unsure || line < this.unsure.line) this.unsure = { line, why }; };
    this.lines = blocks.lines.map(line => ({ ...line, kind: line.text.trim() ? 'mark' : 'blank', shown: '', parts: [''], tags: '', hidden: false, begun: false, covered: false, tagged: false, aside: false, comments: false, opens: false,
      level: 0, top: true, quote: false, lazy: false, odd: false, code: false, listed: false, comment: false, starts: false, item: null, depth: 0, sure: true, fenced: false }));
    const stream = Object.assign(new HtmlStream(this.lines, doubt, blocks.names), { unsure: () => Boolean(this.unsure), signs: /\$|&(?:#|dollar;)/.test(text) }); // `signs`: GitHub may draw a formula, and a struck tag then does not go on everywhere
    this.footnotes = blocks.leaves.some(leaf => within(leaf.container, 'footnote'));
    for (const leaf of blocks.leaves) {
      stream.within(leaf.container);
      const quote = within(leaf.container, 'quote'), footnote = within(leaf.container, 'footnote');
      // GitHub moves a footnote to the end of the page and drops one nothing names, so its lines are never sure.
      for (const row of leaf.rows) {
        const line = this.lines[row.index];
        Object.assign(line, { quote, comment: Boolean(leaf.comment), lazy: Boolean(row.lazy), footnote, depth: leaf.container.depth, aside: row.kind === 'definition' });
        if (row.kind !== 'text') continue;
        line.kind = leaf.type === 'paragraph' ? 'text' : leaf.type;
        line.level = leaf.level || 0;
        if (leaf.type === 'code') line.fenced = Boolean(leaf.fence);
      }
      const rows = leaf.rows.filter(row => row.kind === 'text');
      if (!rows.length) continue;
      const first = this.lines[rows[0].index];
      first.starts = true;
      const drawn = !stream.comment;
      stream.begins(leaf.type === 'html', false, leaf.type === 'heading');
      if (leaf.type === 'html') {
        stream.raw(rows.map(row => [row.index, row.text]), true);
      } else if (leaf.type === 'code') for (const row of rows) stream.text(row.index, row.text);
      else if (leaf.type === 'table') for (const row of rows) cellsOf(row.text).slice(0, leaf.cells).forEach((cell, at) => {
        if (at) this.lines[row.index].parts.push('');
        stream.begins(true, true); inline([[row.index, cell.trim()]], stream, doubt); stream.ends();
      });
      else { inline(rows.map(row => [row.index, row.text]), stream, doubt, leaf.type === 'paragraph' && (leaf.container.type === 'item' || !stream.tags.plain ? 'unsure' : true)); stream.ends(); }
      const container = leaf.container;
      if (container.type === 'item' && leaf.first) {
        const box = leaf.type === 'paragraph' && drawn ? BOX.exec(rows[0].text) : null;
        first.item = { column: container.column, depth: container.depth, line: container.line, quote, box: !box ? null : /x/i.test(box[1]) ? 'x' : ' ', text: (box ? first.shown.slice(box[0].length) : first.shown).trim() };
      }
    }
    // GitHub hides the rest of the page then, so nothing read there says the page is whole.
    if (stream.comment) doubt(stream.began, 'a comment that starts there never ends');
    const from = this.unsure ? this.unsure.line : Infinity;
    this.lines.forEach((line, index) => {
      line.hidden = line.covered && !line.shown.trim();
      line.top = line.depth === 0 && !line.odd;
      line.sure = index < from && !line.footnote;
    });
  }

  // Why the page is not certain from `line` (0-based) on, in plain words for a person, or null.
  doubtFrom(line = Infinity) {
    return this.unsure && this.unsure.line <= line ? `line ${this.unsure.line + 1}: ${this.unsure.why}` : null;
  }

  // Whether a mark opened on a line above in the same paragraph and closed on one below may draw line `index` struck out or
  // as a link's or a picture's words, or hide it in the link's title. Leans to yes.
  wrapped(index) {
    const line = this.lines[index];
    if (line.kind !== 'text') return line.aside;
    const reads = (from, step, last) => { const texts = []; for (let at = from; this.lines[at]?.kind === 'text' && !last(this.lines[at]); at += step) texts.push(this.lines[at].shown); return texts; };
    const above = line.starts ? '' : [...reads(index - 1, -1, entry => entry.starts), this.lines.slice(0, index).findLast(entry => entry.starts)?.shown ?? ''].join('\n');
    const below = reads(index + 1, 1, entry => entry.starts).join('\n');
    const [over, under] = [above, below].map(text => text.replace(/`[^`]*`/g, '').replace(/\\./g, '').replace(/\[[^[\]]*\]/g, ''));
    return line.aside || ((over.match(/(?<!~)~+(?=[^\s~])/g) || []).length % 2 === 1 && /[^\s~]~/.test(under)) || (over.includes('[') && under.includes(']'));
  }
}

function within(container, type) {
  for (let node = container; node; node = node.parent) if (node.type === type) return true;
  return false;
}

// One page is read by several readers in turn (its rows, its limits, its headings), so the last few are kept.
const KEPT = 8;
const kept = new Map();
function readPage(text) {
  const key = String(text ?? '');
  const found = kept.get(key) || new GitHubPage(key);
  kept.delete(key);
  kept.set(key, found);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value);
  return found;
}

// Each line of a description: { line, seen, head, opens }. "line" is the line without what a comment or a tag hides, which is what every check reads; a line
// that is hidden whole keeps its words, so that a check can name it. "seen" says whether GitHub draws it as a line of the page: "hidden" only where its
// page surely does not say it, in a comment, a tag's value or a link's title, as code, struck out or a formula; "unsure" where the reader is not certain and where GitHub says it, but not as the writer's own line: words of a quote above it, a picture's, a key's; else "shown". "head" is a heading's words in small letters, "opens" whether a comment starts the line.
function shownLines(body) {
  return readPage(body).lines.map(({ text, shown, covered, tagged, hidden, kind, level, quote, depth, sure, aside, opens }) => {
    const words = shown.trim(); const sign = quote ? '> ' : kind === 'table' ? '| ' : '';
    return { line: hidden ? text.split('<!--').at(-1).split('-->')[0].trim() : (covered || tagged) && words ? sign + words : text.trim(), seen: !sure && text.trim() ? 'unsure' : kind === 'code' || aside === true || !words && !aside ? 'hidden' : aside || quote && !/^\s*>/.test(text) ? 'unsure' : 'shown', head: level > 0 && !depth && words.toLowerCase(), opens };
  });
}

// Whether such a line counts, so that doubt always goes to the side that holds. One that claims something (a closing word, a stamp, a reason, a settled row)
// counts only where the page surely shows it, one that takes something back (an undo, a second line for a task, a `Refs` beside a closing line) unless it is surely hidden.
const claims = ({ seen }) => seen === 'shown';
const takesBack = ({ seen }) => seen !== 'hidden';

module.exports = Object.freeze({ GitHubPage, asDrawn, claims, takesBack, readPage, shownLines, withoutComments, MAX_DEPTH });
