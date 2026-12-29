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
//     computed key the check cannot evaluate, with process as itself, `(process)`, globalThis's (by a
//     dot, `?.` or a literal key, or destructured from globalThis), a require of 'node:process' or a
//     name bound to one of those, `process.argv0`, `process.argv[0]` or `.at(0)` (also through a name
//     destructured from an `argv` key), or 'node' or a path to it, by value or through a const)
//     and every script path in its literal argument list (the first item that is not a node flag, each
//     later item that is a script path, a preload's module, also given as one `--import=module` item,
//     and the main script after it); a command interpreter (cmd, sh, PowerShell) given a list holding
//     'node' starts the scripts after it; fork or new Worker, under any name the file gives them (an
//     ESM import's `as` name too, also of a string import name), with such a path;
//   - a preload set in a launch's options or environment: each module an `execArgv` list (a literal or
//     a const one) or a `NODE_OPTIONS` value preloads, as an object literal's key or a member set;
//   - a child process the scope file declares (`dynamic_spawns`: the scripts it starts).
// What cannot be followed is listed per file, each item in the words a declaration's `sites` must
// repeat: `unresolved` (a load through a name or an expression, require or module.require used as a
// value, destructured or called through call/apply/bind, `module['require']`, a createRequire,
// Module._load called or used as a value (held, destructured or read through a literal key), an
// import statement with no module, a place that can be read two ways or that a misread slash could hide,
// and a missing file) and `unresolvedSpawns`: a node launch with no
// literal list or no script the evaluation reaches, a main script or preload the evaluation cannot
// reach or that is relative to the working folder, a preload setting it cannot evaluate, node's path
// held as a value (a variable, a launch spec, a template) rather than passed to a call, node's path
// read from the process given alone to a call other than a path reader (a launch helper's program),
// fork or Worker of child_process or worker_threads (taken by require or by an ESM import) used as a
// value (a computed key, bind, Reflect.apply, a group, a value in an object literal, a member set) or
// handed on by an export (a clause, `export const run = cp.fork`, or `export * from` either module by
// name), child_process or worker_threads itself handed on whole, by a name that holds it or as
// its require gives it (exported, returned, an arrow's value, assigned to a member, a branch of a
// conditional or of `||`, spread, yielded, passed to a call, put in a list, an object literal or a class
// field, in a group or a sequence, awaited; also `export { default } from` it) or taken by a dynamic import
// no name holds whole (also one read through `.then`), npx, or any program a child_process function is given,
// with a list naming node (literal or held in a const), and a shell command line that names node in any of
// its commands (`cd x && node t`, `cross-env A=1 node t`, a path to node, a quoted part), unless its program
// is one the forms module lists as never running its arguments (`echo`, `git log`; for a quoted part, every
// one of the line), given to a child_process function by value, through a const, joined with + from texts any
// of which starts node, or from a list with join, directly or held in a const. Beside a launch spec that holds node's path, the repository scripts it
// names are listed (`specScripts`: its items, a const list it names, and what this file's own calls
// pass in a helper parameter's place), so the scope check can hold that site's declared loads to them.
// Data files: a required file that is not a script is reached; a file read with a file read is not
// followed, but the scope file lists the ones a reached module names by a path from its own folder
// (`data_reads`, which the scope check compares with dataPathsOf: also through a parameter's default
// value or a const list of segments), and the merge walk treats every listed file that is not marked
// ordinary as reached. What is neither followed nor flagged is listed as known gaps in the forms module.
//
// Failure: ownerReach throws a GraphError (with the file it stopped at) when the scope file, a hooks
// file or a reached module cannot be read or followed (one nested too deep to check included), or the
// deadline passes; callers treat that as "every module a hook loads is unknown" and wait for the owner.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { MemberSlots, isMark, isWord, matchedBrackets, tokenize } = require('./toolkit-js-tokens.cjs');
const { GivenTexts, NODE_NAMED, PRELOAD_FLAGS, PROCESS_MODULES, PROCESS_RUNNERS, SITE_TOKENS, aliasesOf, calleeOf, clauseOf, endsCommand, featuresOf, listStartsNode, moduleNamesOf, namesNodeText, nodeNamesOf, plainOptions, preloadsIn, preloadsOf, processNamesOf, readList, shown, startsNode } = require('./toolkit-hook-graph-forms.cjs');
const { Bindings, CONTROL_WORDS } = require('./toolkit-hook-graph-bindings.cjs');

const SCOPE = 'repo/contracts/hooks/hook-scope.json';
const SCRIPT_EXTENSIONS = Object.freeze(['.cjs', '.js', '.mjs']);
// Node by name or by a path to it, and the shells a launch list can start node through.
const NODE_PROGRAM = /(?:^|[\\/])node(?:\.exe)?$/i;
// NODE_OPTIONS in any letter case: node on Windows reads the variable so.
const NODE_OPTIONS_NAME = /^node_options$/i;
const SHELL_PROGRAM = /(?:^|[\\/])(?:cmd|sh|bash|zsh|dash|pwsh|powershell|env)(?:\.exe)?$/i;
const NPX_PROGRAM = /(?:^|[\\/])npx(?:\.cmd|\.exe)?$/i;
// The modules whose fork or Worker starts a script: their names alone, never a local look-alike file.
const HANDED_MODULE = /^(?:node:)?(child_process|worker_threads)$/;
// Calls that only read node's path as a path (its folder, whether it exists, its text): node's path
// given alone to any other call may be a launch helper's program.
const PATH_READERS = new Set(['dirname', 'basename', 'extname', 'resolve', 'join', 'relative', 'normalize', 'parse', 'isAbsolute', 'toNamespacedPath', 'existsSync', 'statSync', 'lstatSync', 'realpathSync', 'accessSync', 'String', 'stringify']);
// What hands on the value after it: a return, an arrow's body, a branch of a conditional or of a
// logical operator (a `:` is read apart: it also follows a key).
const HANDS_ON = new Set(['return', 'yield', '=>', '?', '||', '&&', '??', '||=', '&&=', '??=']);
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
// Path expressions: a string, `__dirname`, `__filename`, a name a `const` binds to such a value
// (Bindings), or path.join / path.resolve (or bare join / resolve) of those.

const PATH_WORDS = new Set(['path', 'join', 'resolve', '__dirname', '__filename']);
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
  if (next === k + 1 && !isMark(tokens, k - 1, '.', '?.')) {
    const at = context.mayHoldText(name) ? context.valueAt(name, k) : null;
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

// The bracket pairs, bindings and node names of one file, each built on first use: most files load
// only literal paths and start no node process, and need none of them.
class FileContext {
  #tokens;
  #pairs = null;
  #bindings = null;
  #nodeNames = null;
  #processNames = null;
  #assigned = null;
  #texts = new Map();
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
      this.#assigned = new Map();
      const tokens = this.#tokens;
      for (let k = 1; k + 1 < tokens.length; k += 1) {
        if (tokens[k].value !== '=' || tokens[k].type !== 'punct' || tokens[k - 1].type !== 'ident') continue;
        const name = tokens[k - 1].value;
        const values = this.#assigned.get(name);
        if (values) values.push(k + 1);
        else this.#assigned.set(name, [k + 1]);
      }
    }
    return this.#assigned.has(name);
  }
  // Where the values so given to a name start.
  assigned(name) {
    return this.mayHold(name) ? this.#assigned.get(name) : [];
  }
  // Whether one of those values may be a path expression (evaluate): it starts with a text, a word of
  // such an expression or another name with a value. Most names hold an object, a call or a function.
  mayHoldText(name) {
    if (!this.mayHold(name)) return false;
    if (!this.#texts.has(name)) this.#texts.set(name, this.#assigned.get(name).map(at => this.#tokens[at]).some(({ type, value }) => type === 'string' || type === 'template' || (type === 'ident' && (PATH_WORDS.has(value) || this.#assigned.has(value)))));
    return this.#texts.get(name);
  }
}

