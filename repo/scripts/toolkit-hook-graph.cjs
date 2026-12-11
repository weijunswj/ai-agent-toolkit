'use strict';

// The hook load graph: which repository files a host hook entry loads or starts, read without running
// them. One walker for two readers: the hook scope check (check-hook-scope.cjs, Toolkit's CI, on the
// working tree) and the merge scope check (toolkit-auto-merge-eligible.cjs, at the two ends of a pull
// request through git), so a change to any module a hook loads waits for the owner's merge like the
// hook entry itself. Harness-neutral library code: it holds no harness's vocabulary.
//
// Edges, each followed without running anything:
//   - a load call (require, module.require or a dynamic import) whose argument is a string,
//     `__dirname` or `__filename`, a name bound to such a value, or path.join / path.resolve (or bare
//     join / resolve) of those; a required file that is not a script (a JSON file) is reached but not
//     read. A name resolves only through the innermost `const` that binds it with an initializer, alone
//     where it is used; a parameter, a `let`, a destructured name, two bindings at one level or any
//     `var` of that name leaves it unresolved (Bindings). A load call followed by a block is a
//     method definition only where a class or object member can stand (MemberSlots);
//   - a require the scope file declares (`dynamic_requires`: the files it loads);
//   - a node child process, through any call (spawn, a launch helper): node as the call's first
//     argument (any member read of `execPath`, after a name, a call or a group, a name destructured
//     from an `execPath` key,
//     `process.argv0` or `process.argv[0]`, or 'node' or a path to it, by value or through a const)
//     and every script path in its literal argument list (the first item that is not a node flag, and
//     each later item that is a script path); a command interpreter (cmd, sh, PowerShell) given a list
//     holding 'node' starts the scripts after it; fork or new Worker, under any name the file gives
//     them, with such a path;
//   - a child process the scope file declares (`dynamic_spawns`: the scripts it starts).
// What cannot be followed is listed per file, each item in the words a declaration's `sites` must
// repeat: `unresolved` (a load through a name or an expression, require used as a value, a
// createRequire, and a missing file) and `unresolvedSpawns`: a node launch with no literal list or no
// script the evaluation reaches, node's path held as a value (a variable, a launch spec, a template)
// rather than passed to a call, and a shell command line starting node (by value, through a const or
// joined with +) given to a child_process function. Accepted gap: a node program reached only through
// a variable that never held node's path (a path from a setting), or a shell command line built
// elsewhere and passed to a helper. Not yet followed or flagged: fork or Worker reached through a
// computed key, bind or Reflect.apply; module.require held as a value or called through call;
// process.argv.at(0) or a destructured argv; a helper given node's path alone that launches inside;
// a variable main script after a preload; a node command line built with join or run through npx;
// and static ESM imports.
//
// Failure: ownerReach throws a GraphError (with the file it stopped at) when the scope file, a hooks
// file or a reached module cannot be read or followed, or the deadline passes; callers treat that as
// "every module a hook loads is unknown" and wait for the owner.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCOPE = 'repo/contracts/hooks/hook-scope.json';
const SCRIPT_EXTENSIONS = Object.freeze(['.cjs', '.js', '.mjs']);
const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const PROCESS_RUNNERS = new Set(['exec', 'execSync', 'spawn', 'spawnSync', 'execFile', 'execFileSync']);
const NOT_CALLS = new Set(['if', 'while', 'for', 'switch', 'catch', 'with', 'return', 'typeof', 'await', 'function']);
// Node by name or by a path to it, and the shells a launch list can start node through.
const NODE_PROGRAM = /(?:^|[\\/])node(?:\.exe)?$/i;
const SHELL_PROGRAM = /(?:^|[\\/])(?:cmd|sh|bash|zsh|dash|pwsh|powershell|env)(?:\.exe)?$/i;
const NODE_COMMAND = /^\s*"?node(?:\.exe)?"?\s/i;
// A commit's files are read through a path root nothing on disk shares; only path arithmetic uses it.
const VIRTUAL_ROOT = path.resolve(path.sep, 'toolkit-hook-graph-commit');

const posix = rel => rel.split(path.sep).join('/');
const isText = value => typeof value === 'string' && value.trim() !== '';
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

class GraphError extends Error {
  constructor(message, file = null) {
    super(message);
    this.name = 'GraphError';
    this.file = file;
  }
}

// ---------------------------------------------------------------------------------------------
// A small JavaScript tokenizer: identifiers, punctuators, numbers, strings, template literals and
// regular expressions, with comments and white space dropped. Enough to find requires and literals
// without running the code.

const PUNCTUATORS = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>'];

function tokenize(src) {
  const tokens = [];
  let i = 0;
  const regexAllowed = () => {
    const prev = tokens[tokens.length - 1];
    if (!prev) return true;
    if (prev.type === 'punct') return ![')', ']', '}'].includes(prev.value);
    if (prev.type === 'ident') return KEYWORDS_BEFORE_REGEX.has(prev.value);
    return false;
  };
  // Reads a template literal from the opening backtick; `${...}` parts are tokenized in place.
  const template = () => {
    const start = i;
    let value = '';
    let expressions = false;
    i += 1;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { value += src.slice(i, i + 2); i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        expressions = true;
        i += 2;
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
        continue;
      }
      value += src[i];
      i += 1;
    }
    i += 1;
    tokens.push({ type: 'template', value, expressions, at: start });
  };
  const quoted = quote => {
    const start = i;
    let value = '';
    i += 1;
    while (i < src.length && src[i] !== quote && src[i] !== '\n') {
      if (src[i] === '\\') {
        const next = src[i + 1];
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
  const regex = () => {
    const start = i;
    let source = '';
    let inClass = false;
    i += 1;
    while (i < src.length && src[i] !== '\n') {
      const c = src[i];
      if (c === '\\') { source += src.slice(i, i + 2); i += 2; continue; }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) break;
      source += c;
      i += 1;
    }
    i += 1;
    while (i < src.length && /[a-z]/i.test(src[i])) i += 1;
    tokens.push({ type: 'regex', value: source, at: start });
  };
  // One step: skip space or a comment, or read one token. Returns true when a token was read.
  function step() {
    const c = src[i];
    if (/\s/.test(c)) { i += 1; return false; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i += 1; return false; }
    if (c === '/' && src[i + 1] === '*') { const end = src.indexOf('*/', i + 2); i = end < 0 ? src.length : end + 2; return false; }
    if (c === '#' && src[i + 1] === '!' && i === 0) { while (i < src.length && src[i] !== '\n') i += 1; return false; }
    if (c === '"' || c === "'") { quoted(c); return true; }
    if (c === '`') { template(); return true; }
    if (c === '/' && regexAllowed()) { regex(); return true; }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /[\w$]/.test(src[j])) j += 1;
      tokens.push({ type: 'ident', value: src.slice(i, j), at: i });
      i = j;
      return true;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /[\w.]/.test(src[j])) j += 1;
      tokens.push({ type: 'number', value: src.slice(i, j), at: i });
      i = j;
      return true;
    }
    const punct = PUNCTUATORS.find(p => src.startsWith(p, i)) || c;
    tokens.push({ type: 'punct', value: punct, at: i });
    i += punct.length;
    return true;
  }
  while (i < src.length) step();
  return tokens;
}

