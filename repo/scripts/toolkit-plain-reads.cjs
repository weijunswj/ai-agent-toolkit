'use strict';

// Which commands only read or only hold text, for the merge hold's folder guard and its hook-feed check
// (toolkit-merge-hold.cjs), and for the gate chat check, which took a push written in a sample file for a real
// one (runsNoText). The failure it prevents: the first two refused ordinary searches (a wildcard in Toolkit's
// managed checkout, a `grep` for `require` in a hook script) and a move to a folder the same line spells
// out (`S=/work; cd "$S/sub"`), so chats lost turns rewording commands that touch nothing.
//
// Only for a line that bash (or another POSIX shell) runs. PowerShell opens a wildcard inside quotes and a path
// handed down a pipe, and gives other programs the names used here, so its lines, and those of a host that does
// not say which shell runs them, get the caller's own answer.
//
// It has no shell reader of its own. The closed push reader reads the line (readCommands in
// toolkit-push-reader.cjs); a line that reader does not read whole is not let through here. Then default-deny:
// each program and option has to be in the lists below, which hold only programs that print or search (or, for
// the gate chat check, save), never run what their words say and read no settings file that names a program.
// It is asked only about a command already refused or a push already found, so it can let one go and never
// refuses one. It runs nothing and reads only folder listings and real paths.
//
// Not let through, on purpose: a write to a file, a here-document, a word whose value is not certain, and
// any program not listed (node, find, xargs, rg, a shell). Not covered: a listed name that the user's own shell
// set-up turned into something else, and git's settings in the managed checkout itself.

const fs = require('node:fs');
const path = require('node:path');

const { CLIMBS, within } = require('./toolkit-checkout-exit.cjs');
const { LONG_OPTIONS } = require('./toolkit-plain-git-read.cjs');
const { readCommands } = require('./toolkit-push-reader.cjs');
const { shellPath } = require('./toolkit-shell-call.cjs');

// One program: `flags`, the option letters that take no value; `values`, the letters that take one, which is
// text or a number and never a file; `text`, how many leading operands are text and not files; `count`,
// whether `-5` is an option; `long`, the long options. `one` says its operands may not be files at all.
const program = ({ flags = '', values = '', text = 0, count = false, long = [], one = false }) => ({ flags, values, text, count, long: new Set(long), one });
const SEARCH_LONG = ['--include', '--exclude', '--exclude-dir', '--glob', '--color', '--colour', '--max-count', '--context', '--after-context', '--before-context',
  '--line-number', '--ignore-case', '--fixed-strings', '--extended-regexp', '--files-with-matches', '--count', '--only-matching', '--invert-match', '--word-regexp', '--no-filename', '--with-filename'];
const grep = program({ flags: 'EFGPHILchilnoqrsvwxyabUzZ', values: 'eABCm', text: 1, count: true, long: SEARCH_LONG });
// No option that writes, runs or follows a link is here: `sort -o`, `--compress-program`, `ls -L` and `-R`,
// `grep -R` and `-f`, `uniq`'s second operand (its output file). `rg` is not here: a settings file that
// RIPGREP_CONFIG_PATH names can hold `--pre=<program>`.
const TOOLS = new Map(Object.entries({
  cat: program({ flags: 'AbeEnstTuv' }),
  head: program({ flags: 'qv', values: 'nc', count: true, long: ['--lines', '--bytes'] }),
  tail: program({ flags: 'qv', values: 'nc', count: true, long: ['--lines', '--bytes'] }),
  wc: program({ flags: 'clLmw', long: ['--lines', '--bytes', '--words', '--chars'] }),
  ls: program({ flags: '1aAbBcCdFghGiklmnopqrsStuUvxX', long: ['--color', '--full-time'] }),
  cut: program({ flags: 'sn', values: 'bcdf', long: ['--output-delimiter', '--complement'] }),
  tr: program({ flags: 'cCdst', text: Infinity }),
  sort: program({ flags: 'bdfghinrRsuV', values: 'kt', long: ['--unique', '--reverse'] }),
  uniq: program({ flags: 'cdiu', values: 'fsw', one: true }),
  grep, egrep: grep, fgrep: grep,
  sed: program({ flags: 'nEr', text: 1 }),
  echo: program({ text: Infinity, flags: 'neE' }),
  printf: program({ text: Infinity }),
  pwd: program({}),
  true: program({}),
}));
// A `sed` script that only prints lines by number: `5p`, `1,20p`, `$p`, `1,5p;9p`.
const SED_PRINTS = /^(?:\d+|\$)(?:,(?:\d+|\$))?p(?:;(?:\d+|\$)(?:,(?:\d+|\$))?p)*;?$/;
// git's reading subcommands. `-O` (a pager, or an order file), `-f` and `--output` are not here.
const GIT_READS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'grep', 'ls-files', 'ls-tree']);
const GIT = { flags: 'EFPHLIabcdhiklmnopqrstuvwxMz', values: 'SG', count: true,
  long: new Set([...LONG_OPTIONS, '--format', '--pretty', '--since', '--until', '--after', '--before', '--grep', '--author', '--date', '--max-count', '--abbrev', '--diff-filter',
    '--no-merges', '--merges', '--follow', '--no-patch', '--name-only', '--count', '--line-number', '--color', '--untracked', '--exclude-standard', '--others', '--quiet']) };
