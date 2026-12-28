'use strict';

// Whether a bash line goes somewhere that nobody can place before it runs, for the merge hold's folder guard
// (ToolkitFolders in toolkit-merge-hold.cjs). The failure it prevents: the guard took such a place for a plain folder,
// so the line went on, and could list or change Toolkit's folder unseen. Six kinds are not known:
//   - a move to a value that is not set once, by one plain `NAME=text` or loops over plain text: something else in the
//     line sets it (`read S`), or a program gives it, but for one that names its own new or present folder (OWN_FOLDER);
//   - a system path that points somewhere else (`/proc/self/cwd`, `/dev/fd/3`), as a move or as a file;
//   - a value with a wildcard, read outside quotes (`S=in*; cat $S/x`);
//   - a move that names no folder, so it goes home;
//   - a step up out of a folder that stands in the root (`/usr`, `/tmp`, `/c`): Git Bash keeps the root's folders in
//     places of its own, so Windows reads the same step as another place;
//   - a move into, or a step up out of, a link that the line itself makes, moves or copies, since the guard looks
//     before the line runs.
// It only ever adds a refusal: the guard asks it about a line it would let go. It has no shell reader of its own: the
// guard's reader parts the line, and here-documents and comments are cut out first, so text that is no command counts
// for nothing. A body is read as a line of its own where a shell in the line may run it.
// Not covered, as in the rest of the guard: code inside other programs and in files, what stands in a "$(...)" inside
// double quotes, a loop's name over a wildcard list, and a link that another program (tar, git) puts there.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { CLIMBS, globs } = require('./toolkit-checkout-exit.cjs');
const { commentsIn, documentsIn, withEdits } = require('./toolkit-shell-layout.cjs');
const { shellPath } = require('./toolkit-shell-call.cjs');
const { SpelledLine } = require('./toolkit-spelled-moves.cjs');

