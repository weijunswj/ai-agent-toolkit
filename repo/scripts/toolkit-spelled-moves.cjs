'use strict';

// Which folders a bash line moves to, and every word it holds, where the line itself spells them out, for the
// merge hold's folder guard (ToolkitFolders in toolkit-merge-hold.cjs). The failure it prevents: a move through a
// value the same line sets (`D=/work; cd "$D/sub"`) was refused as soon as the line held a loop, a group or a
// here-document, which the closed push reader does not read (PlainReads.moves), so chats lost turns rewording it.
//
// It has no shell reader of its own. The folder guard's reader parts the line (commandParts), and the closed push
// reader (readCommands) then reads each command by itself, with the words of a loop, a condition or a group taken off
// its front. A command that reader refuses leaves the whole line refused, so what changes a value unseen, steers the
// shell or git, or runs text in this shell is refused by its rules, and there is no second list of them here.
// It is asked only about a command already refused, so it can let one go and never refuses one. Beyond those rules:
//   - a value counts only where one plain `NAME=text` sets it, on a line of its own or between `;`, before any loop,
//     condition or group, and nothing sets the name again. A loop's name holds each word of its list, inside
//     that loop, where the list is plain text;
//   - `$(git rev-parse --show-toplevel)` is the repository the line starts in, while the line has only read and printed;
//   - a here-document is text where python or node is given it, or `cat` saves it. What may then run is by the names of
//     the files the line writes (LAST): behind a script what starts no program its words name, behind a note git and gh
//     too, behind code any python and node;
//   - a move is to a folder that is known, and one of steps up alone is judged by where it leads, not once more from there;
//   - a word that is not known, in any other command, counts as it does on a line with its folders typed out: the folder
//     that it starts with, and the one each value starts with, leads away from Toolkit's (#judge), and nothing in the line
//     shows that it may lead back (mayLeadBack).
// Not covered, as in the rest of the folder guard: code inside other programs and in files.

const { LONGEST_LINE, READ, commentsIn, documentsIn, withEdits, withValues } = require('./toolkit-shell-layout.cjs');
const { PlainReads } = require('./toolkit-plain-reads.cjs');
const { readCommands, settable } = require('./toolkit-push-reader.cjs');

