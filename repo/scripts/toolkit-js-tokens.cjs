'use strict';

// A small JavaScript tokenizer for the hook load graph (toolkit-hook-graph.cjs) and the checks that
// read source without running it: identifiers, punctuators, numbers, strings, template literals and
// regular expressions, with comments and white space dropped, plus bracket pairs and where a class or
// object member can stand (MemberSlots, so `name(x) { ... }` there reads as a method). Enough to find
// requires and literals without running the code. It loads nothing and reads no files.

const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'default', 'do', 'else', 'yield', 'await']);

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
// White space as /\s/ reads it: the ASCII ones by code, the rest through the expression.
const isSpace = (code, c) => (code < 128 ? code === 32 || (code >= 9 && code <= 13) : /\s/.test(c));
// Where a line ends for Node: a line feed, a carriage return (alone too) and the two Unicode line ends.
const isLineEnd = code => code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
// The first line end of `src` from `from` up to `to`, or `to`.
function lineEndAt(src, from, to = src.length) {
  let at = from;
  while (at < to && !isLineEnd(src.charCodeAt(at))) at += 1;
  return at;
}
// Whether the word at token `at` is the name of a member, whatever it spells: `o.in`, `o?.in`, `this.#in`.
const MEMBER_MARKS = new Set(['.', '?.', '#']);
const isMemberName = (tokens, at) => tokens[at - 1]?.type === 'punct' && MEMBER_MARKS.has(tokens[at - 1].value);

function tokenize(src) {
  const tokens = [];
  let i = 0;
  // The states (place, and whether in a `[...]`) from which no pattern closes on its line, so each is tried once.
  const unclosed = new Set();
  // The first token of the innermost `${...}`: what stands before it says nothing of a slash in it. Behind the
  // closed template its own token follows, so nobody sets it back.
  let first = 0;
  // Whether a slash here opens a pattern: not behind a value. `n++` is one when `n` is, and so is `o.in`. Behind a line end, a
  // `)`, a `}` or a template, the last `++` can belong to what follows it, and then a pattern can stand here.
  const regexAllowed = () => {
    const last = tokens.length - 1;
    let at = last;
    while (at >= first && tokens[at].type === 'punct' && ['++', '--'].includes(tokens[at].value)) at -= 1;
    if (at < first) return true;
    const prev = tokens[at];
    if (at < last && (prev.type === 'template' || (prev.type === 'punct' && [')', '}'].includes(prev.value)) || lineEndAt(src, prev.at, tokens[last].at) < tokens[last].at)) return true;
    if (prev.type === 'punct') return ![')', ']', '}'].includes(prev.value);
    if (prev.type === 'ident') return KEYWORDS_BEFORE_REGEX.has(prev.value) && !isMemberName(tokens, at);
    return false;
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
    tokens.push({ type: 'string', value, at: start });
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
    tokens.push({ type: 'regex', value: src.slice(start + 1, end), at: start });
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
    if (code < 128 && IDENT_START[code] === 1) {
      let j = i + 1;
      while (j < src.length && isIdentPart(src.charCodeAt(j))) j += 1;
      tokens.push({ type: 'ident', value: src.slice(i, j), at: i });
      i = j;
      return true;
    }
    if (code >= 48 && code <= 57) {
      let j = i + 1;
      // [\w.]: an identifier character or a dot.
      while (j < src.length && (isIdentPart(src.charCodeAt(j)) ? src[j] !== '$' : src[j] === '.')) j += 1;
      tokens.push({ type: 'number', value: src.slice(i, j), at: i });
      i = j;
      return true;
    }
    // Most punctuators are brackets, commas and the like, which start no longer one.
    const longer = PUNCTUATORS_BY_FIRST.get(c);
    const punct = (longer && longer.find(p => src.startsWith(p, i))) || c;
    tokens.push({ type: 'punct', value: punct, at: i });
    i += punct.length;
    return true;
  }
  while (i < src.length) step();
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
// stay calls): directly inside a class body or an object literal, after `{`, `}`, `,` or `;` and any
// of static, async, get, set or `*`. Only the class keyword opens a class body (a property named
// class does not), and a brace after a bare `return` or `yield` that ends its line opens a block (the
// line end ends the statement there).
const MEMBER_MODIFIERS = new Set(['static', 'async', 'get', 'set', '*']);
const BEFORE_OBJECT = new Set(['=', '(', ',', '[', '?', '||', '&&', '??', '...', '!', '+=', '-=', '||=', '&&=', '??=']);
const BEFORE_OBJECT_WORDS = new Set(['return', 'yield', 'await', 'typeof', 'void', 'in', 'of']);
const ENDS_AT_LINE_END = new Set(['return', 'yield']);
class MemberSlots {
  #tokens;
  #source;
  #pairsOf;
  #pairs = null;
  #opens = null;
  #inside = null;
  // Whether each brace asked about opens a class body: every member asks, and the header can be as long as the file.
  #classBodies = new Map();
  // `pairsOf()` gives the file's bracket pairs (built on first use by the caller).
  constructor(tokens, source, pairsOf) {
    this.#tokens = tokens;
    this.#source = source;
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
    return open >= 0 && tokens[open].value === '{' && (this.#classBody(open) || this.objectLiteral(open));
  }
  // Whether token k is part of a class field (`class A { static cp = ... }`), directly in a class body.
  classField(k) {
    this.#index();
    const open = this.#inside[k];
    return open >= 0 && this.#tokens[open].value === '{' && this.#classBody(open);
  }
  // The innermost open bracket token k sits in, or -1.
  enclosing(k) {
    this.#index();
    return this.#inside[k];
  }
  // `class [Name] [extends ...] {`: back from the brace over names, dots and bracketed groups.
  #classBody(open) {
    if (!this.#classBodies.has(open)) this.#classBodies.set(open, this.#headedByClass(open));
    return this.#classBodies.get(open);
  }
  #headedByClass(open) {
    const tokens = this.#tokens;
    for (let at = open - 1; at >= 0; at -= 1) {
      const token = tokens[at];
      if (token.type === 'ident' && token.value === 'class' && !isMemberName(tokens, at)) return true;
      if (token.type !== 'punct') continue;
      if (token.value === ')' || token.value === ']') {
        if (!this.#opens.has(at)) return false;
        at = this.#opens.get(at);
      } else if (!MEMBER_MARKS.has(token.value)) return false;
    }
    return false;
  }
  // A brace in expression position; after `:` only inside a group or another object (a ternary or a
  // key's value), never a `case` or label block.
  objectLiteral(open) {
    this.#index();
    const tokens = this.#tokens;
    const before = tokens[open - 1];
    if (!before) return false;
    if (before.type === 'ident') {
      if (isMemberName(tokens, open - 1)) return false;
      if (ENDS_AT_LINE_END.has(before.value) && lineEndAt(this.#source, before.at, tokens[open].at) < tokens[open].at) return false;
      return BEFORE_OBJECT_WORDS.has(before.value);
    }
    if (before.type !== 'punct') return false;
    if (before.value === ':') {
      const outer = this.#inside[open];
      return outer >= 0 && (tokens[outer].value !== '{' || this.objectLiteral(outer));
    }
    return BEFORE_OBJECT.has(before.value);
  }
}

module.exports = Object.freeze({ MemberSlots, matchedBrackets, tokenize });
