'use strict';

// Forms the hook load graph (toolkit-hook-graph.cjs) reads in a file: node launches written as text
// (whether a shell command line or a program's argument list starts node, which modules a NODE_OPTIONS
// value preloads), and the names a file gives process, node's path, fork or Worker, child_process or
// worker_threads, and its import and export clauses. Each reader takes one pass over its text or
// tokens, so a long or hostile file costs no more than reading it. It loads nothing, reads no files and
// starts nothing.
//
// Known gaps of the whole graph, neither followed nor flagged (examples, not a complete list): a node program
// reached only through a variable that never held node's path (a path from a setting), a shell command line
// built elsewhere and passed to a helper or to a renamed child_process function, a spec script another file
// hands to a helper, fork or Worker through a computed key the check cannot evaluate, a command line another
// call builds (`util.format('node %s', t)`), an argument list the file does not write out (a parameter, or items
// another call adds), unquoted node text a quiet program prints that is written to a file and then run, or that
// a value joined on in the code sends to a shell, node under another program name (`nodejs`), the
// process's argv destructured as a list, template-literal keys, `global.process`, `--eval=` code before a
// script, and a data file named other than by a path from the reading module's own folder (from the working
// folder, a setting or a caller's argument). The readers follow what one call is given, not what the program
// prints or keeps, so they also miss code that runs a quiet line's output: given to another call, or as its
// `input`, or read back by a later call (`git commit -m "node t"`, then `git log | sh`), or printed by a shell
// inside the line (`bash -c 'echo node t' | sh`).