// A value put in for its name: no blank, quote, backslash, wildcard or `~`, which the shell may read once more.
const PLAIN_VALUE = /^[\w./:@+,=%-]+$/;
// The words bash takes in front of a command with no separator between, and those a line break may follow as well.
const LEADS = /^\s*(?:(?:(?:if|elif|while|until|do|then|else|done|fi|[{}!])(?=\s|$)|time(?=\s+[^\s-]|\s*$))\s*)*/;
const BEFORE_COMMAND = /^\s*(?:(?:do|then|else|elif|if|while|until|\{)(?=\s)\s*)+/;
const FOR = /^for[ \t]+([A-Za-z_]\w*)[ \t]+in(?=\s)/;
const TOP_FOLDER = /(?<=["=\s])\$\(git rev-parse --show-toplevel(?: 2> ?\/dev\/null)?\)/g;
// The name the top folder's value has while the line is read.
const TOP = 'TOOLKIT_TOP_FOLDER';
// A move of steps up alone. It is judged by the folder it leads to, not once more from there.
const STEPS_UP = /^cd[ \t]+(?:\.\.\/)*\.\.\/?[ \t]*$/;
// A blank that bash does not take as one, so it is part of a word there (a form feed, a carriage return, a wide space).
const ODD_BLANK = /[^\S \t\n]/;
// One output joined to another (`2>&1`), which the folder guard's reader parts at the `&`. It stands by itself: what is
// glued to it is another file number or a word (`10>&1`, `{T}>&1`).
const JOINED_OUTPUT = /(?<=^|(?:^|[^\\])[ \t\n])\d?>&[012](?=[ \t\n;|&)]|$)/g;
const PROGRAM = /^(?:python3?|node)(?:\.exe)?$/;
// The most a command may do (PlainReads.reach) in a line that writes a file of each kind.
const LAST = { script: 1, note: 2, code: 3 };
const MOST_READINGS = 64;
// The longest line, its here-documents aside, read here.
const MOST_CHARS = 10_000;
// Where the output of a `( ... )`, or of what stands before a `&`, may go on to: a pipe, a value, a file.
const ONWARD = /\$\(|(?<!\|)\|(?!\|)|&>|\)(?:\s|\\\n)*\d*<?>/;
// A `sed` script that only swaps text, with no flag that writes a file or runs a command.
const SED_SWAPS = /^s([/|#,:!@])(?:(?!\1)[^\\\n]|\\[^\n])*\1(?:(?!\1)[^\\\n]|\\[^\n])*\1[gpI\d]*$/;

// One word as PlainReads takes it. Only a wildcard outside quotes leaves an `open` word that is not lost; `[` on its
// own is a command.
function wordOf(text, open) {
  const sure = open && text !== '[' ? text.search(/[*?[]/) : -1;
  return sure < 0 ? { text, known: true, open: false } : { text, known: false, open: false, sure, source: text };
}

// Whether a word shows that it may lead back though nobody knows all of it: a `~` that is not this home, or beside a value
// that is not known a wildcard outside quotes or a folder the shell keeps (`$HOME`).
const QUOTED = /"(?:[^"\\]|\\.)*"|'[^']*'|\\.|\$(?:[?#!$@*\d-]|\{[^{}]*\})/gs;
const mayLeadBack = ({ open, tilde, text, source }) => (tilde && (open || /(?:^|[=:])~[^\\/]/.test(text)))
  || (open && (/[*?[{]/.test(source.replace(QUOTED, '')) || [...source.matchAll(/\$\{?([A-Za-z_]\w*)/g)].some(([, name]) => !settable(name))));
// The same for the text of a value, which is read once more where its name stands: what is in quotes counts too.
const valueLeadsBack = ({ text, source = text }) => /[*?[{~]/.test(source.replace(/\$(?:[?#!$@*\d-]|\{\w+\})/g, ''));

// The words of a command that may name a place: not a listed reader's search text, and gh's `--jq` filter and a plain
// swap as text (`body`), whose slashes are its own.
function places(words) {
  if (!words.length) return [];
  const [head] = words;
  const isText = ({ text, known }, at) => known && ((head.text === 'gh' && /^(?:--jq|-q)$/.test(words[at - 1]?.text)) || (head.text === 'sed' && SED_SWAPS.test(text)));
  return (/^(?:echo|printf)$/.test(head.text) ? null : PlainReads.files(words)) ?? words.map((word, at) => (isText(word, at) ? { ...word, body: true } : word));
}

class SpelledLine {
  #cwd;
  #settled = new Map();
  #lists = new Map();
  // The names of the loops the reading stands in, innermost last (null for one that sets no name).
  #loops = [];
  // Whether a loop, a condition or a group has begun, and whether the line has only read and printed so far.
  #opened = false;
  #still = true;
  // The most any command may do, whether one is git or gh, and one a program with a file of its own, the kinds of file the
  // line writes, and whether it sets a name that may be a setting.
  #reach = 0;
  #gits = false;
  #ownFiles = false;
  #saved = new Set();
  #setting = false;
  // Whether a block's output goes on to another command or a file, and whether a group's may.
  #blockOut = false;
  #onward = false;
  // Whether a command that is no move holds a word that is not known, and whether a word or a value of the line may lead back.
  #unsure = false;
  #doubted = false;

  constructor(text, documents, cwd) {
    this.#cwd = cwd;
    this.text = text;
    this.#onward = ONWARD.test(text);
    // The folders each move of the line may go to, in order, and every word and saved text it holds, as PlainReads takes a word.
    this.targets = [];
    // Whether a move may run more than once, each time from where the last one led.
    this.again = false;
    this.words = documents.map(body => ({ text: body, known: true, body: true }));
  }

  // The line read whole, or null. `partsOf` and `targetOf` are the folder guard's readers of a line's parts and
  // of where one moves, and `top()` gives the repository folder the line starts in.
  static read(given, { cwd, partsOf, targetOf, top }) {
    if (ODD_BLANK.test(given) || given.includes(TOP)) return null;
    // One whose end never comes, or is not certain, is no text here. (`either` and `ways` only back up the
    // closed reader, which refuses what such a line leaves behind.)
    const { opened, either, ways } = documentsIn(given);
    if (typeof either === 'number' || ways?.length || opened.some(({ heredoc, fills, from, body }) => !heredoc?.plain || (fills && /[$`\\]/.test(given.slice(from, body))))) return null;
    let text = withEdits(given, opened.map(({ from, to }) => ({ from, to, as: '' })));
    if (text.length > MOST_CHARS) return null;
    const parts = partsOf(text);
    const markers = opened.map(({ heredoc }) => {
      // Where it is opened, in the text without the bodies.
      const gone = opened.reduce((sum, cut) => sum + (cut.from < heredoc.from ? cut.to - cut.from : 0), 0);
      return { from: heredoc.from - gone, to: heredoc.to - gone, as: ' </dev/null ' };
    });
    const takers = markers.map(({ from }) => parts.findLast(({ at }) => at <= from));
    if (!takers.every(SpelledLine.takesText)) return null;
    text = withEdits(text, markers);
    text = withEdits(text, commentsIn(text).map(({ from, to }) => ({ from, to, as: '' })));
    text = text.replace(TOP_FOLDER, `\${${TOP}}`);
    const split = partsOf(text);
    // One in quotes stands inside a part, and may be in the name of a folder.
    text = text.replace(JOINED_OUTPUT, (whole, at) => (split.some(part => part.at <= at && at + whole.length < part.at + part.raw.length) ? whole : ' '));
    // Each command behind such a word gets a line of its own, where the folder guard's reader sees a move.
    text = withEdits(text, partsOf(text).flatMap(({ at, raw }) => { const [lead] = BEFORE_COMMAND.exec(raw) ?? []; return lead ? [{ from: at, to: at + lead.length, as: lead.replace(/\S+/g, word => `${word}\n`) }] : []; }));
    const line = new SpelledLine(text, opened.map(({ from, body }) => given.slice(from, body)), cwd);
    // What python or node is given may write files of its own.
    if (takers.some(({ words }) => words[0].text !== 'cat')) line.#saved.add('code');
    if (!line.#all(partsOf(text), targetOf, top) || (opened.length && !line.#keepsSaved()) || (line.#unsure && line.#doubted)) return null;
    line.text = line.#filled(text);
    return line;
  }

  // Whether the command that is given a here-document takes it as text: python or node, or a `cat` that only saves it.
  static takesText({ words, raw }) {
    const own = words.filter(word => !word.target && !word.fd);
    return PROGRAM.test(own[0]?.text) || (own[0]?.text === 'cat' && words.length === 3 && raw.includes('>'));
  }

  // The words of one command, as the folder guard's reader gives them, that may name a place (toolkit-unknown-places.cjs).
  static places(words) { return places(words.map(word => wordOf(word.text, word.open))); }

  // The text with each value in quotes for its name, since bash reads no operator or NAME= out of one (`$S>x`, `$S=x`), or null
  // where that is too long (withValues).
  #filled(text, values = this.#settled) { return withValues(text, (read, name) => (values.has(name) ? `"${values.get(name)}"` : read)); }

  #all(parts, targetOf, top) {
    if (this.text.includes(TOP)) {
      const folder = process.env.GIT_DIR || process.env.GIT_WORK_TREE ? null : top()?.replaceAll('\\', '/');
      // One with a blank would be read as two words.
      if (!folder || !PLAIN_VALUE.test(folder)) return false;
      this.#settled.set(TOP, folder);
    }
    this.#blockOut = parts.some(({ at, raw, redirect }) => /(?:done|fi|\})\s*$/.test(LEADS.exec(raw)[0]) && (redirect || /^(?:\|(?!\|)|&>)/.test(this.text.slice(at + raw.length))));
    return parts.every(part => this.#part(part, targetOf));
  }

  // Whether nothing in the line may run a text that it saves: by the kinds of file it writes, and with none of them
  // where git looks for something to run, which code it saves may name too, nor a name set that a program may read as a setting.
  #keepsSaved() {
    if (!this.#saved.size || !this.#reach) return true;
    return [...this.#saved].every(kind => this.#reach <= LAST[kind]) && !(this.#ownFiles && this.#gits && this.#saved.has('note')) && !this.#setting && !PlainReads.gitRunsFrom([this.text, ...this.words.filter(word => !word.body || (this.#gits && this.#saved.has('code'))).map(word => word.text)], this.#cwd);
  }

  #part(part, targetOf) {
    const { at, raw } = part;
    const [front] = LEADS.exec(raw);
    const leads = front.split(/\s+/).filter(Boolean);
    // `((`, a `(` behind a word, which is a function, a list or a `<(...)`, and what follows the `&` of a `>&` still in the
    // text. What follows a $(...), or stands beside a backtick, is the rest of a command that the parting cut in two.
    const before = this.text.slice(Math.max(0, at - 2), at);
    if (/^(?:\(\(|[<>]&)$/.test(before) || /`/.test((before.at(-1) ?? '') + (this.text[at + raw.length] ?? '')) || (before.endsWith(')') && this.text.includes('$(')) || (this.text[at + raw.length] === '(' && front.length < raw.length && !raw.endsWith('$'))) return false;
    for (const lead of leads) if (lead === 'done') this.#loops.pop(); else if (/^(?:while|until)$/.test(lead)) this.#loops.push(null);
    this.#opened ||= leads.length > 0;
    let own = raw.slice(front.length);
    if (!own || /^(?:break|continue)\s*$/.test(own)) return true;
    if (own.includes(TOP) && (this.#opened || !this.#still)) return false;
    const words = part.words.slice(leads.length);
    const [, name] = FOR.exec(own) ?? [];
    if (name) {
      if (!this.#loop(name, words.slice(3))) return false;
      // Its list is read as the words of a command that does nothing.
      own = own.replace(FOR, ':');
    }
    // An unquoted $(...) is a part of its own, and what it gives a value nobody knows. Where the closed reader takes no such value
    // (`test -d $1`), it may lead back.
    const cut = own.endsWith('$') && this.text[at + raw.length] === '(' && this.#commands(`${own}1`);
    this.#doubted ||= cut === null;
    if (cut) own += '1';
    const commands = cut || this.#commands(own);
    if (!commands?.every(command => this.#takes(command))) return false;
    this.#doubted ||= this.#leadsBack(commands, Boolean(name));
    return this.#words(part, words, { own, commands }, targetOf) && (this.#still &&= commands.every(PlainReads.onlyLooks), true);
  }

  // The closed reader's commands of this text, each value put in for its name, or null where it refuses the text or one of
  // them may change values unseen.
  #commands(own) {
    const filled = this.#filled(own);
    const commands = filled === null ? null : readCommands(filled, { folder: this.#cwd, shell: 'posix' })?.[0];
    return commands?.some(command => command.unsettles) ? null : commands ?? null;
  }

  // Whether a word of these commands may lead back, or a value they set (`list`: the words of a loop's list are values).
  #leadsBack(commands, list) {
    return commands.flatMap(command => [...command.words, ...command.opened]).some(word => mayLeadBack(word) || ((list || /^\w+\+?=/.test(word.text)) && valueLeadsBack(word)));
  }

  // Notes what one command sets, writes and may run: false where it sets a name again that the line reads as a value.
  #takes(command) {
    for (const name of PlainReads.namesSet(command)) {
      if (this.#settled.has(name) || this.#lists.has(name)) return false;
      this.#setting ||= !PlainReads.onlyValue(name);
    }
    const reach = PlainReads.reach(command);
    this.#reach = Math.max(this.#reach, reach);
    this.#gits ||= reach === 2;
    this.#ownFiles ||= PlainReads.runsOwnFile(command);
    // A copy may stand under any name.
    if (PlainReads.copies(command)) this.#saved.add('script');
    if (reach < 2) for (const kind of PlainReads.kindsSaved(command)) this.#saved.add(kind);
    return true;
  }

  // Begins a loop over a list: false where its name is one the line set as a value, or a setting of the shell or git.
  #loop(name, items) {
    // One inside another of the same name changes what the outer one reads the next time round.
    if (this.#settled.has(name) || this.#loops.includes(name) || !settable(name)) return false;
    this.#setting ||= !PlainReads.onlyValue(name);
    const before = this.#lists.has(name) ? this.#lists.get(name) : [];
    const texts = items.map(item => (item.lost ? null : this.#readings(item)));
    const known = before && texts.length && texts.every(values => values?.every(value => PLAIN_VALUE.test(value)));
    this.#lists.set(name, known ? [...before, ...texts.flat()] : null);
    this.#loops.push(name);
    return true;
  }

  // Reads the words of one command. `commands` holds it, as written (`text`), and each one that a $(...) inside quotes in it runs.
  #words(part, own, { own: text, commands }, targetOf) {
    const [head] = own;
    const alone = commands.length === 1;
    const set = own.length === 1 && /^([A-Za-z_]\w*)=/.exec(head.text);
    const readings = part.words.map(word => (word.lost ? null : this.#readings(word)));
    // What an unquoted $(...) gives printf may be its `-v`, with a name to set.
    const prints = (head.text === 'echo' || (head.text === 'printf' && !own.some(word => word.lost))) && !(part.sub && this.#onward) && !part.redirect && !this.#blockOut;
    const passes = alone && (prints || /^(?:exit|test|\[)$/.test(head.text));
    const unknown = readings.some(texts => !texts);
    if (unknown) this.#judge(text, commands, passes);
    if (set) {
      // What a $(...) outside quotes runs is a part of its own; inside them it is not read.
      if (head.lost) return alone;
      const value = this.#readings(head)?.[0].slice(set[0].length);
      if (value === undefined) return true;
      if (!this.#opened && !part.sub && this.#stands(part.at) && !this.#mixes(part) && settable(set[1]) && PLAIN_VALUE.test(value)) this.#settled.set(set[1], value);
    }
    if (unknown && (!passes || part.words.some((word, at) => word.target && !readings[at]))) {
      // It may lead a move anywhere. In any other command it is what it is on a line with its folders typed out.
      if (targetOf(part) !== null || commands.some(({ words, settings }) => words[settings]?.text === 'cd')) return false;
      this.#unsure = true;
    }
    // Each way the line may fill in this command's words.
    let ways = [[]];
    for (const [at, word] of part.words.entries()) {
      ways = ways.flatMap(before => (readings[at] ?? [null]).map(text => [...before, { ...word, ...(text === null ? { known: false, source: word.text, unsure: true } : wordOf(text, word.open)), vars: false }]));
      if (ways.length > MOST_READINGS) return false;
    }
    for (const words of ways) this.words.push(...[...(prints || STEPS_UP.test(text) ? [] : places(words.slice(-own.length).filter(word => !word.fd && !word.target))), ...words.filter(word => word.target)].filter(word => !word.unsure));
    return this.#move(part, ways, targetOf);
  }

  #move(part, ways, targetOf) {
    const targets = ways.map(words => targetOf({ ...part, words }));
    if (targets.every(target => target === null)) return true;
    if (targets.some(target => typeof target !== 'string' || /^[-+]/.test(target)) || part.words.some(word => word.open) || this.#mixes(part)) return false;
    this.targets.push([...new Set(targets)]);
    // The first command of a `( ... )` starts from the folder outside it each time.
    this.again ||= this.#loops.length > 0 && this.text[part.at - 1] !== '(';
    return true;
  }

  // Whether a `$` that is only text (`'$D'`, `\$D`) may stand beside one that is a value: both read the same here.
  #mixes(part) { return part.words.some(word => word.vars) && /['\\]/.test(part.raw); }

  // Every text a word may be, or null where it holds a value that is not known, or one of them is longer than LONGEST_LINE.
  #readings(word) {
    if (!word.vars) return [word.text];
    let made = [''];
    let from = 0;
    // How long the longest of them is, counted before it is joined.
    let longest = word.text.length;
    for (const match of word.text.matchAll(READ)) {
      const values = this.#valuesOf(match[1] ?? match[2]);
      if (!values || made.length * values.length > MOST_READINGS) return null;
      longest += Math.max(...values.map(value => value.length));
      if (longest > LONGEST_LINE) return null;
      made = made.flatMap(text => values.map(value => text + word.text.slice(from, match.index) + value));
      from = match.index + match[0].length;
    }
    return made.map(text => text + word.text.slice(from));
  }

  // Notes what the words of a command with one that is not known start with, as the closed reader gives them, on each turn of
  // the line's loops: the folder in front of the value, where it names one. What a command only prints or tests (`passes`)
  // is no place, but the files it opens are.
  #judge(own, commands, passes) {
    let turns = [own];
    for (const [name, values] of this.#lists) if (values && own.includes(name)) turns = turns.length * values.length > MOST_READINGS ? [null] : turns.flatMap(text => values.map(value => text && this.#filled(text, new Map([[name, value]]))));
    for (const text of turns) {
      const read = text === own ? commands : text && this.#commands(text);
      // More turns than are read here, or one that the closed reader refuses.
      this.#doubted ||= !read;
      for (const { words, settings, opened } of read || []) this.words.push(...[...words.slice(0, settings), ...(passes ? [] : places(words.slice(settings))), ...opened].flatMap(word => (word.open ? /^(?:\w+\+?=)?(.*[\\/])/s.exec(word.start)?.slice(1).map(start => ({ text: start, known: true })) ?? [] : [word])));
    }
  }

  #valuesOf(name) {
    if (this.#settled.has(name)) return [this.#settled.get(name)];
    return (this.#loops.includes(name) && this.#lists.get(name)) || null;
  }

  // Whether what stands at `at` runs whatever came before it: it starts the text, a line, or what follows a `;`.
  #stands(at) {
    const before = this.text.slice(0, at);
    return /(?:^|[;\n])[ \t]*$/.test(before) && !/(?:\|&?|&&|\\)\s*$/.test(before);
  }
}

module.exports = Object.freeze({ SpelledLine });
