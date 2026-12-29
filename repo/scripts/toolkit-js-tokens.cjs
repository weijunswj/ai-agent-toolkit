'use strict';

// A small JavaScript tokenizer for the hook load graph (toolkit-hook-graph.cjs) and the checks that
// read source without running it: identifiers, punctuators, numbers, strings, template literals and
// regular expressions, with comments and white space dropped, plus bracket pairs and where a class or
// object member can stand (MemberSlots, so `name(x) { ... }` there reads as a method). Enough to find
// requires and literals without running the code. It loads nothing and reads no files.
//
// What a word or a bracket is, and not only how it is spelled, is settled once, as it is read (Places), and stands in the
// token's `role`: 'name' for a word that is only a name there, whatever it spells; 'object', 'class' or 'block' for what a
// `{` opens; 'statement' for a `)` or a `}` that ends no value; else null. A slash behind a value divides; anywhere else
// it opens a pattern. A text with an HTML-like comment in it ends in a token of the type 'comment': Node skips the rest of
// that line in a script and runs it in a module, so nobody can say what the line does.

const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'default', 'do', 'else', 'yield', 'await', 'debugger', 'break', 'continue']);

const PUNCTUATORS = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>'];
// The punctuators by first character, longest first as in the list, so a lookup tries only a few.
const PUNCTUATORS_BY_FIRST = PUNCTUATORS.reduce((map, p) => map.set(p[0], [...(map.get(p[0]) || []), p]), new Map());
// Character classes by code: an identifier's first character ([A-Za-z_$]) and its others ([\w$]).
const IDENT_START = new Uint8Array(128);
const IDENT_PART = new Uint8Array(128);
for (let code = 0; code < 128; code += 1) {
  const c = String.fromCharCode(code);
  IDENT_START[code] = /[A-Za-z_$]/.test(c) ? 1 : 0;
  IDENT_PART[code] = /[\w$]/.test(c) ? 1 : 0;
}
const isIdentPart = code => code < 128 && IDENT_PART[code] === 1;
// The same outside ASCII: a letter of any script, and in the rest of a name its marks, digits and the two joiners.
const LETTER_START = /\p{ID_Start}/u;
const LETTER_PART = /[\p{ID_Continue}\u200c\u200d]/u;
const letterAt = (src, at, letter) => {
  if (!(src.charCodeAt(at) >= 128)) return 0;
  const c = String.fromCodePoint(src.codePointAt(at));
  return letter.test(c) ? c.length : 0;
};
// Where the name ends whose rest starts at `from`.
function nameEnd(src, from) {
  let at = from;
  for (;;) {
    while (at < src.length && isIdentPart(src.charCodeAt(at))) at += 1;
    const length = letterAt(src, at, LETTER_PART);
    if (length === 0) return at;
    at += length;
  }
}
const isDigit = code => code >= 48 && code <= 57;
// White space as /\s/ reads it: the ASCII ones by code, the rest through the expression.
const isSpace = (code, c) => (code < 128 ? code === 32 || (code >= 9 && code <= 13) : /\s/.test(c));
// Where a line ends for Node: a line feed, a carriage return (alone too) and the two Unicode line ends.
const isLineEnd = code => code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
// An escape in a name: `\u0065` or `\u{65}`.
const NAME_ESCAPE = /\\u(?:([\da-f]{4})|\{0*([\da-f]{1,6})\})/iy;
// A number as Node reads one, so that the dot behind `1.`, `1e5`, `0x1f` or `017` asks for a member.
const NUMBER = /0[xob][\da-f_]+n?|0[0-7]+(?!\d)|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:e[+-]?\d[\d_]*)?n?/iy;
// The first line end of `src` from `from` up to `to`, or `to`.
function lineEndAt(src, from, to = src.length) {
  let at = from;
  while (at < to && !isLineEnd(src.charCodeAt(at))) at += 1;
  return at;
}
// Whether token `at` is one of up to three punctuators: a text that spells the same is none.
const isMark = (tokens, at, first, second, third) => {
  const token = tokens[at];
  return token !== undefined && token.type === 'punct' && (token.value === first || token.value === second || token.value === third);
};
// Whether token `at` is this word of the language, and neither a text nor a name that spells the same.
const isWord = (tokens, at, word) => tokens[at]?.type === 'ident' && tokens[at].value === word && tokens[at].role !== 'name';

