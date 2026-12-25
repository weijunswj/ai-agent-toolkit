'use strict';

// Which commands only read or only hold text, for the merge hold's folder guard and its hook-feed check
// (toolkit-merge-hold.cjs), and for the gate chat check, which took a push written in a sample file for a real
// one (runsNoText). The failure it prevents: the first two refused ordinary searches (a wildcard in Toolkit's
// managed checkout, a `grep` for `require` in a hook script) and a move to a folder the same line spells
// out (`S=/work; cd "$S/sub"`), so chats lost turns rewording commands that touch nothing.
//
// It has no shell reader of its own. The closed push reader reads the line (readCommands in
// toolkit-push-reader.cjs); a line that reader does not read whole, in every shell that may run it, is not
// let through here. Then default-deny: each program and option has to be in the lists below, which hold
// only programs that print or search (or, for the gate chat check, save) and never run what their words say.
// It is asked only about a command already refused or a push already found, so it can let one go and never
// refuses one. It runs nothing and reads
// only folder listings and real paths.
//
// Not let through, on purpose: a write to a file, a here-document, a word whose value is not certain, and
// any program not listed (node, find, xargs, a shell). Not covered: a listed name that the user's own shell
// set-up turned into something else.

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
// `grep -R` and `-f`, `rg --pre`, `-L` and `-z`, `uniq`'s second operand (its output file).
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
  rg: program({ flags: 'cFHilnNosSUvwx', values: 'eABCgmtT', text: 1, long: SEARCH_LONG }),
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
// PowerShell's own readers, by every name they have there: the options that stand alone, those whose next
// word is text or a number, and how many leading operands are text. `-Path` and `-LiteralPath` name a file.
// `-Recurse` is not here, since Windows PowerShell follows links with it. A name not here is read as the
// program of that name (grep, sed, head, git).
const cmdlet = (names, alone, valued, text = 0) => names.map(name => [name, { alone: new RegExp(`^-(?:${alone})$`, 'i'), valued: new RegExp(`^-(?:${valued})$`, 'i'), text }]);
const CMDLETS = new Map([
  ...cmdlet(['get-content', 'gc', 'cat', 'type'], 'raw', 'totalcount|tail|first|encoding'),
  ...cmdlet(['get-childitem', 'gci', 'ls', 'dir'], 'name|file|directory|force', ''),
  ...cmdlet(['select-string', 'sls'], 'simplematch|casesensitive|list|quiet|allmatches|notmatch', 'pattern|context', 1),
  ...cmdlet(['select-object', 'select', 'measure-object', 'measure', 'sort-object', 'sort', 'write-output', 'write-host', 'echo', 'write'], '', '', Infinity),
  ...cmdlet(['get-location', 'pwd', 'gl'], '', ''),
]);

