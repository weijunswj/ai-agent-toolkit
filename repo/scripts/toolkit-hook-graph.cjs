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
//     join / resolve) of those, and a static ESM import or re-export (`import x from`, `import '...'`,
//     `export ... from`); a required file that is not a script (a JSON file) is reached but not
//     read. A name resolves only through the innermost `const` that binds it with an initializer, alone
//     where it is used; a parameter, a `let`, a destructured name, two bindings at one level or any
//     `var` of that name leaves it unresolved (Bindings). A load call followed by a block is a
//     method definition only where a class or object member can stand (MemberSlots);
//   - a require the scope file declares (`dynamic_requires`: the files it loads);
//   - a node child process, through any call (spawn, a launch helper): node as the call's first
//     argument (any member read of `execPath`, after a name, a call or a group, through a computed
//     key that evaluates to it, a name destructured from an `execPath` key, process read through a
//     computed key the check cannot evaluate, with process as itself, `(process)`, globalThis's,
//     a require of 'node:process' or a name bound to one of those, `process.argv0`,
//     `process.argv[0]` or `.at(0)` (also through a name destructured from an `argv` key), or 'node'
//     or a path to it, by value or through a const)
//     and every script path in its literal argument list (the first item that is not a node flag, and
//     each later item that is a script path); a command interpreter (cmd, sh, PowerShell) given a list
//     holding 'node' starts the scripts after it; fork or new Worker, under any name the file gives
//     them, with such a path;
//   - a child process the scope file declares (`dynamic_spawns`: the scripts it starts).
// What cannot be followed is listed per file, each item in the words a declaration's `sites` must
// repeat: `unresolved` (a load through a name or an expression, require or module.require used as a
// value, destructured or called through call/apply/bind, a createRequire, Module._load, an import
// statement with no module, and a missing file) and `unresolvedSpawns`: a node launch with no literal
// list or no script the evaluation reaches, a main script after a preload the evaluation cannot
// reach, node's path held as a value (a variable, a launch spec, a template) rather than passed to a
// call, node's path read from the process given alone to a call other than a path reader (a launch
// helper's program), fork or Worker of child_process or worker_threads used as a value (a computed
// key, bind, Reflect.apply, a group), npx given a list holding 'node', and a shell command line
// starting node (by value, through a const, joined with + or from a list with join) given to a
// child_process function. Beside a launch spec that holds node's path, the repository scripts it
// names are listed (`specScripts`: its items, a const list it names, and what this file's own calls
// pass in a helper parameter's place), so the scope check can hold that site's declared loads to them.
// Data files: a required file that is not a script is reached; a file read with a file read is not
// followed, but the scope file lists the ones a reached module names by a path from its own folder
// (`data_reads`, which the scope check compares with dataPathsOf: also through a parameter's default
// value or a const list of segments), and the merge walk treats every listed file that is not marked
// ordinary as reached. Accepted gap: a node program reached only through a variable that never held
// node's path (a path from a setting), a shell command line built elsewhere and passed to a helper, a
// spec script another file hands to a helper, fork or Worker through a computed key the check cannot
// evaluate, process.argv destructured as a list, and a data file named other than by a path from the
// reading module's own folder (from the working folder, a setting or a caller's argument, as
// toolkit-cloud-jobs.cjs reads cloud-jobs.json).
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
const NODE_COMMAND = /^\s*(?:"?npx(?:\.cmd)?"?\s+)?"?node(?:\.exe)?"?\s/i;
const NPX_PROGRAM = /(?:^|[\\/])npx(?:\.cmd|\.exe)?$/i;
// Calls that only read node's path as a path (its folder, whether it exists, its text): node's path
// given alone to any other call may be a launch helper's program.
const PATH_READERS = new Set(['dirname', 'basename', 'extname', 'resolve', 'join', 'relative', 'normalize', 'parse', 'isAbsolute', 'toNamespacedPath', 'existsSync', 'statSync', 'lstatSync', 'realpathSync', 'accessSync', 'String', 'stringify']);
// Node flags whose next item is a module loaded before the main script.
const PRELOAD_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader']);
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
    const code = src.charCodeAt(i);
    if (isSpace(code, c)) { i += 1; return false; }
    if (c === '/' && src[i + 1] === '/') { const end = src.indexOf('\n', i); i = end < 0 ? src.length : end; return false; }
    if (c === '/' && src[i + 1] === '*') { const end = src.indexOf('*/', i + 2); i = end < 0 ? src.length : end + 2; return false; }
    if (c === '#' && src[i + 1] === '!' && i === 0) { const end = src.indexOf('\n', i); i = end < 0 ? src.length : end; return false; }
    if (c === '"' || c === "'") { quoted(c); return true; }
    if (c === '`') { template(); return true; }
    if (c === '/' && regexAllowed()) { regex(); return true; }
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
    const punct = (PUNCTUATORS_BY_FIRST.get(c) || []).find(p => src.startsWith(p, i)) || c;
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
const LINE_END = new RegExp(`[\n\r${String.fromCharCode(0x2028, 0x2029)}]`);
class MemberSlots {
  #tokens;
  #source;
  #pairsOf;
  #pairs = null;
  #opens = null;
  #inside = null;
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
  // The innermost open bracket token k sits in, or -1.
  enclosing(k) {
    this.#index();
    return this.#inside[k];
  }
  // `class [Name] [extends ...] {`: back from the brace over names, dots and bracketed groups.
  #classBody(open) {
    const tokens = this.#tokens;
    for (let at = open - 1; at >= 0; at -= 1) {
      const token = tokens[at];
      if (token.type === 'ident' && token.value === 'class' && !['.', '?.'].includes(tokens[at - 1]?.value)) return true;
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
  objectLiteral(open) {
    this.#index();
    const tokens = this.#tokens;
    const before = tokens[open - 1];
    if (!before) return false;
    if (before.type === 'ident') {
      if (ENDS_AT_LINE_END.has(before.value) && LINE_END.test(this.#source.slice(before.at, tokens[open].at))) return false;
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
    const at = context.mayHold(name) ? context.valueAt(name, k) : null;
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
// call, `[]` for a computed key the context cannot evaluate, else the key's value: `p[k]` with
// `const k = 'e'` is `p.e`), the token after each segment, and the token after the chain; or null.
function chainAt(tokens, k, context) {
  const pairs = context.pairs;
  const names = [];
  const ends = [];
  const plain = [];
  const head = tokens[k];
  let at;
  const processAt = processHeadAt(tokens, k, context);
  if (processAt) { names.push('process'); at = processAt; plain.push(false); }
  else if (head?.type === 'ident') { names.push(head.value); at = k + 1; plain.push(true); }
  else if (head?.type === 'punct' && head.value === '(' && pairs.has(k)) { names.push('()'); at = pairs.get(k) + 1; plain.push(false); }
  else return null;
  ends.push(at);
  for (;;) {
    const token = tokens[at];
    // `.at(0)` reads the first item, as `[0]` does.
    if (['.', '?.'].includes(token?.value) && tokens[at + 1]?.value === 'at' && tokens[at + 2]?.value === '(' && tokens[at + 3]?.type === 'number' && tokens[at + 3].value === '0' && tokens[at + 4]?.value === ')') { names.push('0'); at += 5; plain.push(false); }
    else if (['.', '?.'].includes(token?.value) && tokens[at + 1]?.type === 'ident') { names.push(tokens[at + 1].value); at += 2; plain.push(true); }
    else {
      const open = token?.value === '?.' && ['[', '('].includes(tokens[at + 1]?.value) ? at + 1 : at;
      if (tokens[open]?.type !== 'punct' || !['[', '('].includes(tokens[open].value) || !pairs.has(open)) break;
      const close = pairs.get(open);
      const key = tokens[open].value === '[' && close === open + 2 && ['string', 'number'].includes(tokens[open + 1].type);
      // Evaluated where it may give execPath, and after process, where a key it cannot read is flagged.
      const computed = tokens[open].value === '[' && !key && (context.keyed || names[names.length - 1] === 'process') ? evaluate(tokens, open + 1, context) : null;
      names.push(key ? String(tokens[open + 1].value) : computed?.end === close ? computed.value : tokens[open].value === '[' ? '[]' : '()');
      plain.push(key);
      at = close + 1;
    }
    ends.push(at);
  }
  return { names, ends, plain, end: at };
}

// The token after a head that is process other than by its own name, or 0: `(process)`, a group
// around a name bound to process, a require of 'node:process' or 'process', or such a name
// (`const p = process`).
function processHeadAt(tokens, k, context) {
  const head = tokens[k];
  if (!head) return 0;
  const isProcess = token => token?.type === 'ident' && (token.value === 'process' || context.processNames.has(token.value));
  if (head.type === 'punct' && head.value === '(' && isProcess(tokens[k + 1]) && tokens[k + 2]?.value === ')') return k + 3;
  if (head.type !== 'ident') return 0;
  if (head.value === 'require' && tokens[k + 1]?.value === '(' && tokens[k + 2]?.type === 'string' && PROCESS_MODULES.has(tokens[k + 2].value) && tokens[k + 3]?.value === ')') return k + 4;
  return context.processNames.has(head.value) ? k + 1 : 0;
}
const PROCESS_MODULES = new Set(['process', 'node:process']);

// Whether the chain from tokens[k] holds a segment a node read needs (isNodeRead): execPath or process
// as a name or a literal key, a key that may evaluate to execPath, or a name destructured from an
// execPath key at its head. Walked as chainAt walks it, without building it: the callers want only
// node reads, and most chains (`fs.readFileSync(file)`) hold none of these.
function mayReadNode(tokens, k, context) {
  const pairs = context.pairs;
  const head = tokens[k];
  let at;
  if (processHeadAt(tokens, k, context)) return true;
  if (head?.type === 'ident') {
    if (head.value === 'execPath' || head.value === 'process' || context.nodeNames.names.has(head.value) || context.nodeNames.argv.has(head.value)) return true;
    at = k + 1;
  } else if (head?.type === 'punct' && head.value === '(' && pairs.has(k)) at = pairs.get(k) + 1;
  else return false;
  for (;;) {
    const token = tokens[at];
    if ((token?.value === '.' || token?.value === '?.') && tokens[at + 1]?.type === 'ident') {
      if (tokens[at + 1].value === 'execPath' || tokens[at + 1].value === 'process') return true;
      at += 2;
      continue;
    }
    const open = token?.value === '?.' && (tokens[at + 1]?.value === '[' || tokens[at + 1]?.value === '(') ? at + 1 : at;
    if (tokens[open]?.type !== 'punct' || (tokens[open].value !== '[' && tokens[open].value !== '(') || !pairs.has(open)) return false;
    const close = pairs.get(open);
    if (tokens[open].value === '[') {
      const literal = close === open + 2 && (tokens[open + 1].type === 'string' || tokens[open + 1].type === 'number');
      if (literal ? tokens[open + 1].value === 'execPath' || tokens[open + 1].value === 'process' : context.keyed) return true;
    }
    at = close + 1;
  }
}

// The text of a chain's first `count` segments: dotted names when each is a name or a literal key
// (`process.execPath`), else the source text (`load('node:process').execPath`).
function chainText(tokens, k, chain, count = chain.names.length) {
  if (chain.plain.slice(0, count).every(Boolean)) return chain.names.slice(0, count).join('.');
  return tokens.slice(k, chain.ends[count - 1]).map(token => (token.type === 'string' ? `'${token.value}'` : token.value)).join('');
}

// Node's own path read from the process: any member read of `execPath` (`a.execPath`, `a?.['execPath']`,
// `load('node:process').execPath`, `a[k]` with `const k = 'execPath'`), a name destructured from an
// `execPath` key (`nodeNames`), `process.argv0`, `process.argv[0]` or `.at(0)` (also through a name
// destructured from an `argv` key), and process read through a computed key the check cannot
// evaluate (`process[name]`, `process['exec' + 'Path']`, process also as `(process)`, a const holding
// it or a require of 'node:process'), which may be execPath. A plain local named execPath is not one.
// `count`: the chain's first that many names (all of them by default).
function isNodeRead(names, nodeNames, count = names.length) {
  const last = names[count - 1];
  const before = names[count - 2];
  if (count === 1) return nodeNames.names.has(last);
  if (last === 'execPath' || (before === 'process' && last === '[]')) return true;
  if (count === 2 && last === '0' && nodeNames.argv.has(before)) return true;
  if (last !== 'argv0' && !(before === 'argv' && last === '0')) return false;
  for (let at = 0; at < count; at += 1) if (names[at] === 'process') return true;
  return false;
}
// How many leading segments of a chain first make a node read (`process.execPath.trim()`: 2), or 0.
function nodeReadLength(names, nodeNames) {
  for (let count = 1; count <= names.length; count += 1) if (isNodeRead(names, nodeNames, count)) return count;
  return 0;
}

// The names a file destructures from an `execPath` key (`const { execPath } = process`,
// `({ execPath: node } = proc)`) and from an `argv` key (`argv`), and the token indexes of those
// patterns, which are not reads.
function nodeNamesOf(tokens) {
  const names = new Set();
  const argv = new Set();
  const sites = new Set();
  for (let k = 1; k + 1 < tokens.length; k += 1) {
    if (tokens[k].type !== 'ident' || (tokens[k].value !== 'execPath' && tokens[k].value !== 'argv') || !['{', ','].includes(tokens[k - 1].value)) continue;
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
    (tokens[k].value === 'argv' ? argv : names).add(tokens[last].value);
    sites.add(k).add(last);
  }
  return { names, argv, sites };
}

// The names a file binds to process itself: `p = process`, `p = globalThis.process`,
// `p = ` a require of 'node:process' (or 'process').
function processNamesOf(tokens) {
  const names = new Set();
  for (let k = 2; k < tokens.length; k += 1) {
    if (tokens[k - 1].type !== 'punct' || tokens[k - 1].value !== '=' || tokens[k - 2].type !== 'ident') continue;
    let at = k;
    if (tokens[at].value === 'globalThis' && tokens[at + 1]?.value === '.') at += 2;
    let end = 0;
    if (tokens[at].type === 'ident' && tokens[at].value === 'process') end = at + 1;
    else if (tokens[at].value === 'require' && tokens[at + 1]?.value === '(' && tokens[at + 2]?.type === 'string' && PROCESS_MODULES.has(tokens[at + 2].value) && tokens[at + 3]?.value === ')') end = at + 4;
    if (end && !['.', '?.', '[', '('].includes(tokens[end]?.value)) names.add(tokens[k - 2].value);
  }
  return names;
}

// What the expression at tokens[k] names as a program: { kind: 'node' | 'wrapper', text, end }, or null
// (a wrapper is a command interpreter that can start node from its list).
// `context.reads`: the file reads node's path somewhere (else no chain can be one); `context.programs`:
// it names node or a shell somewhere (else no value can be one).
function programAt(tokens, k, context) {
  const chain = context.reads && mayReadNode(tokens, k, context) ? chainAt(tokens, k, context) : null;
  if (chain && isNodeRead(chain.names, context.nodeNames)) return { kind: 'node', read: true, text: chainText(tokens, k, chain), end: chain.end };
  if (!context.programs) return null;
  const value = evaluate(tokens, k, context);
  if (!value) return null;
  if (NODE_PROGRAM.test(value.value)) return { kind: 'node', text: shown(tokens, k), end: value.end };
  if (SHELL_PROGRAM.test(value.value)) return { kind: 'wrapper', text: shown(tokens, k), end: value.end };
  if (NPX_PROGRAM.test(value.value)) return { kind: 'npx', text: shown(tokens, k), end: value.end };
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

// A path segment that names node or a shell, anywhere in a text: every value a path expression can
// give is built from a file's string literals and its own path, segment by segment, so a file with no
// such segment, no node command line and no ' node ' word can name no node program (the launch reader
// below skips it).
const PROGRAM_SEGMENT = /(?:^|[\\/])(?:node|cmd|sh|bash|zsh|dash|pwsh|powershell|env)(?:\.exe)?(?:$|[\\/])/i;
// Every program word holds one of these (bash, zsh, dash, pwsh and powershell hold sh): a quick
// first test for the many strings that hold none.
const PROGRAM_PART = /node|cmd|sh|env/i;
const namesProgram = value => PROGRAM_PART.test(value) && (PROGRAM_SEGMENT.test(value) || NODE_COMMAND.test(value) || NODE_PROGRAM.test(value.trim()));

// The bracket pairs, bindings and node names of one file, each built on first use: most files load
// only literal paths and start no node process, and need none of them.
class FileContext {
  #tokens;
  #pairs = null;
  #bindings = null;
  #nodeNames = null;
  #processNames = null;
  #assigned = null;
  constructor({ tokens, dir, file, reads, keyed, programs, defaults = false }) {
    this.#tokens = tokens;
    this.dir = dir;
    this.file = file;
    this.reads = reads;
    this.keyed = keyed;
    this.programs = programs;
    this.defaults = defaults;
  }
  // Where a name's value starts at token `use`: its const, or, where `defaults` is set (the data
  // reader), a parameter's default value.
  valueAt(name, use) {
    const at = this.bindings.valueAt(name, use);
    return at === null && this.defaults ? this.bindings.defaultAt(name, use) : at;
  }
  get pairs() { return (this.#pairs ??= matchedBrackets(this.#tokens)); }
  get bindings() { return (this.#bindings ??= new Bindings(this.#tokens, this.pairs)); }
  get nodeNames() { return (this.#nodeNames ??= this.reads ? nodeNamesOf(this.#tokens) : { names: new Set(), argv: new Set(), sites: new Set() }); }
  get processNames() { return (this.#processNames ??= this.reads ? processNamesOf(this.#tokens) : new Set()); }
  // Whether a name is ever followed by `=` in the file: only such a name can be a const holding a
  // value, so any other name resolves to nothing without building the bindings.
  mayHold(name) {
    if (!this.#assigned) {
      this.#assigned = new Set();
      const tokens = this.#tokens;
      for (let k = 0; k + 1 < tokens.length; k += 1) if (tokens[k].type === 'ident' && tokens[k + 1].value === '=' && tokens[k + 1].type === 'punct') this.#assigned.add(tokens[k].value);
    }
    return this.#assigned.has(name);
  }
}

// What a file holds that the slower readers need: a read of node's path (an execPath, argv0 or argv
// token, process read through a computed key, or process reached other than by its name: a
// 'process' string, `(process)`, globalThis, a name bound to it), a string that may be such a key
// (`keyed`), a fork or Worker word, child_process or worker_threads required, and a string naming
// node or a shell (or a folder that does).
function featuresOf(tokens, dir, file) {
  let reads = false;
  let keyed = false;
  let forks = false;
  let workers = false;
  let childProcess = false;
  let workerThreads = false;
  // path.resolve of relative parts starts from the working folder.
  let programs = PROGRAM_SEGMENT.test(dir) || PROGRAM_SEGMENT.test(file) || PROGRAM_SEGMENT.test(process.cwd());
  for (let k = 0; k < tokens.length; k += 1) {
    const { type, value } = tokens[k];
    if (type === 'string' || type === 'template') {
      if (value.includes('execPath') || value.includes('argv')) reads = keyed = true;
      else if (PROCESS_MODULES.has(value)) reads = true;
      // Only a require's argument can name child_process or worker_threads (as ownedBy reads them).
      if (tokens[k - 1]?.value === '(' && tokens[k - 2]?.value === 'require') {
        if (value.includes('child_process')) childProcess = true;
        else if (value.includes('worker_threads')) workerThreads = true;
      } else if (value === 'fork') forks = true;
      else if (value === 'Worker') workers = true;
      if (!programs && namesProgram(value)) programs = true;
    } else if (type === 'ident') {
      if (value === 'execPath' || value === 'argv0' || value === 'argv' || value === 'globalThis') reads = true;
      else if (value === 'process') {
        const next = tokens[k + 1]?.value;
        if (next === '[' || (next === '?.' && tokens[k + 2]?.value === '[') || (next === ')' && tokens[k - 1]?.value === '(')
          || (tokens[k - 1]?.value === '=' && tokens[k - 1].type === 'punct' && !['.', '?.', '(', '['].includes(next))) reads = true;
      } else if (value === 'fork') forks = true;
      else if (value === 'Worker') workers = true;
    }
  }
  return { reads, keyed, forks, workers, childProcess, workerThreads, programs };
}

// What one script loads: the repository scripts it requires or imports (`loads`), the other files it
// requires (`data`), the scripts it starts as node child processes (`spawned`), what cannot be
// followed (`unresolved` for loads, `unresolvedSpawns` for child processes), and the repository
// scripts a launch spec that holds node's path as a value names beside it (`specScripts`, which the
// scope check compares with that site's declared loads).
function edgesOf(reader, rel, source, tokens = tokenize(source)) {
  const file = path.join(reader.root, rel);
  const dir = path.dirname(file);
  const features = featuresOf(tokens, dir, file);
  const context = new FileContext({ tokens, dir, file, ...features });
  const loads = new Set();
  const data = new Set();
  const spawned = new Set();
  const specScripts = new Set();
  const unresolved = [];
  const unresolvedSpawns = [];
  const forks = features.forks ? aliasesOf(tokens, 'fork') : new Set(['fork']);
  const workers = features.workers ? aliasesOf(tokens, 'Worker') : new Set(['Worker']);
  // A method definition, not a call: name(x) { ... } where a class or object member can stand.
  const members = new MemberSlots(tokens, source, () => context.pairs);
  const definition = k => members.definitionAt(k);
  for (let k = 0; k + 1 < tokens.length; k += 1) {
    const token = tokens[k];
    // fork or Worker read through a literal computed key of child_process or worker_threads.
    if (token.type === 'string' && (token.value === 'fork' || token.value === 'Worker') && tokens[k - 1]?.value === '[' && tokens[k + 1].value === ']'
      && ownedBy(k - 2, token.value === 'fork' ? features.childProcess : features.workerThreads, token.value === 'fork' ? 'child_process' : 'worker_threads')) {
      unresolvedSpawns.push(`${token.value} used as a value (${windowOf(k - 2, k + 3)}) starts a script the check cannot follow`);
      continue;
    }
    if (token.type !== 'ident') continue;
    const member = ['.', '?.'].includes(tokens[k - 1]?.value);
    // require used other than as a call: held in a name, passed on, destructured, or called through
    // call/apply/bind; module.require alike.
    if (token.value === 'require' && (!member || tokens[k - 2]?.value === 'module') && tokens[k + 1].value !== '(') {
      const key = ['{', ','].includes(tokens[k - 1]?.value) && tokens[k + 1].value === ':';
      const read = tokens[k + 1].value === '.' && !['call', 'apply', 'bind'].includes(tokens[k + 2]?.value);
      if (key && destructured(k)) unresolved.push(`require used as a value (${shown(tokens, enclosingBrace(k), 8)}) loads what the check cannot follow`);
      else if (!key && !read) unresolved.push(`require used as a value (${shown(tokens, Math.max(0, k - 2))}) loads what the check cannot follow`);
      continue;
    }
    // Node's own loader called directly (Module._load).
    if (token.value === '_load' && member && tokens[k + 1].value === '(') {
      unresolved.push(`_load(${shown(tokens, k + 2, SITE_TOKENS)}) loads what the check cannot follow`);
      continue;
    }
    // Static ESM imports and re-exports: `import x from './a.js'`, `import './a.js'`,
    // `export { y } from './a.js'`, `export * from './a.js'`.
    const spec = (token.value === 'import' || token.value === 'export') && !member ? staticImport(k) : null;
    if (spec !== null) {
      if (spec === undefined) unresolved.push(`an import statement (${shown(tokens, k + 1)}) names no module the check can follow`);
      else load('import', spec);
      continue;
    }
    // fork or Worker used other than as a call of its name: bound, applied, passed on or wrapped.
    if ((features.forks || features.workers) && (forks.has(token.value) || workers.has(token.value))) {
      const kind = forks.has(token.value) ? 'fork' : 'Worker';
      if (valueUse(k, kind)) { unresolvedSpawns.push(`${kind} used as a value (${windowOf(member ? k - 2 : k, k + 3)}) starts a script the check cannot follow`); continue; }
    }
    if (tokens[k + 1].value !== '(' || tokens[k - 1]?.value === 'function') continue;
    if (token.value === 'require' || (token.value === 'import' && !member)) {
      if (definition(k)) continue;
      const argument = evaluate(tokens, k + 2, context);
      if (!argument || tokens[argument.end]?.value !== ')') {
        unresolved.push(`${token.value}(${shown(tokens, k + 2, SITE_TOKENS)})`);
        continue;
      }
      load(token.value, argument.value);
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
  // A file that reads node's path nowhere and names no node or shell program has none of these.
  const covered = new Set();
  const cover = (from, to) => { for (let at = from; at < to; at += 1) covered.add(at); };
  for (let k = 0; (context.reads || context.programs) && k < tokens.length; k += 1) {
    const callee = calleeOf(tokens, k);
    const line = context.programs && PROCESS_RUNNERS.has(callee) ? commandLine(k) : null;
    if (line) {
      unresolvedSpawns.push(`${callee}(${line}) is a shell command line the check cannot follow`);
      continue;
    }
    const program = callee ? programAt(tokens, k, context) : null;
    if (program) {
      cover(k, program.end);
      const after = tokens[program.end]?.value;
      if (after === ')') {
        // Node's path read from the process, alone, is a path to a path reader; to any other call it may
        // be a launch helper's program. The word 'node' alone is a name (which('node')).
        if (program.read && !PATH_READERS.has(callee)) unresolvedSpawns.push(`${program.text} given alone to ${callee}(...) starts node with a script the check cannot follow`);
        continue;
      }
      if (after === ',' && program.kind === 'node') { launched(callee, program.text, program.end + 1); continue; }
      if (after === ',' && program.kind === 'wrapper' && tokens[program.end + 1]?.value === '[') { shellList(callee, program.end + 2); continue; }
      if (after === ',' && program.kind === 'npx' && tokens[program.end + 1]?.value === '[') { npxList(callee, program.text, program.end + 2); continue; }
      if (program.kind === 'node') { unresolvedSpawns.push(`${program.text} in ${callee}(...) with no argument list starts node with a script the check cannot follow`); continue; }
    }
    // Node's path read anywhere but as a launch's program or a lone call argument, from the head of
    // its chain (a name, or a group not called); an object key and a destructuring pattern are not reads.
    if (!context.reads || covered.has(k) || context.nodeNames.sites.has(k)) continue;
    const before = tokens[k - 1];
    const head = tokens[k].type === 'ident' ? !['.', '?.'].includes(before?.value)
      : tokens[k].value === '(' && tokens[k].type === 'punct' && !(before?.type === 'ident' && !CONTROL_WORDS.has(before.value)) && ![')', ']'].includes(before?.value);
    if (!head || (['{', ','].includes(before?.value) && tokens[k + 1]?.value === ':')) continue;
    const chain = mayReadNode(tokens, k, context) ? chainAt(tokens, k, context) : null;
    const count = chain ? nodeReadLength(chain.names, context.nodeNames) : 0;
    if (!count) continue;
    cover(k, chain.ends[count - 1]);
    unresolvedSpawns.push(`${chainText(tokens, k, chain, count)} held as a value (${shown(tokens, Math.max(0, k - 3))}) starts node with a script the check cannot follow`);
    specScriptsAt(k);
  }
  // Any other member read of execPath (after a template, a string or an array): flagged, never silent.
  for (let k = 1; context.reads && k < tokens.length; k += 1) {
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
  return { loads: [...loads].sort(), data: [...data].sort(), spawned: [...spawned].sort(), unresolved, unresolvedSpawns, specScripts: [...specScripts].sort() };

  // A load of `spec` (a require, a dynamic or static import): a repository script, a repository data
  // file, or a missing one.
  function load(kind, spec) {
    const local = path.isAbsolute(spec) || spec.startsWith('./') || spec.startsWith('../');
    if (!local) return;
    const found = resolveTarget(reader, path.isAbsolute(spec) ? spec : path.resolve(context.dir, spec));
    if (found.problem) { unresolved.push(`${kind}('${spec}') ${found.problem}`); return; }
    if (SCRIPT_EXTENSIONS.includes(path.extname(found.target))) loads.add(found.target);
    else data.add(found.target);
  }
  // The module a static import or re-export at tokens[k] names; null when it is none (a local
  // export, import.meta, an `import` key), undefined when an import statement names none.
  function staticImport(k) {
    const isImport = tokens[k].value === 'import';
    const next = tokens[k + 1];
    if (isImport && next.type === 'string') return next.value;
    if (!(next.type === 'punct' ? next.value === '{' || next.value === '*' : isImport && next.type === 'ident')) return null;
    for (let at = k + 1; tokens[at];) {
      const item = tokens[at];
      if (item.type === 'ident' && item.value === 'from' && tokens[at + 1]?.type === 'string') return tokens[at + 1].value;
      if (item.type === 'punct' && item.value === '{') { at = (context.pairs.get(at) ?? tokens.length) + 1; continue; }
      if (item.type === 'ident' || item.value === ',' || item.value === '*') { at += 1; continue; }
      break;
    }
    return isImport ? undefined : null;
  }
  // Whether fork or Worker (or a name the file gives them) at tokens[k] is used other than called by
  // its name: a member of child_process or worker_threads, or a bare name where the file names that
  // module, that is not a key, a destructured or assigned name, an alias a later call is followed
  // through (`const start = cp.fork;`), or a Worker after new.
  function valueUse(k, kind) {
    const next = tokens[k + 1].value;
    const before = tokens[k - 1]?.value;
    if (next === '(' || next === '=' || next === ':') return false;
    if (['{', ',', ':'].includes(before) && ['}', ','].includes(next)) return false;
    if (kind === 'Worker' && newBefore(k)) return false;
    const named = kind === 'fork' ? features.childProcess : features.workerThreads;
    if (!['.', '?.'].includes(before)) return named;
    if (!ownedBy(k - 2, named, kind === 'fork' ? 'child_process' : 'worker_threads')) return false;
    return !(tokens[k - 3]?.value === '=' && tokens[k - 4]?.type === 'ident' && [';', ',', ')'].includes(next));
  }
  // Whether tokens[at] is child_process or worker_threads (`module`): a name bound to its require,
  // or the require call itself.
  function ownedBy(at, named, module) {
    const owner = tokens[at];
    if (!named || !owner) return false;
    if (owner.type === 'punct' && owner.value === ')') return tokens[at - 1]?.type === 'string' && tokens[at - 1].value.includes(module) && tokens[at - 2]?.value === '(' && tokens[at - 3]?.value === 'require';
    if (owner.type !== 'ident') return false;
    for (let k = 2; k + 3 < tokens.length; k += 1) {
      if (tokens[k].value === 'require' && tokens[k + 1].value === '(' && tokens[k + 2].type === 'string' && tokens[k + 2].value.includes(module) && tokens[k - 1].value === '=' && tokens[k - 2].value === owner.value) return true;
    }
    return false;
  }
  // The source text of tokens[from] up to tokens[to], strings quoted.
  function windowOf(from, to) {
    return tokens.slice(Math.max(0, from), to).map(item => (item.type === 'string' ? `'${item.value}'` : item.value)).join('');
  }
  // The `{` a token sits directly inside, or -1.
  function enclosingBrace(k) {
    let depth = 0;
    for (let at = k - 1; at >= 0; at -= 1) {
      const value = tokens[at].type === 'punct' ? tokens[at].value : '';
      if ([')', ']', '}'].includes(value)) depth += 1;
      else if (['(', '['].includes(value)) { if (depth === 0) return -1; depth -= 1; }
      else if (value === '{') { if (depth === 0) return at; depth -= 1; }
    }
    return -1;
  }
  // Whether the key at tokens[k] is in a destructuring pattern (`{ require: r } = module`).
  function destructured(k) {
    const open = enclosingBrace(k);
    return open >= 0 && tokens[(context.pairs.get(open) ?? tokens.length) + 1]?.value === '=';
  }

  // The repository scripts named in the launch spec (an object or array literal) that holds node's
  // path at tokens[k]: every item or value in it that evaluates to one, nested lists included, the
  // items of a const list it names (`args: ARGS`, `...ARGS`, `Object.freeze([...])` too), and, for a
  // plain parameter of a helper this file calls, each call's argument in that place.
  function specScriptsAt(k) {
    const open = members.enclosing(k);
    if (open < 0 || !(tokens[open].value === '[' || (tokens[open].value === '{' && members.objectLiteral(open)))) return;
    specScriptsIn(open + 1, context.pairs.get(open) ?? tokens.length, 0);
  }
  function specScriptsIn(from, to, depth) {
    for (let at = from; at < to; at += 1) {
      const item = evaluate(tokens, at, context);
      if (item) {
        if ([',', ']', '}', ')'].includes(tokens[item.end]?.value)) specScript(item.value);
        continue;
      }
      const name = tokens[at];
      if (depth > 2 || name.type !== 'ident' || ['.', '?.'].includes(tokens[at - 1]?.value) || ['.', '?.', '(', ':'].includes(tokens[at + 1]?.value)) continue;
      const bound = context.mayHold(name.value) ? context.bindings.valueAt(name.value, at) : null;
      const list = bound === null ? null : listAt(bound);
      if (list) { specScriptsIn(list[0] + 1, list[1], depth + 1); continue; }
      const param = context.bindings.paramAt(name.value, at);
      if (param) for (const value of argumentsOf(param)) specScript(value);
    }
  }
  function specScript(value) {
    if (!path.isAbsolute(value)) return;
    const found = resolveTarget(reader, value);
    if (found.target && SCRIPT_EXTENSIONS.includes(path.extname(found.target))) specScripts.add(found.target);
  }
  // The [open, close] of the list literal a const's value starts with at tokens[at] (also inside
  // Object.freeze(...)), or null.
  function listAt(at) {
    const open = tokens[at].value === 'Object' && tokens[at + 1]?.value === '.' && tokens[at + 2]?.value === 'freeze' && tokens[at + 3]?.value === '(' ? at + 4 : at;
    if (tokens[open]?.type !== 'punct' || tokens[open].value !== '[' || !context.pairs.has(open)) return null;
    return [open, context.pairs.get(open)];
  }
  // The values the file's own calls of a function pass in a parameter's place ({ name, index }):
  // `name(...)` or `x.name(...)` that is not its definition, each argument the check can evaluate.
  function argumentsOf({ name, index }) {
    const values = [];
    for (let k = 0; k + 1 < tokens.length; k += 1) {
      if (tokens[k].type !== 'ident' || tokens[k].value !== name || tokens[k + 1].value !== '(' || tokens[k - 1]?.value === 'function' || definition(k)) continue;
      let at = k + 2;
      for (let place = 0; place < index && at > 0; place += 1) at = skipItem(at);
      if (at < 0 || tokens[at]?.value === ')') continue;
      const value = evaluate(tokens, at, context);
      if (value && [',', ')'].includes(tokens[value.end]?.value)) values.push(value.value);
    }
    return values;
  }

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
    // A list starting with node (or npx) joined into one line: `['node', t].join(' ')`.
    if (token.type === 'punct' && token.value === '[') {
      const close = context.pairs.get(k);
      const first = close === undefined || tokens[close + 1]?.value !== '.' || tokens[close + 2]?.value !== 'join' ? null : evaluate(tokens, k + 1, context);
      if (first && (NODE_PROGRAM.test(first.value.trim()) || NPX_PROGRAM.test(first.value.trim()))) return shown(tokens, k, SITE_TOKENS);
    }
    if ((token.type === 'string' || token.type === 'template') && NODE_COMMAND.test(token.value)) return `'${token.value.slice(0, 40)}...'`;
    if ((token.type === 'string' || token.type === 'template') && NODE_PROGRAM.test(token.value.trim()) && tokens[k + 1]?.value === '+') return shown(tokens, k, SITE_TOKENS);
    if (token.type === 'ident' && tokens[k + 1]?.value !== '.' && !['.', '?.'].includes(tokens[k - 1]?.value)) {
      const at = context.mayHold(token.value) ? context.bindings.valueAt(token.value, k) : null;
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
  // npx given a literal list holding 'node' starts node through a package runner: flagged.
  function npxList(callee, program, at) {
    const close = context.pairs.get(at - 1) ?? tokens.length;
    for (let item = at; item < close; item += 1) {
      const value = evaluate(tokens, item, context);
      if (value && NODE_PROGRAM.test(value.value.trim())) { unresolvedSpawns.push(`${callee}(${program}, [${shown(tokens, at, SITE_TOKENS)}]) starts node through npx, which the check cannot follow`); return; }
    }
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
  // The scripts a node argument list names from tokens[at]; false when it names none. After a
  // preload (`-r`, `--require`, `--import`, a loader) and its module, the main script is owed: an
  // item there the check cannot evaluate is flagged.
  function scriptsFrom(callee, at) {
    const list = at;
    let seen = false;
    let preload = false;
    let owed = false;
    const owedFlag = () => unresolvedSpawns.push(`${callee}(..., [${shown(tokens, list, SITE_TOKENS)}]) names a main script after a preload the check cannot follow`);
    while (tokens[at] && tokens[at].value !== ']') {
      if (tokens[at].value === '...') { if (owed) owedFlag(); break; }
      const item = evaluate(tokens, at, context);
      if (!item || ![',', ']'].includes(tokens[item.end]?.value)) {
        if (!seen) break;
        if (owed) { owedFlag(); owed = false; }
        preload = false;
        at = skipItem(at);
        if (at < 0) break;
        continue;
      }
      if (item.value.startsWith('-')) preload = PRELOAD_FLAGS.has(item.value);
      else {
        if (!seen) started(callee, item.value);
        else if (path.isAbsolute(item.value) && SCRIPT_EXTENSIONS.includes(path.extname(item.value))) started(callee, item.value);
        seen = true;
        owed = preload;
        preload = false;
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

// The repository data files (not scripts) a file names by a path: path.join / path.resolve (or bare
// join / resolve) of `__dirname`, `__filename` and literals, directly or through a const, as edgesOf
// evaluates a load's argument, a const list of segments spread into it (`...SEGMENTS`, also inside
// Object.freeze), and a root the file does not fix (a parameter, its default, a caller's argument)
// followed by a repository path of at least two segments (`path.join(root, 'repo/contracts/x.json')`).
// A sorted list of repository paths. The hook scope check holds the files a reached module names to
// the scope file's `data_reads`; the merge walk reads only that list, so it stays as fast as before.
function dataPathsOf(reader, rel, source, tokens = tokenize(source)) {
  const file = path.join(reader.root, rel);
  const context = new FileContext({ tokens, dir: path.dirname(file), file, reads: false, keyed: false, programs: false, defaults: true });
  const found = new Set();
  for (let k = 0; k + 1 < tokens.length; k += 1) {
    const token = tokens[k];
    if (token.type !== 'ident' || ['.', '?.'].includes(tokens[k - 1]?.value)) continue;
    const open = token.value === 'path' ? (tokens[k + 1].value === '.' && ['join', 'resolve'].includes(tokens[k + 2]?.value) && tokens[k + 3]?.value === '(' ? k + 3 : 0)
      : ['join', 'resolve'].includes(token.value) && tokens[k + 1].value === '(' ? k + 1 : 0;
    if (!open) continue;
    const target = dataPathAt(tokens, open, context, reader);
    if (target === null || SCRIPT_EXTENSIONS.includes(path.extname(target))) continue;
    if (reader.isFile(target)) found.add(target);
  }
  return [...found].sort();
}

// The repository path a join or resolve call's arguments from tokens[open] (its `(`) name, or null.
function dataPathAt(tokens, open, context, reader) {
  const parts = [];
  let at = open + 1;
  while (tokens[at] && tokens[at].value !== ')') {
    let end;
    if (tokens[at].value === '...' && tokens[at + 1]?.type === 'ident') {
      const items = segmentsOf(tokens, at + 1, context);
      if (!items) return null;
      parts.push(...items);
      end = at + 2;
    } else {
      const part = evaluate(tokens, at, context);
      if (!part) return null;
      parts.push(part.value);
      end = part.end;
    }
    if (tokens[end]?.value === ',') at = end + 1;
    else if (tokens[end]?.value === ')') at = end;
    else return null;
  }
  if (!tokens[at] || !parts.length) return null;
  const value = tokens[open - 1].value === 'join' ? path.join(...parts) : path.resolve(...parts);
  if (!path.isAbsolute(value)) return null;
  const target = posix(path.relative(reader.root, value));
  return target === '' || target.startsWith('../') || path.isAbsolute(target) ? null : target;
}

// The string items of the const list a name at tokens[k] holds (`['a', 'b']` or
// `Object.freeze(['a', 'b'])`), or null.
function segmentsOf(tokens, k, context) {
  const at = context.mayHold(tokens[k].value) ? context.valueAt(tokens[k].value, k) : null;
  if (at === null) return null;
  const open = tokens[at].value === 'Object' && tokens[at + 1]?.value === '.' && tokens[at + 2]?.value === 'freeze' && tokens[at + 3]?.value === '(' ? at + 4 : at;
  if (tokens[open]?.value !== '[' || tokens[open].type !== 'punct') return null;
  const items = [];
  for (let item = open + 1; tokens[item] && tokens[item].value !== ']';) {
    const value = evaluate(tokens, item, context);
    if (!value || ![',', ']'].includes(tokens[value.end]?.value)) return null;
    items.push(value.value);
    item = tokens[value.end].value === ',' ? value.end + 1 : value.end;
  }
  return items;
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
      const node = stops.has(rel) ? { loads: [], data: [], spawned: [], unresolved: [], unresolvedSpawns: [], specScripts: [] }
        : typeof text !== 'string' ? { loads: [], data: [], spawned: [], unresolved: ['the file is missing'], unresolvedSpawns: [], specScripts: [], missing: true }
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
// GraphError. `until` sets the deadline later, so a caller can list trees before the walk's clock.
class GitBlobs {
  #cwd;
  #deadline;
  #entries = new Map();
  #trees = new Map();
  #texts = new Map();
  #tokens = new Map();
  constructor({ cwd, deadline = Infinity }) {
    this.#cwd = cwd;
    this.#deadline = deadline;
  }
  until(deadline) { this.#deadline = deadline; }
  #git(args, input) {
    const left = this.#deadline - globalThis.performance.now();
    if (left <= 0) throw new GraphError('it ran out of time');
    const run = spawnSync('git', args, { cwd: this.#cwd, input, windowsHide: true, maxBuffer: 512 * 1024 * 1024, ...(Number.isFinite(left) ? { timeout: Math.ceil(left) } : {}) });
    if (run.error?.code === 'ETIMEDOUT' || (run.signal && globalThis.performance.now() >= this.#deadline)) throw new GraphError('it ran out of time');
    if (run.error || run.status !== 0) throw new GraphError(`git ${args[0]} failed`);
    return run.stdout;
  }
  // Every entry of the commit's tree, links and submodules included: Map rel -> { mode, id }, which
  // two commits' changed paths are compared by (as `git diff --no-renames` lists them).
  entries(commit) {
    if (!/^[0-9a-f]{7,64}$/i.test(String(commit))) throw new GraphError(`${commit} is not a commit id`);
    if (this.#entries.has(commit)) return this.#entries.get(commit);
    const entries = new Map();
    for (const entry of this.#git(['ls-tree', '-r', '-z', '--full-tree', commit]).toString('utf8').split('\0')) {
      const match = /^(\d{6}) (\w+) ([0-9a-f]{40,64})\t(.+)$/s.exec(entry);
      if (match) entries.set(match[4], { mode: match[1], id: match[3] });
    }
    this.#entries.set(commit, entries);
    return entries;
  }
  // The commit's plain and executable files: Map rel -> blob id. A link or a submodule is no file the
  // walker reads.
  tree(commit) {
    if (this.#trees.has(commit)) return this.#trees.get(commit);
    const tree = new Map();
    for (const [rel, { mode, id }] of this.entries(commit)) if (mode === '100644' || mode === '100755') tree.set(rel, id);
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
  // Reads, in one batch, every file of the commits that `wanted(rel, commit)` picks.
  prefetch(commits, wanted) {
    this.#read(commits.flatMap(commit => [...this.tree(commit)].filter(([rel]) => wanted(rel, commit)).map(([, id]) => id)));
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

// The files hook code may load, read ahead in the one batch: every script and JSON file, the tests'
// too (hooks reach test helpers and a declared test), so the walk starts no git process of its own.
const LIKELY_LOADED = rel => /\.(?:c?js|mjs|json)$/.test(rel);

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
// else { reached: Map rel -> chain of files from an entry, nodes, reads }: `reads` maps each data file
// the scope file's `data_reads` lists, other than an ordinary one, to its chain through its first
// reached reader (the file alone when no reader is reached). Throws a GraphError when any part cannot
// be read or followed: a scope or hooks file, a data_reads list or item without a file, a missing
// reached file, or an edge the scope file does not declare site by site (by count, for a declaration
// from before sites).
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
  const dataReads = scope?.data_reads ?? [];
  if (!Array.isArray(dataReads) || !dataReads.every(item => isText(item?.file))) throw new GraphError(`${SCOPE} has a data_reads list or item without a file`, SCOPE);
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
  // Only an item marked ordinary (exactly true) stays out: anything else waits for the owner.
  const reads = new Map();
  for (const item of dataReads) {
    if (item.ordinary === true || reads.has(item.file)) continue;
    const reader = (Array.isArray(item.readers) ? item.readers : []).find(rel => nodes.has(rel));
    reads.set(item.file, reader ? chainTo(nodes, reader, item.file) : [item.file]);
  }
  return { reached, nodes, reads };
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
  chainTo, dataPathsOf, edgesOf, graph, hookEntriesOf, ownerReach, siteMismatch, tokenize,
});
