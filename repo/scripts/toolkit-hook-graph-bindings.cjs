'use strict';

// Names a file binds, each with the stretch of tokens it is seen in: `const`, `let` and `var`
// declarators (destructured names too), function and catch parameters, arrow parameters, method
// parameters, function and class names. A name resolves to a value only through the innermost `const`
// that holds it with an initializer, alone in its stretch; a parameter, a `let`, a destructured name,
// two bindings in one stretch, or any `var` of that name leaves it unresolved, so a launch or load
// through it is flagged rather than pointed at another binding's file.
// It takes the file's tokens and their matched brackets, loads nothing and reads no files.

const CONTROL_WORDS = new Set(['if', 'for', 'while', 'switch', 'with', 'return', 'typeof', 'await', 'function', 'new', 'delete', 'void', 'in', 'of', 'instanceof', 'yield', 'throw', 'case']);

class Bindings {
  #tokens;
  #pairs;
  #enclosing;
  #declared = new Map();
  #varNames = new Set();
  constructor(tokens, pairs) {
    this.#tokens = tokens;
    this.#pairs = pairs;
    // The `{` each token sits inside (-1 at the top of the file).
    this.#enclosing = new Array(tokens.length);
    const open = [];
    for (let k = 0; k < tokens.length; k += 1) {
      this.#enclosing[k] = open.length ? open[open.length - 1] : -1;
      if (tokens[k].type !== 'punct') continue;
      if (tokens[k].value === '{') open.push(k);
      else if (tokens[k].value === '}') open.pop();
    }
    for (let k = 0; k < tokens.length; k += 1) this.#read(k);
  }
  // The token index where the name's value starts at token `use`, or null.
  valueAt(name, use) {
    return this.#inner(name, use)?.value ?? null;
  }
  // The function a plain positional parameter of that name belongs to at token `use`, where the
  // innermost binding is one: { name, index } (the function's name, the parameter's place), or null.
  paramAt(name, use) {
    return this.#inner(name, use)?.param ?? null;
  }
  // Where the default value of the parameter that binds the name at token `use` starts
  // (`root = path.resolve(...)`, `{ root = x } = {}`), or null.
  defaultAt(name, use) {
    return this.#inner(name, use)?.fallback ?? null;
  }
  #inner(name, use) {
    if (this.#varNames.has(name)) return null;
    const seen = (this.#declared.get(name) || []).filter(item => item.from <= use && use <= item.to);
    if (!seen.length) return null;
    const width = Math.min(...seen.map(item => item.to - item.from));
    const inner = seen.filter(item => item.to - item.from === width);
    return inner.length === 1 ? inner[0] : null;
  }
  #add(name, [from, to], value = null, param = null, fallback = null) {
    if (!this.#declared.has(name)) this.#declared.set(name, []);
    this.#declared.get(name).push({ from, to, value, param, fallback });
  }
  // The name a function is called by, from its parameter list's first token `k` (an opening bracket,
  // or a single arrow parameter): `function name(`, `name = function (`, `name = (...) =>`,
  // `name = x =>`, or a method `name(...) {`; else null.
  #functionName(k, arrow) {
    const tokens = this.#tokens;
    const before = tokens[k - 1];
    if (before?.type === 'ident' && tokens[k - 2]?.value === 'function') return before.value;
    if (before?.value === 'function' && tokens[k - 2]?.value === '=' && tokens[k - 3]?.type === 'ident') return tokens[k - 3].value;
    if (arrow && before?.value === '=' && tokens[k - 2]?.type === 'ident') return tokens[k - 2].value;
    if (!arrow && before?.type === 'ident' && !CONTROL_WORDS.has(before.value) && !['function', 'catch'].includes(before.value)) return before.value;
    return null;
  }
  // The plain positional parameters of the list from `open` to `close`: name -> place.
  #positions(open, close) {
    const tokens = this.#tokens;
    const places = new Map();
    let depth = 0;
    let index = 0;
    for (let k = open + 1; k < close; k += 1) {
      const value = tokens[k].type === 'punct' ? tokens[k].value : '';
      if (['(', '[', '{'].includes(value)) depth += 1;
      else if ([')', ']', '}'].includes(value)) depth -= 1;
      else if (value === ',' && depth === 0) index += 1;
      else if (depth === 0 && tokens[k].type === 'ident' && ['(', ','].includes(tokens[k - 1].value)) places.set(tokens[k].value, index);
    }
    return places;
  }
  // The stretch of the block a token sits in, or the whole file.
  #block(k) {
    const open = this.#enclosing[k];
    return open < 0 ? [0, this.#tokens.length] : [open, this.#pairs.get(open) ?? this.#tokens.length];
  }
  // The stretch an arrow's or a for statement's body covers, from token `from` (a block, or an
  // expression up to the first `,`, `;` or closing bracket outside brackets).
  #body(from) {
    const tokens = this.#tokens;
    if (tokens[from]?.value === '{') return [from, this.#pairs.get(from) ?? tokens.length];
    let depth = 0;
    for (let k = from; k < tokens.length; k += 1) {
      const value = tokens[k].type === 'punct' ? tokens[k].value : '';
      if (['(', '[', '{'].includes(value)) depth += 1;
      else if ([')', ']', '}'].includes(value)) { if (depth === 0) return [from, k]; depth -= 1; }
      else if ((value === ',' || value === ';') && depth === 0) return [from, k];
    }
    return [from, tokens.length];
  }
  // The names a parameter list or a destructuring pattern binds: identifiers not after a dot and not
  // object keys (a default's names count too, which only makes a name less resolvable).
  #names(open, close) {
    const tokens = this.#tokens;
    const names = [];
    for (let k = open + 1; k < close; k += 1) {
      if (tokens[k].type === 'ident' && !['.', '?.'].includes(tokens[k - 1]?.value) && tokens[k + 1]?.value !== ':') names.push(tokens[k].value);
    }
    return names;
  }
  // The default values in a parameter list: name -> where its default starts (`name = value` after
  // `(`, `,`, `{` or `:`).
  #defaults(open, close) {
    const tokens = this.#tokens;
    const defaults = new Map();
    for (let k = open + 1; k + 2 < close; k += 1) {
      if (tokens[k].type === 'ident' && tokens[k + 1].type === 'punct' && tokens[k + 1].value === '=' && ['(', ',', '{', ':'].includes(tokens[k - 1].value)) defaults.set(tokens[k].value, k + 2);
    }
    return defaults;
  }
  #read(k) {
    const tokens = this.#tokens;
    const token = tokens[k];
    if (token.type === 'ident' && ['const', 'let', 'var'].includes(token.value)) { this.#declarators(k); return; }
    if (token.type === 'ident' && (token.value === 'function' || token.value === 'class') && tokens[k + 1]?.type === 'ident') this.#add(tokens[k + 1].value, this.#block(k));
    // A single arrow parameter: name => ...
    if (token.type === 'ident' && tokens[k + 1]?.value === '=>' && !['.', '?.'].includes(tokens[k - 1]?.value)) {
      const name = this.#functionName(k, true);
      this.#add(token.value, this.#body(k + 2), null, name ? { name, index: 0 } : null);
      return;
    }
    if (token.value !== '(' || token.type !== 'punct') return;
    const close = this.#pairs.get(k);
    if (close === undefined) return;
    const before = tokens[k - 1];
    const after = tokens[close + 1];
    let body = null;
    if (after?.value === '=>') body = this.#body(close + 2);
    // A function, a catch, or a method named by an identifier, a string, a number or a computed key.
    else if (after?.value === '{' && (before?.value === 'function' || tokens[k - 2]?.value === 'function' || before?.value === 'catch'
      || (before?.type === 'ident' && !CONTROL_WORDS.has(before.value)) || ['string', 'number'].includes(before?.type)
      || (before?.type === 'punct' && before.value === ']'))) body = this.#body(close + 1);
    if (!body) return;
    const called = this.#functionName(k, after?.value === '=>');
    const places = called ? this.#positions(k, close) : new Map();
    const defaults = this.#defaults(k, close);
    for (const name of this.#names(k, close)) this.#add(name, body, null, places.has(name) ? { name: called, index: places.get(name) } : null, defaults.get(name) ?? null);
  }
  // `const a = 1, { b } = x, c = y`, and `for (const x of xs)`, whose stretch is the loop.
  #declarators(k) {
    const tokens = this.#tokens;
    const kind = tokens[k].value;
    const loop = tokens[k - 1]?.value === '(' && tokens[k - 2]?.value === 'for';
    let stretch = this.#block(k);
    if (loop) {
      const close = this.#pairs.get(k - 1);
      if (close !== undefined) stretch = [k, this.#body(close + 1)[1]];
    }
    let at = k + 1;
    while (tokens[at]) {
      const names = [];
      if (tokens[at].type === 'ident') {
        names.push(tokens[at].value);
        if (kind === 'var') this.#varNames.add(tokens[at].value);
        else this.#add(tokens[at].value, stretch, kind === 'const' && tokens[at + 1]?.value === '=' ? at + 2 : null);
        at += 1;
      } else if (['{', '['].includes(tokens[at].value)) {
        const close = this.#pairs.get(at);
        if (close === undefined) return;
        for (const name of this.#names(at, close)) {
          if (kind === 'var') this.#varNames.add(name);
          else this.#add(name, stretch);
        }
        at = close + 1;
      } else return;
      // Past the initializer, to the next declarator.
      let depth = 0;
      for (; tokens[at]; at += 1) {
        const value = tokens[at].type === 'punct' ? tokens[at].value : '';
        if (['(', '[', '{'].includes(value)) depth += 1;
        else if ([')', ']', '}'].includes(value)) { if (depth === 0) return; depth -= 1; }
        else if (value === ';' && depth === 0) return;
        else if (value === ',' && depth === 0) break;
        else if (depth === 0 && tokens[at].type === 'ident' && ['of', 'in'].includes(tokens[at].value)) return;
      }
      if (!tokens[at]) return;
      at += 1;
    }
  }
}

module.exports = { Bindings, CONTROL_WORDS };
