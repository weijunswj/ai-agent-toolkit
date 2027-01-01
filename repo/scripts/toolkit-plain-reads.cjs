'use strict';

// Which commands only read or only hold text, for the merge hold's hook-feed check (toolkit-merge-hold.cjs), and for
// the gate chat check, which took a push written in a sample file for a real one (runsNoText). The failure it
// prevents: the first refused ordinary searches (a `grep` for `require` in a hook script), so chats lost turns
// rewording commands that touch nothing.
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
// refuses one. It runs nothing and reads no file.
//
// Not let through, on purpose: a write to a file, a here-document, a word whose value is not certain, and
// any program not listed (node, find, xargs, rg, a shell). Not covered: a listed name that the user's own shell
// set-up turned into something else.

const { LONG_OPTIONS } = require('./toolkit-plain-git-read.cjs');
const { readCommands } = require('./toolkit-push-reader.cjs');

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

// Files that hold keys, tokens or settings, by the names this repository keeps out of Git, and Git's own folder.
const SECRET = /^\.env(?!\.example$)|\.env$|\.(?:pem|key|pfx|p12|ppk)$|credential[^\\/]*\.json$|^id_(?:rsa|dsa|ecdsa|ed25519)|^\.git$/i;
const secret = word => word.split(/[\\/=:]/).some(name => SECRET.test(name.replace(/[. ]+$/, '')));
// An unquoted wildcard in a file name: the folder before it is written out, and nothing else is worked out.
const WILDCARD = /^((?:[\w.@+-]+\/)*)([\w@+-][\w.@+*?-]*|[*?][\w.@+*?-]*)$/;
// A long option that filters file names, with a wildcard: only a plain ending (`*.cjs`), never a secret's.
const NAME_FILTER = /^--(?:include|exclude|exclude-dir|glob)=[\w.@+*?-]*\.\w+$/;

// The programs that only print, save or remove, so they run no file, whatever their words say.
const SAVERS = /^(?:cat|tee|echo|printf|mkdir|rm|pwd|true|cd)$/;
const POWERSHELL_SAVERS = /^(?:set-content|add-content|out-file|write-output|write-host|set-location|cd)$/i;
// The options of git's own steps that name no program to run (`git push --receive-pack` is not here).
const GIT_STEPS = new Map([
  ['add', /^(?:-[Auf]|--all|--update|--force)$/],
  ['commit', /^(?:-[aqsmF]|-[aq]+m|--all|--quiet|--amend|--no-edit|--allow-empty|--signoff|--(?:message|file)(?:=.*)?)$/s],
  ['push', /^(?:-[uqn]|--set-upstream|--quiet|--dry-run|--porcelain)$/],
]);
// The places git runs or reads settings from: a hooks folder, Git's own folder, a settings file. Asked of the
// line without its quote marks and backslashes, so a name in pieces is still seen.
const GIT_RUNS_FROM = /hook|husky|\.git(?!hub|ignore|keep)|git\/?config/i;
const GIT_RUNS_IN = /^(?:\.git|\.?(?:git)?hooks|\.husky)$/i;
// A saved file that nothing runs or takes settings from by its name: one with a document's ending. A hook, an
// editor, a pager or any other program git starts has no ending or a program's, and a settings
// file a dot in front or an ending of its own (`package.json`). cmake runs commands from its own text file.
const NOTE = /^(?!cmakelists\.txt$)[^.].*\.(?:md|txt|log|csv|tsv|diff|patch)$/i;
const OWN_OUTPUT = /^\/dev\/(?:null|stdout|stderr|tty)$/;
// PowerShell's savers: an option that names the file, one whose value is no place, and one that takes no value. A `-v` is Value to
// the two that have one, and Verbose to Out-File.
const POWERSHELL_FILES = /^(?:set-content|add-content|out-file)$/i;
const NAMES_FILE = /^-(?:pat|ps|l|fil(?!t))/i;
const TAKES_VALUE = /^-(?:v(?!e)|enc|wid|inp|filt|inc|exc|cred|del)/i;
const TAKES_NONE = /^-(?:fo|no|ap|pass|asb|conf|wha|ve|deb)/i;
const takesNone = (saver, option) => TAKES_NONE.test(option) || (/^out-file$/i.test(saver) && /^-v/i.test(option));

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

class PlainReads {
  // Whether each command of the line is a listed reader, whatever it reads, or a move or a value.
  // A wildcard needs a folder in front of it, since `*` can match a file named like an option. No git: the
  // settings of the repository it runs in can name a program to run.
  static only(text, cwd, shell) {
    const commands = shell === 'posix' ? readCommands(text, { folder: cwd, shell })?.[0] : null;
    return Boolean(commands?.length) && commands.every(command => {
      const words = wordsOf(command);
      if (command.mayFail || command.documents) return false;
      if (!words.length) return [...command.names].every(name => VALUE_NAME.test(name));
      if (!command.settings && words[0].text === 'cd') return words.length === 2 && command.to !== null;
      const files = words[0].text === 'git' ? null : filesRead(command);
      return files !== null && files.every(word => word.known || word.source.includes('/'));
    });
  }

  // Whether nothing in the line can run text that the line prints or saves, so a push spelled out in it is
  // only text (the gate chat check, toolkit-gate-route.cjs). A file that a later line runs is not covered.
  static runsNoText(text, cwd, shell) {
    const readings = readCommands(text, { folder: cwd, shell });
    if (!readings) return false;
    const places = readings.flat().flatMap(placesOf);
    if (!places.every(({ known, files, folders }) => known && [...files, ...folders].every(named) && files.every(isNote))) return false;
    // A place spelled in pieces (`.g$'i't/config`) shows its name only once it is read.
    const gitRuns = [text, ...places.flatMap(({ files, folders }) => [...files, ...folders])].some(one => GIT_RUNS_FROM.test(one.replace(/["'\\`]/g, ''))) || String(cwd).split(/[\\/]/).some(part => GIT_RUNS_IN.test(part));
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
}

module.exports = Object.freeze({ PlainReads });