// Behind these words an expression goes on; behind `return` and `yield` only on the same line.
const BEFORE_OPERAND = new Set(['typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'default', 'await', 'extends', 'return', 'yield']);
const ENDS_AT_LINE_END = new Set(['return', 'yield']);
// Words that stand between two values: behind a value they are no member's name.
const INFIX_WORDS = new Set(['in', 'instanceof']);
// The punctuators behind which a statement or a member can start.
const BEFORE_START = new Set([';', '{', '}', ')', ']', '++', '--']);
// The punctuators that change what stands behind them (Places.mark).
const PLACE_MARKS = new Set(['(', ')', '[', ']', '{', '}', '?', ':', '=', '...', ',', ';']);
// Behind the brackets of these a statement starts.
const STATEMENT_HEADS = new Set(['if', 'while', 'for', 'with']);

// The brackets open where the reader is, innermost last, and with them what a word or a `{` is. Of each: `mark` and `at` (the
// bracket and its token), `kind` ('object', 'class' or 'block'; 'group' for `(`, `[` and the `${` of a template), `asks` (each
// `?` still without its `:`), `inValue` (behind the `:` or `=` of a member, or a `:` that ends no label), `header` (a
// `class` whose body has not opened yet) and `value` (whether a value ends where it closes).
class Places {
  #tokens;
  #source;
  #open = [];
  // The bracket closed last: the token that closed it and the one that opened it.
  #closed = { by: -1, at: -1 };
  constructor(tokens, source) {
    this.#tokens = tokens;
    this.#source = source;
    this.#enter('', -1, 'block', false);
  }
  get #inner() { return this.#open[this.#open.length - 1]; }
  #enter(mark, at, kind, value) { this.#open.push({ mark, at, kind, value, asks: 0, inValue: false, header: null }); }
  // Opens a template's `${`, whose first token comes next, and returns what `leave` takes to close it.
  enterHole() { this.#enter('${', this.#tokens.length, 'group', true); return this.#open.length - 1; }
  leave(depth) { this.#open.length = depth; }
  // Whether token `k` goes on with an expression, rather than starting a statement or a member.
  #operand(k) {
    const inner = this.#inner;
    if (inner.mark === '${' && k === inner.at) return true;
    const prev = this.#tokens[k - 1];
    if (prev?.type === 'punct') return prev.value === ':' ? inner.inValue : !BEFORE_START.has(prev.value);
    if (prev?.type !== 'ident' || prev.role === 'name' || !BEFORE_OPERAND.has(prev.value)) return false;
    const { at } = this.#tokens[k];
    return !ENDS_AT_LINE_END.has(prev.value) || lineEndAt(this.#source, prev.at, at) === at;
  }
  // Whether the `function` or the `class` at token `k` is a value, and not a declaration.
  #valueAt(k) { return this.#operand(k) && !isWord(this.#tokens, k - 1, 'default'); }
  // Whether the `of` at token `k` is the word between a loop's name and its list, and not a variable: in the brackets of a
  // `for`, behind what the loop gives a value to.
  #joinsLoop(k) {
    const { mark, at } = this.#inner;
    if (mark !== '(' || !(isWord(this.#tokens, at - 1, 'for') || (isWord(this.#tokens, at - 1, 'await') && isWord(this.#tokens, at - 2, 'for')))) return false;
    const prev = this.#tokens[k - 1];
    if (prev.type === 'ident') return prev.role === 'name' || !(BEFORE_OPERAND.has(prev.value) || ['const', 'let', 'var'].includes(prev.value));
    return isMark(this.#tokens, k - 1, ')', ']', '}');
  }
  // Whether the word at token `k` stands where a member of the class or the object around it has its name.
  #namesMember(k) {
    const { kind, inValue } = this.#open[this.#open.length - 1];
    if (kind === 'block' || kind === 'group') return false;
    if (!inValue) return true;
    // A field's value ends at a line end too, where a name follows a value.
    return kind === 'class' && !INFIX_WORDS.has(this.#tokens[k].value) && !this.#operand(k);
  }
  // Reads the word at token `k`; one written with an escape is never a word of the language.
  word(k, escaped) {
    const token = this.#tokens[k];
    if (escaped || isMark(this.#tokens, k - 1, '.', '?.', '#') || this.#namesMember(k) || (token.value === 'of' && !this.#joinsLoop(k))) token.role = 'name';
    else if (token.value === 'class') this.#inner.header = { outer: this.#inner.header, value: this.#valueAt(k) };
  }
  // Whether the name at token `k` ends its statement when a slash follows it, as nothing can divide there: `let a, z` with no
  // value for either, and the label of a `break` or a `continue` on its line.
  endsStatement(k) {
    let at = k;
    while (isMark(this.#tokens, at - 1, ',') && this.#tokens[at - 2]?.type === 'ident') at -= 2;
    if (isWord(this.#tokens, at - 1, 'let') || isWord(this.#tokens, at - 1, 'var')) return true;
    if (!isWord(this.#tokens, k - 1, 'break') && !isWord(this.#tokens, k - 1, 'continue')) return false;
    return lineEndAt(this.#source, this.#tokens[k - 1].at, this.#tokens[k].at) === this.#tokens[k].at;
  }
  // Reads the punctuator at token `k`.
  mark(k) {
    const inner = this.#open[this.#open.length - 1];
    switch (this.#tokens[k].value) {
      case '(': this.#enter('(', k, 'group', !this.#headBefore(k)); break;
      case '[': this.#enter('[', k, 'group', true); break;
      case '{': this.#brace(k); break;
      case ')': this.#close('(', k); break;
      case ']': this.#close('[', k); break;
      case '}': this.#close('{', k); break;
      case '?': inner.asks += 1; break;
      case ':':
        inner.inValue = inner.asks > 0 || inner.kind !== 'block';
        if (inner.asks > 0) inner.asks -= 1;
        break;
      case '=': case '...': inner.inValue = true; break;
      case ',': inner.inValue = false; break;
      case ';': inner.inValue = false; inner.asks = 0; break;
      default:
    }
  }
  // As matchedBrackets pairs them: a bracket that closes none ends all that are open, but never the `${` around it.
  #close(mark, k) {
    while (this.#open.length > 1 && this.#inner.mark !== '${') {
      const closed = this.#open.pop();
      if (closed.mark !== mark) continue;
      this.#closed = { by: k, at: closed.at };
      if (closed.value) return;
      this.#tokens[k].role = 'statement';
      // Behind the body of a method the next member has its name.
      if (this.#inner.kind === 'class') this.#inner.inValue = false;
      return;
    }
  }
  // Whether the `(` at token `k` holds the condition of a statement.
  #headBefore(k) {
    const prev = this.#tokens[k - 1];
    if (prev === undefined || prev.type !== 'ident' || prev.role === 'name') return false;
    return STATEMENT_HEADS.has(prev.value) || (prev.value === 'await' && isWord(this.#tokens, k - 2, 'for'));
  }
  // What the `{` at token `k` opens: the body of an arrow or a function; an object, where an expression goes on; the body of
  // the class whose header stands before it; or a block.
  #brace(k) {
    const inner = this.#inner;
    let [kind, value] = ['block', false];
    const start = this.#functionBefore(k);
    if (start >= 0) value = this.#valueAt(start);
    else if (!isMark(this.#tokens, k - 1, '=>')) {
      if (this.#operand(k)) [kind, value] = ['object', true];
      else if (inner.header) { [kind, value] = ['class', inner.header.value]; inner.header = inner.header.outer; }
    }
    this.#tokens[k].role = kind;
    this.#enter('{', k, kind, value);
  }
  // Where the function starts whose body the `{` at token `k` opens (`function (...) {`, `async function * name(...) {`), or -1.
  #functionBefore(k) {
    if (this.#closed.by !== k - 1 || !isMark(this.#tokens, k - 1, ')')) return -1;
    let at = this.#closed.at - 1;
    if (this.#tokens[at]?.type === 'ident' && !isWord(this.#tokens, at, 'function')) at -= 1;
    if (isMark(this.#tokens, at, '*')) at -= 1;
    if (!isWord(this.#tokens, at, 'function')) return -1;
    return isWord(this.#tokens, at - 1, 'async') ? at - 1 : at;
  }
}

function tokenize(src) {
  const tokens = [];
  const places = new Places(tokens, src);
  let i = 0;
  // The states (place, and whether in a `[...]`) from which no pattern closes on its line, so each is tried once.
  const unclosed = new Set();
  // The first token of the innermost `${...}`: what stands before it says nothing of a slash in it. Behind the
  // closed template its own token follows, so nobody sets it back.
  let first = 0;
  // Whether a slash here opens a pattern: not behind a value. `n++` is one when `n` is, and so is `(n)++`. Behind a line end, a
  // `}` or a template, the last `++` belongs to what follows it, and then a pattern can stand here.
  const regexAllowed = () => {
    const last = tokens.length - 1;
    let at = last;
    while (at >= first && tokens[at].type === 'punct' && ['++', '--'].includes(tokens[at].value)) at -= 1;
    if (at < first) return true;
    const prev = tokens[at];
    if (at < last && (prev.type === 'template' || isMark(tokens, at, '}') || lineEndAt(src, prev.at, tokens[last].at) < tokens[last].at)) return true;
    if (prev.type === 'punct') return prev.role === 'statement' || ![')', ']', '}'].includes(prev.value);
    return prev.type === 'ident' && ((KEYWORDS_BEFORE_REGEX.has(prev.value) && prev.role !== 'name') || places.endsStatement(at));
  };
  // Reads a template literal from the opening backtick; `${...}` parts are tokenized in place, and `holes`
  // says where each stood: its place in the text and its tokens, from the first up to the one after the last.
  const template = () => {
    const start = i;
    let value = '';
    let expressions = false;
    const holes = [];
    i += 1;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { value += src.slice(i, i + 2); i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        expressions = true;
        i += 2;
        const from = tokens.length;
        first = from;
        const outside = places.enterHole();
        let depth = 0;
        while (i < src.length) {
          const before = tokens.length;
          if (step(true)) {
            const last = tokens[tokens.length - 1];
            if (tokens.length > before && last.type === 'punct' && last.value === '{') depth += 1;
            if (tokens.length > before && last.type === 'punct' && last.value === '}') {
              if (depth === 0) { tokens.pop(); break; }
              depth -= 1;
            }
          }
        }
        places.leave(outside);
        holes.push({ place: value.length, from, to: tokens.length });
        continue;
      }
      value += src[i];
      i += 1;
    }
    i += 1;
    tokens.push({ type: 'template', value, expressions, holes, at: start });
  };
  const quoted = quote => {
    const start = i;
    let value = '';
    i += 1;
    // A Unicode line end may stand in a quoted text; the other two end the line there.
    while (i < src.length && src[i] !== quote && src[i] !== '\n' && src[i] !== '\r') {
      if (src[i] === '\\') {
        const next = src[i + 1];
        // A line end behind a backslash is no part of the value, and CR LF is one line end.
        if (isLineEnd(src.charCodeAt(i + 1))) { i += next === '\r' && src[i + 2] === '\n' ? 3 : 2; continue; }
        value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
        i += 2;
        continue;
      }
      value += src[i];
      i += 1;
    }
    i += 1;
    tokens.push({ type: 'string', value, at: start, role: null });
  };
  // Where the pattern opened at `start` closes, or -1 when its line ends first: then the slash divides.
  const patternEnd = start => {
    const passed = [];
    let inClass = false;
    for (let at = start + 1; at < src.length && !isLineEnd(src.charCodeAt(at)); at += 1) {
      const state = at * 2 + (inClass ? 1 : 0);
      if (unclosed.has(state)) break;
      passed.push(state);
      const c = src[at];
      if (c === '\\') { if (isLineEnd(src.charCodeAt(at + 1))) break; at += 1; }
      else if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) return at;
    }
    for (const state of passed) unclosed.add(state);
    return -1;
  };
  // Reads a pattern between slashes and its flags; false when it is none.
  const regex = () => {
    const start = i;
    const end = patternEnd(start);
    if (end < 0) return false;
    i = end + 1;
    while (i < src.length && /[a-z]/i.test(src[i])) i += 1;
    tokens.push({ type: 'regex', value: src.slice(start + 1, end), at: start, role: null });
    return true;
  };
  const word = (value, end, escaped) => {
    tokens.push({ type: 'ident', value, at: i, role: null });
    places.word(tokens.length - 1, escaped);
    i = end;
    return true;
  };
  // Reads a name with an escape in it, each as the letter it stands for; false when none starts here.
  const escapedName = () => {
    let value = '';
    let at = i;
    for (;;) {
      const from = at;
      at = nameEnd(src, from);
      value += src.slice(from, at);
      NAME_ESCAPE.lastIndex = at;
      const escape = src.match(NAME_ESCAPE);
      const code = escape ? parseInt(escape[1] ?? escape[2], 16) : Infinity;
      if (code > 0x10ffff) break;
      value += String.fromCodePoint(code);
      at += escape[0].length;
    }
    return at > i && word(value, at, true);
  };
  // The place of the first HTML-like comment (`<!--` anywhere, `-->` first on its line), or -1.
  let htmlAt = -1;
  const htmlComment = () => {
    const last = tokens[tokens.length - 1];
    if (!src.startsWith('<!--', i) && !(src.startsWith('-->', i) && (!last || lineEndAt(src, last.at, i) < i))) return false;
    if (htmlAt < 0) htmlAt = i;
    i = lineEndAt(src, i);
    return true;
  };
  // One step: skip space or a comment, or read one token. Returns true when a token was read.
  function step() {
    const c = src[i];
    const code = src.charCodeAt(i);
    if (isSpace(code, c)) { i += 1; return false; }
    if (c === '/' && src[i + 1] === '/') { i = lineEndAt(src, i); return false; }
    if (c === '/' && src[i + 1] === '*') { const end = src.indexOf('*/', i + 2); i = end < 0 ? src.length : end + 2; return false; }
    if (c === '#' && src[i + 1] === '!' && i === 0) { i = lineEndAt(src, i); return false; }
    if (c === '"' || c === "'") { quoted(c); return true; }
    if (c === '`') { template(); return true; }
    if (c === '/' && regexAllowed() && regex()) return true;
    if (((c === '<' && src[i + 1] === '!') || (c === '-' && src[i + 1] === '-')) && htmlComment()) return false;
    if (code < 128 ? IDENT_START[code] === 1 : letterAt(src, i, LETTER_START) > 0) {
      const j = nameEnd(src, i);
      return src[j] === '\\' ? escapedName() : word(src.slice(i, j), j, false);
    }
    if (c === '\\' && escapedName()) return true;
    if (isDigit(code) || (c === '.' && isDigit(src.charCodeAt(i + 1)))) {
      NUMBER.lastIndex = i;
      const [value] = src.match(NUMBER);
      tokens.push({ type: 'number', value, at: i, role: null });
      i += value.length;
      return true;
    }
    // Most punctuators are brackets, commas and the like, which start no longer one.
    const longer = PUNCTUATORS_BY_FIRST.get(c);
    const found = (longer && longer.find(p => src.startsWith(p, i))) || c;
    // `a?.5:b` asks, and `.5` is a number.
    const punct = found === '?.' && isDigit(src.charCodeAt(i + 2)) ? '?' : found;
    tokens.push({ type: 'punct', value: punct, at: i, role: null });
    if (PLACE_MARKS.has(punct)) places.mark(tokens.length - 1);
    i += punct.length;
    return true;
  }
  while (i < src.length) step();
  if (htmlAt >= 0) tokens.push({ type: 'comment', value: src.startsWith('<', htmlAt) ? '<!--' : '-->', at: htmlAt, role: null });
  return tokens;
}

// Map of each opening bracket's token index to its closing one.
function matchedBrackets(tokens) {
  const pairs = new Map();
  const open = [];
  const closes = { ')': '(', ']': '[', '}': '{' };
  for (let k = 0; k < tokens.length; k += 1) {
    if (tokens[k].type !== 'punct') continue;
    const value = tokens[k].value;
    if (value === '(' || value === '[' || value === '{') open.push(k);
    else if (closes[value]) {
      while (open.length && tokens[open[open.length - 1]].value !== closes[value]) open.pop();
      if (open.length) pairs.set(open.pop(), k);
    }
  }
  return pairs;
}

// Where a class or object member can stand, so `name(x) { ... }` there defines a method instead of
// calling `name` (a load call before a block, a load call after `extends` and a call after `if (...)`
// stay calls): directly inside a class body or an object literal (Places says which braces open one),
// after `{`, `}`, `,` or `;` and any of static, async, get, set or `*`.
const MEMBER_MODIFIERS = new Set(['static', 'async', 'get', 'set', '*']);
class MemberSlots {
  #tokens;
  #pairsOf;
  #pairs = null;
  #opens = null;
  #inside = null;
  // `pairsOf()` gives the file's bracket pairs (built on first use by the caller).
  constructor(tokens, pairsOf) {
    this.#tokens = tokens;
    this.#pairsOf = pairsOf;
  }
  // Built on first use (few files have a `name(...) {` load or launch): each closing bracket's
  // opening one, and the innermost open bracket each token sits in (-1 at the top of the file).
  #index() {
    if (this.#inside) return;
    const tokens = this.#tokens;
    const pairs = this.#pairsOf();
    this.#opens = new Map([...pairs].map(([open, close]) => [close, open]));
    this.#inside = new Array(tokens.length);
    const open = [];
    for (let k = 0; k < tokens.length; k += 1) {
      this.#inside[k] = open.length ? open[open.length - 1] : -1;
      if (tokens[k].type !== 'punct') continue;
      if (pairs.has(k)) open.push(k);
      else if (this.#opens.has(k)) { while (open.length && open[open.length - 1] !== this.#opens.get(k)) open.pop(); open.pop(); }
    }
  }
  // Whether `name(...) {` at token k (the name) is a method definition.
  definitionAt(k) {
    const tokens = this.#tokens;
    let at = k - 1;
    while (at >= 0 && ['ident', 'punct'].includes(tokens[at].type) && MEMBER_MODIFIERS.has(tokens[at].value)) at -= 1;
    if (at < 0 || tokens[at].type !== 'punct' || !['{', '}', ',', ';'].includes(tokens[at].value)) return false;
    this.#pairs ??= this.#pairsOf();
    const close = this.#pairs.get(k + 1);
    if (close === undefined || tokens[close + 1]?.value !== '{') return false;
    this.#index();
    const open = this.#inside[k];
    return open >= 0 && ['class', 'object'].includes(tokens[open].role);
  }
  // Whether token k is part of a class field (`class A { static cp = ... }`), directly in a class body.
  classField(k) {
    this.#index();
    const open = this.#inside[k];
    return open >= 0 && this.#tokens[open].role === 'class';
  }
  // The innermost open bracket token k sits in, or -1.
  enclosing(k) {
    this.#index();
    return this.#inside[k];
  }
  // Whether the `{` at token `open` opens an object, or a pattern in its place.
  objectLiteral(open) {
    return this.#tokens[open].role === 'object';
  }
}

module.exports = Object.freeze({ MemberSlots, isMark, isWord, matchedBrackets, tokenize });
