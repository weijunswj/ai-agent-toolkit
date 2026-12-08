'use strict';

// The hook load graph: which repository files a host hook entry loads or starts, read without running
// them. One walker for two readers: the hook scope check (check-hook-scope.cjs, Toolkit's CI, on the
// working tree) and the merge scope check (toolkit-auto-merge-eligible.cjs, at the two ends of a pull
// request through git), so a change to any module a hook loads waits for the owner's merge like the
// hook entry itself. Harness-neutral library code: it holds no harness's vocabulary.
//
// Edges, each followed without running anything:
//   - a static require whose argument is a string, `__dirname` or `__filename`, a `const` bound in the
//     same file to such a value, or path.join / path.resolve (or bare join / resolve) of those; a
//     required file that is not a script (a JSON file) is reached but not read;
//   - a require the scope file declares (`dynamic_requires`: the files it loads);
//   - a node child process, through any call (spawn, a launch helper): `process.execPath` or the string
//     'node' as the call's first argument and, as the first item of a literal argument list that is
//     not a node flag, a script path the same evaluation reaches; fork or new Worker with such a path;
//   - a child process the scope file declares (`dynamic_spawns`: the scripts it starts).
// What cannot be followed is listed per file: `unresolved` (requires, and a missing file) and
// `unresolvedSpawns`: a node launch with no literal list or no script the evaluation reaches,
// `process.execPath` held as a value (a variable, a launch spec, a template) rather than passed to a
// call, and a shell command line starting node given to a child_process function. Accepted gap: a
// node program reached only through a variable that never held `process.execPath` (a path from a
// setting), or a shell command line built elsewhere and passed to a helper.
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
const NODE_PROGRAM = /^node(?:\.exe)?$/i;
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
// Path expressions: a string, `__dirname`, `__filename`, a `const` bound in the same file to such a
// value, or path.join / path.resolve (or bare join / resolve) of those.

function constBindings(tokens) {
  const bindings = new Map();
  for (let k = 0; k + 3 < tokens.length; k += 1) {
    if (tokens[k].type === 'ident' && tokens[k].value === 'const' && tokens[k + 1].type === 'ident' && tokens[k + 2].value === '=') {
      if (!bindings.has(tokens[k + 1].value)) bindings.set(tokens[k + 1].value, k + 3);
    }
  }
  return bindings;
}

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
  if (next === k + 1 && context.bindings.has(name)) {
    const bound = evaluate(tokens, context.bindings.get(name), context, depth + 1);
    return bound ? { value: bound.value, end: next } : null;
  }
  return null;
}

// The token after the bracket that closes tokens[open], or -1.
function closing(tokens, open) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  let depth = 0;
  for (let k = open; k < tokens.length; k += 1) {
    if (tokens[k].type !== 'punct') continue;
    if (pairs[tokens[k].value]) depth += 1;
    else if ([')', ']', '}'].includes(tokens[k].value)) { depth -= 1; if (depth === 0) return k + 1; }
  }
  return -1;
}

// The repository file an absolute path names: { target } or { problem: 'leaves the repository' or
// 'finds no file' }.
function resolveTarget(reader, absolute) {
  const rel = posix(path.relative(reader.root, absolute));
  if (rel === '' || rel.startsWith('../') || path.isAbsolute(rel)) return { problem: 'leaves the repository' };
  const target = [rel, ...SCRIPT_EXTENSIONS.map(ext => rel + ext)].find(file => reader.isFile(file));
  return target ? { target } : { problem: 'finds no file' };
}

// The text of one argument or list item from tokens[from], up to six tokens, for a finding.
function shown(tokens, from) {
  let depth = 0;
  const out = [];
  for (let k = from; k < tokens.length && out.length < 6; k += 1) {
    const value = tokens[k].value;
    if (tokens[k].type === 'punct' && ['(', '[', '{'].includes(value)) depth += 1;
    else if (tokens[k].type === 'punct' && [')', ']', '}', ','].includes(value)) { if (depth === 0) break; if (value !== ',') depth -= 1; }
    out.push(tokens[k].type === 'string' ? `'${value}'` : value);
  }
  return out.join('');
}