// ---------------------------------------------------------------------------------------------
// Names a file binds, each with the stretch of tokens it is seen in: `const`, `let` and `var`
// declarators (destructured names too), function and catch parameters, arrow parameters, method
// parameters, function and class names. A name resolves to a value only through the innermost `const`
// that holds it with an initializer, alone in its stretch; a parameter, a `let`, a destructured name,
// two bindings in one stretch, or any `var` of that name leaves it unresolved, so a launch or require
// through it is flagged rather than pointed at another binding's file.

const CONTROL_WORDS = new Set(['if', 'for', 'while', 'switch', 'with', 'return', 'typeof', 'await', 'function', 'new', 'delete', 'void', 'in', 'of', 'instanceof', 'yield', 'throw', 'case']);

class Bindings {
  #tokens;
  #pairs;
  #enclosing;
  #declared = new Map();
  #varNames = new Set();
  constructor(tokens, pairs = matchedBrackets(tokens)) {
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
    if (this.#varNames.has(name)) return null;
    const seen = (this.#declared.get(name) || []).filter(item => item.from <= use && use <= item.to);
    if (!seen.length) return null;
    const width = Math.min(...seen.map(item => item.to - item.from));
    const inner = seen.filter(item => item.to - item.from === width);
    return inner.length === 1 ? inner[0].value : null;
  }
  #add(name, [from, to], value = null) {
    if (!this.#declared.has(name)) this.#declared.set(name, []);
    this.#declared.get(name).push({ from, to, value });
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
  #read(k) {
    const tokens = this.#tokens;
    const token = tokens[k];
    if (token.type === 'ident' && ['const', 'let', 'var'].includes(token.value)) { this.#declarators(k); return; }
    if (token.type === 'ident' && (token.value === 'function' || token.value === 'class') && tokens[k + 1]?.type === 'ident') this.#add(tokens[k + 1].value, this.#block(k));
    // A single arrow parameter: name => ...
    if (token.type === 'ident' && tokens[k + 1]?.value === '=>' && !['.', '?.'].includes(tokens[k - 1]?.value)) {
      this.#add(token.value, this.#body(k + 2));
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
    if (body) for (const name of this.#names(k, close)) this.#add(name, body);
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
// of static, async, get, set or `*`.
const MEMBER_MODIFIERS = new Set(['static', 'async', 'get', 'set', '*']);
const BEFORE_OBJECT = new Set(['=', '(', ',', '[', '?', '||', '&&', '??', '...', '!', '+=', '-=', '||=', '&&=', '??=']);
const BEFORE_OBJECT_WORDS = new Set(['return', 'yield', 'await', 'typeof', 'void', 'in', 'of']);
class MemberSlots {
  #tokens;
  #pairs;
  #opens = null;
  #inside = null;
  constructor(tokens, pairs) {
    this.#tokens = tokens;
    this.#pairs = pairs;
  }
  // Built on first use (few files have a `name(...) {` load or launch): each closing bracket's
  // opening one, and the innermost open bracket each token sits in (-1 at the top of the file).
  #index() {
    if (this.#inside) return;
    const tokens = this.#tokens;
    this.#opens = new Map([...this.#pairs].map(([open, close]) => [close, open]));
    this.#inside = new Array(tokens.length);
    const open = [];
    for (let k = 0; k < tokens.length; k += 1) {
      this.#inside[k] = open.length ? open[open.length - 1] : -1;
      if (tokens[k].type !== 'punct') continue;
      if (this.#pairs.has(k)) open.push(k);
      else if (this.#opens.has(k)) { while (open.length && open[open.length - 1] !== this.#opens.get(k)) open.pop(); open.pop(); }
    }
  }
  // Whether `name(...) {` at token k (the name) is a method definition.
  definitionAt(k) {
    const tokens = this.#tokens;
    const close = this.#pairs.get(k + 1);
    if (close === undefined || tokens[close + 1]?.value !== '{') return false;
    let at = k - 1;
    while (at >= 0 && ['ident', 'punct'].includes(tokens[at].type) && MEMBER_MODIFIERS.has(tokens[at].value)) at -= 1;
    if (at < 0 || tokens[at].type !== 'punct' || !['{', '}', ',', ';'].includes(tokens[at].value)) return false;
    this.#index();
    const open = this.#inside[k];
    return open >= 0 && tokens[open].value === '{' && (this.#classBody(open) || this.#objectLiteral(open));
  }
  // `class [Name] [extends ...] {`: back from the brace over names, dots and bracketed groups.
  #classBody(open) {
    const tokens = this.#tokens;
    for (let at = open - 1; at >= 0; at -= 1) {
      const token = tokens[at];
      if (token.type === 'ident' && token.value === 'class') return true;
      if (token.type !== 'punct') continue;
      if (token.value === ')' || token.value === ']') {
        if (!this.#opens.has(at)) return false;
        at = this.#opens.get(at);
      } else if (token.value !== '.' && token.value !== '?.') return false;
    }
    return false;
  }
  // A brace in expression position; after `:` only inside a group or another object (a ternary or a
  // key's value), never a `case` or label block.
  #objectLiteral(open) {
    const before = this.#tokens[open - 1];
    if (!before) return false;
    if (before.type === 'ident') return BEFORE_OBJECT_WORDS.has(before.value);
    if (before.type !== 'punct') return false;
    if (before.value === ':') {
      const outer = this.#inside[open];
      return outer >= 0 && (this.#tokens[outer].value !== '{' || this.#objectLiteral(outer));
    }
    return BEFORE_OBJECT.has(before.value);
  }
}

// ---------------------------------------------------------------------------------------------
// Path expressions: a string, `__dirname`, `__filename`, a name a `const` binds to such a value
// (Bindings above), or path.join / path.resolve (or bare join / resolve) of those.

// Evaluates a path expression starting at tokens[k]; returns { value, end } or null.
function evaluate(tokens, k, context, depth = 0) {
  if (depth > 8) return null;
  const token = tokens[k];
  if (!token) return null;
  if (token.type === 'string' || (token.type === 'template' && !token.expressions)) return { value: token.value, end: k + 1 };
  if (token.type !== 'ident') return null;
  let name = token.value;
  let next = k + 1;
  if (name === 'path' && tokens[next]?.value === '.' && tokens[next + 1]?.type === 'ident') { name = tokens[next + 1].value; next += 2; }
  else if (name === '__dirname' && tokens[next]?.value !== '(') return { value: context.dir, end: next };
  else if (name === '__filename' && tokens[next]?.value !== '(') return { value: context.file, end: next };
  if ((name === 'join' || name === 'resolve') && tokens[next]?.value === '(') {
    const parts = [];
    let at = next + 1;
    while (tokens[at] && tokens[at].value !== ')') {
      const part = evaluate(tokens, at, context, depth + 1);
      if (!part) return null;
      parts.push(part.value);
      at = part.end;
      if (tokens[at]?.value === ',') at += 1;
      else if (tokens[at]?.value !== ')') return null;
    }
    if (!tokens[at]) return null;
    return { value: name === 'join' ? path.join(...parts) : path.resolve(...parts), end: at + 1 };
  }
  if (next === k + 1 && !['.', '?.'].includes(tokens[k - 1]?.value)) {
    const at = context.bindings.valueAt(name, k);
    const bound = at === null ? null : evaluate(tokens, at, context, depth + 1);
    return bound ? { value: bound.value, end: next } : null;
  }
  return null;
}

// The repository file an absolute path names: { target } or { problem: 'leaves the repository' or
// 'finds no file' }.
function resolveTarget(reader, absolute) {
  const rel = posix(path.relative(reader.root, absolute));
  if (rel === '' || rel.startsWith('../') || path.isAbsolute(rel)) return { problem: 'leaves the repository' };
  const target = [rel, ...SCRIPT_EXTENSIONS.map(ext => rel + ext)].find(file => reader.isFile(file));
  return target ? { target } : { problem: 'finds no file' };
}

// The text of one argument or list item from tokens[from], up to `limit` tokens: a finding's context
// (six), or a site a declaration names (an argument, whole up to SITE_TOKENS).
const SITE_TOKENS = 24;
function shown(tokens, from, limit = 6) {
  let depth = 0;
  const out = [];
  for (let k = from; k < tokens.length && out.length < limit; k += 1) {
    const value = tokens[k].value;
    if (tokens[k].type === 'punct' && ['(', '[', '{'].includes(value)) depth += 1;
    else if (tokens[k].type === 'punct' && [')', ']', '}', ','].includes(value)) { if (depth === 0) break; if (value !== ',') depth -= 1; }
    out.push(tokens[k].type === 'string' ? `'${value}'` : value);
  }
  return out.join('');
}

// A member chain from tokens[k], a name or a bracketed group: `a.b?.c['d'][0]`, `load('x').e`,
// `(p)?.['e']`, `h[name].e`, as { names, ends, end }: one name per segment (`()` for a group or a
// call, `[]` for a computed key), the token after each segment, and the token after the chain; or
// null. `pairs` maps each opening bracket to its closing one.
function chainAt(tokens, k, pairs) {
  const names = [];
  const ends = [];
  const plain = [];
  const head = tokens[k];
  let at;
  if (head?.type === 'ident') { names.push(head.value); at = k + 1; plain.push(true); }
  else if (head?.type === 'punct' && head.value === '(' && pairs.has(k)) { names.push('()'); at = pairs.get(k) + 1; plain.push(false); }
  else return null;
  ends.push(at);
  for (;;) {
    const token = tokens[at];
    if (['.', '?.'].includes(token?.value) && tokens[at + 1]?.type === 'ident') { names.push(tokens[at + 1].value); at += 2; plain.push(true); }
    else {
      const open = token?.value === '?.' && ['[', '('].includes(tokens[at + 1]?.value) ? at + 1 : at;
      if (tokens[open]?.type !== 'punct' || !['[', '('].includes(tokens[open].value) || !pairs.has(open)) break;
      const close = pairs.get(open);
      const key = tokens[open].value === '[' && close === open + 2 && ['string', 'number'].includes(tokens[open + 1].type);
      names.push(key ? String(tokens[open + 1].value) : tokens[open].value === '[' ? '[]' : '()');
      plain.push(key);
      at = close + 1;
    }
    ends.push(at);
  }
  return { names, ends, plain, end: at };
}

// The text of a chain's first `count` segments: dotted names when each is a name or a literal key
// (`process.execPath`), else the source text (`load('node:process').execPath`).
function chainText(tokens, k, chain, count = chain.names.length) {
  if (chain.plain.slice(0, count).every(Boolean)) return chain.names.slice(0, count).join('.');
  return tokens.slice(k, chain.ends[count - 1]).map(token => (token.type === 'string' ? `'${token.value}'` : token.value)).join('');
}

// Node's own path read from the process: any member read of `execPath` (`a.execPath`, `a?.['execPath']`,
// `load('node:process').execPath`), a name destructured from an `execPath` key (`nodeNames`),
// `process.argv0` and `process.argv[0]`. A plain local named execPath is not one.
const isNodeRead = (names, nodeNames) => (names.length === 1 ? nodeNames.names.has(names[0]) : names[names.length - 1] === 'execPath')
  || (names.includes('process') && (names[names.length - 1] === 'argv0' || names.slice(-2).join(' ') === 'argv 0'));
// How many leading segments of a chain first make a node read (`process.execPath.trim()`: 2), or 0.
function nodeReadLength(names, nodeNames) {
  for (let count = 1; count <= names.length; count += 1) if (isNodeRead(names.slice(0, count), nodeNames)) return count;
  return 0;
}

// The names a file destructures from an `execPath` key (`const { execPath } = process`,
// `({ execPath: node } = proc)`), and the token indexes of those patterns, which are not reads.
function nodeNamesOf(tokens) {
  const names = new Set();
  const sites = new Set();
  for (let k = 1; k + 1 < tokens.length; k += 1) {
    if (tokens[k].type !== 'ident' || tokens[k].value !== 'execPath' || !['{', ','].includes(tokens[k - 1].value)) continue;
    const renamed = tokens[k + 1].value === ':' && tokens[k + 2]?.type === 'ident';
    const last = renamed ? k + 2 : k;
    if (!['}', ',', '='].includes(tokens[last + 1]?.value)) continue;
    // The pattern's closing brace must be followed by =, as a destructuring is.
    let depth = 0;
    let at = last + 1;
    for (; at < tokens.length; at += 1) {
      const value = tokens[at].type === 'punct' ? tokens[at].value : '';
      if (['(', '[', '{'].includes(value)) depth += 1;
      else if ([')', ']', '}'].includes(value)) { if (depth === 0) break; depth -= 1; }
    }
    if (tokens[at]?.value !== '}' || tokens[at + 1]?.value !== '=') continue;
    names.add(tokens[last].value);
    sites.add(k).add(last);
  }
  return { names, sites };
}

// What the expression at tokens[k] names as a program: { kind: 'node' | 'wrapper', text, end }, or null
// (a wrapper is a command interpreter that can start node from its list).
function programAt(tokens, k, context) {
  const chain = chainAt(tokens, k, context.pairs);
  if (chain && isNodeRead(chain.names, context.nodeNames)) return { kind: 'node', text: chainText(tokens, k, chain), end: chain.end };
  const value = evaluate(tokens, k, context);
  if (!value) return null;
  if (NODE_PROGRAM.test(value.value)) return { kind: 'node', text: shown(tokens, k), end: value.end };
  if (SHELL_PROGRAM.test(value.value)) return { kind: 'wrapper', text: shown(tokens, k), end: value.end };
  return null;
}

// The names a file gives fork or Worker: `const { fork: start } = ...`, `const start = cp.fork`.
function aliasesOf(tokens, original) {
  const names = new Set([original]);
  for (let k = 1; k + 2 < tokens.length; k += 1) {
    if (tokens[k].value !== original || tokens[k].type !== 'ident') continue;
    if (['{', ','].includes(tokens[k - 1].value) && tokens[k + 1].value === ':' && tokens[k + 2].type === 'ident') names.add(tokens[k + 2].value);
    const start = ['.', '?.'].includes(tokens[k - 1].value) && tokens[k - 2]?.type === 'ident' ? k - 2 : k;
    if (tokens[start - 1]?.value === '=' && tokens[start - 2]?.type === 'ident' && [';', ',', ')'].includes(tokens[k + 1].value)) names.add(tokens[start - 2].value);
  }
  return names;
}

// What one script loads: the repository scripts it requires or imports (`loads`), the other files it
// requires (`data`), the scripts it starts as node child processes (`spawned`), and what cannot be
// followed (`unresolved` for loads, `unresolvedSpawns` for child processes).
function edgesOf(reader, rel, source, tokens = tokenize(source)) {
  const file = path.join(reader.root, rel);
  const pairs = matchedBrackets(tokens);
  const context = { dir: path.dirname(file), file, pairs, bindings: new Bindings(tokens, pairs), nodeNames: nodeNamesOf(tokens) };
  const loads = new Set();
  const data = new Set();
  const spawned = new Set();
  const unresolved = [];
  const unresolvedSpawns = [];
  const forks = aliasesOf(tokens, 'fork');
  const workers = aliasesOf(tokens, 'Worker');
  // A method definition, not a call: name(x) { ... } where a class or object member can stand.
  const members = new MemberSlots(tokens, pairs);
  const definition = k => members.definitionAt(k);
  for (let k = 0; k + 1 < tokens.length; k += 1) {
    const token = tokens[k];
    if (token.type !== 'ident') continue;
    const member = ['.', '?.'].includes(tokens[k - 1]?.value);
    // require used other than as a call: held in a name, passed on, or called through call/apply/bind.
    if (token.value === 'require' && !member && tokens[k + 1].value !== '(') {
      const key = ['{', ','].includes(tokens[k - 1]?.value) && tokens[k + 1].value === ':';
      const read = tokens[k + 1].value === '.' && !['call', 'apply', 'bind'].includes(tokens[k + 2]?.value);
      if (!key && !read) unresolved.push(`require used as a value (${shown(tokens, Math.max(0, k - 2))}) loads what the check cannot follow`);
      continue;
    }
    if (tokens[k + 1].value !== '(' || tokens[k - 1]?.value === 'function') continue;
    if (token.value === 'require' || (token.value === 'import' && !member)) {
      if (definition(k)) continue;
      const argument = evaluate(tokens, k + 2, context);
      if (!argument || tokens[argument.end]?.value !== ')') {
        unresolved.push(`${token.value}(${shown(tokens, k + 2, SITE_TOKENS)})`);
        continue;
      }
      const spec = argument.value;
      const local = path.isAbsolute(spec) || spec.startsWith('./') || spec.startsWith('../');
      if (!local) continue;
      const found = resolveTarget(reader, path.isAbsolute(spec) ? spec : path.resolve(context.dir, spec));
      if (found.problem) { unresolved.push(`${token.value}('${spec}') ${found.problem}`); continue; }
      if (SCRIPT_EXTENSIONS.includes(path.extname(found.target))) loads.add(found.target);
      else data.add(found.target);
      continue;
    }
    if (token.value === 'createRequire') {
      if (!definition(k)) unresolved.push(`createRequire(${shown(tokens, k + 2, SITE_TOKENS)}) makes a require the check cannot follow`);
      continue;
    }
    if (forks.has(token.value)) {
      const item = evaluate(tokens, k + 2, context);
      if (!item || ![',', ')'].includes(tokens[item.end]?.value)) {
        if (definition(k)) continue;
        unresolvedSpawns.push(`${token.value}(${shown(tokens, k + 2, SITE_TOKENS)}) names no script the check can follow`);
        continue;
      }
      started(token.value, item.value);
      continue;
    }
    if (workers.has(token.value) && newBefore(k)) {
      const item = evaluate(tokens, k + 2, context);
      if (!item || ![',', ')'].includes(tokens[item.end]?.value)) unresolvedSpawns.push(`new ${token.value}(${shown(tokens, k + 2, SITE_TOKENS)}) names no script the check can follow`);
      else started(`new ${token.value}`, item.value);
    }
  }
  // Node programs, wherever they appear, whatever calls them (a launch helper as much as spawn): node
  // as a call's first argument (node's path read from the process, or 'node' or a path to it, by
  // value or through a const) with a literal argument list starts every script that list names; a
  // shell given a list holding 'node' starts the scripts after it. Node's path passed alone
  // (path.dirname(process.execPath)) is a path, not a launch; read anywhere else (a variable, a launch
  // spec, a template) it is a node program the check cannot follow. A shell command line that starts
  // node, given to a child_process function by value, through a const or built with +, cannot be
  // followed either.
  // `covered`: the tokens of every node read already a launch's program, a lone argument or flagged.
  const covered = new Set();
  const cover = (from, to) => { for (let at = from; at < to; at += 1) covered.add(at); };
  for (let k = 0; k < tokens.length; k += 1) {
    const callee = calleeOf(tokens, k);
    const line = PROCESS_RUNNERS.has(callee) ? commandLine(k) : null;
    if (line) {
      unresolvedSpawns.push(`${callee}(${line}) is a shell command line the check cannot follow`);
      continue;
    }
    const program = callee ? programAt(tokens, k, context) : null;
    if (program) {
      cover(k, program.end);
      const after = tokens[program.end]?.value;
      if (after === ')') continue;
      if (after === ',' && program.kind === 'node') { launched(callee, program.text, program.end + 1); continue; }
      if (after === ',' && program.kind === 'wrapper' && tokens[program.end + 1]?.value === '[') { shellList(callee, program.end + 2); continue; }
      if (program.kind === 'node') { unresolvedSpawns.push(`${program.text} in ${callee}(...) with no argument list starts node with a script the check cannot follow`); continue; }
    }
    // Node's path read anywhere but as a launch's program or a lone call argument, from the head of
    // its chain (a name, or a group not called); an object key and a destructuring pattern are not reads.
    if (covered.has(k) || context.nodeNames.sites.has(k)) continue;
    const before = tokens[k - 1];
    const head = tokens[k].type === 'ident' ? !['.', '?.'].includes(before?.value)
      : tokens[k].value === '(' && tokens[k].type === 'punct' && !(before?.type === 'ident' && !CONTROL_WORDS.has(before.value)) && ![')', ']'].includes(before?.value);
    if (!head || (['{', ','].includes(before?.value) && tokens[k + 1]?.value === ':')) continue;
    const chain = chainAt(tokens, k, pairs);
    const count = chain ? nodeReadLength(chain.names, context.nodeNames) : 0;
    if (!count) continue;
    cover(k, chain.ends[count - 1]);
    unresolvedSpawns.push(`${chainText(tokens, k, chain, count)} held as a value (${shown(tokens, Math.max(0, k - 3))}) starts node with a script the check cannot follow`);
  }
  // Any other member read of execPath (after a template, a string or an array): flagged, never silent.
  for (let k = 1; k < tokens.length; k += 1) {
    const token = tokens[k];
    if (token.value !== 'execPath' || covered.has(k)) continue;
    // `x.execPath`, or `x['execPath']` where the bracket follows a value (not an array literal).
    const owner = tokens[k - 2];
    const dotted = token.type === 'ident' && ['.', '?.'].includes(tokens[k - 1].value);
    const keyed = token.type === 'string' && tokens[k - 1].value === '[' && tokens[k + 1]?.value === ']' && Boolean(owner)
      && (['string', 'template', 'number'].includes(owner.type) || (owner.type === 'ident' && !CONTROL_WORDS.has(owner.value)) || [')', ']', '?.'].includes(owner.value));
    if (!dotted && !keyed) continue;
    unresolvedSpawns.push(`execPath read (${shown(tokens, Math.max(0, k - 4))}) starts node with a script the check cannot follow`);
  }
  return { loads: [...loads].sort(), data: [...data].sort(), spawned: [...spawned].sort(), unresolved, unresolvedSpawns };

  // `new` before tokens[k], directly or before a member chain ending at it (new threads.Worker).
  function newBefore(k) {
    let at = k;
    while (['.', '?.'].includes(tokens[at - 1]?.value) && tokens[at - 2]?.type === 'ident') at -= 2;
    return tokens[at - 1]?.value === 'new';
  }
  // The shown text of a shell command line that starts node at tokens[k]: a string or template that
  // starts with node, 'node' joined with +, or a const holding such a line; else null.
  function commandLine(k) {
    const token = tokens[k];
    if ((token.type === 'string' || token.type === 'template') && NODE_COMMAND.test(token.value)) return `'${token.value.slice(0, 40)}...'`;
    if ((token.type === 'string' || token.type === 'template') && NODE_PROGRAM.test(token.value.trim()) && tokens[k + 1]?.value === '+') return shown(tokens, k, SITE_TOKENS);
    if (token.type === 'ident' && tokens[k + 1]?.value !== '.' && !['.', '?.'].includes(tokens[k - 1]?.value)) {
      const at = context.bindings.valueAt(token.value, k);
      const bound = at === null ? null : tokens[at];
      if (bound && (bound.type === 'string' || bound.type === 'template') && (NODE_COMMAND.test(bound.value) || (NODE_PROGRAM.test(bound.value.trim()) && tokens[at + 1]?.value === '+'))) return token.value;
    }
    return null;
  }
  // A node launch `callee(program, [...])`: the first list item that is not a node flag is the script,
  // and every later item that is a script path (a preload's main script, more test files) is too.
  function launched(callee, program, at) {
    if (tokens[at]?.value !== '[') { unresolvedSpawns.push(`${callee}(${program}, ${shown(tokens, at, SITE_TOKENS)}) has no literal argument list`); return; }
    if (!scriptsFrom(callee, at + 1)) unresolvedSpawns.push(`${callee}(${program}, [${shown(tokens, at + 1, SITE_TOKENS)}]) names no script the check can follow`);
  }
  // A shell given a literal list: a 'node' item starts the scripts after it; a node command line item
  // cannot be followed.
  function shellList(callee, at) {
    while (tokens[at] && tokens[at].value !== ']') {
      const item = evaluate(tokens, at, context);
      if (!item || ![',', ']'].includes(tokens[item.end]?.value)) return;
      if (NODE_PROGRAM.test(item.value)) {
        const next = tokens[item.end].value === ',' ? item.end + 1 : item.end;
        if (!scriptsFrom(callee, next)) unresolvedSpawns.push(`${callee}(..., ['node', ${shown(tokens, next, SITE_TOKENS)}]) names no script the check can follow`);
        return;
      }
      if (NODE_COMMAND.test(item.value)) { unresolvedSpawns.push(`${callee}(..., ['${item.value.slice(0, 40)}...']) is a shell command line the check cannot follow`); return; }
      at = tokens[item.end].value === ',' ? item.end + 1 : item.end;
    }
  }
  // The scripts a node argument list names from tokens[at]; false when it names none.
  function scriptsFrom(callee, at) {
    let seen = false;
    while (tokens[at] && tokens[at].value !== ']') {
      if (tokens[at].value === '...') break;
      const item = evaluate(tokens, at, context);
      if (!item || ![',', ']'].includes(tokens[item.end]?.value)) {
        if (!seen) break;
        at = skipItem(at);
        if (at < 0) break;
        continue;
      }
      if (!item.value.startsWith('-')) {
        if (!seen) started(callee, item.value);
        else if (path.isAbsolute(item.value) && SCRIPT_EXTENSIONS.includes(path.extname(item.value))) started(callee, item.value);
        seen = true;
      }
      at = tokens[item.end].value === ',' ? item.end + 1 : item.end;
    }
    return seen;
  }
  // The token after one list item from tokens[at] (past its comma), or -1 at the list's end.
  function skipItem(at) {
    let depth = 0;
    for (let k = at; k < tokens.length; k += 1) {
      const value = tokens[k].type === 'punct' ? tokens[k].value : '';
      if (['(', '[', '{'].includes(value)) depth += 1;
      else if ([')', ']', '}'].includes(value)) { if (depth === 0) return -1; depth -= 1; }
      else if (value === ',' && depth === 0) return k + 1;
    }
    return -1;
  }
  function started(callee, script) {
    if (!path.isAbsolute(script)) { unresolvedSpawns.push(`${callee}('${script}') is relative to the working folder`); return; }
    const found = resolveTarget(reader, script);
    if (found.problem) { unresolvedSpawns.push(`${callee}('${posix(path.relative(context.dir, script))}') ${found.problem}`); return; }
    spawned.add(found.target);
  }
}

// The name of the call whose first argument starts at tokens[k] (a template's own `${...}` tokens
// come before it), or null.
function calleeOf(tokens, k) {
  let start = k;
  while (start > 0 && tokens[start - 1].at > tokens[k].at) start -= 1;
  const open = tokens[start - 1];
  const callee = tokens[start - 2];
  if (open?.value !== '(' || callee?.type !== 'ident' || NOT_CALLS.has(callee.value)) return null;
  return callee.value;
}


// Every repository script reachable from the entries, with what each loads, level by level (each
// level read in one batch). `stops`: boundaries whose edges are not followed. `dynamic` and
// `dynamicSpawns` map a file to its scope declaration, whose `loads` become edges. `spawns`: follow
// child-process edges too. Each node records `via`, the file it was first reached from.
function graph(reader, entries, { stops = new Set(), dynamic = new Map(), dynamicSpawns = new Map(), spawns = false } = {}) {
  const nodes = new Map();
  const via = new Map();
  let frontier = [...entries];
  while (frontier.length) {
    const texts = reader.readMany([...new Set(frontier.filter(rel => !nodes.has(rel) && !stops.has(rel)))]);
    const next = [];
    for (const rel of frontier) {
      if (nodes.has(rel)) continue;
      const text = texts.get(rel);
      const node = stops.has(rel) ? { loads: [], data: [], spawned: [], unresolved: [], unresolvedSpawns: [] }
        : typeof text !== 'string' ? { loads: [], data: [], spawned: [], unresolved: ['the file is missing'], unresolvedSpawns: [], missing: true }
          : edgesOf(reader, rel, text, reader.tokensOf ? reader.tokensOf(rel, text) : undefined);
      const declared = dynamic.get(rel);
      if (!stops.has(rel) && declared && Array.isArray(declared.loads)) node.loads = [...new Set([...node.loads, ...declared.loads])];
      const started = dynamicSpawns.get(rel);
      if (!stops.has(rel) && started && Array.isArray(started.loads)) node.spawned = [...new Set([...node.spawned, ...started.loads])];
      node.via = via.get(rel) ?? null;
      nodes.set(rel, node);
      for (const load of [...node.loads, ...(spawns ? node.spawned : [])]) {
        if (nodes.has(load)) continue;
        if (!via.has(load)) via.set(load, rel);
        next.push(load);
      }
    }
    frontier = next;
  }
  return nodes;
}

// The chain of files from an entry to `rel` in a graph's nodes.
function chainTo(nodes, rel, last = rel) {
  const chain = [last];
  let at = rel === last ? nodes.get(rel)?.via : rel;
  const seen = new Set(chain);
  while (at && !seen.has(at)) {
    chain.unshift(at);
    seen.add(at);
    at = nodes.get(at)?.via;
  }
  return chain;
}

// ---------------------------------------------------------------------------------------------
// hooks.json reading.

function hookEntriesOf(rel, text) {
  const errors = [];
  const entries = [];
  let parsed;
  try { parsed = JSON.parse(text); }
  catch (error) { return { errors: [`${rel} is not readable JSON (${error.message})`], entries }; }
  if (!isRecord(parsed?.hooks)) return { errors: [`${rel} has no "hooks" object`], entries };
  for (const [event, groups] of Object.entries(parsed.hooks)) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const hook of Array.isArray(group?.hooks) ? group.hooks : []) {
        const command = String(hook?.command ?? '');
        // One node script under the plugin root, then only plain argument words: a second command
        // (&&, ;, |, $(...), a backtick, a redirect) would run something no row names.
        const match = /^node\s+"\$\{[A-Z_]+\}\/([^"\s]+)"((?:\s+[A-Za-z0-9_.,:=/@+-]+)*)\s*$/.exec(command);
        const script = match ? path.posix.normalize(match[1]) : '';
        if (!match || !/^(?:repo|skills)\//.test(script)) { errors.push(`${rel} ${event}: "${command}" is not a node script in the repository, so it has no scope row`); continue; }
        entries.push({ event, script, file: rel });
      }
    }
  }
  return { errors, entries };
}

// ---------------------------------------------------------------------------------------------
// Readers: `root` (an absolute path for path arithmetic), `isFile(rel)` and `readMany(rels)` (a Map
// of rel to its text, or null when it cannot be read).

class TreeReader {
  #root;
  constructor(root) { this.#root = root; }
  get root() { return this.#root; }
  isFile(rel) {
    try { return fs.statSync(path.join(this.#root, ...rel.split('/'))).isFile(); } catch { return false; }
  }
  readMany(rels) {
    return new Map(rels.map(rel => {
      try { return [rel, fs.readFileSync(path.join(this.#root, ...rel.split('/')), 'utf8')]; } catch { return [rel, null]; }
    }));
  }
}

// One repository's commits through git, for the readers of a pull request's two ends: each commit's
// tree listed once, and file text read by blob id into one cache, so the second end reads only what
// changed. `prefetch` reads every candidate file of several commits in one `git cat-file --batch`
// (a git process costs most of the time on Windows); a file outside it is read when asked. Any git
// failure, or the deadline (a performance.now() time, the merge hold's clock) passing, throws a
// GraphError.
class GitBlobs {
  #cwd;
  #deadline;
  #trees = new Map();
  #texts = new Map();
  #tokens = new Map();
  constructor({ cwd, deadline = Infinity }) {
    this.#cwd = cwd;
    this.#deadline = deadline;
  }
  #git(args, input) {
    const left = this.#deadline - globalThis.performance.now();
    if (left <= 0) throw new GraphError('it ran out of time');
    const run = spawnSync('git', args, { cwd: this.#cwd, input, windowsHide: true, maxBuffer: 512 * 1024 * 1024, ...(Number.isFinite(left) ? { timeout: Math.ceil(left) } : {}) });
    if (run.error?.code === 'ETIMEDOUT' || (run.signal && globalThis.performance.now() >= this.#deadline)) throw new GraphError('it ran out of time');
    if (run.error || run.status !== 0) throw new GraphError(`git ${args[0]} failed`);
    return run.stdout;
  }
  // The commit's plain and executable files: Map rel -> blob id. A link or a submodule is no file the
  // walker reads.
  tree(commit) {
    if (!/^[0-9a-f]{7,64}$/i.test(String(commit))) throw new GraphError(`${commit} is not a commit id`);
    if (this.#trees.has(commit)) return this.#trees.get(commit);
    const tree = new Map();
    for (const entry of this.#git(['ls-tree', '-r', '-z', '--full-tree', commit]).toString('utf8').split('\0')) {
      const match = /^(\d{6}) (\w+) ([0-9a-f]{40,64})\t(.+)$/s.exec(entry);
      if (match && match[2] === 'blob' && (match[1] === '100644' || match[1] === '100755')) tree.set(match[4], match[3]);
    }
    this.#trees.set(commit, tree);
    return tree;
  }
  #read(ids) {
    const wanted = [...new Set(ids.filter(id => id && !this.#texts.has(id)))];
    if (!wanted.length) return;
    const out = this.#git(['cat-file', '--batch'], `${wanted.join('\n')}\n`);
    let at = 0;
    while (at < out.length) {
      const end = out.indexOf(0x0a, at);
      const header = end < 0 ? null : /^([0-9a-f]{40,64}) blob (\d+)$/.exec(out.subarray(at, end).toString('utf8'));
      if (!header) throw new GraphError('git cat-file gave an unreadable entry');
      const size = Number(header[2]);
      this.#texts.set(header[1], out.subarray(end + 1, end + 1 + size).toString('utf8'));
      at = end + 1 + size + 1;
    }
  }
  // Reads, in one batch, every file of the commits that `wanted(rel)` picks.
  prefetch(commits, wanted) {
    this.#read(commits.flatMap(commit => [...this.tree(commit)].filter(([rel]) => wanted(rel)).map(([, id]) => id)));
  }
  // Map rel -> text, or null where the commit has no such file. Checks the deadline even when every
  // text is cached, so a long walk stops in time.
  textsAt(commit, rels) {
    if (globalThis.performance.now() >= this.#deadline) throw new GraphError('it ran out of time');
    const tree = this.tree(commit);
    this.#read(rels.map(rel => tree.get(rel)));
    return new Map(rels.map(rel => [rel, tree.has(rel) ? (this.#texts.get(tree.get(rel)) ?? null) : null]));
  }
  // The tokens of a commit's file, kept by blob id: the other end of a pull request tokenizes only
  // the files that changed. (Where a require lands depends on the commit's other files, so only the
  // tokens are kept, not the edges.)
  tokensOf(commit, rel, text) {
    const id = this.tree(commit).get(rel);
    if (!id) return tokenize(text);
    if (!this.#tokens.has(id)) this.#tokens.set(id, tokenize(text));
    return this.#tokens.get(id);
  }
}

// The files hook code may load, read ahead in the one batch: scripts and JSON outside the tests.
const LIKELY_LOADED = rel => /\.(?:c?js|mjs|json)$/.test(rel) && !rel.startsWith('repo/tests/');

// One commit's files as a reader.
class CommitReader {
  #blobs;
  #commit;
  constructor({ blobs, commit }) {
    this.#blobs = blobs;
    this.#commit = commit;
  }
  get root() { return VIRTUAL_ROOT; }
  isFile(rel) { return this.#blobs.tree(this.#commit).has(rel); }
  readMany(rels) { return this.#blobs.textsAt(this.#commit, rels); }
  tokensOf(rel, text) { return this.#blobs.tokensOf(this.#commit, rel, text); }
}

// ---------------------------------------------------------------------------------------------
// The owner-merge reach: every file a host hook entry loads or starts at one end (working tree or
// commit), walked through the scope file's boundaries (a boundary exempts a subsystem from the
// harness-vocabulary rule, not from the owner's merge). Returns null when that end has no scope file,
// else { reached: Map rel -> chain of files from an entry }. Throws a GraphError when any part cannot
// be read or followed: a scope or hooks file, a missing reached file, or an edge the scope file does
// not declare site by site (by count, for a declaration from before sites).
function ownerReach(reader) {
  const scopeText = reader.readMany([SCOPE]).get(SCOPE);
  if (scopeText === null || scopeText === undefined) {
    if (reader.isFile(SCOPE)) throw new GraphError(`${SCOPE} could not be read`, SCOPE);
    return null;
  }
  let scope;
  try { scope = JSON.parse(scopeText); } catch { throw new GraphError(`${SCOPE} is not readable JSON`, SCOPE); }
  const lists = ['dynamic_requires', 'dynamic_spawns'].map(key => scope?.[key] ?? []);
  if (!isRecord(scope?.hook_files) || !Object.values(scope.hook_files).every(files => Array.isArray(files) && files.every(isText)) || !lists.every(Array.isArray)) {
    throw new GraphError(`${SCOPE} has no readable hook_files, dynamic_requires or dynamic_spawns`, SCOPE);
  }
  const declarations = list => new Map(list.filter(item => isText(item?.file)).map(item => [item.file, item]));
  const [dynamic, dynamicSpawns] = lists.map(declarations);
  const hookFiles = [...new Set(Object.values(scope.hook_files).flat())];
  const texts = reader.readMany(hookFiles);
  const entries = [];
  for (const rel of hookFiles) {
    if (typeof texts.get(rel) !== 'string') throw new GraphError(`${rel}, a hooks file the scope file lists, is missing`, rel);
    const read = hookEntriesOf(rel, texts.get(rel));
    if (read.errors.length) throw new GraphError(read.errors[0], rel);
    entries.push(...read.entries.map(entry => entry.script));
  }
  const nodes = graph(reader, [...new Set(entries)], { dynamic, dynamicSpawns, spawns: true });
  const reached = new Map();
  for (const [rel, node] of nodes) {
    if (node.missing) throw new GraphError(`${rel}, which a hook reaches (${chainTo(nodes, rel).join(' -> ')}), is missing`, rel);
    for (const [found, declared, kind] of [[node.unresolved, dynamic.get(rel), 'dynamic_requires'], [node.unresolvedSpawns, dynamicSpawns.get(rel), 'dynamic_spawns']]) {
      if (!found.length) continue;
      // A declaration lists each site in the walker's own words; one from a commit before sites
      // (a pull request's older merge base) is held to its count, as it was then.
      const problem = !declared ? `${found[0]} cannot be followed and ${kind} does not declare it`
        : Array.isArray(declared.sites) ? siteMismatch(kind, declared, found)
          : declared.count === found.length ? null : `${found[0]} cannot be followed and ${kind} does not declare it`;
      if (problem) throw new GraphError(`${rel}: ${problem}`, rel);
    }
    reached.set(rel, chainTo(nodes, rel));
    for (const data of node.data) if (!reached.has(data) && !nodes.has(data)) reached.set(data, chainTo(nodes, rel, data));
  }
  return { reached, nodes };
}

// Whether a declaration's `sites` are exactly what the walker cannot follow in its file (`found`,
// as many times each): null, or the first difference. A site swapped for another keeps the count but
// not the words, so it fails.
function siteMismatch(kind, declared, found) {
  const left = [...found];
  const gone = [];
  for (const site of declared.sites) {
    const at = left.indexOf(site);
    if (at < 0) gone.push(site);
    else left.splice(at, 1);
  }
  if (gone.length && left.length) return `${kind} ${declared.file} declares ${gone[0]}, but the check finds ${left[0]}`;
  if (left.length) return `${left[0]} cannot be followed and ${kind} does not declare it`;
  if (gone.length) return `${kind} ${declared.file} declares ${gone[0]}, which the check does not find`;
  return null;
}

module.exports = Object.freeze({
  SCOPE, SCRIPT_EXTENSIONS, CommitReader, GitBlobs, GraphError, LIKELY_LOADED, TreeReader,
  chainTo, edgesOf, graph, hookEntriesOf, ownerReach, siteMismatch, tokenize,
});