const NAME = '[A-Za-z_]\\w*';
const READ = new RegExp(`\\$(?:\\{(${NAME})\\}|(${NAME}))`, 'g');
const SETS = new RegExp(`^(${NAME})(\\+?)=`);
// What may stand in front of a command: bash's own words, a setting for that command, and what runs a builtin.
const BEFORE = new RegExp(`^(?:if|elif|while|until|do|then|else|time|builtin|command|[{}!]|-p|${NAME}\\+?=.*)$`, 's');
const MOVE = /^(?:cd|chdir|pushd)$/;
const MOVE_OPTION = /^-(?:-|[LPe@n]+)$/;
// Bash's commands that set a name their words give, those that take one glued to an option, and those that run a file here.
const SETTERS = /^(?:read|mapfile|readarray|getopts|unset|export|declare|typeset|local|readonly|let|wait|printf|for|select|coproc)$/;
const GLUES = /^(?:read|mapfile|readarray|wait|printf)$/;
const RUNS_HERE = /^(?:source|\.|eval)$/;
// A value that a program gives and that is still a folder of the line's own: where it stands, its repository, or a new folder.
const OWN_FOLDER = /^\s*\w+=("?)\$\((?:pwd|git rev-parse --show-toplevel|mktemp -d[^()`]*)(?: 2>\/dev\/null)?\)(?:\/[\w.@+-]+)*\/?\1(?=[\s;&|]|$)/;
// Commands whose words are printed or compared and name no file.
const TEXT_ONLY = /^(?:echo|printf|:|true|exit|return|test|\[|\[\[|case)$/;
const QUOTED = /\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g;
const COPIES_LINKS = /^(?:-\w*[aRrdP]\w*|--(?:archive|recursive|no-dereference|links|preserve.*))$/;
const FILTER = /(?<=^["']?|\s)--[a-z-]+=[\w.*?-]*(?=["']?$|\s)/g;
const BRINGS = /^(?:.*[\\/])?(?:mv|cp|ln|rsync)(?:\.exe)?$/;
const MAKES_LINK = /^(?:mklink|junction|symboliclink)\b|\bmklink\b/i;
// The most ways the loops of a line may fill in one command, and places it may be in; a line with more is not known.
const MOST_READINGS = 512;
// The most commands of one line read here, each way of a loop's counted.
const MOST_COMMANDS = 4000;
// The most names one line may bring before it is too much to follow.
const MOST_BROUGHT = 256;
// Text that bash may run more than once, or later than it stands: a loop, a function, a trap.
const REPEATS = /(?:^|[\s;&|({])(?:for|while|until|select|function|trap)\s|\w\s*\(\s*\)/;
const WILD = /[*?[]/;

// A path's names from the root as Git Bash sees them, or null for a relative one: `C:/x`, `/c/x` and `/cygdrive/c/x` are one.
function rootNames(text) {
  const from = /^~(?=$|[\\/])/.test(text) ? os.homedir() + text.slice(1) : text;
  const spelled = from.replaceAll('\\', '/').replace(/^([A-Za-z]):(?=\/|$)/, '/$1').replace(/^\/+(?:proc\/+)?cygdrive(?=\/+[A-Za-z](?:\/|$))/i, '');
  return spelled.startsWith('/') ? spelled.split('/').filter(name => name && name !== '.') : null;
}

// Whether a path is, or goes through, a system path that is a link of a process: its folder, root or open files, but
// for its own input and output as a file (`/dev/fd/0`). As a move, any place in there counts, since the next word goes
// on from it, but for `/dev` itself and its shared memory, from where the next words are read (#climbsOut).
function isProcessLink(text, move) {
  const names = [];
  if (!move && /^dev\/fd\/[012]$/.test(rootNames(text)?.join('/'))) return false;
  // Asked at each name on the way, since a `..` behind a link steps up from where the link leads.
  return (rootNames(text) ?? []).some(name => {
    if (name === '..') names.pop(); else names.push(name.toLowerCase());
    const [first, second = '', ...rest] = names;
    if (first === 'dev') return second === 'fd' || /[*?[{$]/.test(second) || (/^std(?:in|out|err)$/.test(second) && rest.length > 0);
    return first === 'proc' && (/^(?:sys|cwd|root|fd)$/.test(second) || rest.some(part => /^(?:cwd|root|fd|map_files)$|[*?[{$]/.test(part)));
  }) || (move && (names[0] === 'proc' || (names[0] === 'dev' && names.length > 1 && !/^(?:shm|null)$/.test(names[1]))));
}

// The paths one word may hold: itself, what stands behind its `=`, and what is glued to an option letter.
const pathsOf = text => [text, ...(text.includes('=') ? [text.slice(text.indexOf('=') + 1)] : []), ...(/^-\w./.test(text) ? [text.slice(2)] : [])];
// The names a text reads, with '' for a `$` that is not a plain read of one.
const namesIn = text => { const names = [...text.matchAll(READ)].map(([, braced, plain]) => braced ?? plain); return text.replace(READ, '').includes('$') ? [...names, ''] : names; };
const namesOf = text => text.split(/[\\/]+/).filter(name => name && name !== '.');

// The text that stands outside quotes, with '' for each quoted one, but for the commands of a "$(...)" in one.
function unquoted(text) {
  const inside = [];
  let out = '';
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    const quoted = inside.at(-1) === '"';
    if (char === '\\') { if (!quoted) out += '_'; at += 1; } else if (char === '"') {
      if (quoted) inside.pop(); else { inside.push('"'); out += "''"; }
    } else if (char === '(' && (!quoted || text[at - 1] === '$')) { inside.push('('); out += char; } else if (quoted) continue;
    else if (char === ')') { if (inside.at(-1) === '(') inside.pop(); out += char; } else if (char === "'") {
      const end = text.indexOf("'", at + 1);
      if (end < 0) break;
      out += "''";
      at = end;
    } else out += char;
  }
  return out;
}

// Whether a look at the disk failed because nothing is there. After any other failure the place is not known.
const isMissing = error => error.code === 'ENOENT' || error.code === 'ENOTDIR';

class UnknownPlaces {
  #cwd;
  #text;
  #foldersOf;
  #leads;
  // Each command: the part it stands in, its words with known values put in (`words`), the files its redirections name
  // (`opened`), its text outside quotes (`bare`), and whether it does nothing but set a name (`set`).
  #commands = [];
  // The plain values each name is set to, and those a loop gives it: null where its list is not all plain text.
  #values = new Map();
  #loops = new Map();
  #counts = new Map();
  // Each real path that was looked up, so one line reads it once.
  #reals = new Map();
  #tooMany = false;
  // What #through answered no to.
  #asked = new Set();
  // Whether a command may run again after one that stands behind it.
  #again;

  constructor(text, { cwd, partsOf, foldersOf, leads }) {
    this.#cwd = cwd;
    this.#text = text;
    this.#foldersOf = foldersOf;
    this.#leads = leads;
    const parts = partsOf(text).map((part, order) => ({ part, order })).sort((one, two) => one.part.at - two.part.at || one.order - two.order).map(({ part }) => part);
    this.#again = REPEATS.test(unquoted(text));
    const known = new Set();
    for (const { words, raw } of parts) {
      const [only, more] = words;
      const [whole, name] = (!more && SETS.exec(only.text)) || [];
      // A value may name others that stand before it (`P=$S/sub`), but for a `$` that may be only text (`'$S'`).
      const plain = name && !only.open && (!only.vars || (!/['\\]/.test(raw) && namesIn(only.text).every(other => other === 'HOME' || known.has(other))));
      if (plain) { this.#values.set(name, [...(this.#values.get(name) ?? []), this.#filled(only).slice(whole.length)]); known.add(name); }
      const at = words.findIndex((word, place) => word.text === 'for' && words[place + 2]?.text === 'in');
      if (at < 0) continue;
      const list = words.slice(at + 3).filter(word => !word.fd && !word.target);
      const loop = words[at + 1].text;
      const texts = list.length && list.every(word => !word.open && namesIn(word.text).every(other => word.vars && known.has(other))) ? list.map(word => this.#filled(word)) : null;
      this.#loops.set(loop, texts && this.#loops.get(loop) !== null ? [...(this.#loops.get(loop) ?? []), ...texts] : null);
    }
    for (const part of parts) {
      const plain = part.words.filter(word => !word.fd && !word.target);
      const set = plain.length === 1 && SETS.exec(plain[0].text)?.[1];
      const from = set ? 0 : plain.findIndex(word => !BEFORE.test(word.text));
      // A command that reads a name counts once for each text the name may hold.
      const bare = unquoted(part.raw);
      const ways = this.#ways(part.words);
      if (this.#commands.length + ways.length > MOST_COMMANDS) { this.#tooMany = true; break; }
      for (const names of ways) {
        const words = from < 0 ? [] : plain.slice(from).map(word => ({ ...word, given: word.text, text: this.#filled(word, names) }));
        this.#commands.push({ part, bare, set, words, head: words[0]?.text ?? '', opened: part.words.filter(word => word.target).map(word => this.#filled(word, names)) });
      }
    }
  }

  // Whether the line goes somewhere that is not known. `partsOf` is the guard's reader of a line's parts, and
  // `foldersOf(targets)` gives the real folders a line may be in after such moves. `leads(folder, steps)` says whether
  // Toolkit's folder is in, above or at most so many steps up from a real folder.
  static in(given, how) {
    const { opened, either, ways } = documentsIn(given);
    // Where the end of a here-document is not certain, all of it counts as commands.
    const certain = typeof either !== 'number' && !ways?.length;
    let text = certain ? withEdits(given, opened.map(({ from, to }) => ({ from, to, as: '' }))) : given;
    text = withEdits(text, commentsIn(text).map(({ from, to }) => ({ from, to, as: '' })));
    const line = new UnknownPlaces(text, how);
    const runs = certain && line.#commands.some(({ part, head }) => part.opaque || RUNS_HERE.test(head));
    // One that a program or a file takes as text is code of its own, and not read.
    const takers = how.partsOf(given);
    const taken = ({ heredoc }) => { const taker = heredoc && takers.findLast(({ at }) => at <= heredoc.from); return Boolean(taker) && SpelledLine.takesText(taker); };
    return line.#goes() || (runs && opened.some(one => !taken(one) && new UnknownPlaces(given.slice(one.from, one.body), how).#goes()));
  }

  // A word's text with the value of each name in it that the line sets to plain text (its last one), or that `names` gives.
  #filled({ text, vars }, names = null) { return vars ? text.replace(READ, (whole, braced, plain) => (whole === '$HOME' || whole === '${HOME}' ? '~' : names?.get(braced ?? plain) ?? this.#values.get(braced ?? plain)?.at(-1) ?? whole)) : text; }

  // Each way the loops' lists, and the values the line sets, fill the names that some words read.
  #ways(words) {
    let ways = [new Map()];
    for (const name of new Set(words.flatMap(word => (word.vars ? namesIn(word.text) : [])))) {
      const texts = [...new Set([...(this.#loops.get(name) ?? []), ...(this.#values.get(name) ?? [])])];
      if (texts.length) ways = ways.flatMap(way => texts.map(text => new Map([...way, [name, text]])));
      if (ways.length > MOST_READINGS) { this.#tooMany = true; return [new Map()]; }
    }
    return ways;
  }

  #goes() {
    const moves = this.#commands.filter(({ head }) => MOVE.test(head)).map(command => ({ command, to: command.words.slice(1).find(word => !MOVE_OPTION.test(word.text)) }));
    return this.#tooMany || moves.some(move => this.#lost(move)) || this.#wildcards() || this.#climbsOut() || this.#links(moves.flatMap(({ to }) => to?.text ?? []));
  }

  // Whether one move names no folder, a value that is not certain, or a system path that points somewhere else.
  #lost({ command, to }) {
    // An empty value outside quotes is no word at all.
    // The name of a function (`cd() { ... }`) is no move.
    if (!to && /^\s*\(\s*\)/.test(this.#text.slice(command.part.at + command.part.raw.length))) return false;
    if (command.head !== 'pushd' && (!to || (!to.text && to.vars && !command.part.raw.includes('"')))) return true;
    if (!to) return false;
    const [, braced, plain] = new RegExp(`^${READ.source}$`).exec(to.given) ?? [];
    const name = braced ?? plain;
    if (name && name !== 'HOME' && !this.#setOnce(name, command)) return true;
    return (/^~(?=$|[\\/])/.test(to.text) && this.#setters('HOME') > 0) || isProcessLink(to.text, true);
  }

  // Whether one plain `NAME=text`, or loops over plain lists, and nothing else in the line, set a name that `reader` reads.
  #setOnce(name, reader) {
    const own = this.#commands.filter(({ set }) => set === name);
    if (!own.length && this.#loops.get(name)) return Number.isFinite(this.#setters(name));
    if (own.length !== 1 || this.#setters(name) !== 1) return false;
    const [{ part, words: [word] }] = own;
    const after = this.#text[part.at + part.raw.length];
    if (!word.open) return !(after === '(' && part.raw.trimEnd().endsWith('=')) && (!word.vars || (this.#values.has(name) && namesIn(word.given).every(other => (other === 'HOME' ? !this.#setters(other) : this.#setOnce(other, reader)))));
    // A step up from a folder that only the program knows leads to one that nobody knows.
    const later = this.#commands.slice(this.#again ? 0 : this.#commands.indexOf(reader));
    const [value] = OWN_FOLDER.exec(this.#text.slice(part.at)) ?? [];
    return Boolean(value) && !CLIMBS.test(value.replaceAll('"', '')) && !CLIMBS.test(this.#text.slice(this.#again ? 0 : reader.part.at)) && !later.some(({ words }) => words.some(({ text }) => CLIMBS.test(text)));
  }

  // How often the line sets a name, or may: Infinity where that is not certain.
  #setters(name) {
    if (!this.#counts.has(name)) this.#counts.set(name, this.#counted(name));
    return this.#counts.get(name);
  }

  #counted(name) {
    const assigns = new RegExp(`(?<![\\w$.:/{-])${name}(?:\\[[^\\]]*\\])?\\s*(?:\\+\\+|--|(?:[-+*/%&|^]|<<|>>)?=(?![=~]))`, 'g');
    const hidden = new RegExp(`\\$\\{${name}:?=|(?<!\\$)\\{${name}\\}[<>]|(?:\\+\\+|--)${name}(?!\\w)(?=[^\\n]*\\)\\))`);
    let count = hidden.test(this.#text) ? Infinity : 0;
    for (const { part, words, head, bare } of this.#commands) {
      if (bare.includes(name)) count += [...bare.matchAll(assigns)].length;
      if (RUNS_HERE.test(head) && (head !== 'eval' || words.some(word => word.lost || word.vars))) return Infinity;
      const at = words.findIndex(({ text }) => SETTERS.test(text));
      const unread = words[0]?.vars && words[0].text.includes('$');
      if (at < 0 && !unread) continue;
      const setter = at < 0 ? '' : words[at].text;
      const given = words.slice(at + 1, /^(?:for|select)$/.test(setter) ? at + 2 : undefined);
      if (setter === 'for' && this.#loops.get(words[at + 1]?.given)) { count += Number(words[at + 1].given === name); continue; }
      for (const [place, word] of given.entries()) {
        const [start] = word.text.split(/[+=[]/);
        // An `export NAME=text` was counted by its `=` already, unless quotes stand in it.
        if (start === name && !(word.text.includes('=') && !/['"\\]/.test(part.raw))) return Infinity;
        if (GLUES.test(setter) && new RegExp(`^-\\w*${name}$`).test(word.text)) return Infinity;
        if (setter === 'let' && new RegExp(`(?<![\\w$])${name}(?!\\w)`).test(word.text)) return Infinity;
        if (/^(?:declare|typeset|local)$/.test(setter) && /^-\w*n/.test(word.text)) return Infinity;
        // A name that is put together when the line runs may be this one.
        const built = start.includes('$') || (word.lost && !(/^\w+$/.test(start) && new RegExp(`(?:^|\\s)${start}\\+?="?[$\`]`).test(part.raw)));
        if (built && (setter === 'printf' ? /^-v/.test(given[place - 1]?.text ?? '') || /^-v/.test(word.text) || /%[^A-Za-z%(]*[hlLjzt]*n/.test(given.map(({ text }) => text).join(' ')) : setter)) return Infinity;
      }
    }
    return count;
  }

  // Whether a value with a wildcard in it is read outside quotes, where bash puts in every name it matches.
  #wildcards() {
    const wild = new Map();
    const reads = (raw, name, quotes) => new RegExp(`\\$\\{?${name}(?!\\w)`).test(quotes ? raw : unquoted(raw));
    for (const { part, words, set } of this.#commands) {
      for (const [, name, value] of part.raw.matchAll(new RegExp(`(?<![\\w$.:/{-])(${NAME})\\+?=((?:${QUOTED.source}|[^\\s;&|'"\\\\])*)`, 'g'))) {
        if (!set && !/^(?:export|declare|typeset|local|readonly)$/.test(words[0]?.text ?? '')) continue;
        const list = value === '' && this.#text[part.at + part.raw.length] === '(' ? this.#text.slice(part.at + part.raw.length + 1).split(')')[0] : '';
        // Not a wildcard: a long option that filters names, `$?`, what cuts a value (`${x%.*}`), and an address.
        const text = (value + list).replace(FILTER, '').replace(/\$[?*@#$!-]|\$\{[!#]?\w+(?:\[[^\]]*\])?(?:[%#/^,]|:(?![-=+?]))[^}]*\}/g, '');
        if ((/[*?[]/.test(text) && !/^["']?\w+:\/\//.test(text)) || [...wild.keys()].some(other => reads(text, other, true))) wild.set(name, Boolean(list));
      }
    }
    return wild.size > 0 && this.#commands.some(({ part, set, head }) => !set && !(TEXT_ONLY.test(head) && !part.sub) && [...wild].some(([name, list]) => reads(part.raw, name, list)));
  }

  // The words of a command that may name a file, with what its redirections open.
  // What follows a $(...) stands in a part of its own there, and is no path from the root (`$(...)/../x`).
  #files({ part, words, head, opened }) {
    const tail = this.#text[part.at - 1] === ')' && /^[\\/]+\.\./.test(part.raw);
    return [...(TEXT_ONLY.test(head) ? [] : SpelledLine.places(tail || MOVE.test(head) ? words.slice(1) : words).map(({ text }) => text)), ...opened].flatMap(pathsOf);
  }

  // Whether a word goes through a process's link, or steps up out of a folder in the root: from the root, or from any
  // folder that a move before it may have led to, since any move may fail.
  #climbsOut() {
    const windows = process.platform === 'win32';
    // How many names below the root the line may be. The start counts only where the root has two readings.
    const depths = new Set(windows ? [rootNames(this.#cwd)?.length ?? Infinity] : []);
    // The depth a path leads to from `depth`, or null where it leaves the root's folder on its way.
    const walk = (names, depth) => { let at = depth; for (const name of names) { at += name === '..' ? -1 : 1; if (at < 1) return null; } return at; };
    const leaves = (text, depth) => {
      const names = namesOf(text);
      // From the root itself, a relative name is a disk or one of Git Bash's own folders.
      if (depth === 0) return names[0] === '..' || isProcessLink(`/${text}`, false) || (/[\\/]/.test(text) && /^(?:[a-z]|cygdrive|tmp)$/i.test(names[0] ?? ''));
      return walk(names, depth) === null;
    };
    // Whether the line may be in /dev, or only in its shared memory, from where a step up leads there.
    let devices = '';
    const linksFromDevices = (text, move) => {
      const names = namesOf(text);
      const up = names.lastIndexOf('..');
      return [...(devices === 'dev' ? [names] : []), ...(up < 0 ? [] : [names.slice(up + 1)])].some(rest => isProcessLink(['/dev', ...rest, ...(move && rest.length ? ['.', 'x'] : [])].join('/'), false));
    };
    // What may run again is read a second time, from where the first time led.
    for (const command of this.#again ? [...this.#commands, ...this.#commands] : this.#commands) {
      const move = MOVE.test(command.head);
      for (const text of this.#files(command)) {
        const names = rootNames(text);
        if (devices && !names && linksFromDevices(text, move)) return true;
        if (isProcessLink(text, false) || (names?.length && walk(names, 0) === null)) return true;
        if (!names && (CLIMBS.test(text) || depths.has(0)) && !/^-|^\w+:\/\//.test(text) && [...depths].some(depth => leaves(text, depth))) return true;
      }
      const to = move && command.words.slice(1).find(word => !MOVE_OPTION.test(word.text))?.text;
      if (!to) continue;
      const names = rootNames(to);
      const [first, second, ...rest] = (names ?? []).map(name => name.toLowerCase());
      // Nothing can move into /dev/null.
      if (names ? first === 'dev' && !(second === 'null' && !rest.length) : devices && namesOf(to).includes('..')) devices = devices === 'dev' || second !== 'shm' || rest.includes('..') ? 'dev' : 'shm';
      const next = names ? [walk(names, 0) ?? 0] : [...depths].map(depth => (depth === 0 && namesOf(to).length ? null : walk(namesOf(to), depth)));
      if (next.includes(null)) return true;
      for (const depth of next) depths.add(depth);
    }
    return false;
  }

  // Whether the line moves into, or steps up out of, a link it makes, moves or copies.
  #links(targets) {
    // Each name that may be such a link (`from` null, or undefined where only a step up counts), or a folder brought from
    // `from`, which may hold links. A null name is not known, so any name that is not a folder already may be it.
    const made = [];
    // One name and source counts once, from the first command that brings it.
    const make = (name, from, at) => { if (!made.some(one => one.name === name && one.from === from)) made.push({ name, from, at }); };
    let folders = null;
    const last = text => namesOf(text).at(-1)?.toLowerCase();
    for (const [at, { part, words, head }] of this.#commands.entries()) {
      // It may stand behind another program (`env mv`, `git mv`, `xargs cp`).
      const first = TEXT_ONLY.test(head) ? -1 : words.findIndex(({ text }) => BRINGS.test(text));
      const program = first < 0 ? '' : namesOf(words[first].text).at(-1).replace(/\.exe$/i, '');
      const rest = words.slice(first + 1);
      const operands = rest.filter(({ text }) => !/^-|^\/\/?[a-z]$/i.test(text));
      const makes = words.some(({ text }) => MAKES_LINK.test(text)) || (program === 'ln' && rest.some(({ text }) => /^-\w*s|^--sym/.test(text)));
      if (makes) for (const text of operands.flatMap(operand => operand.text.split(/["'\s]+/))) make(last(text), null, at);
      if (program !== 'mv' && !(/^(?:cp|rsync)$/.test(program) && rest.some(({ text }) => COPIES_LINKS.test(text)))) continue;
      folders ??= this.#foldersOf(targets);
      const into = operands.at(-1);
      // What stands behind a $(...) in it is a part of its own, so where it goes to is not known.
      if (this.#text[part.at + part.raw.length] === '(' && part.raw.endsWith('$')) make(null, null, at);
      // With `-t` the folder it goes to is an option's.
      for (const source of rest.some(({ text }) => /^-\w*t|^--target/.test(text)) ? operands : operands.slice(0, -1)) {
        for (const { name, from } of this.#sources(source, folders, made)) {
          if (into && (name || !this.#isFolder(into.text, folders))) make(last(into.text), from, at);
          make(name, from, at);
        }
      }
      if (made.length > MOST_BROUGHT) return true;
    }
    // The real folders (`at`) behind the names that the line has moved into so far, each in one that was brought (`root`).
    const stands = [];
    return this.#commands.some((command, place) => this.#files(command).some(text => {
      const parts = namesOf(text);
      const names = parts.map(part => part.toLowerCase());
      const move = MOVE.test(command.head);
      if (!rootNames(text) && stands.some(stand => this.#through(stand, parts, move, stands))) return true;
      return made.some(({ name, from, at }) => {
        // Where it was moved away from, or before it was, the name is the one the guard has looked at.
        if (this.#again ? command === this.#commands[at] : place <= at) return false;
        if (name === null) return names.some((part, index) => part !== '..' && names[index + 1] === '..') || (move && !rootNames(text) && names[0] !== '..' && !this.#isFolder(text, folders));
        const found = name === '..' ? -1 : names.indexOf(name);
        if (found < 0) return false;
        const deeper = parts.slice(found + 1);
        return from ? this.#through({ root: from, at: from }, deeper, move, stands) : (from === null && move) || deeper.includes('..');
      });
    }));
  }

  // Whether a path from a real folder in one that was brought goes through a link, as bash takes each step, to where
  // Toolkit's folder may be reached, or cannot be followed. Where a move goes on from is noted in `stands`.
  #through({ root, at: from }, names, move, stands) {
    // One line may ask the same many times over.
    const key = JSON.stringify([root, from, move, names]);
    if (this.#asked.has(key)) return false;
    this.#asked.add(key);
    let at = from;
    let crossed = false;
    for (const name of names) {
      // Out of the folder that was brought, the guard knows the place.
      if (name === '..' && !crossed && at === root) return false;
      const next = name === '..' ? path.dirname(at) : path.join(at, name);
      at = this.#real(next);
      // No link stands behind a name that is not there.
      if (!at) return at === null;
      crossed ||= next !== at && path.relative(next, at) !== '';
      if (crossed && this.#leads(at, move ? Infinity : 0)) return true;
    }
    if (move && !stands.some(stand => stand.root === root && stand.at === at)) stands.push({ root, at });
    return false;
  }

  // What a source of a move or copy may bring: its name, and the real folder or file it is, or null where it is a link
  // or is not certain. It is undefined for one that is not there, and that nothing before it in the line brought.
  #sources({ text, lost }, folders, made) {
    const names = namesOf(text);
    const name = names.at(-1)?.toLowerCase();
    if (lost || names.slice(0, -1).some(part => /[$*?[]/.test(part)) || /[$`]/.test(name ?? '$')) return [{ name: /[$*?[`]/.test(name ?? '$') ? null : name, from: null }];
    // One that the line brought itself is where that came from.
    const brought = made.filter(one => one.name === null || names.some(part => part.toLowerCase() === one.name)).flatMap(one => {
      if (!one.from) return [{ name, from: one.from }];
      const deeper = names.slice(names.findIndex(part => part.toLowerCase() === one.name) + 1);
      return this.#found(path.join(one.from, ...deeper), name);
    });
    const here = folders.map(folder => shellPath(folder, text));
    if (!WILD.test(name)) {
      const found = [...brought, ...here.flatMap(place => this.#found(place, name))];
      return found.length ? found : [{ name, from: undefined }];
    }
    return [...brought, ...here.flatMap(place => {
      let entries;
      try { entries = fs.readdirSync(path.dirname(place), { withFileTypes: true }); } catch (error) { return isMissing(error) ? [] : [{ name: null, from: null }]; }
      return entries.filter(entry => globs(name, entry.name)).map(entry => ({ name: entry.name.toLowerCase(), from: entry.isSymbolicLink() ? null : path.join(path.dirname(place), entry.name) }));
    })];
  }

  #found(place, name) {
    try { return [{ name, from: fs.lstatSync(place).isSymbolicLink() ? null : this.#real(place) }]; } catch (error) { return isMissing(error) ? [] : [{ name, from: null }]; }
  }

  // Whether a text is a folder, and no link, in each folder the line may be in where it is there at all.
  #isFolder(text, folders) {
    const there = folders.flatMap(folder => { try { return [fs.lstatSync(shellPath(folder, text))]; } catch (error) { return isMissing(error) ? [] : [null]; } });
    return there.length > 0 && there.every(stat => stat?.isDirectory());
  }

  // A place through its links, undefined where it is not there, or null where it cannot be looked up.
  #real(place) {
    if (!this.#reals.has(place)) this.#reals.set(place, (() => { try { return fs.realpathSync.native(place); } catch (error) { return isMissing(error) ? undefined : null; } })());
    return this.#reals.get(place);
  }
}

module.exports = Object.freeze({ UnknownPlaces });