// What one script loads: the repository scripts it requires (`loads`), the other files it requires
// (`data`), the scripts it starts as node child processes (`spawned`), and what cannot be followed
// (`unresolved` for requires, `unresolvedSpawns` for child processes).
function edgesOf(reader, rel, source, tokens = tokenize(source)) {
  const file = path.join(reader.root, rel);
  const context = { dir: path.dirname(file), file, bindings: constBindings(tokens) };
  const loads = new Set();
  const data = new Set();
  const spawned = new Set();
  const unresolved = [];
  const unresolvedSpawns = [];
  for (let k = 0; k + 1 < tokens.length; k += 1) {
    const token = tokens[k];
    if (token.type !== 'ident' || tokens[k + 1].value !== '(' || tokens[k - 1]?.value === 'function') continue;
    if (token.value === 'require') {
      if (tokens[k - 1]?.value === '.') continue;
      const argument = evaluate(tokens, k + 2, context);
      if (!argument || tokens[argument.end]?.value !== ')') {
        unresolved.push(`require(${tokens.slice(k + 2, k + 8).map(t => t.value).join('')}...)`);
        continue;
      }
      const spec = argument.value;
      const local = path.isAbsolute(spec) || spec.startsWith('./') || spec.startsWith('../');
      if (!local) continue;
      const found = resolveTarget(reader, path.isAbsolute(spec) ? spec : path.resolve(context.dir, spec));
      if (found.problem) { unresolved.push(`require('${spec}') ${found.problem}`); continue; }
      if (SCRIPT_EXTENSIONS.includes(path.extname(found.target))) loads.add(found.target);
      else data.add(found.target);
      continue;
    }
    if (token.value === 'fork') {
      const item = evaluate(tokens, k + 2, context);
      if (!item || ![',', ')'].includes(tokens[item.end]?.value)) {
        // A method or function named fork, not a call: fork(x) { ... }.
        const end = closing(tokens, k + 1);
        if (end > 0 && tokens[end]?.value === '{') continue;
        unresolvedSpawns.push(`fork(${shown(tokens, k + 2)}) names no script the check can follow`);
        continue;
      }
      started('fork', item.value);
      continue;
    }
    if (token.value === 'Worker' && tokens[k - 1]?.value === 'new') {
      const item = evaluate(tokens, k + 2, context);
      if (!item || ![',', ')'].includes(tokens[item.end]?.value)) unresolvedSpawns.push(`new Worker(${shown(tokens, k + 2)}) names no script the check can follow`);
      else started('new Worker', item.value);
    }
  }
  // Node programs, wherever they appear, whatever calls them (a launch helper as much as spawn):
  // `process.execPath` and the string 'node' as a call's first argument, with a literal argument list,
  // start the script that list names; `process.execPath` passed alone (path.dirname(process.execPath))
  // is a path, not a launch; held anywhere else (a variable, a launch spec, a template) it is a node
  // program the check cannot follow. A shell command line that starts node, given to a child_process
  // function, cannot be followed either.
  for (let k = 0; k < tokens.length; k += 1) {
    const token = tokens[k];
    const execPath = token.type === 'ident' && token.value === 'process' && !['.', '?.'].includes(tokens[k - 1]?.value) && tokens[k + 1]?.value === '.' && tokens[k + 2]?.value === 'execPath';
    const nodeName = token.type === 'string' && NODE_PROGRAM.test(token.value);
    if (execPath || nodeName) {
      const program = execPath ? 'process.execPath' : `'${token.value}'`;
      const after = tokens[k + (execPath ? 3 : 1)];
      const callee = calleeOf(tokens, k);
      if (callee && after?.value === ')') continue;
      if (callee && after?.value === ',') { launched(callee, program, k + (execPath ? 4 : 2)); continue; }
      if (execPath) unresolvedSpawns.push(`process.execPath ${callee ? `in ${callee}(...) with no argument list` : `held as a value (${shown(tokens, Math.max(0, k - 3))})`} starts node with a script the check cannot follow`);
      continue;
    }
    if ((token.type === 'string' || token.type === 'template') && NODE_COMMAND.test(token.value) && PROCESS_RUNNERS.has(calleeOf(tokens, k))) {
      unresolvedSpawns.push(`${calleeOf(tokens, k)}('${token.value.slice(0, 40)}...') is a shell command line the check cannot follow`);
    }
  }
  return { loads: [...loads].sort(), data: [...data].sort(), spawned: [...spawned].sort(), unresolved, unresolvedSpawns };

  // A node launch `callee(program, [...])`: the first list item that is not a node flag is the script.
  function launched(callee, program, at) {
    if (tokens[at]?.value !== '[') { unresolvedSpawns.push(`${callee}(${program}, ${shown(tokens, at)}) has no literal argument list`); return; }
    at += 1;
    while (tokens[at] && tokens[at].value !== ']') {
      if (tokens[at].value === '...') break;
      const item = evaluate(tokens, at, context);
      if (!item || ![',', ']'].includes(tokens[item.end]?.value)) break;
      if (!item.value.startsWith('-')) { started(callee, item.value); return; }
      at = tokens[item.end].value === ',' ? item.end + 1 : item.end;
    }
    unresolvedSpawns.push(`${callee}(${program}, [${shown(tokens, at)}]) names no script the check can follow`);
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
// not declare with the matching count.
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
      if (found.length && (!declared || declared.count !== found.length)) throw new GraphError(`${rel}: ${found[0]} cannot be followed and ${kind} does not declare it`, rel);
    }
    reached.set(rel, chainTo(nodes, rel));
    for (const data of node.data) if (!reached.has(data) && !nodes.has(data)) reached.set(data, chainTo(nodes, rel, data));
  }
  return { reached, nodes };
}

module.exports = Object.freeze({
  SCOPE, SCRIPT_EXTENSIONS, CommitReader, GitBlobs, GraphError, LIKELY_LOADED, TreeReader,
  chainTo, edgesOf, graph, hookEntriesOf, ownerReach, tokenize,
});
