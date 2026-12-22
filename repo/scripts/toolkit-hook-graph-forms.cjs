'use strict';

// Forms the hook load graph (toolkit-hook-graph.cjs) reads in a file: node launches written as text
// (whether a shell command line starts node anywhere in it, which modules a NODE_OPTIONS value
// preloads), and the names a file gives process, node's path, fork or Worker, child_process or
// worker_threads, and its import and export clauses. Each reader takes one pass over its text or
// tokens, so a long or hostile file costs no more than reading it. It loads nothing, reads no files and
// starts nothing.

// Node by name or by a path to it (`node@20` as npx names a version too).
const NODE_WORD = /(?:^|[\\/])node(?:\.exe)?(?:@[^\\/]*)?$/i;
// Words that run the command after them: a line whose command is one of these starts node when any
// later word of that command is node (`env node t.cjs`, `npx -y node t.cjs`, `npm exec -- node t.cjs`).
const RUNNERS = new Set(['env', 'exec', 'command', 'nohup', 'time', 'nice', 'sudo', 'doas', 'timeout', 'xargs', 'npx', 'npm', 'pnpm', 'yarn', 'bunx', 'cmd', 'start', 'call', 'sh', 'bash', 'zsh', 'dash', 'pwsh', 'powershell']);
// An environment setting before a command (`NODE_ENV=test node t.cjs`).
const SETTING = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Characters that end one command of a line outside quotes.
const COMMAND_ENDS = new Set([';', '&', '|', '(', ')', '`', '\n', '\r']);
// Node flags whose value is a module loaded before the main script.
const PRELOAD_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader']);

const isNodeWord = word => NODE_WORD.test(word);
const runnerName = word => word.split(/[\\/]/).pop().replace(/\.(?:exe|cmd)$/i, '').toLowerCase();

// Whether a command (its words) starts node: node is its program, after any settings, or a word after
// a runner that is its program.
function commandStartsNode(words) {
  let at = 0;
  while (at < words.length && SETTING.test(words[at].text) && !words[at].quoted) at += 1;
  if (at >= words.length) return false;
  if (isNodeWord(words[at].text)) return true;
  if (!RUNNERS.has(runnerName(words[at].text))) return false;
  for (let k = at + 1; k < words.length; k += 1) if (isNodeWord(words[k].text)) return true;
  return false;
}

// Whether node is the program of any command of a shell command line, directly or after a runner word
// listed above (`node t.cjs`, `cd x && node t.cjs`, `/usr/bin/node t.cjs`, `env node t.cjs`), also inside
// a quoted part a shell runs (`sh -c "node t"`). A runner not listed (`cross-env`) is not read.
// A lone program word (`node`, a path to node) is a program, not a command line.
function startsNode(line, depth = 0) {
  if (typeof line !== 'string' || !/node/i.test(line)) return false;
  if (depth === 0 && isNodeWord(line.replace(/^"(.*)"$/, '$1'))) return false;
  let words = [];
  let text = '';
  let quoted = false;
  let open = false;
  let found = false;
  const endWord = () => {
    if (open) words.push({ text, quoted });
    text = '';
    quoted = false;
    open = false;
  };
  const endCommand = () => {
    endWord();
    if (!found && commandStartsNode(words)) found = true;
    words = [];
  };
  for (let k = 0; k < line.length && !found; k += 1) {
    const char = line[k];
    if (char === '"' || char === "'") {
      const close = line.indexOf(char, k + 1);
      const end = close < 0 ? line.length : close;
      const inner = line.slice(k + 1, end);
      // A quoted part may be a command line a shell runs; read it once more, two levels at most
      // (each level changes the quote kind).
      if (depth < 2 && startsNode(inner, depth + 1)) found = true;
      text += inner;
      quoted = true;
      open = true;
      k = end;
    } else if (char === '$' && line[k + 1] === '(') {
      endCommand();
      k += 1;
    } else if (COMMAND_ENDS.has(char)) endCommand();
    else if (char === ' ' || char === '\t') endWord();
    else { text += char; open = true; }
  }
  if (!found) endCommand();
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
  for (let k = 1; k + 2 < tokens.length; k += 1) {
    if (tokens[k].value !== original || !['ident', 'string'].includes(tokens[k].type)) continue;
    // `{ fork: start } = ...`, and `import { fork as start } from ...` (an export's `as` names nothing here).
    if (['{', ','].includes(tokens[k - 1].value) && tokens[k + 2].type === 'ident'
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

module.exports = { PRELOAD_FLAGS, PROCESS_MODULES, aliasesOf, clauseOf, moduleNamesOf, nodeNamesOf, preloadsIn, preloadsOf, processNamesOf, startsNode };
