'use strict';

// Forms the hook load graph (toolkit-hook-graph.cjs) reads in a file: node launches written as text
// (whether a shell command line or a program's argument list starts node, which modules a NODE_OPTIONS
// value preloads), and the names a file gives process, node's path, fork or Worker, child_process or
// worker_threads, and its import and export clauses. Each reader takes one pass over its text or
// tokens, so a long or hostile file costs no more than reading it. It loads nothing, reads no files and
// starts nothing.

// A word that names node: node or a path to it, also as an option's or a setting's value (`node@20` as
// npx names a version, `--exec=node`, `RUN=/usr/bin/node`) or after a git alias's `!`.
const NODE_WORD = /(?:^|[\\/=!])node(?:\.exe)?(?:@[^\\/=!]*)?$/i;
// Programs that never run what their arguments name. Node named in any other program's command counts
// as started, so a runner nobody listed (`cross-env`, `ssh`) is flagged: a program missing here costs
// only a declaration, one wrongly here hides a launch.
const QUIET_PROGRAMS = new Set(['echo', 'printf', 'cd', 'pushd', 'ls', 'dir', 'cat', 'type', 'which', 'where', 'whereis', 'grep', 'egrep', 'fgrep', 'findstr', 'mkdir', 'rm', 'rmdir', 'mv', 'cp', 'touch', 'test', '[', 'head', 'tail', 'wc', 'basename', 'dirname', 'ps', 'pgrep', 'pkill', 'kill', 'killall', 'tasklist', 'taskkill']);
// git runs programs through some commands (`bisect run`, `submodule foreach`, `rebase --exec`) and
// options (an alias set with `-c`), so it is quiet only with one of these straight after it.
const QUIET_GIT = new Set(['add', 'branch', 'cat-file', 'checkout', 'commit', 'diff', 'log', 'ls-files', 'ls-tree', 'merge-base', 'mv', 'reset', 'restore', 'rev-list', 'rev-parse', 'rm', 'show', 'status', 'switch', 'tag']);
// An environment setting before a command (`NODE_ENV=test node t.cjs`).
const SETTING = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Characters that end one command of a line outside quotes, and those that end only a word.
const COMMAND_ENDS = new Set([';', '&', '|', '(', ')', '`', '\n', '\r']);
const WORD_ENDS = new Set([' ', '\t', '<', '>']);
// What makes a quoted part run whatever program it is given to: a substitution, which a shell runs inside
// double quotes; where the quotes may be plain text (cmd reads `'` so), the end of a command in it.
const SUBSTITUTION = /\$\(|`/;
const COMMAND_END = /[;&|()`\n\r]/;
// Node flags whose value is a module loaded before the main script.
const PRELOAD_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader']);

const isNodeWord = word => NODE_WORD.test(word);
const programName = word => word.replace(/\.exe$/i, '').toLowerCase();

// A command is its words: [{ text, line, bare }], `line` where a quoted part of the word is a command
// line that starts node, `bare` where the word does not open with a quote.
const namesNode = words => words.some(word => word.line || isNodeWord(word.text));
// Whether the command's program, after any settings, is one that never runs its arguments: by its plain
// name, never a path (`./test` may be any script).
function isQuiet(words) {
  const at = words.findIndex(word => !(word.bare && SETTING.test(word.text)));
  if (at < 0) return false;
  const name = programName(words[at].text);
  return name === 'git' ? QUIET_GIT.has(words[at + 1]?.text) : QUIET_PROGRAMS.has(name);
}

// Whether a program given a list of arguments (no shell between them) starts node: an argument names
// node, or is a command line whose program is node.
function listStartsNode(program, args) {
  const words = [program, ...args].map(text => ({ text, line: isNodeWord(text.split(/\s/, 1)[0]), bare: false }));
  return namesNode(words) && !isQuiet(words);
}