// The programs that move the line to another folder, as the closed reader takes them.
const MOVES = /^(?:cd|chdir|sl|set-location|push-location|pushd)$/i;
// Every other word that may move PowerShell: a drive, `cd..`, or a step back.
const OTHER_MOVES = /^(?:pop-location|popd|[a-z]:|cd(?:\.\.|\\|~))$/i;
// Files that hold keys, tokens or settings, by the names this repository keeps out of Git, and Git's own folder.
const SECRET = /^\.env(?!\.example$)|\.env$|\.(?:pem|key|pfx|p12|ppk)$|credential[^\\/]*\.json$|^id_(?:rsa|dsa|ecdsa|ed25519)|^\.git$/i;
const secretName = name => SECRET.test(name.replace(/[. ]+$/, ''));
const secret = word => word.split(/[\\/=:]/).some(secretName);
// An unquoted wildcard in a file name: the folder before it is written out, and nothing else is worked out.
const WILDCARD = /^((?:[\w.@+-]+\/)*)([\w@+-][\w.@+*?-]*|[*?][\w.@+*?-]*)$/;
const MOST_FILES = 200;
const MOST_STARS = 3;
const MOST_MOVES = 32;
// A folder a move spells out in full: no `~name`, and no `:` but a disk's own (`X:` alone, a PowerShell
// drive and a provider's path lead somewhere the words do not say).
const speltFolder = to => Boolean(to) && !/^(?:[-+]|~[^\\/])/.test(to) && !to.replace(/^[A-Za-z]:(?=[\\/])/, '').includes(':');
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
function filesRead(command, powershell) {
  const [head, ...rest] = wordsOf(command);
  // A setting in front of a command is that command's own, and can change what it runs.
  if (command.settings || command.mayFail || command.documents || command.assigns || !head?.known) return null;
  const own = powershell ? CMDLETS.get(head.text.toLowerCase()) : null;
  if (own) return cmdletFiles(rest, own);
  if (head.text === 'git') {
    const sub = rest[0]?.known && rest[0].text === '--no-pager' ? 1 : 0;
    if (!rest[sub]?.known || !GIT_READS.has(rest[sub].text)) return null;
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

function cmdletFiles(words, { alone, valued, text }) {
  if (text === Infinity) return words.every(word => word.known) ? [] : null;
  const files = [];
  let left = words.some(word => /^-pattern$/i.test(word.text)) ? 0 : text;
  for (let at = 0; at < words.length; at += 1) {
    let word = words[at];
    const option = /^-/.test(word.text);
    if (option && !word.known) return null;
    if (option && alone.test(word.text)) continue;
    if (option && valued.test(word.text)) { at += 1; if (!words[at]?.known) return null; continue; }
    if (option) { if (!/^-(?:literal)?path$/i.test(word.text) || !words[at + 1]) return null; at += 1; word = words[at]; } else if (left > 0) { if (!word.known) return null; left -= 1; continue; }
    if (!(word.known || WILDCARD.test(word.source))) return null;
    files.push(word);
  }
  return files;
}

// Whether a git or gh command is a listed step (add, commit, push, a new pull request) with listed options.
function gitStep(name, words) {
  if (name === 'gh') return words[0]?.text === 'pr' && words[1]?.text === 'create';
  const at = words[0]?.text === '-C' ? 2 : 0;
  const options = words[at]?.known && GIT_STEPS.get(words[at].text);
  return Boolean(options) && words.slice(at + 1).every(word => !word.text.startsWith('-') || word.text === '-' || word.text === '--' || options.test(word.text));
}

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
    const readings = readCommands(text, { folder: cwd, shell });
    if (!readings) return null;
    const targets = [];
    for (const [index, commands] of readings.entries()) {
      const powershell = shell === 'powershell' || (shell !== 'posix' && index === 1);
      for (const command of commands) {
        const [head, to, more] = wordsOf(command);
        // A here-document may be a script that a later command runs.
        if (command.documents) return null;
        if (!head) continue;
        if (!(powershell ? MOVES.test(head.text) : head.text === 'cd')) {
          // A step back, or a move by its module's name (`Microsoft.PowerShell.Management\Set-Location`).
          const name = head.text.replace(/^.*[\\/](?=.)/s, '');
          if (MOVES.test(name) || OTHER_MOVES.test(name) || OTHER_MOVES.test(head.text)) return null;
          continue;
        }
        if (command.settings || !to || more || !speltFolder(command.to) || (powershell && /[*?[\]]/.test(command.to)) || targets.length >= MOST_MOVES) return null;
        targets.push(command.to);
      }
    }
    return targets;
  }

  // Whether each command of the line is a listed reader, whatever it reads, or a move or a value.
  // A wildcard needs a folder in front of it, since `*` can match a file named like an option.
  static only(text, cwd, shell) { return PlainReads.#every(text, cwd, shell, word => word.known || word.source.includes('/')); }

  // Whether nothing in the line can run text that the line prints or saves, so a push spelled out in it is
  // only text (the gate chat check, toolkit-gate-route.cjs). A file that a later line runs is not covered.
  static runsNoText(text, cwd, shell) {
    const readings = readCommands(text, { folder: cwd, shell });
    if (!readings) return false;
    const gitRuns = GIT_RUNS_FROM.test(text.replace(/["'\\`]/g, '')) || String(cwd).split(/[\\/]/).some(part => GIT_RUNS_IN.test(part));
    return readings.every((commands, index) => {
      const powershell = shell === 'powershell' || (shell !== 'posix' && index === 1);
      return commands.every(command => {
        const [head, ...rest] = wordsOf(command);
        if (command.settings || command.assigns || !head?.known) return false;
        if (/^(?:git|gh)$/.test(head.text)) return !gitRuns && (gitStep(head.text, rest) || filesRead(command, powershell) !== null);
        return (powershell ? POWERSHELL_SAVERS : SAVERS).test(head.text) || filesRead({ ...command, mayFail: false }, powershell) !== null;
      });
    });
  }

  // Whether the line only reads Toolkit's managed checkout: every command is a listed reader, and in every
  // folder the line may be in (`folders(targets)`, the caller's, from the moves the line spells out) every
  // file it names is inside the checkout by its real path. Such a folder is in the checkout too, or outside
  // Toolkit's folder and not holding it; read from there, a file only has to stay away from Toolkit's folder.
  onlyCheckout(text, cwd, shell, folders) {
    if (/user-state/i.test(text)) return false;
    const targets = PlainReads.moves(text, cwd, shell);
    const all = targets ? folders(targets) : [];
    const near = all.filter(folder => within(folder, this.#home));
    // The first is where the line starts: from the checkout itself, a move out is no read of it.
    if (!near.length || (near[0] === all[0] && near.length < all.length) || !near.every(folder => within(folder, this.#checkout)) || all.some(folder => within(this.#home, folder))) return false;
    let budget = MOST_FILES;
    return PlainReads.#every(text, cwd, shell, (word, git, powershell) => all.every(folder => { budget -= 1; return budget >= 0 && (this.#inside(word, folder, git, powershell) || (!near.includes(folder) && this.#away(word, folder))); }));
  }

  // Whether each command of the line is a move, a value or a listed reader whose files all pass `allowed`.
  static #every(text, cwd, shell, allowed) {
    const readings = readCommands(text, { folder: cwd, shell });
    if (!readings) return false;
    const passes = (command, powershell) => {
      const words = wordsOf(command);
      if (command.mayFail || command.documents) return false;
      if (!words.length) return true;
      if (command.assigns) return words.length === 1 && words[0].known && words[0].string;
      if (!command.settings && (powershell ? MOVES.test(words[0].text) : words[0].text === 'cd')) return words.length === 2 && command.to !== null;
      const files = filesRead(command, powershell);
      return files !== null && files.every(word => allowed(word, words[0].text === 'git', powershell));
    };
    return readings.every((commands, index) => commands.length > 0 && commands.every(command => passes(command, shell === 'powershell' || (shell !== 'posix' && index === 1))));
  }

  // Whether a file word, read from a folder outside Toolkit's, neither leads into Toolkit's folder nor to one that holds it.
  #away(word, folder) {
    const text = word.known ? word.text : WILDCARD.exec(word.source)[1] || '.';
    if (CLIMBS.test(text) || /^~[^\\/]/.test(text)) return false;
    const real = this.#realOf(shellPath(folder, text));
    return !within(real, this.#home) && !within(this.#home, real);
  }

  // Whether a file word, read from `folder`, stays in the checkout and names no key, token or setting.
  #inside(word, folder, git, powershell) {
    const text = word.known ? word.text : word.source;
    if (secret(text) || /^~[^\\/]/.test(text)) return false;
    // PowerShell reads `X:` as a drive of its own and `A::B` as a provider's path; only a disk's folder is read here.
    if (powershell && !git && text.replace(/^[A-Za-z]:(?=[\\/])/, '').includes(':')) return false;
    // Only leading `..` parts: a later one goes up from where a link leads, not from where it stands.
    if (CLIMBS.test(text.replace(/^(?:\.\.(?:[\\/]|$))+/, ''))) return false;
    // The real path is looked at too, for a link or a short name that leads to a secret.
    const inside = value => { const real = this.#realOf(shellPath(folder, value)); return within(real, this.#checkout) && !secret(path.relative(this.#checkout, real)); };
    // PowerShell's own commands take a wildcard inside quotes too.
    if (word.known && !(powershell && !git && /[*?[\]]/.test(text))) return inside(text);
    const [, before, name] = WILDCARD.exec(text) ?? [];
    if (!name) return false;
    return inside(before || '.') && this.#listed(shellPath(folder, before || '.'), name, powershell);
  }

  // Whether every file a wildcard matches is one a listed reader may read: no link, key, token or setting.
  // Bash's wildcard leaves out a name that starts with a dot unless the word writes the dot; PowerShell's does not.
  #listed(folder, name, powershell) {
    // More stars than this can take long to match against a long name.
    if (name.split('*').length > MOST_STARS + 1) return false;
    const pattern = new RegExp(`^${name.replace(/[^\w*?]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
    try { return fs.readdirSync(folder, { withFileTypes: true }).every(entry => !pattern.test(entry.name) || (!powershell && entry.name.startsWith('.') && !name.startsWith('.')) || !(entry.isSymbolicLink() || secretName(entry.name) || entry.name.startsWith('-'))); } catch { return false; }
  }
}

module.exports = Object.freeze({ PlainReads });
