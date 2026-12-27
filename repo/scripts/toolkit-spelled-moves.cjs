'use strict';

// Which folders a bash line moves to, and every word it holds, where the line itself spells them out, for the
// merge hold's folder guard (ToolkitFolders in toolkit-merge-hold.cjs). The failure it prevents: a move through a
// value the same line sets (`D=/work; cd "$D/sub"`) was refused as soon as the line held a loop, a group or a
// here-document, which the closed push reader does not read (PlainReads.moves), so chats lost turns rewording it.
//
// It has no shell reader of its own: the words are the folder guard's own (commandParts), the here-documents and
// comments those of the shared layout reader. It is asked only about a command already refused, so it can let one go
// and never refuses one. Default-deny: it gives null, and the refusal stays, for a line it cannot read for certain:
//   - a value counts only where one plain `NAME=text` sets it, on a line of its own or between `;`, before any
//     loop, condition, group or function, and every other place the name stands in only reads it as $NAME or
//     ${NAME}. So a name set twice, read from input, filled by another program or changed by any command is
//     not known. A loop's name holds each word of its list, inside that loop, where the list is plain text;
//   - `$(git rev-parse --show-toplevel)` is the repository the line starts in, before its first move and loop;
//   - a here-document is text where python or node is given it, or `cat` saves it and no command of the line may run
//     a file. Behind one saved as a note or as another program's code, by its ending, git, gh, python and node may
//     run too (TAKES_TEXT). Any other one leaves the line unread;
//   - every word has to be known, but for a value that `echo` or `printf` only prints.
// Not covered, as in the rest of the folder guard: code inside other programs and in files.

const { commentsIn, documentsIn, withEdits } = require('./toolkit-shell-layout.cjs');
const { PlainReads } = require('./toolkit-plain-reads.cjs');
const { settable } = require('./toolkit-push-reader.cjs');