// A word that names node: node or a path to it, also as an option's or a setting's value (`node@20` as
// npx names a version, `--exec=node`, `RUN=/usr/bin/node`) or after a git alias's `!`, cmd's `@` or `^`.
const NODE_WORD = /(?:^|[\\/=!@^])node(?:\.exe)?(?:@[^\\/=!]*)?$/i;
// Node named anywhere in a text, for the places where its words cannot be told apart.
const NODE_NAMED = /(?:^|[^\w.-])node(?:\.exe)?(?![\w:/-]|\.\w|\\\w)/i;
// Programs that never run what their arguments name. Node named in any other program's command counts
// as started, so a runner nobody listed (`cross-env`, `ssh`) is flagged: a program missing here costs
// only a declaration, one wrongly here hides a launch.
const QUIET_PROGRAMS = new Set(['echo', 'printf', 'cd', 'pushd', 'ls', 'dir', 'cat', 'type', 'which', 'where', 'whereis', 'grep', 'egrep', 'fgrep', 'findstr', 'mkdir', 'rm', 'rmdir', 'mv', 'cp', 'touch', 'test', '[', 'head', 'tail', 'wc', 'basename', 'dirname', 'ps', 'pgrep', 'pkill', 'kill', 'killall', 'tasklist', 'taskkill']);
// git runs programs through some commands (`bisect run`, `submodule foreach`, `rebase --exec`) and
// options (an alias set with `-c`), so it is quiet only with one of these straight after it.
const QUIET_GIT = new Set(['add', 'branch', 'cat-file', 'checkout', 'commit', 'diff', 'log', 'ls-files', 'ls-tree', 'merge-base', 'mv', 'reset', 'restore', 'rev-list', 'rev-parse', 'rm', 'show', 'status', 'switch', 'tag']);
// What lets a quiet program keep its text or its input where a later command may run it: a copy, and an
// option that names a file (`git log --output=x`) or a variable (`printf -v X`), read without the characters a
// shell drops (`\-v`); a word the shell fills in (`$X`, cmd's `%X%` or `!X!`) may be one.
const KEEPING_PROGRAMS = new Set(['cp', 'mv']);
const KEEPING_OPTION = /^(?:-v|--ou)|\$|%\w+%|!\w+!/;
// An environment setting before a command (`NODE_ENV=test node t.cjs`).
const SETTING = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Characters that end one command of a line outside quotes, and those that end only a word.
const COMMAND_ENDS = new Set([';', '&', '|', '(', ')', '`', '\n', '\r']);
const WORD_ENDS = new Set([' ', '\t', '<', '>', ',', '}']);
// Quoted text that is more than a program's argument where a shell does not see the quotes (cmd reads `'`
// as a plain character): it ends a command or writes to a file.
const COMMAND_IN = /[;&|()`\n\r>]/;
// Where a quoted part ends is not sure: quotes inside a substitution (`"$(cat "x")"`) or a here-document, or
// one that may be a plain character (`\"`, cmd's `^"`, PowerShell's backtick) or follows bash's `$`.
const UNSURE_QUOTES = /[\\^$]["']|\$\(|`|(?<!<)<<(?!<)/;
// What the reader below does not follow, in quotes or not: bash 5.3's `${ command; }`, a redirect into a
// command (`> >(sh)`) and PowerShell's curly quotes. Node named anywhere on such a line counts.
const UNREAD = /\$\{[\s|(]|>\(|[\u2018-\u201e]/;
// Where a redirect writes that keeps nothing: another output (`>&2`), closed, or thrown away.
const NO_FILE = /^>?\s?(?:&\s?[12-]|\/dev\/(?:null|stdout|stderr)|nul)(?=[\s;&|)]|$)/i;
// Node flags whose value is a module loaded before the main script.
const PRELOAD_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader']);

const isNodeWord = word => NODE_WORD.test(word);
const programName = word => word.replace(/\.exe$/i, '').toLowerCase();

// A command is its words: [{ text, line, bare }], `line` where a quoted part of the word is a command
// line that starts node, `bare` where the word does not open with a quote. `quiet`: the command's program,
// after any settings, is one that never runs its arguments, by its plain name, never a path (`./test` may be
// any script), and no setting names node. `keepsNothing`: it is quiet, no setting changes what it runs
// (`GIT_EDITOR=sh`), and it leaves its text nowhere a later command could run it.
const namesNode = word => word.line || isNodeWord(word.text);
function judged(words) {
  const at = words.findIndex(word => !(word.bare && SETTING.test(word.text)));
  if (at < 0 || words.slice(0, at).some(namesNode)) return { quiet: false, keepsNothing: false };
  const name = programName(words[at].text);
  const quiet = name === 'git' ? QUIET_GIT.has(words[at + 1]?.text) : QUIET_PROGRAMS.has(name);
  return { quiet, keepsNothing: quiet && at === 0 && !KEEPING_PROGRAMS.has(name) && !words.some(word => KEEPING_OPTION.test(word.text.replace(/[\\^]/g, ''))) };
}

// What a program's list of arguments holds, read once however many calls it is given to: whether one names node
// or, read as a command line of its own, starts it (`names`), whether one would end its command were the list
// given to a shell (`ends`), and whether one is a node command line, more than node's name (`lines`).
const argument = text => ({ text, line: startsNode(text, { depth: 1 }), bare: false });
function readList(args) {
  return { first: args[0] ?? '', names: args.some(text => namesNode(argument(text))), ends: args.some(text => COMMAND_IN.test(text)), lines: args.some(text => startsNode(text, { part: true })) };
}
// Whether a program given such a list starts node. One that never runs its arguments may name it, unless a
// shell may end its command there (`shell: true`) or the call's options may run what it is given (`part`).
function listStartsNode(program, list, part = false) {
  const words = [argument(program), { text: list.first }];
  return (namesNode(words[0]) || list.names) && (!judged(words).quiet || list.ends || (part && list.lines));
}

// A lone program (`node`, a path to node, one with a blank in a folder's name) is no command line.
function loneProgram(line) {
  const text = line.replace(/^"(.*)"$/, '$1');
  if (!isNodeWord(text) || /[;&|<>$`"\n\r]/.test(text)) return false;
  return !/\s/.test(text) || (/[\\/]/.test(text.split(/\s/, 1)[0]) && !/\s(?:[\\/-]|\.\.?[\\/]|[A-Za-z]:)/.test(text));
}

// Whether a shell command line starts node. Node named by a plain word of a command (`node t.cjs`,
// `cd x && node t.cjs`, `cross-env A=1 node t.cjs`) counts unless that command's program never runs its
// arguments (above) and its output reaches no command that may run it (`$(which node) t.cjs`,
// `echo node t.cjs | sh`, also in a group piped on). A quoted part that starts node (`sh -c "node t"`) counts
// unless the whole line is quiet: every command keeps nothing, none writes to a file, and where each quoted
// part ends is sure. Where it is not (also a quote left open, or one in a comment), node named anywhere counts.
// `part`: more text is joined to the line, or a setting or a file given beside it, out of the reader's sight,
// so it is never quiet as a whole.
function startsNode(line, { part = false, depth = 0 } = {}) {
  if (typeof line !== 'string' || !/node/i.test(line)) return false;
  if (depth === 0 && loneProgram(line)) return false;
  // A quoted part is read once more, two levels at most (each level changes the quote kind).
  const hasQuotes = /["']/.test(line);
  if (depth > 2 || UNREAD.test(line) || (hasQuotes && UNSURE_QUOTES.test(line))) return NODE_NAMED.test(line);
  let words = [];
  let word = null;
  let found = false;
  // The open brackets, true for a substitution's, and how many of those there are.
  const brackets = [];
  let substitutions = 0;
  let ticks = false;
  // Node named by a quiet command whose output goes on to the next one, and by any quiet command so far: a
  // group, loop or function piped on later may have printed it.
  let fed = false;
  let printed = false;
  // Whether a quoted part starts node, and whether the line may run it. A quoted part of another line is
  // not judged alone: what its command prints goes where that line's output goes.
  let quoted = false;
  let loud = part || depth > 0;
  // Whether the reader stands straight after cmd's `in (`, where a loop reads the output of a quoted command.
  let looped = false;
  const endWord = () => { if (word) words.push(word); word = null; };
  const endCommand = (end, piped = false) => {
    endWord();
    if (!words.length) { fed = piped ? fed || printed : fed && end !== ';' && end !== '&'; return; }
    const { quiet, keepsNothing } = judged(words);
    const named = fed || words.some(item => isNodeWord(item.text));
    if (words.some(item => item.line)) quoted = true;
    if (!keepsNothing) loud = true;
    if ((named && (ticks || substitutions > 0 || !quiet)) || (quoted && loud)) found = true;
    printed ||= named;
    // A block (PowerShell's `where { ... }`) is given what its command is.
    fed = (named && (piped || end === ')')) || (printed && piped && !quiet) || (fed && end === '{');
    words = [];
  };
  for (let k = 0; k < line.length && !found; k += 1) {
    const char = line[k];
    if (char === '"' || char === "'") {
      const close = line.indexOf(char, k + 1);
      if (close < 0) return NODE_NAMED.test(line);
      const inner = line.slice(k + 1, close);
      // An odd double quote in it opens one for cmd, so where the parts after it end is not sure.
      if (char === "'" && inner.split('"').length % 2 === 0) return NODE_NAMED.test(line);
      word ??= { text: '', line: false, bare: false };
      if (startsNode(inner, { depth: depth + 1 })) word.line = true;
      if (looped && NODE_NAMED.test(inner)) found = true;
      if (char === "'" && COMMAND_IN.test(inner)) { loud = true; if (word.line) found = true; }
      word.text += inner;
      k = close;
    } else if (WORD_ENDS.has(char)) {
      endWord();
      if (char === '>' && line[k - 1] !== '>' && !NO_FILE.test(line.slice(k + 1, k + 24))) loud = true;
    // The `&` of a redirect (`2>&1`) ends nothing; one after an escaped `>` (`\>&`, cmd's `^>&`) does.
    } else if (COMMAND_ENDS.has(char) && !(char === '&' && /[<>]/.test(line[k - 1] ?? '') && !/[\\^`]/.test(line[k - 2] ?? ''))) {
      const next = char === '|' ? line[k + 1] : '';
      // The `$` of a substitution is no part of the word before it (`node$(true) t`).
      if (char === '(' && word) word.text = word.text.replace(/\$$/, '');
      endWord();
      looped = char === '(' && words.at(-1)?.text.toLowerCase() === 'in';
      endCommand(char, char === '|' && next !== '|');
      // `||` pipes nothing; `|&` is one pipe.
      if (next === '|' || next === '&') k += 1;
      else if (char === '`') ticks = !ticks;
      else if (char === '(') {
        brackets.push(/[$<]/.test(line[k - 1] ?? ''));
        if (brackets.at(-1)) substitutions += 1;
      } else if (char === ')' && brackets.pop()) substitutions -= 1;
      continue;
    // A block holds commands of its own (`{ node t; }`, PowerShell's `where { node t }`), and is no quiet
    // program itself; `{}`, `${X}` and `HEAD@{1}` are none.
    } else if (char === '{' && line[k + 1] !== '}' && !/[$@]/.test(line[k - 1] ?? '')) {
      endCommand('{');
      words.push({ text: '{', line: false, bare: true });
    } else {
      // A comment's quotes are text.
      if (char === '#' && !word && hasQuotes) return NODE_NAMED.test(line);
      word ??= { text: '', line: false, bare: true };
      word.text += char;
    }
    if (word) looped = false;
  }
  if (!found) endCommand('');
  return found || (quoted && loud) || (part && fed);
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

// Words before a bracket that make no call.
const NOT_CALLS = new Set(['if', 'while', 'for', 'switch', 'catch', 'with', 'return', 'typeof', 'await', 'function']);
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

module.exports = { NODE_NAMED, PRELOAD_FLAGS, PROCESS_MODULES, SITE_TOKENS, aliasesOf, calleeOf, clauseOf, listStartsNode, moduleNamesOf, nodeNamesOf, preloadsIn, preloadsOf, processNamesOf, readList, shown, startsNode };