// The words of a load or a start, by what must follow each where Node runs it: a path in quotes (HIDDEN_PATHS), a call
// (HIDDEN_CALLS, and import too), or anything that can follow a value (HIDDEN_VALUES, with this file's own names for them).
const HIDDEN_PATHS = new Set(['from', 'import']);
const HIDDEN_CALLS = new Set(['import', 'createRequire', 'spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync']);
const HIDDEN_VALUES = ['require', '_load', 'fork', 'Worker', 'execPath', 'argv0', 'execArgv'];
const QUOTED_PATH = /^(?:'(?:[./\\]|[\w@#%][^'\s]*')|"(?:[./\\]|[\w@#%][^"\s]*"))/;
// The words of the language that can stand right before a name, and right behind a value.
const BEFORE_NAME = new Set(['as', 'async', 'await', 'case', 'class', 'const', 'default', 'delete', 'do', 'else', 'export', 'extends', 'from', 'function', 'get', 'import', 'in', 'instanceof', 'let', 'new', 'of', 'return', 'set', 'static', 'throw', 'typeof', 'using', 'var', 'void', 'yield']);
const BEHIND_VALUE = new Set(['as', 'from', 'in', 'instanceof', 'of']);
// Where the next code stands behind the blanks and comments at a place, each comment and each comment's end looked for once.
function codeAfter(source) {
  const known = new Map();
  const ends = { '//': { mark: /[\r\n\u2028\u2029]|$/g, from: 0, at: -1 }, '/*': { mark: /\*\/|$/g, from: 0, at: -1 } };
  const code = /[^\s]|$/g;
  return start => {
    const passed = [];
    for (let at = start; ;) {
      code.lastIndex = at;
      at = code.exec(source).index;
      const end = ends[source.slice(at, at + 2)];
      if (end && !known.has(at)) {
        passed.push(at);
        if (at + 2 < end.from || at + 2 > end.at) {
          end.mark.lastIndex = at + 2;
          Object.assign(end, { from: at + 2, at: end.mark.exec(source).index });
        }
        at = Math.min(source.length, end.at + (end === ends['/*'] ? 2 : 0));
        continue;
      }
      if (end) at = known.get(at);
      for (const one of passed) known.set(one, at);
      return at;
    }
  };
}
// Whether Node could run source[at, end) as a load, by what stands around it on its line and what follows it: a word between
// other words, one right behind a quote and one that ends a sentence are prose.
function canLoad(source, at, end, word, next) {
  const rest = source.slice(next, next + 260);
  if (HIDDEN_PATHS.has(word) && QUOTED_PATH.test(rest)) return true;
  const line = source.slice(Math.max(0, at - 40), at);
  if (/['"`]$/.test(line)) return false;
  const before = /(?<![\p{L}\p{N}_$])([\p{L}\p{N}_$]+)[ \t]+$/u.exec(line);
  if (before && !BEFORE_NAME.has(before[1])) return false;
  if (HIDDEN_CALLS.has(word)) return /^(?:\(|\?\.|\.\s*(?:call|apply|bind)\b)/.test(rest);
  if (HIDDEN_PATHS.has(word)) return false;
  if (rest[0] === '.') return (word === 'require' ? /^\.\s*(?:call|apply|bind)\b/ : /^\.(?:[\p{L}_$]|\s*[\p{L}\p{N}_$]+\()/u).test(rest);
  const behind = /^[\p{L}\p{N}_$]+/u.exec(rest);
  return !behind || BEHIND_VALUE.has(behind[0]) || /[\r\n\u2028\u2029]/.test(source.slice(end, next));
}
// The first place where a stretch that a slash can hide (`spans`) shows a load, and that slash; or null.
function hiddenLoad(spans, source, names) {
  if (!spans?.length) return null;
  const words = [...HIDDEN_PATHS, ...HIDDEN_CALLS, ...HIDDEN_VALUES, ...names].map(name => name.replace(/\W/g, '\\$&')).join('|');
  const word = `(?<![\\p{L}\\p{N}_$])(?:${words}|[nN][oO][dD][eE]_[oO][pP][tT][iI][oO][nN][sS])(?![\\p{L}\\p{N}_$])`;
  const loads = new RegExp(`(['"])(?:${words}|[nN][oO][dD][eE]_[oO][pP][tT][iI][oO][nN][sS])\\1|${word}|(?:['"\`]|(?<=[/\\\\]))[nN][oO][dD][eE](?:\\.[eE][xX][eE])?['"\`]`, 'gu');
  const after = codeAfter(source);
  const lineOf = at => source.slice(0, at).split('\n').length;
  let found = { index: -1 };
  for (const [from, to, slash] of spans) {
    if (found.index <= from) { loads.lastIndex = from + 1; found = loads.exec(source); }
    for (; found && found.index < to; found = loads.exec(source)) {
      const end = found.index + found[0].length;
      if (canLoad(source, found.index, end, found[0], after(end))) return `a slash that can divide or open a pattern (line ${lineOf(slash)}) can hide a load (line ${lineOf(found.index)}: ${found[0]}): reword that place, or give the slash a line with no text, comment or backtick behind it`;
    }
    if (!found) break;
  }
  return null;
}

// What one script loads: the repository scripts it requires or imports (`loads`), the other files it
// requires (`data`), the scripts it starts as node child processes (`spawned`), what cannot be
// followed (`unresolved` for loads, `unresolvedSpawns` for child processes), and the repository
// scripts a launch spec that holds node's path as a value names beside it (`specScripts`, which the
// scope check compares with that site's declared loads).
function edgesOf(reader, rel, source, tokens = tokenize(source)) {
  const file = path.join(reader.root, rel);
  const dir = path.dirname(file);
  const features = featuresOf(tokens, [dir, file, process.cwd()]);
  const context = new FileContext({ tokens, dir, file, ...features });
  const loads = new Set();
  const data = new Set();
  const spawned = new Set();
  const specScripts = new Set();
  const unresolved = [];
  const unresolvedSpawns = [];
  const last = tokens[tokens.length - 1];
  if (last?.type === 'unsure') unresolved.push(`${last.value} hides what the check cannot read`);
  // A method definition, not a call: name(x) { ... } where a class or object member can stand.
  const members = new MemberSlots(tokens, () => context.pairs);
  const definition = k => members.definitionAt(k);
  const forks = features.forks ? aliasesOf(tokens, 'fork', k => literalBrace(members.enclosing(k))) : new Set(['fork']);
  const workers = features.workers ? aliasesOf(tokens, 'Worker', k => literalBrace(members.enclosing(k))) : new Set(['Worker']);
  const modules = features.childProcess || features.workerThreads ? moduleNamesOf(tokens, () => context.pairs, features.esm) : new Map();
  // The module (child_process or worker_threads) each name holds whole by any of its bindings.
  const wholes = new Map();
  for (const [name, entries] of modules) for (const entry of entries) { const shape = entry.direct ? HANDED_MODULE.exec(entry.name) : null; if (shape && !wholes.has(name)) wholes.set(name, shape[1]); }
  const hidden = hiddenLoad(tokens.shadowed, source, [...forks, ...workers, ...wholes.keys(), ...context.nodeNames.names].filter(name => /^[\p{L}\p{Nl}$_]/u.test(name)));
  if (hidden) unresolved.push(hidden);
  // Export clauses already flagged, by clause and kind.
  const flaggedClauses = new Set();
  // Each string's answer is kept, and each list's words and joined lines, so a long const command line or
  // list passed to many calls is read once.
  const nodeLines = new Map();
  const lineStarts = new Map();
  const listTexts = new Map();
  const listReads = new Map();
  let nodeCounts = null;
  const joinedLines = new Map();
  let templates = null;
  // What an expression the check cannot evaluate can give: a text naming node, and one that ends a command.
  const givenBy = test => { let texts = null; return () => (texts ??= new GivenTexts(tokens, context, test)); };
  const nodeGiven = givenBy(namesNodeText);
  const endGiven = givenBy(endsCommand);
  const kept = (map, key, read) => { if (!map.has(key)) map.set(key, read()); return map.get(key); };
  // Whether a text is a command line starting node; `part` where it is not the whole line.
  const nodeLine = (value, part) => kept(nodeLines, `${part} ${value}`, () => startsNode(value, { part }));
  // The words the readers below look for (NODE_OPTIONS by its length, in any letter case); an ES
  // module's clauses can hold any name.
  const watched = new Set(['require', 'import', 'export', '_load', 'createRequire', 'execArgv', ...forks, ...workers, ...wholes.keys()]);
  for (let k = 0; k + 1 < tokens.length; k += 1) {
    const token = tokens[k];
    if ((token.type !== 'ident' && token.type !== 'string') || !(features.esm || watched.has(token.value) || token.value.length === 12)) continue;
    // A preload set in a launch's options or environment (`execArgv: ['-r', a]`,
    // `NODE_OPTIONS: '--require ./a.cjs'`, `env.node_options = ...`, `{ ['NODE_OPTIONS']: ... }`).
    if (token.value === 'execArgv' || (token.value.length === 12 && NODE_OPTIONS_NAME.test(token.value))) {
      const at = settingAt(k);
      if (at !== null) preloadSetting(token.value === 'execArgv' ? 'execArgv' : 'NODE_OPTIONS', at);
    }
    // fork or Worker read through a literal computed key of child_process or worker_threads.
    if (token.type === 'string' && (token.value === 'fork' || token.value === 'Worker') && tokens[k - 1]?.value === '[' && tokens[k + 1].value === ']'
      && ownedBy(k - 2, token.value === 'fork' ? features.childProcess : features.workerThreads, token.value === 'fork' ? 'child_process' : 'worker_threads')) {
      unresolvedSpawns.push(`${token.value} used as a value (${windowOf(k - 2, k + 3)}) starts a script the check cannot follow`);
      continue;
    }
    // Node's loader read through a literal computed key (`Module['_load']`), and module's require so
    // (`module['require']`, `module?.['require']`).
    if (token.type === 'string' && tokens[k - 1]?.value === '[' && tokens[k + 1].value === ']') {
      const from = tokens[k - 2]?.value === '?.' ? k - 3 : k - 2;
      const owned = token.value === 'require' && tokens[from]?.type === 'ident' && tokens[from].value === 'module';
      if (token.value === '_load' || owned) {
        unresolved.push(`${token.value} used as a value (${windowOf(from, k + 3)}) loads what the check cannot follow`);
        continue;
      }
    }
    // fork, Worker, or child_process or worker_threads itself handed on by an export clause
    // (`export { fork as run }`, `export { cp }`, `export { default } from 'node:child_process'`): one
    // finding per clause and kind.
    const clause = features.esm ? clauseOf(tokens, k) : null;
    if (clause?.kind === 'export') {
      const kind = exportedKind(k, clause);
      if (kind && !flaggedClauses.has(`${clause.open}:${kind}`)) {
        flaggedClauses.add(`${clause.open}:${kind}`);
        const names = tokens.slice(clause.open + 1, Math.min(clause.close, clause.open + 1 + SITE_TOKENS)).map(item => item.value).join(' ').replace(/ ,/g, ',');
        unresolvedSpawns.push(`${kind} handed on by an export (export{${names}}) starts a script the check cannot follow`);
      }
      if (kind || token.type === 'string') continue;
    }
    if (token.type !== 'ident') continue;
    const member = isMark(tokens, k - 1, '.', '?.');
    // require used other than as a call: held in a name, passed on, destructured, or called through
    // call/apply/bind; module.require alike.
    if (token.value === 'require' && (!member || tokens[k - 2]?.value === 'module') && tokens[k + 1].value !== '(') {
      const key = ['{', ','].includes(tokens[k - 1]?.value) && tokens[k + 1].value === ':';
      const read = tokens[k + 1].value === '.' && !['call', 'apply', 'bind'].includes(tokens[k + 2]?.value);
      if (key && destructured(k)) unresolved.push(`require used as a value (${shown(tokens, enclosingBrace(k), 8)}) loads what the check cannot follow`);
      else if (!key && !read) unresolved.push(`require used as a value (${shown(tokens, Math.max(0, k - 2))}) loads what the check cannot follow`);
      continue;
    }
    // Node's own loader called directly (Module._load), or held as a value: read off a module, or
    // destructured from node's module module (`const { _load } = ...`).
    if (token.value === '_load' && member && tokens[k + 1].value === '(') {
      unresolved.push(`_load(${shown(tokens, k + 2, SITE_TOKENS)}) loads what the check cannot follow`);
      continue;
    }
    if (token.value === '_load' && (member || (['{', ','].includes(tokens[k - 1]?.value) && destructured(k)))) {
      unresolved.push(`_load used as a value (${member ? windowOf(k - 5, k + 2) : shown(tokens, enclosingBrace(k), 8)}) loads what the check cannot follow`);
      continue;
    }
    // fork, Worker, child_process or worker_threads exported as it is declared
    // (`export const run = cp.fork`, or as a dynamic import): one finding per kind.
    if (token.value === 'export' && !member && ['const', 'let', 'var'].includes(tokens[k + 1].value)) {
      const kinds = new Set();
      for (const name of declaredNames(k + 2)) {
        const kind = handedKind(name);
        if (!kind || kinds.has(kind)) continue;
        kinds.add(kind);
        unresolvedSpawns.push(`${kind} handed on by an export (export ${tokens[k + 1].value} ${name}) starts a script the check cannot follow`);
      }
      continue;
    }
    // Static ESM imports and re-exports: `import x from './a.js'`, `import './a.js'`,
    // `export { y } from './a.js'`, `export * from './a.js'`.
    const spec = (token.value === 'import' || token.value === 'export') && !member ? staticImport(k) : null;
    if (spec !== null) {
      if (spec === undefined) unresolved.push(`an import statement (${shown(tokens, k + 1)}) names no module the check can follow`);
      else if (token.value === 'export' && tokens[k + 1].value === '*' && HANDED_MODULE.test(spec)) unresolvedSpawns.push(`export * from '${spec}' hands on fork or Worker, which starts a script the check cannot follow`);
      else load('import', spec);
      continue;
    }
    // child_process or worker_threads itself handed on: exported, returned, assigned or put in an object.
    const handed = wholes.has(token.value) ? handedModule(k) : null;
    if (handed) { unresolvedSpawns.push(`${handed} handed on (${windowOf(k - 3, k + 2)}) starts a script the check cannot follow`); continue; }
    // fork or Worker used other than as a call of its name: bound, applied, passed on or wrapped.
    if ((features.forks || features.workers) && (forks.has(token.value) || workers.has(token.value))) {
      const kind = forks.has(token.value) ? 'fork' : 'Worker';
      if (valueUse(k, kind)) { unresolvedSpawns.push(`${kind} used as a value (${windowOf(member ? k - 2 : k, k + 3)}) starts a script the check cannot follow`); continue; }
    }
    if (tokens[k + 1].value !== '(' || isWord(tokens, k - 1, 'function')) continue;
    if (token.value === 'require' || (token.value === 'import' && !member)) {
      if (definition(k)) continue;
      const argument = evaluate(tokens, k + 2, context);
      if (!argument || tokens[argument.end]?.value !== ')') {
        unresolved.push(`${token.value}(${shown(tokens, k + 2, SITE_TOKENS)})`);
        continue;
      }
      // A require or a dynamic import of child_process or worker_threads whose module no name holds hands
      // it on.
      const module = HANDED_MODULE.exec(argument.value);
      if (module && (token.value === 'import' ? !heldImport(k, argument.end) : handedOn(member ? k - 2 : k, argument.end + 1, false))) {
        unresolvedSpawns.push(`${token.value}('${argument.value}') hands on ${module[1]}, which starts a script the check cannot follow`);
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
    // Only a name, a text, a group, a list or a condition can be a program or a command line.
    if (tokens[k].type === 'punct' ? !['(', '[', '!'].includes(tokens[k].value) : tokens[k].type === 'number' || tokens[k].type === 'regex') continue;
    const callee = calleeOf(tokens, k);
    const runs = callee !== null && context.programs && PROCESS_RUNNERS.has(callee);
    const line = runs ? commandLine(k) : null;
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
      // npx's list, and a shell's held in a const, which is flagged rather than followed.
      if (after === ',' && program.kind !== 'node' && runnerList(callee, k, program.kind === 'npx' ? 'npx' : 'a shell')) continue;
      if (program.kind === 'node') { unresolvedSpawns.push(`${program.text} in ${callee}(...) with no argument list starts node with a script the check cannot follow`); continue; }
    } else if (runs && (eitherProgram(callee, k) || runnerList(callee, k))) continue;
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
  // through (`const start = cp.fork;`), or a Worker after new. A value in an object literal
  // (`module.exports = { fork }`) and a member set (`module.exports = cp.fork`) hand it on.
  function valueUse(k, kind) {
    const next = tokens[k + 1].value;
    const before = tokens[k - 1]?.value;
    if (next === '(' || next === '=' || next === ':') return false;
    // An import clause names it (`import { fork as start }`), which aliasesOf follows; an export
    // clause is read before this.
    if (features.esm && clauseOf(tokens, k)?.kind === 'import') return false;
    if (['{', ',', ':'].includes(before) && ['}', ','].includes(next) && !literalValue(k)) return false;
    if (kind === 'Worker' && newBefore(k)) return false;
    const named = kind === 'fork' ? features.childProcess : features.workerThreads;
    if (!['.', '?.'].includes(before)) return named;
    if (!ownedBy(k - 2, named, kind === 'fork' ? 'child_process' : 'worker_threads')) return false;
    return !(tokens[k - 3]?.value === '=' && tokens[k - 4]?.type === 'ident' && !['.', '?.'].includes(tokens[k - 5]?.value) && [';', ',', ')'].includes(next));
  }
  // Whether the name at tokens[k], a key's value or a shorthand key, is a value in an object literal
  // (`{ fork }`, `{ run: cp }`, `export default { fork }`).
  function literalValue(k) {
    const before = tokens[k - 1]?.value;
    if (!['{', ',', ':'].includes(before) || !['}', ','].includes(tokens[k + 1].value)) return false;
    return (before !== ':' || ['{', ','].includes(tokens[k - 3]?.value)) && literalBrace(members.enclosing(k));
  }
  // Whether tokens[open] opens an object literal, not a destructuring pattern (`{ a } = x`) or a
  // function's parameter pattern (`({ a }) => ...`, `function f({ a }) {`).
  function literalBrace(open) {
    const behind = at => (context.pairs.get(at) ?? tokens.length) + 1;
    if (open < 0 || tokens[open].value !== '{' || isMark(tokens, behind(open), '=')) return false;
    const group = members.enclosing(open);
    if (group >= 0 && tokens[group].value === '(' && isMark(tokens, behind(group), '=>', '{')) return false;
    return members.objectLiteral(open) || (tokens[open - 1]?.value === 'default' && tokens[open - 2]?.value === 'export');
  }
  // Whether tokens[at] is child_process or worker_threads (`module`): a name bound to it
  // (moduleNamesOf), or the require call itself.
  function ownedBy(at, named, module) {
    const owner = tokens[at];
    if (!named || !owner) return false;
    if (owner.type === 'punct' && owner.value === ')') return tokens[at - 1]?.type === 'string' && tokens[at - 1].value.includes(module) && tokens[at - 2]?.value === '(' && tokens[at - 3]?.value === 'require';
    return owner.type === 'ident' && (modules.get(owner.value) ?? []).some(entry => entry.name.includes(module));
  }
  // child_process or worker_threads itself handed on by the name at tokens[k] that holds it: the
  // module's name, or null.
  function handedModule(k) {
    const held = wholes.get(tokens[k].value);
    return held && !isMark(tokens, k - 1, '.', '?.') && handedOn(k, k + 1, true) ? held : null;
  }
  // Whether the value of the tokens from `from` up to `to` (a name holding child_process or
  // worker_threads, `named`, or its require) is handed on whole: exported, returned (by an arrow too),
  // assigned (a require only to a member: a name it is assigned to holds it; destructuring reads it), a
  // branch of a conditional or of `||`, `&&` or `??`, spread, yielded, passed to a call, a class field, or put in
  // a list or an object literal; also in a group, last in a sequence (`(0, cp)`) or awaited. Read further
  // (`cp.spawn`), it is not.
  function handedOn(from, to, named) {
    let grouped = false;
    for (;;) {
      const before = tokens[from - 1]?.value;
      const open = tokens[to]?.value !== ')' ? -1 : before === '(' ? from - 1 : before === ',' ? members.enclosing(from) : -1;
      if (open >= 0 && tokens[open].value === '(' && !calledBy(open - 1)) { from = open; to += 1; grouped = true; }
      else if (before === 'await' && !['.', '?.'].includes(tokens[to]?.value)) { from -= 1; named = true; }
      else break;
    }
    const next = tokens[to]?.value;
    // A key read off a group is read here alone (ownedBy reads one off a name or a require).
    if (next === '[' || (next === '?.' && tokens[to + 1]?.value === '[')) return grouped;
    if (['.', '?.', '(', '=', '=>'].includes(next)) return false;
    const before = tokens[from - 1];
    if (!before || (before.type !== 'punct' && before.type !== 'ident')) return false;
    const prior = tokens[from - 2]?.value;
    if (before.value === '...') return tokens[members.enclosing(from)]?.value !== '{' || literalBrace(members.enclosing(from));
    if (HANDS_ON.has(before.value)) return true;
    if (before.value === 'default') return prior === 'export';
    if (before.value === '=') return named || grouped ? prior !== '}' : prior === ']' || ['.', '?.', '#'].includes(tokens[from - 3]?.value) || (prior !== '}' && !['const', 'let', 'var'].includes(tokens[from - 3]?.value) && members.classField(from));
    // A key's value, or the last branch of a conditional.
    if (before.value === ':') return !['{', ','].includes(tokens[from - 3]?.value) || literalBrace(members.enclosing(from));
    if (named && literalValue(from)) return true;
    // An item of a list or an argument of a call, not a name a list pattern or a parameter list binds.
    const open = members.enclosing(from);
    if (open < 0 || !['(', '[', ','].includes(before.value) || ![',', ')', ']'].includes(next)) return false;
    const after = tokens[(context.pairs.get(open) ?? tokens.length) + 1]?.value;
    if (tokens[open].value === '[') return after !== '=' && ![')', ']'].includes(tokens[open - 1]?.value);
    // `cp.spawn.bind(cp)` only says whose function it is.
    if (tokens[open - 1]?.value === 'apply' || (['bind', 'call'].includes(tokens[open - 1]?.value) && from === open + 1)) return false;
    return tokens[open].value === '(' && calledBy(open - 1) && !CONTROL_WORDS.has(tokens[open - 1].value) && !['=>', '{'].includes(after);
  }
  // Whether an opening bracket after tokens[at] is a call's or a statement's (`f(`, `if (`), not a group.
  function calledBy(at) {
    const token = tokens[at];
    if (!token) return false;
    return token.type === 'ident' ? !['return', 'default', 'yield', 'await'].includes(token.value) : token.type !== 'punct' || token.value === ')' || token.value === ']';
  }
  // What a name of this file hands on where it is exported: 'fork' or 'Worker' (a name the file gives
  // them), the module it holds whole, or null.
  function handedKind(name) {
    if (forks.has(name) && features.childProcess) return 'fork';
    if (workers.has(name) && features.workerThreads) return 'Worker';
    return wholes.get(name) ?? null;
  }
  // The names a `const`, `let` or `var` statement declares, from its first declarator at tokens[at].
  // Brackets are passed over whole, and a statement with no `;` ends at the next declaration or export.
  function declaredNames(at) {
    const names = [];
    const close = open => context.pairs.get(open) ?? tokens.length;
    for (; tokens[at]; at += 1) {
      if (tokens[at].type === 'ident') names.push(tokens[at].value);
      else for (let k = at + 1; k < close(at); k += 1) if (tokens[k].type === 'ident' && [',', '}', ']', '='].includes(tokens[k + 1]?.value)) names.push(tokens[k].value);
      for (; tokens[at] && tokens[at].value !== ','; at += 1) {
        if (tokens[at].value === ';' || (tokens[at].type === 'ident' && ['const', 'let', 'var', 'export'].includes(tokens[at].value))) return names;
        if (tokens[at].type === 'punct' && ['(', '[', '{'].includes(tokens[at].value)) at = close(at);
      }
    }
    return names;
  }
  // What an export clause's name at tokens[k] hands on: 'fork' or 'Worker' (a name the file gives
  // them), or the module child_process or worker_threads (a name holding it, or `default` re-exported
  // from it); null for any other name, and for the name after `as`.
  function exportedKind(k, clause) {
    if (tokens[k - 1]?.value === 'as') return null;
    const value = tokens[k].value;
    const kind = handedKind(value);
    if (clause.from === null || kind === 'fork' || kind === 'Worker') return kind;
    const shape = HANDED_MODULE.exec(clause.from);
    return shape && value === 'default' ? shape[1] : null;
  }
  // Whether the dynamic import at tokens[k] (its argument closing at tokens[end]) is held whole: by a
  // name (`const cp = await ...`), destructured without its default (`const { fork } = await ...`), or
  // read for one member (`(await ...).fork`). A `.then` on it hands the module to a function.
  function heldImport(k, end) {
    if (tokens[k - 1]?.value !== 'await' || ['.', '?.', '['].includes(tokens[end + 1]?.value)) return false;
    if (tokens[k - 2]?.value === '(') return tokens[end + 1]?.value === ')' && ['.', '?.'].includes(tokens[end + 2]?.value) && tokens[end + 3]?.type === 'ident';
    if (tokens[k - 2]?.value !== '=') return false;
    if (tokens[k - 3]?.type === 'ident') return true;
    if (tokens[k - 3]?.value !== '}') return false;
    for (let at = members.enclosing(k - 3) + 1; at < k - 3; at += 1) if (tokens[at].value === 'default') return false;
    return true;
  }
  // The source text of tokens[from] up to tokens[to], strings quoted.
  function windowOf(from, to) {
    return tokens.slice(Math.max(0, from), to).map(item => (item.type === 'string' ? `'${item.value}'` : item.value)).join('');
  }
  // The `{` a token sits directly inside, or -1.
  function enclosingBrace(k) {
    const open = members.enclosing(k);
    return open >= 0 && tokens[open].value === '{' ? open : -1;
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
  // The `[` of the list given at tokens[at]: a literal one, or one a const holds (also read further,
  // `ARGS.concat(t)`); or -1.
  function listFrom(at) {
    const held = tokens[at]?.type === 'ident' && [',', ')', ']', '.', '?.'].includes(tokens[at + 1]?.value) && context.mayHold(tokens[at].value) ? context.bindings.valueAt(tokens[at].value, at) : null;
    return tokens[at] ? listAt(held ?? at)?.[0] ?? -1 : -1;
  }
  // The values the file's own calls of a function pass in a parameter's place ({ name, index }):
  // `name(...)` or `x.name(...)` that is not its definition, each argument the check can evaluate.
  function argumentsOf({ name, index }) {
    const values = [];
    for (let k = 0; k + 1 < tokens.length; k += 1) {
      if (tokens[k].type !== 'ident' || tokens[k].value !== name || tokens[k + 1].value !== '(' || isWord(tokens, k - 1, 'function') || definition(k)) continue;
      let at = k + 2;
      for (let place = 0; place < index && at > 0; place += 1) at = skipItem(at);
      if (at < 0 || tokens[at]?.value === ')') continue;
      const value = evaluate(tokens, at, context);
      if (value && [',', ')'].includes(tokens[value.end]?.value)) values.push(value.value);
    }
    return values;
  }

  // Where the value of a preload setting at tokens[k] starts, or null: an object literal's key
  // (`execArgv: [...]`, `'NODE_OPTIONS': ...`, `['NODE_OPTIONS']: ...`) or shorthand (`{ execArgv }`), or
  // a member set (`env.NODE_OPTIONS = ...`, `env['NODE_OPTIONS'] += ...`). A read or a destructuring
  // pattern sets nothing.
  function settingAt(k) {
    const before = tokens[k - 1]?.value;
    const next = tokens[k + 1]?.value;
    const sets = value => value === '=' || value === '+=';
    if (tokens[k].type === 'ident' && ['.', '?.'].includes(before)) return sets(next) ? k + 2 : null;
    if (tokens[k].type === 'string' && before === '[' && next === ']' && tokens[k + 2]?.value === ':') return ['{', ','].includes(tokens[k - 2]?.value) && literalBrace(members.enclosing(k - 1)) ? k + 3 : null;
    if (tokens[k].type === 'string' && before === '[') return next === ']' && sets(tokens[k + 2]?.value) ? k + 3 : null;
    if (!['{', ','].includes(before) || !(next === ':' || (tokens[k].type === 'ident' && ['}', ','].includes(next)))) return null;
    if (!literalBrace(members.enclosing(k))) return null;
    return next === ':' ? k + 2 : k;
  }
  // A preload setting (`name`, its value at tokens[at]): each module it preloads is
  // started (a relative one flagged); a value the check cannot evaluate is flagged. Nothing, or this
  // process's own value passed on unchanged (`process.execArgv`, `process.env.NODE_OPTIONS`), adds none.
  function preloadSetting(name, at) {
    const ends = item => item === undefined || [',', '}', ';', ')', ']'].includes(item.value);
    const site = () => unresolvedSpawns.push(`${name} set to (${shown(tokens, at, SITE_TOKENS)}) preloads what the check cannot follow`);
    const own = passedOn(at, name);
    if ((tokens[at]?.type === 'ident' && ['undefined', 'null'].includes(tokens[at].value) && ends(tokens[at + 1])) || (own >= 0 && ends(tokens[own]))) return;
    if (name === 'NODE_OPTIONS') {
      const value = evaluate(tokens, at, context);
      if (!value || !ends(tokens[value.end])) { site(); return; }
      for (const module of preloadsOf(value.value)) started(name, module);
      return;
    }
    const bound = tokens[at]?.type === 'ident' && ends(tokens[at + 1]) && context.mayHold(tokens[at].value) ? context.bindings.valueAt(tokens[at].value, at) : null;
    const list = tokens[at]?.value === '[' ? listAt(at) : bound === null ? null : listAt(bound);
    if (!list) { site(); return; }
    const words = [];
    for (let item = list[0] + 1; item < list[1];) {
      const spread = tokens[item].value === '...' ? passedOn(item + 1, name) : -1;
      const value = spread < 0 ? evaluate(tokens, item, context) : { end: spread };
      if (!value || ![',', ']'].includes(tokens[value.end]?.value)) { site(); return; }
      if (spread < 0) words.push(value.value);
      item = value.end + 1;
    }
    for (const module of preloadsIn(words)) started(name, module);
  }
  // The token after this process's own value of a preload setting read from tokens[at]
  // (`process.execArgv`, `process.env.NODE_OPTIONS`), or -1.
  function passedOn(at, name) {
    const chain = name === 'execArgv' ? ['process', '.', 'execArgv'] : ['process', '.', 'env', '.', NODE_OPTIONS_NAME];
    return chain.every((value, index) => (typeof value === 'string' ? tokens[at + index]?.value === value : value.test(tokens[at + index]?.value ?? ''))) ? at + chain.length : -1;
  }

  // `new` before tokens[k], directly or before a member chain ending at it (new threads.Worker).
  function newBefore(k) {
    let at = k;
    while (['.', '?.'].includes(tokens[at - 1]?.value) && tokens[at - 2]?.type === 'ident') at -= 2;
    return tokens[at - 1]?.value === 'new';
  }
  // The shown text of a shell command line that starts node, given to a call at tokens[k]; else null.
  function commandLine(k) {
    const token = tokens[k];
    if ((token.type === 'string' || token.type === 'template') && nodeLine(token.value, token.expressions || !endsLine(k + 1))) return `'${token.value.slice(0, 40)}...'`;
    // What a template's first `${}` part holds: the template itself is read at its own token.
    if (templateFrom(k) !== k || !lineAt(k)) return null;
    return token.type === 'ident' ? token.value : shown(tokens, k, SITE_TOKENS);
  }
  // Whether a command line whose expression ends before tokens[at] is whole there: nothing is joined to it,
  // and no list follows it, which a shell reads as more of the line (`spawn(line, ['| sh'], { shell: true })`).
  function endsLine(at) {
    const value = tokens[at]?.value;
    return value === undefined || value === ')' || value === ';' || (value === ',' && plainOptions(tokens, context.pairs, at + 1));
  }
  // Whether what follows the argument at tokens[at] may run or keep what the program is given (plainOptions).
  function runsBeside(at) {
    const options = skipItem(at);
    return options > 0 && !plainOptions(tokens, context.pairs, options);
  }
  // Whether the expression at tokens[from] (an argument, a list item or a const's value) builds a command
  // line that starts node: any text in it does (`'cd ' + d + ' && node ' + t`), 'node' with more
  // joined on by +, a list joined into such a line, or a const holding one. `part`: the expression is only a
  // part of its line. What a call in it is given is not read. Each expression is read once for each answer of
  // `part`, however many calls it is passed to.
  function lineAt(from, part = false) {
    const key = part ? -from - 1 : from;
    if (!lineStarts.has(key)) { lineStarts.set(key, false); lineStarts.set(key, buildsLine(from, part)); }
    return lineStarts.get(key);
  }
  function buildsLine(from, part) {
    let groups = 0;
    // A const list spread into another one (`[...ARGS, t]`).
    if (tokens[from].value === '...') {
      const open = tokens[from + 1]?.type === 'ident' ? listFrom(from + 1) : -1;
      if (open >= 0 && listRead(open).names) return true;
    }
    // Whether the piece that ends before tokens[end] is not the whole line.
    const piece = (start, end) => part || start !== from || !endsLine(end);
    for (let at = from; at < tokens.length; at += 1) {
      at = templateFrom(at);
      const { type, value, expressions } = tokens[at];
      const next = tokens[at + 1]?.value;
      if (type === 'string' || type === 'template') {
        if (nodeLine(value, expressions || piece(at, at + 1)) || (expressions && nodeLine(filled(tokens[at]), true)) || (next === '+' && NODE_PROGRAM.test(value.trim()))) return true;
      } else if (type === 'ident') {
        // A value straight after a value starts the next statement (no `;` between them).
        const last = tokens[at - 1];
        if (at > from && (last.type !== 'punct' ? !CONTROL_WORDS.has(last.value) : [')', ']', '}'].includes(last.value)) && !CONTROL_WORDS.has(value)) return false;
        if (['.', '?.'].includes(last?.value) || !context.mayHold(value)) continue;
        const joined = joinAfter(at);
        if (['(', '['].includes(next)) continue;
        const bound = context.bindings.valueAt(value, at);
        if (bound === null) continue;
        // A text or a list read further (`line.concat(' | sh')`) is not the whole line.
        const further = joined < 0 && ['.', '?.'].includes(next);
        const list = joined >= 0 || further ? listAt(bound) : null;
        if (list ? joinedLine(...list, joined, further || piece(at, joined + 1)) : joined < 0 && (lineAt(bound, further || piece(at, at + 1)) || (next === '+' && nodeGiven().holds(bound)))) return true;
      } else if (type === 'punct') {
        if (value === ')' && groups > 0) { groups -= 1; continue; }
        if ([',', ';', ')', ']', '}', '=>'].includes(value)) return false;
        if (!context.pairs.has(at)) continue;
        const close = context.pairs.get(at);
        if (value === '(' && !calledBy(at - 1)) {
          if (['+', '.', '?.'].includes(tokens[close + 1]?.value) && nodeGiven().gives(at, close)) return true;
          groups += 1;
          continue;
        }
        const joined = value === '[' ? joinAfter(close) : -1;
        const further = value === '[' && joined < 0 && ['.', '?.'].includes(tokens[close + 1]?.value);
        if ((joined >= 0 || further) && joinedLine(at, close, joined, further || piece(at, joined + 1))) return true;
        at = close;
      }
    }
    return false;
  }
  // A template's text with node's name in each `${}` part that can give it (`${win ? 'node.exe' : 'node'} t`).
  function filled({ value, holes }) {
    const parts = holes.map(({ place, from, to }, n) => `${value.slice(n ? holes[n - 1].place : 0, place)}${nodeGiven().gives(from, to) ? 'node' : ''}`);
    return `${parts.join('')}${value.slice(holes.at(-1).place)}`;
  }
  // The closing bracket of the `.join(...)` after the list or name at tokens[at], or -1.
  function joinAfter(at) {
    return tokens[at + 1]?.value === '.' && tokens[at + 2]?.value === 'join' ? context.pairs.get(at + 3) ?? -1 : -1;
  }
  // The template whose `${}` parts start at tokens[at] (their tokens come before its own), or `at`.
  function templateFrom(at) {
    if (!templates) {
      templates = new Map();
      for (let k = 1; k < tokens.length; k += 1) {
        if (tokens[k].type !== 'template' || !tokens[k].expressions) continue;
        let start = k;
        while (start > 0 && tokens[start - 1].at > tokens[k].at) start -= 1;
        templates.set(start, k);
      }
    }
    return templates.get(at) ?? at;
  }
  // Whether the list from tokens[open] to tokens[close], joined into one line by the call that ends at
  // tokens[joined], starts node (`['node', t].join(' ')`, `['cd x', 'node t'].join(' && ')`); npx first counts
  // too. `joined` is -1 where another call changes the list first; a list with an item the check cannot
  // evaluate is only a part of its line. Only what the text between the items does to a line matters, so each
  // list is read a few times at most.
  function joinedLine(open, close, joined, part) {
    const given = joined < 0 ? '|' : tokens[joined - 1].value === '(' ? ',' : tokens[joined - 2]?.value === '(' && tokens[joined - 1].type === 'string' ? tokens[joined - 1].value : '|';
    const between = /[|>(`]/.test(given) ? ' | ' : /[;&\n\r]/.test(given) ? ' ; ' : ' ';
    return kept(joinedLines, `${open}${between}${part}`, () => {
      const words = listWords(open + 1, close);
      return NODE_PROGRAM.test(words[0]?.trim()) || NPX_PROGRAM.test(words[0]?.trim()) || startsNode(words.join(between), { part: part || words.includes('?') || words.includes('node ?') });
    });
  }
  // The items of the list literal from tokens[at] to tokens[close], each its text; for one the check cannot
  // evaluate, '?', or a node command where it can give node's name (`win ? 'node.exe' : 'node'`) or builds one
  // (`'cd x && node ' + t`).
  function listWords(at, close) {
    return kept(listTexts, at, () => {
      const words = [];
      for (let item = at; item >= 0 && item < close;) {
        const read = evaluate(tokens, item, context);
        const whole = read && [',', ']'].includes(tokens[read.end]?.value);
        const next = whole ? read.end + 1 : skipItem(item);
        const end = next < 0 ? close : next;
        words.push(whole ? read.value : mayName(item, end) ? 'node ?' : '?');
        item = next;
      }
      return words;
    });
  }
  // Whether the list item from tokens[at] up to `end`, which the check cannot evaluate, may name node.
  function mayName(at, end) {
    return lineAt(at, true) || nodeGiven().gives(at, end);
  }
  // What the list at tokens[open] holds (readList), read once however many calls it is given to; any item of
  // one that names node may end its command, evaluated or not.
  function listRead(open) {
    const close = context.pairs.get(open);
    return kept(listReads, open, () => { const list = readList(listWords(open + 1, close)); return list.names && !list.ends ? { ...list, ends: endGiven().gives(open + 1, close) } : list; });
  }
  // A program that is not node given a list naming node, literal or held in a const
  // (`spawn('cross-env', ['A=1', 'node', t])`, npx's `['-c', 'node t']`): flagged, unless the program never runs
  // its arguments and the call's options run nothing either.
  function runnerList(callee, k, through = 'another program') {
    const program = evaluate(tokens, k, context);
    const read = program && tokens[program.end]?.value === ',';
    const from = read ? program.end + 1 : skipItem(k);
    const open = listFrom(from);
    if (open < 0) return false;
    if (!listStartsNode(read ? program.value : '?', listRead(open), runsBeside(from)) && !(through === 'npx' && namesNodeIn(open))) return false;
    unresolvedSpawns.push(`${callee}(${shown(tokens, k)}, [${shown(tokens, open + 1, SITE_TOKENS)}]) starts node through ${through}, which the check cannot follow`);
    return true;
  }
  // Whether npx's list at tokens[open] holds node's name anywhere, also where a condition only tests it.
  function namesNodeIn(open) {
    if (!nodeCounts) {
      nodeCounts = new Uint32Array(tokens.length + 1);
      for (let at = 0; at < tokens.length; at += 1) nodeCounts[at + 1] = nodeCounts[at] + (NODE_PROGRAM.test(evaluate(tokens, at, context)?.value.trim() ?? '') ? 1 : 0);
    }
    return nodeCounts[context.pairs.get(open)] > nodeCounts[open];
  }
  // A child_process function given a program the check cannot evaluate that can be node
  // (`spawn(win ? 'node.exe' : 'node', [t])`), and more beside it: flagged. exec's text is a command line.
  function eitherProgram(callee, k) {
    const next = skipItem(k);
    if (next < 0 || callee === 'exec' || callee === 'execSync') return false;
    if (evaluate(tokens, k, context)?.end === next - 1 || !nodeGiven().gives(k, next)) return false;
    unresolvedSpawns.push(`${callee}(${shown(tokens, k, SITE_TOKENS)}, ...) may start node with a script the check cannot follow`);
    return true;
  }
  // A node launch `callee(program, [...])`: the first list item that is not a node flag is the script,
  // and every later item that is a script path (a preload's main script, more test files) is too.
  function launched(callee, program, at) {
    if (tokens[at]?.value !== '[') { unresolvedSpawns.push(`${callee}(${program}, ${shown(tokens, at, SITE_TOKENS)}) has no literal argument list`); return; }
    if (!scriptsFrom(callee, at + 1)) unresolvedSpawns.push(`${callee}(${program}, [${shown(tokens, at + 1, SITE_TOKENS)}]) names no script the check can follow`);
  }
  // A shell given a literal list: a 'node' item starts the scripts after it; a node command line item
  // cannot be followed, also one joined with + or beside options that may run it (runsBeside).
  function shellList(callee, at) {
    const close = context.pairs.get(at - 1) ?? tokens.length;
    const beside = runsBeside(at - 1);
    while (at >= 0 && tokens[at] && tokens[at].value !== ']') {
      const item = evaluate(tokens, at, context);
      if (!item || ![',', ']'].includes(tokens[item.end]?.value)) {
        const next = skipItem(at);
        if (mayName(at, next < 0 ? close : next)) { unresolvedSpawns.push(`${callee}(..., [${shown(tokens, at, SITE_TOKENS)}]) is a shell command line the check cannot follow`); return; }
        at = next;
        continue;
      }
      if (NODE_PROGRAM.test(item.value)) {
        const next = tokens[item.end].value === ',' ? item.end + 1 : item.end;
        if (!scriptsFrom(callee, next)) unresolvedSpawns.push(`${callee}(..., ['node', ${shown(tokens, next, SITE_TOKENS)}]) names no script the check can follow`);
        return;
      }
      if (nodeLine(item.value, beside || tokens[item.end].value === ',')) { unresolvedSpawns.push(`${callee}(..., ['${item.value.slice(0, 40)}...']) is a shell command line the check cannot follow`); return; }
      at = tokens[item.end].value === ',' ? item.end + 1 : item.end;
    }
  }
  // The scripts a node argument list names from tokens[at]; false when it names none. After a
  // preload (`-r`, `--require`, `--import`, a loader) and its module, or one `--flag=module` item,
  // the main script is owed: it is started (a relative one flagged) and an item there the check cannot
  // evaluate is flagged.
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
      const inline = item.value.startsWith('-') ? item.value.indexOf('=') : -1;
      if (inline > 0 && PRELOAD_FLAGS.has(item.value.slice(0, inline))) {
        started(callee, item.value.slice(inline + 1));
        seen = true;
        owed = true;
        preload = false;
      } else if (item.value.startsWith('-')) preload = PRELOAD_FLAGS.has(item.value);
      else {
        if (!seen || owed) started(callee, item.value);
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
    for (let k = at; k < tokens.length; k += 1) {
      const value = tokens[k].type === 'punct' ? tokens[k].value : '';
      if (['(', '[', '{'].includes(value)) k = context.pairs.get(k) ?? tokens.length;
      else if ([')', ']', '}'].includes(value)) return -1;
      else if (value === ',') return k + 1;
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
// evaluates a load's argument, a parameter read through its default value
// (`root = path.resolve(__dirname, '..')`), and a const list of segments spread into it
// (`...SEGMENTS`, also inside Object.freeze). A root the file does not fix (the working folder, a
// parameter with no default, a caller's argument) leaves the path unread. A sorted list of
// repository paths. The hook scope check holds the files a reached module names to
// the scope file's `data_reads`; the merge walk reads only that list, so it stays as fast as before.
function dataPathsOf(reader, rel, source, tokens = tokenize(source)) {
  const file = path.join(reader.root, rel);
  const context = new FileContext({ tokens, dir: path.dirname(file), file, reads: false, keyed: false, programs: false, defaults: true });
  const found = new Set();
  for (let k = 0; k + 1 < tokens.length; k += 1) {
    const token = tokens[k];
    if (token.type !== 'ident' || isMark(tokens, k - 1, '.', '?.')) continue;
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

// A file's edges, or a GraphError naming a file whose brackets or templates nest deeper than the
// readers' own calls can go (thousands of levels), which no retry changes.
function readEdges(reader, files, rel, text) {
  try { return edgesOf(files, rel, text, reader.tokensOf ? reader.tokensOf(rel, text) : undefined); }
  catch (error) {
    if (error instanceof RangeError && /call stack/i.test(error.message)) throw new GraphError(`${rel} is nested too deep to check`, rel);
    throw error;
  }
}

// Every repository script reachable from the entries, with what each loads, level by level (each
// level read in one batch). `stops`: boundaries whose edges are not followed. `dynamic` and
// `dynamicSpawns` map a file to its scope declaration, whose `loads` become edges. `spawns`: follow
// child-process edges too. Each node records `via`, the file it was first reached from.
function graph(reader, entries, { stops = new Set(), dynamic = new Map(), dynamicSpawns = new Map(), spawns = false } = {}) {
  const nodes = new Map();
  const via = new Map();
  // Many files load the same ones, so whether a path is a file is asked once a walk.
  const known = new Map();
  const files = { root: reader.root, isFile: rel => { if (!known.has(rel)) known.set(rel, reader.isFile(rel)); return known.get(rel); } };
  let frontier = [...entries];
  while (frontier.length) {
    const texts = reader.readMany([...new Set(frontier.filter(rel => !nodes.has(rel) && !stops.has(rel)))]);
    const next = [];
    for (const rel of frontier) {
      if (nodes.has(rel)) continue;
      const text = texts.get(rel);
      const node = stops.has(rel) ? { loads: [], data: [], spawned: [], unresolved: [], unresolvedSpawns: [], specScripts: [] }
        : typeof text !== 'string' ? { loads: [], data: [], spawned: [], unresolved: ['the file is missing'], unresolvedSpawns: [], specScripts: [], missing: true }
          : readEdges(reader, files, rel, text);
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
        // (&&, ;, |, $(...), a backtick, a redirect) would run something no row names. The one ending allowed is
        // `; exit 0 # <words>`, which runs nothing: with onFailure it leaves only a time-out to refuse the call (hook-design.md).
        const match = /^node\s+"\$\{[A-Z_]+\}\/([^"\s]+)"((?:\s+[A-Za-z0-9_.,:=/@+-]+)*)(?:; exit 0 # [A-Za-z0-9 ,.:]+|\s*)$/.exec(command);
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
  return declaredReach(reader, () => []);
}

// ownerReach with more entries beside the hooks', which `moreEntries(scope)` names (toolkit-installed-files.cjs).
function declaredReach(reader, moreEntries) {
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
  entries.push(...moreEntries(scope));
  const nodes = graph(reader, [...new Set(entries)], { dynamic, dynamicSpawns, spawns: true });
  const reached = new Map();
  for (const [rel, node] of nodes) {
    if (node.missing) throw new GraphError(`${rel}, reached through ${chainTo(nodes, rel).join(' -> ')}, is missing`, rel);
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
  return { reached, nodes, reads, hookFiles };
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
  chainTo, dataPathsOf, edgesOf, declaredReach, graph, hookEntriesOf, ownerReach, siteMismatch, tokenize,
});