// A lone program (`node`, a path to node, one with a blank in a folder's name) is no command line.
function loneProgram(line) {
  const text = line.replace(/^"(.*)"$/, '$1');
  if (!isNodeWord(text) || /[;&|<>$`\n\r]/.test(text)) return false;
  return !/\s/.test(text) || (/[\\/]/.test(text.split(/\s/, 1)[0]) && !/\s(?:[\\/-]|\.\.?[\\/]|[A-Za-z]:)/.test(text));
}

// Whether a shell command line starts node: node is named in any of its commands (`node t.cjs`,
// `cd x && node t.cjs`, `cross-env A=1 node t.cjs`), also inside a quoted part a shell may run
// (`sh -c "node t"`), unless that command's program is one that never runs its arguments (above) and its
// output reaches no command that may run it (`$(which node) t.cjs`, `echo node t.cjs | sh`).
function startsNode(line, depth = 0) {
  if (typeof line !== 'string' || !/node/i.test(line)) return false;
  if (depth === 0 && loneProgram(line)) return false;
  // A quoted part is read once more, two levels at most (each level changes the quote kind); node named
  // any deeper counts.
  if (depth > 2) return /(?:^|[^\w-])node(?![\w-])/i.test(line);
  let words = [];
  let word = null;
  let found = false;
  // The open brackets, true for a substitution's, and how many of those there are.
  const brackets = [];
  let substitutions = 0;
  let ticks = false;
  // Whether some quote here may be plain text (`\"`), so where a quoted part ends is not sure.
  const escaped = /\\["']/.test(line);
  // Node named by a quiet command whose output goes on to the next one.
  let fed = false;
  const endWord = () => { if (word) words.push(word); word = null; };
  const endCommand = (end, piped = false) => {
    endWord();
    if (!words.length) { if (end === ';' || end === '&') fed = false; return; }
    const named = fed || namesNode(words);
    if (named && (ticks || substitutions > 0 || !isQuiet(words))) found = true;
    fed = named && (piped || end === ')');
    words = [];
  };
  for (let k = 0; k < line.length && !found; k += 1) {
    const char = line[k];
    if (char === '"' || char === "'") {
      const close = line.indexOf(char, k + 1);
      const end = close < 0 ? line.length : close;
      const inner = line.slice(k + 1, end);
      word ??= { text: '', line: false, bare: false };
      if (startsNode(inner, depth + 1)) {
        word.line = true;
        if ((char === "'" || escaped ? COMMAND_END : SUBSTITUTION).test(inner)) found = true;
      }
      word.text += inner;
      k = end;
    } else if (WORD_ENDS.has(char)) endWord();
    // The `&` of a redirect (`2>&1`) ends nothing.
    else if (!COMMAND_ENDS.has(char) || (char === '&' && /[<>]/.test(line[k - 1] ?? ''))) {
      word ??= { text: '', line: false, bare: true };
      word.text += char;
    } else {
      const next = char === '|' ? line[k + 1] : '';
      endCommand(char, char === '|' && next !== '|');
      // `||` pipes nothing; `|&` is one pipe.
      if (next === '|' || next === '&') k += 1;
      else if (char === '`') ticks = !ticks;
      else if (char === '(') {
        brackets.push(/[$<]/.test(line[k - 1] ?? ''));
        if (brackets.at(-1)) substitutions += 1;
      } else if (char === ')' && brackets.pop()) substitutions -= 1;
    }
  }
  if (!found) endCommand('');
  return found;
}

// The words of a NODE_OPTIONS value as node splits them: blanks separate, double quotes group, and a
// backslash inside them keeps the next character.
function optionWords(value) {
  const words = [];
  let text = '';
  let open = false;
  let quote = false;
  for (let k = 0; k < value.length; k += 1) {
    const char = value[k];
    if (quote) {
      if (char === '\\' && k + 1 < value.length) { text += value[k + 1]; k += 1; }
      else if (char === '"') quote = false;
      else text += char;
    } else if (char === '"') { quote = true; open = true; }
    else if (char === ' ' || char === '\t' || char === '\n') { if (open) words.push(text); text = ''; open = false; }
    else { text += char; open = true; }
  }
  if (open) words.push(text);
  return words;
}

// The modules a list of node flags preloads (`-r x`, `--require x`, `--import=x`, a loader).
function preloadsIn(words) {
  const modules = [];
  for (let k = 0; k < words.length; k += 1) {
    const word = words[k];
    const inline = word.startsWith('-') ? word.indexOf('=') : -1;
    if (inline > 0 && PRELOAD_FLAGS.has(word.slice(0, inline))) modules.push(word.slice(inline + 1));
    else if (PRELOAD_FLAGS.has(word) && k + 1 < words.length) { modules.push(words[k + 1]); k += 1; }
  }
  return modules;
}

// The modules a NODE_OPTIONS value preloads.
const preloadsOf = value => preloadsIn(optionWords(value));

// ---------------------------------------------------------------------------------------------
// Names a file gives what the walker follows, each read in one pass over its tokens.

const PROCESS_MODULES = new Set(['process', 'node:process']);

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

// The names a file binds to process itself: `p = process`, `p = globalThis.process` (also `?.`,
// `['process']` or `?.['process']`), `p = ` a require of 'node:process' (or 'process'), and
// `{ process: p } = globalThis`.
function processNamesOf(tokens) {
  const names = new Set();
  const notRead = at => !['.', '?.', '[', '('].includes(tokens[at]?.value);
  for (let k = 2; k < tokens.length; k += 1) {
    // A `process :` may be a destructuring key or the end of a ternary branch (`ok ? p = process : 0`),
    // so the assignment reader below still reads it.
    if (tokens[k].type === 'ident' && tokens[k].value === 'process' && tokens[k + 1]?.value === ':') destructured(k);
    if (tokens[k - 1].type !== 'punct' || tokens[k - 1].value !== '=' || tokens[k - 2].type !== 'ident') continue;
    let at = k;
    let end = 0;
    if (tokens[at].value === 'globalThis') {
      const open = tokens[at + 1]?.value === '?.' && tokens[at + 2]?.value === '[' ? at + 2 : at + 1;
      if (tokens[open]?.value === '[' && tokens[open + 1]?.type === 'string' && tokens[open + 1].value === 'process' && tokens[open + 2]?.value === ']') end = open + 3;
      else if (['.', '?.'].includes(tokens[at + 1]?.value)) at += 2;
    }
    if (!end && tokens[at].type === 'ident' && tokens[at].value === 'process') end = at + 1;
    else if (!end && tokens[at].value === 'require' && tokens[at + 1]?.value === '(' && tokens[at + 2]?.type === 'string' && PROCESS_MODULES.has(tokens[at + 2].value) && tokens[at + 3]?.value === ')') end = at + 4;
    if (end && notRead(end)) names.add(tokens[k - 2].value);
  }
  return names;

  // `{ process: p } = globalThis`: the key at tokens[k], in a pattern whose closing brace is followed by
  // `= globalThis` read no further.
  function destructured(k) {
    if (!['{', ','].includes(tokens[k - 1]?.value) || tokens[k + 2]?.type !== 'ident' || !['}', ','].includes(tokens[k + 3]?.value)) return;
    let depth = 0;
    let at = k + 3;
    for (; at < tokens.length; at += 1) {
      const value = tokens[at].type === 'punct' ? tokens[at].value : '';
      if (['(', '[', '{'].includes(value)) depth += 1;
      else if ([')', ']', '}'].includes(value)) { if (depth === 0) break; depth -= 1; }
    }
    if (tokens[at]?.value === '}' && tokens[at + 1]?.value === '=' && tokens[at + 2]?.value === 'globalThis' && notRead(at + 3)) names.add(tokens[k + 2].value);
  }
}

// The names a file gives fork or Worker: `const { fork: start } = ...` (a string key too; a key of
// an object literal, `literalAt`, names nothing), `const start = cp.fork`, and an import clause's `as`
// name, also of a string import name (`import { 'fork' as start }`).
function aliasesOf(tokens, original, literalAt) {
  const names = new Set([original]);
  for (let k = 1; k + 1 < tokens.length; k += 1) {
    if (tokens[k].value !== original || !['ident', 'string'].includes(tokens[k].type)) continue;
    // `{ fork: start } = ...`, and `import { fork as start } from ...` (an export's `as` names nothing here).
    if (['{', ','].includes(tokens[k - 1].value) && tokens[k + 2]?.type === 'ident'
      && ((tokens[k + 1].value === ':' && !literalAt(k)) || (tokens[k + 1].value === 'as' && clauseOf(tokens, k)?.kind === 'import'))) names.add(tokens[k + 2].value);
    if (tokens[k].type !== 'ident') continue;
    // `start = cp.fork;` names it; a member set so (`module.exports = cp.fork`) hands it on instead.
    const start = ['.', '?.'].includes(tokens[k - 1].value) && tokens[k - 2]?.type === 'ident' ? k - 2 : k;
    if (tokens[start - 1]?.value === '=' && tokens[start - 2]?.type === 'ident' && !['.', '?.'].includes(tokens[start - 3]?.value)
      && [';', ',', ')'].includes(tokens[k + 1].value)) names.add(tokens[start - 2].value);
  }
  return names;
}

// The import or export clause whose braces hold tokens[k] (`import { fork as start }`,
// `import cp, { fork }`, `export { fork as run }`): { kind: 'import' | 'export', open, close, from },
// or null; `from` is the module a clause names after it, or null. Every clause of a file is found in
// one pass on first use, so a long clause costs one read however many names it holds.
const CLAUSES = new WeakMap();
function clauseOf(tokens, k) {
  let clauses = CLAUSES.get(tokens);
  if (!clauses) CLAUSES.set(tokens, (clauses = clausesOf(tokens)));
  return clauses.get(k) ?? null;
}
function clausesOf(tokens) {
  const clauses = new Map();
  for (let open = 0; open < tokens.length; open += 1) {
    if (tokens[open].type !== 'punct' || tokens[open].value !== '{') continue;
    const head = tokens[open - 1]?.value === ',' && tokens[open - 2]?.type === 'ident' ? open - 3 : open - 1;
    const kind = tokens[open - 1]?.value === 'export' ? 'export' : tokens[head]?.value === 'import' ? 'import' : null;
    if (!kind) continue;
    let close = open + 1;
    while (tokens[close] && (tokens[close].type === 'ident' || tokens[close].type === 'string' || tokens[close].value === ',')) close += 1;
    if (tokens[close]?.value !== '}') continue;
    const from = tokens[close + 1]?.value === 'from' && tokens[close + 2]?.type === 'string' ? tokens[close + 2].value : null;
    const clause = { kind, open, close, from };
    for (let at = open + 1; at < close; at += 1) clauses.set(at, clause);
    open = close;
  }
  return clauses;
}

// The names the file binds to child_process or worker_threads, each with every module it is bound to
// anywhere in the file ([{ name, direct }]: one name can be bound in two functions), in one pass: a
// require's or an awaited dynamic import's value (`direct` when read no further), and an ESM default
// or namespace import, such as `import cp from`, `import cp, { x } from`, `import * as cp from`,
// `import d, * as cp from`, `import { default as cp } from`. `pairs` gives the file's bracket pairs,
// asked for only when an import names more than one binding.
function moduleNamesOf(tokens, pairs, esm) {
  const names = new Map();
  const add = (name, spec, direct) => { if (/child_process|worker_threads/.test(spec)) (names.get(name) ?? names.set(name, []).get(name)).push({ name: spec, direct }); };
  for (let k = 1; k + 2 < tokens.length; k += 1) {
    const token = tokens[k];
    if (token.type !== 'ident') continue;
    const call = tokens[k + 1].value === '(' && tokens[k + 2].type === 'string';
    const whole = call && tokens[k + 3]?.value === ')' && !['.', '?.', '['].includes(tokens[k + 4]?.value);
    if (token.value === 'require' && call && tokens[k - 1].value === '=' && k >= 2) add(tokens[k - 2].value, tokens[k + 2].value, whole);
    else if (token.value === 'import' && call && tokens[k - 1].value === 'await' && tokens[k - 2]?.value === '=' && tokens[k - 3]?.type === 'ident') add(tokens[k - 3].value, tokens[k + 2].value, whole);
    else if (tokens[k - 1].value === 'import') { const spec = importedFrom(tokens, k + 1, pairs); if (spec) add(token.value, spec, true); }
    else if (tokens[k - 1].value === 'as') {
      const star = tokens[k - 2]?.value === '*' && (tokens[k - 3]?.value === 'import' || (tokens[k - 3]?.value === ',' && tokens[k - 5]?.value === 'import'));
      const clause = star || !esm || tokens[k - 2]?.value !== 'default' ? null : clauseOf(tokens, k - 2);
      const spec = star ? importedFrom(tokens, k + 1, pairs) : clause?.kind === 'import' ? clause.from : null;
      if (spec) add(token.value, spec, true);
    }
  }
  return names;
}
// The module an import clause names from tokens[at] on (`, { x } from 'm'`, `from 'm'`), or null.
function importedFrom(tokens, at, pairs) {
  while (tokens[at] && tokens[at].value === ',') {
    at += 1;
    if (tokens[at]?.value === '{') at = (pairs().get(at) ?? tokens.length) + 1;
    else if (tokens[at]?.value === '*' && tokens[at + 1]?.value === 'as') at += 3;
    else return null;
  }
  return tokens[at]?.value === 'from' && tokens[at + 1]?.type === 'string' ? tokens[at + 1].value : null;
}

module.exports = { PRELOAD_FLAGS, PROCESS_MODULES, aliasesOf, clauseOf, listStartsNode, moduleNamesOf, nodeNamesOf, preloadsIn, preloadsOf, processNamesOf, startsNode };