// A value put in for its name: no blank, quote, backslash, wildcard or `~`, which the shell may read once more.
const PLAIN_VALUE = /^[\w./:@+,=%-]+$/;
const READ = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g;
const OPENS = /^(?:for|while|until|select|if|case|function|coproc|\{)$/;
const LOOP = /^(?:for|while|until|select)$/;
// A function, or a whole block whose output goes on to another command or a file.
const BLOCK_OUT = /\(\s*\)|\bfunction\b|(?:\}|\b(?:done|fi|esac)\b)(?:\\\n|[^\n;|&])*(?:\||&?>)/;
// The words of bash that a command may follow with no separator between.
const LEADS = /^(?:do|then|else|done|fi|esac|time|[{}!])$/;
// Commands left unread: bash's other moves, `exec`, which gives every later command another input or output, and what
// runs text or a file in this shell or changes how it reads a word.
const UNREAD = /^(?:pushd|popd|exec|eval|source|\.|alias|trap|shopt)$/;
// Commands and options that set the names they are given (`wait -p` is left unread).
const SETS_NAMES = /^(?:read|mapfile|readarray|declare|typeset|local|export|readonly|let|unset|getopts|-v.*)$/;
const TOP_COMMAND = '$(git rev-parse --show-toplevel';
const TOP_FOLDER = /(?<=["=\s])\$\(git rev-parse --show-toplevel(?: 2> ?\/dev\/null)?\)/g;
// What stands for a number (an exit code, a process, a count), as a word's own end.
const NUMBERS = /(?<=[\s"=:(])\$[?#$!](?="?(?:[\s;&|)\]]|$))/g;
// The words a command may stand behind, where bash takes a line break between just as well.
const BEFORE_COMMAND = /^\s*(?:(?:do|then|else|elif|if|while|until|\{)(?=\s)\s*)+/;
const MARKER = String.raw`<<-?[ \t]*(?:'[\w.-]+'|"[\w.-]+"|\\?[\w.-]+)`;
// `cat` saving a here-document, and the endings of files no shell runs: a note, or the code of another program.
const SAVES = new RegExp(String.raw`^\s*cat[ \t]*(?:${MARKER}[ \t]*)?>>?[ \t]*(?:"([^"\n]+)"|([^\s"'\\;&|<>(){}]+))[ \t]*(?:${MARKER}[ \t]*)?$`);
const NO_SHELL = /\.(?:md|txt|log|csv|tsv|diff|patch|html|css|svg|sql|[cm]?[jt]s|py)$/i;
const PROGRAM = /^(?:python3?|node)(?:\.exe)?$/;
// The commands, by their words, that may take a saved note or code: none of them gives it to a shell. No option of git or
// tar that names a program, and a lone number is what `2>&1` leaves.
const TAKES_TEXT = /^(?:\d+$|(?:timeout \d+[smh]? )?(?:(?:gh|python3?|node|cp|date|wait|sleep|du)(?: |$)|tar(?: -[xcztvfC]+| [^-\s]\S*)*$|git (?:-C \S+ )?(?:add|commit|status|diff|log|show|push|fetch|rev-parse|archive|apply|merge-file|worktree)(?: |$)(?!(?:.* )?--?[eur])))/;
// A repository's own folder, where git runs the files it finds.
const GIT_FOLDER = /(?<!\w)\.git(?![\w-])/;
const MOST_READINGS = 64;
// The longest line, its here-documents aside, read here: each name is looked for in the whole of it.
const MOST_CHARS = 10_000;
// An option of one letter, which sets no name in arithmetic (`-n ++`) either.
const OPTION = /(?<=\s)-[A-Za-z](?=\s*$|\s+(?!\+\+|--|[-+*/%]?=))/gm;
// A `sed` script that only swaps text, with no flag that writes a file or runs a command.
const SED_SWAPS = /^s([/|#,:!@])(?:(?!\1)[^\\\n]|\\[^\n])*\1(?:(?!\1)[^\\\n]|\\[^\n])*\1[gpI\d]*$/;

// One word as PlainReads takes it. Only a wildcard or a brace outside quotes leaves an `open` word that is not lost;
// `[` on its own is a command.
function wordOf(text, open) {
  const sure = open && text !== '[' ? text.search(/[*?[]/) : -1;
  return sure < 0 ? { text, known: true, open: false } : { text, known: false, open: false, sure, source: text };
}

// The words of a command that may name a place: not a listed reader's search text, and gh's `--jq` filter and a plain
// swap as text (`body`), whose slashes are its own.
function places(words) {
  if (!words.length) return [];
  const [head] = words;
  const isText = ({ text, known }, at) => known && ((head.text === 'gh' && /^(?:--jq|-q)$/.test(words[at - 1]?.text)) || (head.text === 'sed' && SED_SWAPS.test(text)));
  return (/^(?:echo|printf)$/.test(head.text) ? null : PlainReads.files(words)) ?? words.map((word, at) => (isText(word, at) ? { ...word, body: true } : word));
}

class SpelledLine {
  #settled = new Map();
  #lists = new Map();
  // The names of the loops the reading stands in, innermost last (null for one that sets no name).
  #loops = [];
  // Whether a command of the line may run a file, and whether one that is not in TAKES_TEXT may.
  #runs = false;
  #runsAny = false;
  // The words of the line with their quotes and escapes removed, and the options of its setters.
  #said = '';
  #options = [];

  constructor(text, documents) {
    this.text = text;
    // The folders each move of the line may go to, in order, and every word and saved text it holds, as PlainReads takes a word.
    this.targets = [];
    // Whether a move may run more than once, each time from where the last one led.
    this.again = /\b(?:function|case)\b|\(\s*\)/.test(text);
    this.blockOut = BLOCK_OUT.test(text);
    this.words = documents.map(body => ({ text: body, known: true, body: true }));
  }

  // The line read whole, or null. `partsOf` and `targetOf` are the folder guard's readers of a line's parts and
  // of where one moves, and `top()` gives the repository folder the line starts in.
  static read(given, { partsOf, targetOf, top }) {
    if (/\r/.test(given)) return null;
    // One whose end never comes, or is not certain, is no text here.
    const { opened, either, ways } = documentsIn(given);
    if (typeof either === 'number' || ways?.length || opened.some(({ heredoc, fills, from, body }) => !heredoc?.plain || (fills && /[$`\\]/.test(given.slice(from, body))))) return null;
    let text = withEdits(given, opened.map(({ from, to }) => ({ from, to, as: '' })));
    if (text.length > MOST_CHARS) return null;
    const read = partsOf(text);
    let saves = false;
    let scripts = false;
    for (const { heredoc } of opened) {
      // Where it is opened, in the text without the bodies.
      const start = heredoc.from - opened.reduce((sum, cut) => sum + (cut.from < heredoc.from ? cut.to - cut.from : 0), 0);
      const part = read.findLast(({ at }) => at <= start);
      const [, quoted, plain] = SAVES.exec(part.raw) ?? [];
      const file = quoted ?? plain;
      if (!file && !PROGRAM.test(part.words[0]?.text)) return null;
      saves ||= Boolean(file);
      scripts ||= Boolean(file) && (!NO_SHELL.test(file) || GIT_FOLDER.test(text));
    }
    text = withEdits(text, commentsIn(text).map(({ from, to }) => ({ from, to, as: '' })));
    const folder = text.includes(TOP_COMMAND) ? SpelledLine.#topOf(text, top) : '';
    if (folder === null) return null;
    text = text.replace(TOP_FOLDER, () => folder).replace(NUMBERS, '0');
    // Each command behind such a word gets a line of its own, where the folder guard's reader sees a move.
    text = withEdits(text, partsOf(text).flatMap(({ at, raw }) => { const [lead] = BEFORE_COMMAND.exec(raw) ?? []; return lead ? [{ from: at, to: at + lead.length, as: lead.replace(/\S+/g, word => `${word}\n`) }] : []; }));
    const line = new SpelledLine(text, opened.map(({ from, body }) => given.slice(from, body)));
    // A saved file with any other name may be a script, so then nothing in the line may run one.
    if (!line.#all(partsOf(text), targetOf) || (scripts ? line.#runs : saves && line.#runsAny)) return null;
    line.text = text.replace(READ, (whole, braced, plain) => line.#settled.get(braced ?? plain) ?? whole);
    return line;
  }

  static #topOf(text, top) {
    const before = text.slice(0, text.lastIndexOf(TOP_COMMAND)).replace(/\bcd[ \t]+"?$/, '');
    if (/\b(?:cd|chdir|pushd|popd|for|while|until|select|function|GIT_\w+|PATH|config|init|rm|mv)\b|\(\s*\)/.test(before) || GIT_FOLDER.test(before) || process.env.GIT_DIR || process.env.GIT_WORK_TREE) return null;
    const folder = top()?.replaceAll('\\', '/');
    return folder && PLAIN_VALUE.test(folder) ? folder : null;
  }

  #all(parts, targetOf) {
    let opened = false;
    this.#said = parts.map(part => part.words.map(word => word.text).join(' ')).join('\n');
    this.#options = parts.filter(part => part.words.some(word => /^(?:read|mapfile|readarray|printf)$/.test(word.text))).flatMap(part => part.words.flatMap(word => /^-\w\w+/.exec(word.text)?.[0] ?? []));
    return parts.every(part => {
      opened ||= part.words.some(word => OPENS.test(word.text));
      return this.#part(part, opened, targetOf);
    });
  }

  #part(part, opened, targetOf) {
    let lead = 0;
    for (; LEADS.test(part.words[lead]?.text); lead += 1) if (part.words[lead].text === 'done') this.#loops.pop();
    const [head, name, sets, ...items] = part.words.slice(lead);
    if (!head) return true;
    // A name put together from values (`read "$a$b"`) stands nowhere in the line.
    if (UNREAD.test(head.text) || /\bwait\s(?:.*\s)?-\w*p/.test(part.words.map(word => word.text).join(' ')) || (part.words.some(word => SETS_NAMES.test(word.text)) && part.words.some(word => word.vars && word.text.split('=')[0].includes('$')))) return false;
    if (LOOP.test(head.text)) {
      if (head.text === 'for' && sets?.text === 'in') this.#lists.set(name.text, this.#list(name.text, items));
      this.#loops.push(head.text === 'for' ? name?.text : null);
    }
    const set = part.words.length === 1 && /^([A-Za-z_]\w*)=/.exec(head.text);
    if (set) {
      // What a $(...) outside quotes runs is a part of its own; inside them it is not read.
      if (head.lost) return head.text === set[0];
      const value = this.#readings(head)?.[0].slice(set[0].length);
      if (value === undefined) return true;
      if (!opened && !part.sub && !part.redirect && this.#stands(part.at) && !this.#mixes(part) && this.#onlySet(set[1], 1) && PLAIN_VALUE.test(value) && !/^[-+]/.test(value)) this.#settled.set(set[1], value);
    }
    const prints = /^(?:echo|printf)$/.test(head.text) && !part.sub && !part.redirect && !this.blockOut;
    const readings = part.words.map(word => (word.lost ? null : this.#readings(word)));
    if (part.words.some((word, at) => word.lost || (!readings[at] && !prints) || (word.open && /\{[^{}]*(?:,|\.\.)/.test(word.text)))) return false;
    // Each way the line may fill in this command's words.
    let ways = [[]];
    for (const [at, word] of part.words.entries()) {
      ways = ways.flatMap(before => (readings[at] ?? ['']).map(text => [...before, { ...word, ...wordOf(text, word.open), vars: false }]));
      if (ways.length > MOST_READINGS) return false;
    }
    for (const words of ways) {
      const command = words.slice(lead).filter(word => !word.fd && !word.target);
      if (!set && !LOOP.test(head.text) && command.length && !PlainReads.runsNoFile(command)) { this.#runs = true; this.#runsAny ||= !TAKES_TEXT.test(command.map(word => word.text).join(' ')); }
      this.words.push(...(prints ? [] : places(command)), ...words.filter(word => word.target));
    }
    return this.#move(part, ways, targetOf);
  }

  #move(part, ways, targetOf) {
    const targets = ways.map(words => targetOf({ ...part, words }));
    if (targets.every(target => target === null)) return true;
    if (targets.some(target => typeof target !== 'string') || this.#mixes(part)) return false;
    this.targets.push([...new Set(targets)]);
    // The first command of a `( ... )` starts from the folder outside it each time.
    this.again ||= this.#loops.length > 0 && this.text[part.at - 1] !== '(';
    return true;
  }

  // Whether a `$` that is only text (`'$D'`, `\$D`) may stand beside one that is a value: both read the same here.
  #mixes(part) { return part.words.some(word => word.vars) && /['\\]/.test(part.raw); }

  // Every text a word may be, or null where it holds a value that is not known.
  #readings(word) {
    if (!word.vars) return [word.text];
    let made = [''];
    let from = 0;
    for (const match of word.text.matchAll(READ)) {
      const values = this.#valuesOf(match[1] ?? match[2]);
      if (!values || made.length * values.length > MOST_READINGS) return null;
      made = made.flatMap(text => values.map(value => text + word.text.slice(from, match.index) + value));
      from = match.index + match[0].length;
    }
    return made.map(text => text + word.text.slice(from));
  }

  #valuesOf(name) {
    if (this.#settled.has(name)) return [this.#settled.get(name)];
    return (this.#loops.includes(name) && this.#lists.get(name)) || null;
  }

  // The words of every `for` list of one name so far, or null once one is not known.
  #list(name, items) {
    const before = this.#lists.has(name) ? this.#lists.get(name) : [];
    const loops = this.text.match(new RegExp(`(?<![\\w$])for[ \\t]+${name}[ \\t]+in(?!\\w)`, 'g'))?.length ?? 0;
    const texts = items.map(item => (item.lost ? null : this.#readings(item)));
    if (!before || !texts.length || !this.#onlySet(name, loops) || texts.some(values => !values?.every(value => PLAIN_VALUE.test(value)))) return null;
    return [...before, ...texts.flat()];
  }

  // Whether the name stands nowhere but in `times` places that set it and in plain reads of it: in the text as written,
  // and in its words, where quotes may split it (`read S''T`). A setter's option may hold it too (`printf -vST`).
  #onlySet(name, times) {
    const [uses, reads] = [`(?<!\\w)${name}(?!\\w)`, `\\$(?:${name}(?!\\w)|\\{${name}\\})`];
    const count = (text, pattern) => text.replace(OPTION, '').match(new RegExp(pattern, 'g'))?.length ?? 0;
    return settable(name) && [this.text, this.#said].every(text => count(text, uses) <= times + count(text, reads))
      && !this.#options.some(option => option.slice(2).endsWith(name));
  }

  // Whether what stands at `at` runs whatever came before it: it starts the text, a line, or what follows a `;`.
  #stands(at) {
    const before = this.text.slice(0, at);
    return /(?:^|[;\n])[ \t]*$/.test(before) && !/(?:\|&?|&&|\\)\s*$/.test(before);
  }
}

module.exports = Object.freeze({ SpelledLine });
