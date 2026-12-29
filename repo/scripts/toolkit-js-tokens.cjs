'use strict';

// A small JavaScript tokenizer for the hook load graph (toolkit-hook-graph.cjs) and the checks that
// read source without running it: identifiers, punctuators, numbers, strings, template literals and
// regular expressions, with comments and white space dropped, plus bracket pairs and where a class or
// object member can stand (MemberSlots, so `name(x) { ... }` there reads as a method). Enough to find
// requires and literals without running the code. It loads nothing and reads no files.
//
// What a word or a bracket is, and not only how it is spelled, is settled once, as it is read (Places), and stands in the
// token's `role`: 'name' for a word that is only a name there, whatever it spells; 'object', 'pattern' (what a declaration
// takes apart), 'class' or 'block' for what a `{` opens; 'statement' for a `)` or a `}` that ends no value; else null. Its
// `line` says whether a line ends before it.
//
// Where nobody can say how Node reads a place, the last token is of the type 'unsure' and names the first such place: a line
// with an HTML-like comment, which a script skips and a module runs, or a slash or a brace that can be read both ways.
// Whatever else misleads the reader about a slash, the list's `shadowed` holds each stretch that such a slash could hide (Shadow).

const PUNCTUATORS = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>'];
// The punctuators by the code of their first character, longest first as in the list, so a lookup tries only a few.
const PUNCTUATORS_BY_FIRST = Array.from({ length: 128 }, (_, code) => PUNCTUATORS.filter(p => p.charCodeAt(0) === code));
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
// The first line end of `src` from `from` on, or its end.
const LINE_END = /[\n\r\u2028\u2029]/g;
function lineEndAt(src, from) {
  LINE_END.lastIndex = from;
  return LINE_END.test(src) ? LINE_END.lastIndex - 1 : src.length;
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
// Behind these no value has ended and no expression goes on. Any other word is a value, or stands where no slash can.
const BEFORE_START = new Set(['do', 'else', 'break', 'continue', 'debugger', 'function']);
// Behind the brackets of these a statement starts.
const STATEMENT_HEADS = new Set(['if', 'while', 'for', 'with']);

// The brackets open where the reader is, innermost last, and with them what a word or a `{` is. Of each: `mark` and `at` (the
// bracket and its token), `kind` ('object', 'class' or 'block'; 'group' for `(`, `[` and the `${` of a template),
// `asks` (each `?` still without its `:`), `inValue` (behind the `:` or `=` of a member, or a `:` that ends no label),
// `header` (a `class` whose body has not opened yet), `declares` (a `let` or a `var` stands before it, with no `;` since) and
// `value` (whether a value ends where it closes).
//
// All that a slash, a brace, a `class`, a `function`, an `of` or a field's name can be rests on one question: `before`.
class Places {
  #tokens;
  #open = [];
  // The first token that can be looked back at: what stands before a template is nothing to the tokens in its `${`.
  #first = 0;
  // The bracket closed last: the token that closed it and the one that opened it.
  #closed = { by: -1, at: -1 };
  // The token that names the first place nobody can be sure of, or null.
  unsure = null;
  constructor(tokens) {
    this.#tokens = tokens;
    this.#enter('', -1, 'block', false);
  }
  get #inner() { return this.#open[this.#open.length - 1]; }
  #enter(mark, at, kind, value) { this.#open.push({ mark, at, kind, value, asks: 0, inValue: false, header: null, declares: false }); }
  // Opens a template's `${`, whose first token comes next, and returns what `leave` takes to close it.
  enterHole() {
    const outside = { depth: this.#open.length, first: this.#first };
    this.#first = this.#tokens.length;
    this.#enter('${', this.#first, 'group', true);
    return outside;
  }
  leave({ depth, first }) { this.#open.length = depth; this.#first = first; }
  #isMark(at, first, second, third) { return at >= this.#first && isMark(this.#tokens, at, first, second, third); }
  #isWord(at, word) { return at >= this.#first && isWord(this.#tokens, at, word); }
  doubt(value, at) { this.unsure ??= { type: 'unsure', value, at, role: null, line: false }; }
  // What stands before token `k`, with a line end between or not: 'value' where a value has ended, so that a slash divides;
  // 'operand' where an expression goes on, so that a slash opens a pattern and a brace an object; 'start' where a statement or
  // a member can start.
  #before(k, line = this.#tokens[k].line) {
    if (k === this.#first) return this.#inner.mark === '${' ? 'operand' : 'start';
    if (!this.#isMark(k - 1, '++', '--')) return this.#behind(k - 1, line);
    // A `++` belongs to the value right before it, on the same line, or to what follows it.
    if (k - 2 < this.#first || this.#tokens[k - 1].line) return 'operand';
    if (line && (this.#isWord(k - 2, 'yield') || this.#isWord(k - 2, 'await'))) this.doubt('what follows a raised yield or await on the next line', this.#tokens[k - 1].at);
    return this.#behind(k - 2, false) === 'value' ? 'value' : 'operand';
  }
  #behind(at, line) {
    const prev = this.#tokens[at];
    if (prev.type === 'punct') {
      const { kind, inValue } = this.#inner;
      switch (prev.value) {
        case ')': case ']': case '}': return prev.role === 'statement' ? 'start' : 'value';
        case '{': return 'start';
        // In brackets a `;` parts the head of a `for`, where no statement starts.
        case ';': return kind === 'group' ? 'operand' : 'start';
        case ':': return inValue ? 'operand' : 'start';
        default: return 'operand';
      }
    }
    if (prev.type !== 'ident' || prev.role === 'name') return 'value';
    if (BEFORE_START.has(prev.value)) return 'start';
    if (!BEFORE_OPERAND.has(prev.value)) return 'value';
    // A variable named await can end its statement there.
    if (line && prev.value === 'await') this.doubt('what follows await on the next line', prev.at);
    return line && ENDS_AT_LINE_END.has(prev.value) ? 'start' : 'operand';
  }
  // Whether a slash behind the last token divides, opens a pattern, or can do both ('unsure').
  slash(line) {
    const last = this.#tokens.length - 1;
    const at = this.#isMark(last, '++', '--') ? last - 1 : last;
    if (this.#isWord(at, 'yield') || this.#isWord(at, 'await')) return 'unsure';
    return this.#before(last + 1, line) === 'value' ? this.#behindValue(last, line) : 'opens';
  }
  // Whether the slash behind the last token had to be judged: behind a word, a text, a `)`, a `}` or a `++`. Behind anything else
  // there is one way to read it.
  judges() {
    const last = this.#tokens[this.#tokens.length - 1];
    return last !== undefined && (last.type === 'ident' || last.type === 'string' || (last.type === 'punct' && [')', '}', '++', '--'].includes(last.value)));
  }
  // The same behind a value, which can end its statement with no `;`.
  #behindValue(k, line) {
    const tokens = this.#tokens;
    // A text right behind a word that takes no value is where a module is loaded from (`... from 'x'`): only behind a variable
    // of that name can a slash divide.
    if (tokens[k].type === 'string') return tokens[k - 1]?.type === 'ident' && this.#before(k) === 'value' ? 'unsure' : 'divides';
    if (tokens[k].type !== 'ident') return 'divides';
    // `let z` with no value; with a line end between, `let` can be a variable.
    if (this.#isWord(k - 1, 'let')) return tokens[k].line ? 'unsure' : 'opens';
    if (this.#isWord(k - 1, 'var')) return 'opens';
    // The label of a `break` or a `continue` on its line.
    if (!tokens[k].line && (this.#isWord(k - 1, 'break') || this.#isWord(k - 1, 'continue'))) return 'opens';
    // The last name of `let a = 1, z`, or of a list of values behind such a line.
    return line && this.#inner.declares && this.#isMark(k - 1, ',') ? 'unsure' : 'divides';
  }
  // Whether the `function` or the `class` at token `k` is a value, and not a declaration.
  #valueAt(k) { return this.#before(k) === 'operand' && !this.#isWord(k - 1, 'default'); }
  // Whether token `k` is the word that declares what follows it.
  #declares(k) { return this.#isWord(k, 'const') || this.#isWord(k, 'let') || this.#isWord(k, 'var'); }
  // Whether token `k` is a word that stands between two values.
  #joinsValues(k) { return this.#isWord(k, 'in') || this.#isWord(k, 'instanceof'); }
  // Whether the `of` at token `k` is the word between a loop's name and its list, and not a variable: in brackets, behind a value.
  #joinsLoop(k) {
    if (this.#isWord(k - 1, 'await') || this.#isWord(k - 1, 'yield')) this.doubt('of behind await or yield', this.#tokens[k].at);
    return this.#inner.mark === '(' && this.#before(k) === 'value';
  }
  // Whether token `k` (a word, a text, a number or the `#` of a private name) stands where a member of the class or the object
  // around it has its name.
  namesMember(k) {
    const inner = this.#inner;
    if (inner.kind === 'block' || inner.kind === 'group') return false;
    if (!inner.inValue) return true;
    // The value of a class field ends at a line end too, where a name that joins nothing follows a value, or any name the body of
    // an arrow, which no word can join to the next value.
    if (inner.header || !this.#tokens[k].line) return false;
    if (this.#before(k) === 'value' ? this.#joinsValues(k) : !this.#isMark(k - 1, '}')) return false;
    inner.inValue = false;
    return true;
  }
  // Whether the word at token `k` stands where a class or a variable has its name. Behind `let` only `of` surely does, as `let` can be
  // a variable.
  #isNamed(k) {
    const prev = this.#tokens[k - 1];
    if (k === this.#first || prev.type !== 'ident' || prev.role === 'name') return false;
    switch (prev.value) {
      case 'class': return this.#tokens[k].value !== 'extends';
      case 'let': return this.#tokens[k].value === 'of';
      case 'const': case 'var': return true;
      // Behind a variable named using a line can end, or `in` or `instanceof` follow.
      case 'using': return this.#isWord(k - 2, 'await') && !this.#tokens[k].line && !this.#joinsValues(k);
      default: return false;
    }
  }
  // Whether the word at token `k` is only a name, whatever it spells.
  #isName(k) {
    const tokens = this.#tokens;
    if (this.#isMark(k - 1, '.', '?.', '#') || this.namesMember(k) || this.#isNamed(k)) return true;
    switch (tokens[k].value) {
      case 'of': return !this.#joinsLoop(k);
      // A class can be named await, or extend what is.
      case 'await': return this.#inner.header !== null;
      // `export * as class from 'x'`.
      case 'class': return this.#isMark(k - 2, '*') && this.#isWord(k - 3, 'export');
      default: return false;
    }
  }
  // Reads the word at token `k`; one written with an escape is never a word of the language.
  word(k, escaped) {
    const token = this.#tokens[k];
    const inner = this.#inner;
    if (this.#isName(k) || escaped) token.role = 'name';
    else if (token.value === 'class') inner.header = { outer: inner.header, value: this.#valueAt(k) };
    else if (token.value === 'let' || token.value === 'var') inner.declares = true;
  }
  // Reads the punctuator at token `k`.
  mark(k) {
    const inner = this.#open[this.#open.length - 1];
    switch (this.#tokens[k].value) {
      case '#': this.namesMember(k); break;
      case '(': this.#enter('(', k, 'group', !this.#headBefore(k)); break;
      case '[': this.#enter('[', k, 'group', true); break;
      case '{': this.#brace(k); break;
      case ')': case ']': case '}': this.#close(k); break;
      case '?': inner.asks += 1; break;
      case ':':
        inner.inValue = inner.asks > 0 || inner.kind !== 'block';
        if (inner.asks > 0) inner.asks -= 1;
        break;
      case '=': case '...': inner.inValue = true; break;
      case ',': inner.inValue = false; break;
      case ';': inner.inValue = false; inner.declares = false; break;
      default:
    }
  }
  // Closes the bracket opened last, but never the `${` around it.
  #close(k) {
    if (this.#open.length === 1 || this.#inner.mark === '${') return;
    const closed = this.#open.pop();
    this.#closed = { by: k, at: closed.at };
    if (!closed.value) this.#tokens[k].role = 'statement';
  }
  // Whether the `(` at token `k` holds the condition of a statement (`if (`, `for await (`).
  #headBefore(k) {
    const prev = this.#tokens[k - 1];
    if (prev === undefined || prev.type !== 'ident' || prev.role === 'name') return false;
    return STATEMENT_HEADS.has(prev.value) || this.#isWord(k - 2, 'for');
  }
  // What the `{` at token `k` opens: the body of an arrow or a function; an object, where an expression goes on, or what a
  // declaration takes apart, whose parts have their names in the same places; the body of the class whose header stands before it; or a block.
  #brace(k) {
    const inner = this.#inner;
    let [kind, value] = ['block', false];
    const declared = this.#declares(k - 1);
    const start = this.#functionBefore(k);
    if (start >= 0) value = this.#valueAt(start);
    else if (!this.#isMark(k - 1, '=>')) {
      if (declared || this.#before(k) === 'operand') [kind, value] = ['object', true];
      else if (inner.header) { [kind, value] = ['class', inner.header.value]; inner.header = inner.header.outer; }
    }
    this.#tokens[k].role = declared ? 'pattern' : kind;
    if (this.#tokens[k].line && this.#isWord(k - 1, 'let')) this.doubt('a brace behind let on the next line', this.#tokens[k].at);
    this.#enter('{', k, kind, value);
  }
  // Where the function starts whose body the `{` at token `k` opens (`function (...) {`, `async function * name(...) {`), or -1.
  #functionBefore(k) {
    if (this.#closed.by !== k - 1) return -1;
    let at = this.#closed.at - 1;
    if (!this.#isWord(at, 'function')) at -= 1;
    if (this.#isMark(at, '*')) at -= 1;
    if (!this.#isWord(at, 'function')) return -1;
    return this.#isWord(at - 1, 'async') && !this.#tokens[at].line ? at - 1 : at;
  }
}

// What a slash can hide that was read the wrong way, whatever misled the reader. The quote, the backtick or the `/*` behind such a slash is
// then none, and a text, a pattern, a template or a comment swallows what Node runs. `spans` holds each stretch so taken within
// reach of a slash that had to be judged: up to the end of its line, or of the file where a template or a comment can go on past it.
class Shadow {
  #src;
  // Where the line of the last such slash ends, where its reach does, and the slash. A backslash at a line end takes a quoted text on, so
  // that line is still the same.
  #line = -1;
  #end = -1;
  #slash = -1;
  spans = [];
  constructor(src) { this.#src = src; }
  // Whether the slash at `at`, behind the token `last`, is another one to judge: `judged` by what that token is, or because that token
  // was read in the reach itself, or where a `*/` can end a comment. One is enough for its line.
  asks(at, last, judged) {
    if (at < this.#line || last === undefined) return false;
    return judged || last.at < this.#line || this.#src[at - 1] === '*';
  }
  // A slash at `at` was judged. However it is read, its line ends what stands on it, but for a template (one around it too) and a
  // comment.
  cast(at, inHole) {
    const rest = this.#src.slice(at);
    this.#slash = at;
    this.#line = at + rest.search(/(?<!\\\r?)[\r\n]|$/);
    const goesOn = inHole || /`|\/\*/.test(rest.slice(0, this.#line - at));
    this.#end = goesOn ? Infinity : Math.max(this.#line, this.#end);
  }
  // A pattern or a part of a template was read here.
  take(from, to) { if (from < this.#end) this.spans.push([from, Math.min(to, this.#end), this.#slash]); }
  // A text or a comment. On a later line than the slash, what Node runs stands in it only behind the end of a template or
  // a comment, or behind a `${`.
  takeProse(from, to) {
    if (from >= this.#end) return;
    const runs = from < this.#line || this.#src[from - 1] === '*' ? 0 : this.#src.slice(from, to).search(/`|\$\{|\*\//);
    if (runs >= 0) this.take(from + runs, to);
  }
}

function tokenize(src) {
  const tokens = [];
  const places = new Places(tokens);
  const shadow = new Shadow(src);
  // How many `${` of templates the reader is in.
  let inHoles = 0;
  let i = 0;
  // Whether a line has ended since the last token.
  let line = false;
  // Adds a token that goes on up to `end`.
  const add = (type, value, end) => { tokens.push({ type, value, at: i, role: null, line }); line = false; i = end; };
  // The states (place, and whether in a `[...]`) from which no pattern closes on its line, so each is tried once.
  const unclosed = new Set();
  // Reads a template literal from the opening backtick; `${...}` parts are tokenized in place, and `holes`
  // says where each stood: its place in the text and its tokens, from the first up to the one after the last.
  const template = () => {
    const start = i;
    let value = '';
    // Where the part of the template starts that is read now: at its backtick, or at the `}` of its last `${...}`.
    let part = i;
    let expressions = false;
    const holes = [];
    i += 1;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { value += src.slice(i, i + 2); i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        expressions = true;
        i += 2;
        shadow.take(part, i);
        const from = tokens.length;
        const outside = places.enterHole();
        let depth = 0;
        inHoles += 1;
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
        inHoles -= 1;
        part = i - 1;
        holes.push({ place: value.length, from, to: tokens.length });
        continue;
      }
      value += src[i];
      i += 1;
    }
    const end = i + 1;
    shadow.take(part, end);
    i = start;
    add('template', value, end);
    Object.assign(tokens[tokens.length - 1], { expressions, holes });
  };
  const quoted = quote => {
    let value = '';
    let at = i + 1;
    // Where the part of the text starts that is not in `value` yet.
    let from = at;
    // A Unicode line end may stand in a quoted text; the other two end the line there.
    while (at < src.length && src[at] !== quote && src[at] !== '\n' && src[at] !== '\r') {
      if (src[at] === '\\') {
        value += src.slice(from, at);
        const next = src[at + 1];
        // A line end behind a backslash is no part of the value, and CR LF is one line end.
        if (isLineEnd(src.charCodeAt(at + 1))) at += next === '\r' && src[at + 2] === '\n' ? 3 : 2;
        else {
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          at += 2;
        }
        from = at;
      } else at += 1;
    }
    shadow.takeProse(i, at + 1);
    add('string', value + src.slice(from, at), at + 1);
    places.namesMember(tokens.length - 1);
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
    const how = places.slash(line);
    const judged = shadow.asks(i, tokens[tokens.length - 1], places.judges());
    if (how === 'divides' && !judged) return false;
    const close = patternEnd(i);
    if (close < 0) return false;
    if (judged) shadow.cast(i, inHoles > 0);
    if (how === 'divides') return false;
    if (how === 'unsure') places.doubt('a slash that can divide or open a pattern', i);
    let end = close + 1;
    while (end < src.length && /[a-z]/i.test(src[end])) end += 1;
    shadow.take(i, end);
    add('regex', src.slice(i + 1, close), end);
    return true;
  };
  const word = (value, end, escaped) => {
    add('ident', value, end);
    places.word(tokens.length - 1, escaped);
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
  // Skips the rest of a line behind an HTML-like comment: `<!--` anywhere, `-->` first on its line.
  const htmlComment = () => {
    const opens = src.startsWith('<!--', i);
    if (!opens && !(src.startsWith('-->', i) && (line || tokens.length === 0))) return false;
    places.doubt(`an HTML-like comment (${opens ? '<!--' : '-->'})`, i);
    i = lineEndAt(src, i);
    return true;
  };
  // One step: skip space or a comment, or read one token. Returns true when a token was read.
  function step() {
    const code = src.charCodeAt(i);
    if (code < 128 ? IDENT_START[code] === 1 : letterAt(src, i, LETTER_START) > 0) {
      const j = nameEnd(src, i);
      return src[j] === '\\' ? escapedName() : word(src.slice(i, j), j, false);
    }
    const c = src[i];
    if (isSpace(code, c)) {
      line ||= isLineEnd(code);
      i += 1;
      while (src.charCodeAt(i) === 32) i += 1;
      return false;
    }
    if (c === '/' && src[i + 1] === '/') {
      const end = lineEndAt(src, i);
      shadow.takeProse(i, end);
      i = end;
      return false;
    }
    if (c === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2);
      const end = close < 0 ? src.length : close + 2;
      line ||= lineEndAt(src.slice(i, end), 0) < end - i;
      shadow.takeProse(i, end);
      i = end;
      return false;
    }
    if (c === '#' && src[i + 1] === '!' && i === 0) { i = lineEndAt(src, i); return false; }
    if (c === '"' || c === "'") { quoted(c); return true; }
    if (c === '`') { template(); return true; }
    if (c === '/' && regex()) return true;
    if (((c === '<' && src[i + 1] === '!') || (c === '-' && src[i + 1] === '-')) && htmlComment()) return false;
    if (c === '\\' && escapedName()) return true;
    if (isDigit(code) || (c === '.' && isDigit(src.charCodeAt(i + 1)))) {
      NUMBER.lastIndex = i;
      const [value] = src.match(NUMBER);
      add('number', value, i + value.length);
      places.namesMember(tokens.length - 1);
      return true;
    }
    // Most punctuators are brackets, commas and the like, which start no longer one.
    let found = c;
    if (code < 128) for (const longer of PUNCTUATORS_BY_FIRST[code]) if (src.startsWith(longer, i)) { found = longer; break; }
    // `a?.5:b` asks, and `.5` is a number.
    const punct = found === '?.' && isDigit(src.charCodeAt(i + 2)) ? '?' : found;
    add('punct', punct, i + punct.length);
    places.mark(tokens.length - 1);
    return true;
  }
  while (i < src.length) step();
  if (places.unsure) tokens.push(places.unsure);
  tokens.shadowed = shadow.spans;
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
// after `{`, `}`, `,` or `;` and any of static, async, get, set or `*`, with the `{` of its body on the line of its `)`.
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
    const body = close === undefined ? undefined : tokens[close + 1];
    // On the next line it can be a block behind a call, and an object can stand first in the next `${...}` of a template.
    if (body?.value !== '{' || body.line || body.role === 'object') return false;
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