const GIT_GREP = { ...GIT, values: 'eABCm', text: 1 };
// A value the line sets is only a value under a name of one or two letters. A longer one may be a setting that a
// listed program or the shell reads (GREP_OPTIONS, PAGER, TMPDIR, zsh's `path`), and in bash a name that is
// already in the environment passes its new value on. TZ is the one short name that is such a setting.
const VALUE_NAME = /^(?!TZ$)[A-Za-z][A-Za-z0-9]?$/;

// Bash's other moves, whose folder the line does not spell out.
const OTHER_MOVES = /^(?:pushd|popd)$/;
// Files that hold keys, tokens or settings, by the names this repository keeps out of Git, and Git's own folder.
const SECRET = /^\.env(?!\.example$)|\.env$|\.(?:pem|key|pfx|p12|ppk)$|credential[^\\/]*\.json$|^id_(?:rsa|dsa|ecdsa|ed25519)|^\.git$/i;
const secretName = name => SECRET.test(name.replace(/[. ]+$/, ''));
const secret = word => word.split(/[\\/=:]/).some(secretName);
// An unquoted wildcard in a file name: the folder before it is written out, and nothing else is worked out.
const WILDCARD = /^((?:[\w.@+-]+\/)*)([\w@+-][\w.@+*?-]*|[*?][\w.@+*?-]*)$/;
const MOST_FILES = 200;
const MOST_WORDS = 2000;
// What stands between a path and the rest of a longer word: with every `:`, and with the one of a disk (`C:/`) kept.
const PIECES = [/[\s"'`()[\]{}<>|;,=@+]|:(?!\/\/)/, /[\s"'`()[\]{}<>|;,=@+]|(?<!(?:^|[^A-Za-z])[A-Za-z](?=:[\\/])):(?!\/\/)/];
// What may follow the first wildcard of a word: the rest of that one name, with nothing else to work out.
const LAST_NAME = /^[*?[][\w.@+*?[\]-]*$/;
const MOST_STARS = 3;
const MOST_MOVES = 32;
// A folder a move spells out in full: no `~name`, and no `..`, which bash takes from the folder's name and a
// later program from where a link led.
const speltFolder = to => Boolean(to) && !/^(?:[-+]|~[^\\/])/.test(to) && !CLIMBS.test(to);
// A long option that filters file names, with a wildcard: only a plain ending (`*.cjs`), never a secret's.
const NAME_FILTER = /^--(?:include|exclude|exclude-dir|glob)=[\w.@+*?-]*\.\w+$/;

// The programs that only print, save or remove, so they run no file, whatever their words say.
const SAVERS = /^(?:cat|tee|echo|printf|mkdir|rm|pwd|true|cd)$/;
// Bash's own commands and programs that run no file, write none and stay where they are.
const STILL = /^(?:echo|printf|pwd|true|false|:|test|\[|exit|set|export|sleep|wait|date)$/;
// Programs of which no option starts a program that the words name.
const STARTS_NONE = /^(?:cp|mv|touch|grep|egrep|fgrep|head|tail|wc|ls|cut|tr|diff|cmp|comm|paste|basename|dirname|realpath|stat|nproc|cygpath|tasklist)$/;
const PROGRAM = /^(?:python3?|node)$/;
// The options of python and node that may stand before the file they run: each takes its value in the same word, and none runs code.
const BEFORE_FILE = /^(?:-[Bu]+|--(?:test|test-(?:name-pattern|concurrency|timeout)=.*|cpu-prof|cpu-prof-dir=.*|expose-gc|max-old-space-size=\d+))$/s;
const PROGRAM_FILE = /^[^-].*\.(?:[cm]?[jt]s|py)$/i;
const POWERSHELL_SAVERS = /^(?:set-content|add-content|out-file|write-output|write-host|set-location|cd)$/i;
// The options of git's own steps that name no program to run (`git push --receive-pack` is not here).
const GIT_STEPS = new Map([
  ['add', /^(?:-[Auf]|--all|--update|--force)$/],
  ['commit', /^(?:-[aqsmF]|-[aq]+m|--all|--quiet|--amend|--no-edit|--allow-empty|--signoff|--(?:message|file)(?:=.*)?)$/s],
  ['push', /^(?:-[uqn]|--set-upstream|--quiet|--dry-run|--porcelain)$/],
]);
// gh's own steps that run no file. Any other may: a setting that names a program (`config`), an alias, an extension, git
// with options of its own (`repo clone`), ssh.
const GH_STEPS = /^(?:api|(?:pr|issue) (?:create|view|edit|list|comment|checks|diff|status|ready|close)|run (?:list|view|watch)|(?:repo|release|workflow|label) (?:list|view)|search [a-z]+|auth status)(?: |$)/;
// The places git runs or reads settings from: a hooks folder, Git's own folder, a settings file. Asked of the
// line without its quote marks and backslashes, so a name in pieces is still seen.
const GIT_RUNS_FROM = /hook|husky|\.git(?!hub|ignore|keep)|git\/?config/i;
const GIT_RUNS_IN = /^(?:\.git|\.?(?:git)?hooks|\.husky)$/i;
// A saved file that nothing runs or takes settings from by its name: one with a document's ending. A hook, an
// editor, a pager or any other program git starts has no ending or a program's, and a settings
// file a dot in front or an ending of its own (`package.json`). cmake runs commands from its own text file.
const NOTE = /^(?!cmakelists\.txt$)[^.].*\.(?:md|txt|log|csv|tsv|diff|patch)$/i;
// Code of a program that is no shell.
const CODE = /^[^.].*\.(?:html|css|svg|sql|[cm]?[jt]s|py)$/i;
const OWN_OUTPUT = /^\/dev\/(?:null|stdout|stderr|tty)$/;
// PowerShell's savers: an option that names the file, one whose value is no place, and one that takes no value. A `-v` is Value to
// the two that have one, and Verbose to Out-File.
const POWERSHELL_FILES = /^(?:set-content|add-content|out-file)$/i;
const NAMES_FILE = /^-(?:pat|ps|l|fil(?!t))/i;
const TAKES_VALUE = /^-(?:v(?!e)|enc|wid|inp|filt|inc|exc|cred|del)/i;
const TAKES_NONE = /^-(?:fo|no|ap|pass|asb|conf|wha|ve|deb)/i;
const takesNone = (saver, option) => TAKES_NONE.test(option) || (/^out-file$/i.test(saver) && /^-v/i.test(option));

// Whether a name may match a wildcard. True for every name where it takes a set (`[ab]`) or more stars than can be
// matched fast against a long name, and for a name with a character beyond plain ASCII, a line break included,
// which bash may count or compare in another way.
function matcher(wildcard) {
  if (/[[\]]/.test(wildcard) || wildcard.split('*').length > MOST_STARS + 1) return () => true;
  const pattern = new RegExp(`^${wildcard.replace(/[^\w*?]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  return name => /[^ -~]/.test(name) || pattern.test(name);
}

// Whether a path goes through the system's own folders, whose links are another process's (`/proc/self/cwd`), or climbs
// out of the first folder it names, which Git Bash may keep on another disk (`/usr/../c`).
function leadsUnseen(piece) {
  if (!/^[\\/]/.test(piece) || OWN_OUTPUT.test(piece)) return false;
  const first = spelled => /^\/*([^/]*)/.exec(spelled)[1].toLowerCase();
  const spelled = piece.replaceAll('\\', '/');
  const real = path.posix.normalize(spelled);
  return /^(?:proc|dev)$/.test(first(real)) || first(real) !== first(spelled);
}

// The words of a command, without the `NAME=value` settings in front of them.
const wordsOf = command => command.words.slice(command.settings);

// Sorts a command's words into options, text and file operands, or gives null when an option is not listed
// or a word is not certain. A wildcard is a file operand, or the value of a long option that filters names.
function operands(words, { flags, values, text = 0, count = false, long, one = false }) {
  // A program that takes no file at all prints its words or works on what it is piped.
  if (text === Infinity) return words.every(word => word.known) ? [] : null;
  const files = [];
  // A pattern given by -e, wherever it stands, makes every operand a file.
  let left = values.includes('e') && words.some(word => /^-[^-]*e/.test(word.text)) ? 0 : text;
  let ended = false;
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at];
    if (!ended && word.known && word.text === '--') { ended = true; continue; }
    if (ended || !/^-./.test(word.text)) {
      if (left > 0 && word.known) { left -= 1; continue; }
      if (one || left > 0 || !(word.known || WILDCARD.test(word.source))) return null;
      files.push(word);
      continue;
    }
    const name = word.text.split('=')[0];
    if (name.startsWith('--')) {
      if (!long.has(name) && !long.has(word.text)) return null;
      if (!word.known && (!NAME_FILTER.test(word.source) || secret(word.source))) return null;
      continue;
    }
    if (!word.known) return null;
    if (count && /^-\d+$/.test(word.text)) continue;
    const letters = word.text.slice(1);
    const valued = [...letters].findIndex(letter => values.includes(letter));
    if ([...(valued === -1 ? letters : letters.slice(0, valued))].some(letter => !flags.includes(letter))) return null;
    if (valued === -1) continue;
    if (valued === letters.length - 1) { at += 1; if (!words[at]?.known) return null; }
  }
  return files;
}

// The file operands of one listed reader, or null when the command is not one.
function filesRead(command) {
  const [head, ...rest] = wordsOf(command);
  // A setting in front of a command is that command's own, and can change what it runs.
  if (command.settings || command.mayFail || command.documents || command.assigns || !head?.known) return null;
  if (head.text === 'git') {
    const sub = rest[0]?.known && rest[0].text === '--no-pager' ? 1 : 0;
    // A `%G` in a format (or `%+G`, `%-G`) asks git to run its signature program.
    if (!rest[sub]?.known || !GIT_READS.has(rest[sub].text) || rest.some(word => /%[-+ ]?G/.test(word.text))) return null;
    return operands(rest.slice(sub + 1), rest[sub].text === 'grep' ? GIT_GREP : GIT);
  }
  const tool = TOOLS.get(head.text);
  if (!tool) return null;
  if (head.text === 'sed') {
    const script = rest.find(word => !word.text.startsWith('-'));
    if (!rest.some(word => /^-[Er]*n[Er]*$/.test(word.text)) || !script?.known || !SED_PRINTS.test(script.text)) return null;
  }
  return operands(rest, tool);
}

// The files a PowerShell saver writes, from its words: what its path options name, else its first plain word and
// the value of any option not listed, since PowerShell takes each by its first letters and that word may be the file.
// The reader knows no word with a list in it.
function writtenBy(saver, words) {
  const asked = [];
  const plain = [];
  let said = false;
  for (let at = 0; at < words.length; at += 1) {
    const { text } = words[at];
    if (!text.startsWith('-')) plain.push(text);
    else if (!takesNone(saver, text)) {
      const value = text.includes(':') ? text.slice(text.indexOf(':') + 1) : words[at += 1]?.text ?? '';
      if (!TAKES_VALUE.test(text)) { asked.push(value); said ||= NAMES_FILE.test(text); }
    }
  }
  return said ? asked : [...asked, ...plain.slice(0, 1)];
}

// The places a command names: the `files` it saves to and the `folders` it moves to or runs git in; and whether
// it spells each one out (`known`).
function placesOf(command) {
  const [head, ...rest] = wordsOf(command);
  const name = head?.text ?? '';
  const folders = /^(?:cd|set-location)$/i.test(name) ? rest : name === 'git' && rest[0]?.text === '-C' ? rest.slice(1, 2) : [];
  const saver = POWERSHELL_FILES.test(name);
  const saved = name === 'tee' ? rest.map(word => word.text).filter(text => !/^-./.test(text)) : saver ? writtenBy(name, rest) : [];
  return {
    // A saver that names no file here names one in a way that is not read.
    known: [...command.opened, ...folders, ...(name === 'tee' || saver ? rest : [])].every(word => word.known) && !(saver && !saved.length),
    files: [...command.opened.map(word => word.text), ...saved],
    folders: folders.map(word => word.text),
  };
}

// Whether the line says which place this is. It does not for another user's home, the folder before this one
// (`cd -`) and a Windows short name (`GIT~1`).
const named = place => !/^(?:-$|~[^\\/])|~\d/.test(place);
// Windows drops dots and spaces at the end of a name, and a colon ends a disk's name or starts a stream's.
const isNote = file => OWN_OUTPUT.test(file) || NOTE.test(file.replace(/[. ]+$/, '').split(/[\\/:]/).pop());

// Whether a git or gh command is a listed step (add, commit, push, a new pull request) with listed options.
function gitStep(name, words) {
  if (name === 'gh') return words[0]?.text === 'pr' && words[1]?.text === 'create';
  const at = words[0]?.text === '-C' ? 2 : 0;
  const options = words[at]?.known && GIT_STEPS.get(words[at].text);
  return Boolean(options) && words.slice(at + 1).every(word => !word.text.startsWith('-') || word.text === '-' || word.text === '--' || options.test(word.text));
}

// The commands of a line that bash runs, or null for another shell or a line that is not read whole.
const bashCommands = (text, cwd, shell) => (shell === 'posix' ? readCommands(text, { folder: cwd, shell })?.[0] ?? null : null);

class PlainReads {
  #home;
  #checkout;
  #realOf;

  // `home` is Toolkit's own folder by its real path, and `realOf` the caller's reader of real paths.
  constructor({ home, realOf }) {
    this.#home = home;
    this.#checkout = path.join(home, 'source', 'ai-agent-toolkit');
    this.#realOf = realOf;
  }

  // The folders a line's moves name, in order, when the line spells every one of them out, or null. A
  // relative one counts from the folder the line is in by then, as the caller works out for any move.
  static moves(text, cwd, shell) {
    const commands = bashCommands(text, cwd, shell);
    if (!commands) return null;
    const targets = [];
    for (const command of commands) {
      const [head, to, more] = wordsOf(command);
      // A here-document may be a script that a later command runs.
      if (command.documents || OTHER_MOVES.test(head?.text)) return null;
      if (head?.text !== 'cd') continue;
      if (command.settings || !to || more || !speltFolder(command.to) || targets.length >= MOST_MOVES) return null;
      targets.push(command.to);
    }
    return targets;
  }

  // Whether no word and no redirection of the line leads into Toolkit's folder, or to one that holds it, from
  // any of `folders`: after a move the line spells out, by where the word really leads.
  keepsAway(text, cwd, shell, folders) {
    const commands = bashCommands(text, cwd, shell);
    let budget = MOST_WORDS;
    // A value on its own is judged where a later word uses it.
    return Boolean(commands) && commands.every(({ words, settings, opened }) => [...(words.length > settings ? words : []), ...opened].every(word => folders.every(folder => { budget -= 1; return budget >= 0 && this.#away(word, folder); })));
  }

  // The words of one command that may name a file, for a listed reader, or null for any other command.
  static files(words) { return filesRead({ words, settings: 0 }); }

  // How much a command, as readCommands gives it, may do with a file its line saved: 0 for one that runs nothing, 1 for one
  // that starts no program its words name, or for python and node with a file of their own to run, 2 for a listed step or
  // read of git or gh, which runs no file but by a setting or a hook's place, 3 for any other python or node (code in its
  // words, or given to it), and Infinity for any other, or for a word that is not known where an option could stand.
  static reach(command) {
    const [head, ...rest] = PlainReads.#startedBy(command);
    if (!head || STILL.test(head.text) || SAVERS.test(head.text)) return 0;
    const reads = PlainReads.files([head, ...rest]) !== null;
    if (reads && head.text !== 'git') return 0;
    if (STARTS_NONE.test(head.text) || PlainReads.runsOwnFile(command)) return 1;
    if (!rest.every(word => word.known || word.sure)) return Infinity;
    if (reads || (head.text === 'gh' && GH_STEPS.test(rest.slice(0, 2).map(word => word.text).join(' '))) || (head.text === 'git' && gitStep('git', rest))) return 2;
    return PROGRAM.test(head.text) ? 3 : Infinity;
  }

  // The words of a command, or of the one that a plain `timeout 5` starts.
  static #startedBy(command) {
    const words = wordsOf(command);
    return words[0]?.text === 'timeout' && /^\d+[smh]?$/.test(words[1]?.text) && words[2] ? PlainReads.#startedBy({ words: words.slice(2), settings: 0 }) : words;
  }

  // Whether a command is python or node with a program file of its own to run.
  static runsOwnFile(command) {
    const [head, ...rest] = PlainReads.#startedBy(command);
    const file = rest.find(word => !word.known || !BEFORE_FILE.test(word.text));
    return PROGRAM.test(head?.text) && Boolean(file?.known) && PROGRAM_FILE.test(file.text);
  }

  // Whether a command writes a file under another name.
  static copies(command) { return /^(?:cp|mv)$/.test(PlainReads.#startedBy(command)[0]?.text); }

  // Whether a command only reads, prints, tests or sets a value, so the folder and the repository stay as they were.
  static onlyLooks(command) {
    const words = wordsOf(command);
    return !command.opened.length && (!words.length || STILL.test(words[0].text) || PlainReads.files(words) !== null);
  }

  // The names one command sets, for itself or for the line.
  static namesSet(command) {
    const [head, ...rest] = wordsOf(command);
    return [...command.names, ...(head?.text === 'export' ? rest.flatMap(word => /^(\w+)\+?=/.exec(word.text)?.[1] ?? []) : [])];
  }

  // Whether a name is only the line's own value, and no setting that a program reads.
  static onlyValue(name) { return VALUE_NAME.test(name); }

  // What kind of file each place is that a command writes, by its ending: a `note`, `code` for another program, or a
  // `script`, which is any other and any that the line does not spell out.
  static kindsSaved(command) {
    if (!command.opened.length && wordsOf(command)[0]?.text !== 'tee') return [];
    const { known, files } = placesOf(command);
    return known ? files.filter(file => !OWN_OUTPUT.test(file)).map(file => (isNote(file) ? 'note' : CODE.test(file) ? 'code' : 'script')) : ['script'];
  }

  // Whether any of these texts, or the folder itself, names a place git runs files from.
  static gitRunsFrom(texts, cwd) { return texts.some(text => GIT_RUNS_FROM.test(text.replace(/["'\\`]/g, ''))) || String(cwd).split(/[\\/]/).some(part => GIT_RUNS_IN.test(part)); }

  // Whether none of the words and saved texts (`body`) a line holds, as SpelledLine gives them
  // (toolkit-spelled-moves.cjs), leads into Toolkit's folder, or to one that holds it, from any of `folders`. A saved
  // text is no path itself, and holds comments (`// x`) and divisions, so in it a piece names a place by a slash and a name.
  leadsNowhere(words, folders) {
    const pieces = [...new Set(words.filter(word => word.body).flatMap(({ text }) => PIECES.flatMap(split => text.split(split))))].filter(piece => /[\\/][^\\/]/.test(piece) && !/^[\\/]{2}/.test(piece));
    if (words.some(({ text, body }) => !body && PIECES.some(split => text.split(split).some(leadsUnseen)))) return false;
    const all = [...words.filter(word => !word.body), ...pieces.map(text => ({ text, known: true }))];
    if (all.length * folders.length > MOST_WORDS) return false;
    // The same word leads to the same place, so each is looked up once.
    const once = new Map(all.map(word => [JSON.stringify([word.text, word.known, word.open, word.sure, word.source]), word]));
    return [...once.values()].every(word => folders.every(folder => this.#away(word, folder)));
  }

  // Whether no move goes through a link from any of `folders`, or none climbs: after such a move, `cd ..` goes up from
  // the link's own name, and not from the folder it leads to.
  climbsPlainly(targets, folders) {
    return !targets.some(target => CLIMBS.test(target)) || folders.every(folder => targets.every(target => { const to = shellPath(folder, target); return path.relative(to, this.#realOf(to)) === ''; }));
  }

  // Whether each command of the line is a listed reader, whatever it reads, or a move or a value.
  // A wildcard needs a folder in front of it, since `*` can match a file named like an option. No git: the
  // settings of the repository it runs in can name a program to run.
  static only(text, cwd, shell) { return PlainReads.#every(text, cwd, shell, false, word => word.known || word.source.includes('/')); }

  // Whether nothing in the line can run text that the line prints or saves, so a push spelled out in it is
  // only text (the gate chat check, toolkit-gate-route.cjs). A file that a later line runs is not covered.
  static runsNoText(text, cwd, shell) {
    const readings = readCommands(text, { folder: cwd, shell });
    if (!readings) return false;
    const places = readings.flat().flatMap(placesOf);
    if (!places.every(({ known, files, folders }) => known && [...files, ...folders].every(named) && files.every(isNote))) return false;
    // A place spelled in pieces (`.g$'i't/config`) shows its name only once it is read.
    const gitRuns = PlainReads.gitRunsFrom([text, ...places.flatMap(({ files, folders }) => [...files, ...folders])], cwd);
    return readings.every((commands, index) => {
      const powershell = shell === 'powershell' || (shell !== 'posix' && index === 1);
      return commands.every(command => {
        const [head, ...rest] = wordsOf(command);
        if (command.settings || command.assigns || !head?.known) return false;
        if (/^(?:git|gh)$/.test(head.text)) return !gitRuns && (gitStep(head.text, rest) || filesRead(command) !== null);
        return powershell ? POWERSHELL_SAVERS.test(head.text) : SAVERS.test(head.text) || filesRead({ ...command, mayFail: false }) !== null;
      });
    });
  }

  // Whether the line only reads Toolkit's managed checkout: every command is a listed reader, and in every
  // folder the line may be in (`folders(targets)`, the caller's, from the moves the line spells out) every
  // file it names is inside the checkout by its real path. Such a folder is in the checkout too, or outside
  // Toolkit's folder and not holding it; read from there, a file only has to stay away from Toolkit's folder,
  // and git does not run there, since that repository's settings can name a program to run.
  onlyCheckout(text, cwd, shell, folders) {
    if (/user-state/i.test(text)) return false;
    const targets = PlainReads.moves(text, cwd, shell);
    const all = targets ? folders(targets) : [];
    const near = all.filter(folder => within(folder, this.#home));
    // The first is where the line starts: from the checkout itself, a move out is no read of it.
    if (!near.length || (near[0] === all[0] && near.length < all.length) || !near.every(folder => within(folder, this.#checkout)) || all.some(folder => within(this.#home, folder))) return false;
    let budget = MOST_FILES;
    return PlainReads.#every(text, cwd, shell, near.length === all.length, word => all.every(folder => { budget -= 1; return budget >= 0 && (this.#inside(word, folder) || (!near.includes(folder) && this.#away(word, folder))); }));
  }

  // Whether each command of the line is a move, a value or a listed reader (git only where `git` says so) whose
  // files all pass `allowed`.
  static #every(text, cwd, shell, git, allowed) {
    const commands = bashCommands(text, cwd, shell);
    return Boolean(commands?.length) && commands.every(command => {
      const words = wordsOf(command);
      if (command.mayFail || command.documents) return false;
      if (!words.length) return [...command.names].every(name => VALUE_NAME.test(name));
      if (!command.settings && words[0].text === 'cd') return words.length === 2 && command.to !== null;
      const files = words[0].text === 'git' && !git ? null : filesRead(command);
      return files !== null && files.every(allowed);
    });
  }

  // Whether a word, in a command run from a folder outside Toolkit's, neither leads into Toolkit's folder nor to
  // one that holds it: by its real path, whole and in each piece that may be a path of its own (after a `=` or an
  // option letter, or inside a script's text). A word that is not
  // certain may only hold a wildcard in its last name, and then no link it matches may lead there. One that holds
  // a value the reader does not know may lead anywhere.
  #away(word, folder) {
    let { text } = word;
    const matches = word.known || matcher(text.replace(/^.*[\\/=,:]/s, ''));
    if (!word.known) {
      const tail = word.source.slice(Math.max(0, word.source.search(/[*?[]/)));
      if (word.open || !/^[*?[]/.test(text.slice(word.sure)) || !LAST_NAME.test(tail)) return false;
      text = text.slice(0, word.sure);
    }
    return [...new Set([text, ...PIECES.flatMap(pieces => text.split(pieces)), ...(/^-\w./.test(text) ? [text.slice(2), text.slice(text.search(/[A-Za-z]:[\\/]|[.~\\/]|$/))] : [])])].every(piece => {
      // Another user's home, or a network path, which can name this computer's own disk.
      if (/^(?:~[^\\/]|[\\/]{2})/.test(piece)) return false;
      const spelled = word.known ? piece : piece.replace(/[^\\/]*$/, '');
      const base = shellPath(folder, spelled);
      if (this.#leads(base) || this.#leads(this.#climbed(folder, spelled))) return false;
      if (word.known) return true;
      try { return fs.readdirSync(base, { withFileTypes: true }).every(entry => !entry.isSymbolicLink() || !matches(entry.name) || !this.#leads(path.join(base, entry.name))); } catch (error) { return error.code === 'ENOENT'; }
    });
  }

  // Whether a path is in Toolkit's folder, or holds it, by its real path.
  #leads(target) { const real = this.#realOf(target); return within(real, this.#home) || within(this.#home, real); }

  // Where a path leads when each `..` goes up from the real folder before it, as the system opens it.
  #climbed(folder, text) {
    return text.split(/(?:^|(?<=[\\/]))\.\.(?:[\\/]+|$)/).reduce((at, piece, index) => {
      const from = index ? path.dirname(this.#realOf(at)) : at;
      return piece ? shellPath(from, index ? `./${piece}` : piece) : from;
    }, folder);
  }

  // Whether a file word, read from `folder`, stays in the checkout and names no key, token or setting.
  #inside(word, folder) {
    const text = word.known ? word.text : word.source;
    if (secret(text) || /^~[^\\/]/.test(text)) return false;
    // Only leading `..` parts: a later one goes up from where a link leads, not from where it stands.
    if (CLIMBS.test(text.replace(/^(?:\.\.(?:[\\/]|$))+/, ''))) return false;
    // The real path is looked at too, for a link or a short name that leads to a secret.
    const inside = value => { const real = this.#realOf(shellPath(folder, value)); return within(real, this.#checkout) && !secret(path.relative(this.#checkout, real)); };
    if (word.known) return inside(text);
    const [, before, name] = WILDCARD.exec(text) ?? [];
    if (!name) return false;
    return inside(before || '.') && this.#listed(shellPath(folder, before || '.'), name);
  }

  // Whether every file a wildcard matches is one a listed reader may read: no link, key, token or setting.
  // Bash's wildcard leaves out a name that starts with a dot unless the word writes the dot.
  #listed(folder, name) {
    const matches = matcher(name);
    try { return fs.readdirSync(folder, { withFileTypes: true }).every(entry => !matches(entry.name) || (entry.name.startsWith('.') && !name.startsWith('.')) || !(entry.isSymbolicLink() || secretName(entry.name) || entry.name.startsWith('-'))); } catch { return false; }
  }
}

module.exports = Object.freeze({ PlainReads });
