'use strict';

// The programs that start another one (`sudo`, `env`, `setsid`): which of their options take a value, and the command that stands
// behind them; and the commands that keep a move for later. The shared reader (toolkit-shell-call.cjs) loads this and hands RUNNERS,
// keepsMove and valueFollows on. It only reads the words it is given, and never runs them.

const path = require('node:path');
const { Onward } = require('./toolkit-shell-layout.cjs');

function programName(word) {
  return (/[\\/:]/.test(word) ? path.win32.basename(path.posix.basename(word)) : word).replace(/\.exe$/i, '').toLowerCase();
}

// The programs unwrap() reads through, with the options of each whose value is the next word, as each program's own help gives
// them (GNU's, and macOS's and FreeBSD's where they have more). One with a ? takes its value glued on alone (`xargs -iR`, `--replace=R`), so the next word is the program or its option.
const WRAPPERS = { nohup: [], builtin: [], call: [], winpty: [], command: [], time: ['-f','-o','--format','--output'], sudo: ['-a','-u','-g','-h','-p','-C','-T','-D','-R','-U','-r','-t','-c','--user','--group','--host','--prompt','--close-from','--command-timeout','--chdir','--chroot','--other-user','--role','--type','--login-class','--auth-type'], doas: ['-u','-a'], nice: ['-n','--adjustment'], timeout: ['-k','-s','--kill-after','--signal'], env: ['-u','--unset','-C','--chdir','-a','--argv0','--env0-from','-P','-L','-U'], xargs: ['-I','-J','-R','-S','-L','-n','-P','-d','-E','-s','-a','-i?','-l?','-e?','--max-args','--max-procs','--delimiter','--process-slot-var','--max-chars','--arg-file'], exec: ['-a'] }; const ENV_SPLITS = /^-(?:[iv0]*S|-s)/;
// More of them, which a text is read both past and not past (`past`): a guarded gh write anywhere in the words of one is refused, whatever it starts.
const MORE_WRAPPERS = Object.freeze({ ...WRAPPERS, setsid: [], stdbuf: ['-i', '-o', '-e', '--input', '--output', '--error'], ionice: ['-c', '-n', '--class', '--classdata'], busybox: [] });
// And those whose words are a script (handedScript), so only a document's reading and the launch check read through them (toolkit-host-launch.cjs).
const RUNNERS = Object.freeze({ ...MORE_WRAPPERS, wsl: ['-d', '-u', '--distribution', '--user', '--cd', '--shell-type'], watch: ['-n', '-q', '-s', '--interval', '--equexit', '--shotsdir'] });
// Whether `word` is `long`, written out or shortened as GNU programs take it (`--sig` is --signal), its value glued on or not.
const shortens = (word, long) => { const name = word.split('=', 1)[0]; return name.length > 2 && long.startsWith(name); };
// Whether a wrapper's option takes the next word as its value: one of `options`, a long one shortened, or a group of short ones
// that ends in one (`-vs KILL`). A value glued on (`-sKILL`, `--signal=KILL`) leaves the next word alone, and so does sudo's
// --login, however short, which takes none although --login-class does.
function valueFollows(options, word) {
  if (word.startsWith('--')) return !shortens(word, '--login') && !word.includes('=') && options.some(option => shortens(word, option));
  const at = valueAt(options, word);
  return at === word.length - 1 && options.includes(`-${word[at]}`);
}
// Where the first letter that takes a value stands in a group of short options, or -1: what follows it is that value.
function valueAt(options, word) { return [...word].findIndex((letter, index) => index > 0 && (options.includes(`-${letter}`) || options.includes(`-${letter}?`))); }
// Whether a sudo option starts a login shell, which starts in that user's home folder: -i, in a group too, or --login.
function startsLogin(word) {
  if (word.startsWith('--')) return shortens(word, '--login');
  const at = valueAt(WRAPPERS.sudo, word);
  return /^-./.test(word) && word.slice(1, at < 0 ? undefined : at).includes('i');
}
// The text env splits, as it splits it: `\_` is a space, and a # that starts a word ends it, whatever stands behind (`env -S "sh # it's" -c '...'`).
function splitText(written) {
  const text = written?.replace(/\\_/g, ' '); let quote = '';
  for (let at = 0; at < text?.length; at += 1) {
    if (text[at] === '\\') at += 1;
    else if (quote) quote = text[at] === quote ? '' : quote;
    else if (/['"]/.test(text[at])) quote = text[at];
    else if (text[at] === '#' && (!at || /\s/.test(text[at - 1]))) return text.slice(0, at);
  }
  return text;
}
// Strip only the documented wrapper subset, keeping expansion flags aligned with words. wsl alone starts a shell, so it leaves one.
function unwrap(command, wrappers = WRAPPERS) {
  let at = 0; let tight = null; let movesTarget = false; let hidden = false; let past = false; let linux = false; let script; let scriptExpanding = false;
  const word = i => tight !== null && i === 0 ? tight : command.words[at + i];
  const drop = n => { at = Math.min(command.words.length, at + n); tight = null; };
  let tightReads = 0; const onward = new Onward(-1);
  for (;;) {
    // Each turn drops a word, or is one of the eight that read a word's glued value.
    onward.to(at * 16 + tightReads);
    const before = (command.words.length - at);
    while (/^(?:do|then|else|elif|if|while|until|!)$/i.test(word(0) || '')) drop(1);
    const assignment = /^(?:\[[^\]]+\])*\$[\w:]+$/;
    if (assignment.test(word(0) || '') && /^(?:=|\+=|-=|\*=|\/=|%=|\?\?=)$/.test(word(1) || '')) {
      movesTarget ||= /GH_REPO$/i.test(word(0)); hidden = true; drop(2); continue;
    }
    const attachedValue = /^(?:=|\+=|-=|\*=|\/=|%=|\?\?=)(.+)$/s.exec(word(1) || '');
    if (assignment.test(word(0) || '') && attachedValue) { movesTarget ||= /GH_REPO$/i.test(word(0)); hidden = true; drop(1); tight = attachedValue[1]; continue; }
    const joined = /^(?:\[[^\]]+\])*\$([\w:]+)(?:\?\?=|[+*/%=-]?=)(.*)$/.exec(word(0) || '');
    if (joined && tightReads++ < 8) { movesTarget ||= /GH_REPO$/i.test(joined[1]); hidden = true; if (joined[2]) tight = joined[2]; else drop(1); continue; }
    while (/^(?:[A-Za-z_]\w*=|\$env:GH_REPO\s*=)/i.test(word(0) || '')) { if (/^(?:GH_REPO=|\$env:GH_REPO)/i.test(word(0))) movesTarget = true; drop(1); }
    const name = programName(word(0) || '');
    if (name === 'command') { let i = 1; while (word(i)?.startsWith('-')) { if (word(i) === '-v' || word(i) === '-V') break; i++; } if (word(i) === '-v' || word(i) === '-V') break; }
    if (Object.hasOwn(wrappers, name)) {
      drop(1); past ||= !Object.hasOwn(WRAPPERS, name); linux = name === 'wsl';
      while ((command.words.length - at)) {
        if (/^[A-Za-z_]\w*=/.test(word(0))) { if (/^GH_REPO=/.test(word(0))) movesTarget = true; drop(1); continue; }
        if (word(0) === '--') { drop(1); break; }
        const split = name === 'env' && (/^-[iv0]*S=?(.*)$/s.exec(word(0)) || (shortens(word(0), '--split-string') && /^[^=]*=?(.*)$/s.exec(word(0))));
        if (split) { const written = split[1] || word(1); script = wrappers === WRAPPERS ? written : splitText(written); past ||= script !== written; scriptExpanding = Boolean(command.expanding[at + (split[1] ? 0 : 1)]); drop(split[1] ? 1 : 2); break; }
        // The options that move the folder the program runs in, alone, glued or clustered (`env -iC x`, `sudo -uD x`).
        if (name === 'env' && (/^-[A-Za-z]*C/.test(word(0)) || shortens(word(0), '--chdir'))) movesTarget = true;
        if (name === 'sudo' && (/^-[A-Za-z]*[DR]/.test(word(0)) || shortens(word(0), '--chdir') || shortens(word(0), '--chroot') || startsLogin(word(0)))) movesTarget = true;
        if (!word(0).startsWith('-')) break;
        const flag = word(0); drop(1);
        if (valueFollows(wrappers[name], flag)) drop(1);
      }
      if (name === 'timeout' && (command.words.length - at)) drop(1);
    }
    if (before === (command.words.length - at)) break;
  }
  const rest = command.words.slice(at); if (tight !== null) rest[0] = tight;
  const bare = !rest.length; if (bare && linux) rest.push('sh');
  return { words: rest, bare, expanding: command.expanding.slice(at), movesTarget, hidden, past, script, scriptExpanding };
}
// What a shell may remove from inside a word: ASCII quotes, PowerShell's other quote marks, the
// backslash and backtick escapes, and the $ of bash's $'...' quoting. `g"it"`, `gi\t` and `$'git'` run
// git, so a raw-text screen for a word also reads the text without these (mentions) and the git
// command reader matches a program word without them.
const SPELLING_MARKS = /["'`\\$\u2018-\u201e]/g;
const withoutSpellingMarks = (text) => String(text).replace(SPELLING_MARKS, '');
// Whether a plain word behind this bash command may move the shell: an alias gives a name a new meaning, and a trap runs its text between the
// commands. What they keep is never read, as it can always be written in one more way. Only a trap whose words name nothing but the shell's own
// end runs after the last command. The one owner of that question, for merges, closings and pushes.
function keepsMove([program = '', ...given]) {
  const name = withoutSpellingMarks(program);
  if (name !== 'trap') return name === 'alias' && given.length > 0;
  const [, ...signals] = given[0] === '--' ? given.slice(1) : given;
  return signals.some(signal => !/^(?:EXIT|0)$/.test(signal));
}
// A trap in a text that no reader shows as a command (`eval "$(echo trap f DEBUG)"`), all but one written out for the shell's end.
const KEEPS_MOVE = /(?<![\w-])trap[ \t](?![ \t]*(?:--[ \t]+)?(?:'[^']*'|"[^"]*"|[\w-]+)[ \t]+(?:EXIT|0)[ \t]*(?:[\n;&|)]|$))/;

// The options of the gh commands that the checks judge, each with its short name, and the one reader of them. Of an option that `pr merge` is given
// twice gh takes the last, and so does this reader; the other commands are refused there. `target` reads a new pull request just as gh does (`asGiven`): any
// word is a value, the last one counts, and an option gh has not is passed over, since gh then sends nothing.
const TABLES = {
  merge: { last: true, values: ['repo:R','author-email:A','body:b','body-file:F','match-head-commit','subject:t'], booleans: ['admin','auto','delete-branch:d','disable-auto','merge:m','rebase:r','squash:s'] },
  create: { values: ['repo:R','assignee:a','base:B','body:b','body-file:F','head:H','label:l','milestone:m','project:p','recover','reviewer:r','template:T','title:t'], booleans: ['draft:d','dry-run','editor:e','fill:f','fill-first','fill-verbose','no-maintainer-edit','web:w'] },
  edit: { values: ['repo:R','add-assignee','add-label','add-project','add-reviewer','base:B','body:b','body-file:F','milestone:m','remove-assignee','remove-label','remove-project','remove-reviewer','title:t'], booleans: ['remove-milestone'] },
  close: { values: ['repo:R','comment:c','reason:r','duplicate-of'], booleans: [] },
  get target() { return { ...TABLES.create, last: true, asGiven: true }; },
  api: { values: ['cache','field:F','header:H','hostname','input','jq:q','method:X','preview:p','raw-field:f','template:t'], booleans: ['include:i','paginate','silent','slurp','verbose'] },
};
const REPEAT = new Set(['assignee','label','project','reviewer','add-assignee','add-label','add-project','add-reviewer','remove-assignee','remove-label','remove-project','remove-reviewer','header','field','raw-field','preview']);
function flagValues(words, kind, expanding = []) {
  const table = TABLES[kind]; const aliases = new Map();
  for (const [entries, takesValue] of [[table.values, true], [[...table.booleans, 'help:h'], false]]) for (const entry of entries) {
    const [long, short] = entry.split(':'); aliases.set(`--${long}`, { key: long, takesValue });
    if (short) aliases.set(`-${short}`, { key: long, takesValue });
  }
  const flags = new Map(); const positional = []; const expansions = new Map(); const given = [];
  // Short options that take no value may share a word with the one behind them: `at` is the letter that is read, and `next` the one after it.
  for (let i = 0, at = 1, next = 1; i < words.length; i += next > 1 ? 0 : 1, at = next, next = 1) {
    const word = words[i]; const long = word.startsWith('--');
    if (word === '--') { positional.push(...words.slice(i + 1)); break; }
    if (!word.startsWith('-')) { positional.push(word); continue; }
    const equal = long || (at === 1 && !table.asGiven) ? word.indexOf('=') : -1; // looked for once a word: behind its first letter a word has none
    const key = long ? equal > 0 ? word.slice(0, equal) : word : `-${word.charAt(at)}`;
    const spec = aliases.get(key);
    if (!spec && table.asGiven) continue;
    if (!spec) throw new Error(`Unknown flag ${/^--?[a-zA-Z][a-zA-Z-]*$/.test(key) ? key : '(unreadable name)'} on a guarded GitHub write. Use the documented subcommand flags.`);
    let value = true;
    let expands = expanding[i] || false;
    if (spec.takesValue) {
      value = long ? equal > 0 ? word.slice(equal + 1) : words[++i] : word.length > at + 1 ? word.slice(word[at + 1] === '=' ? at + 2 : at + 1) : words[++i];
      expands ||= expanding[i] || false;
      if (!table.asGiven && (value === undefined || /^--?[a-zA-Z][\w-]*$/.test(value))) throw new Error(`Missing value for ${spec.key}.`);
    } else if (equal > 0 && !table.asGiven) throw new Error('Boolean flags cannot carry values.');
    else if (equal > 0) value = word.slice(equal + 1);
    else if (!long && word.length > at + 1) next = at + 1;
    given.push({ key: spec.key, value, expands });
    if (flags.has(spec.key) && !REPEAT.has(spec.key) && !table.last) throw new Error(`Repeated ${spec.key} option is ambiguous.`);
    // Repeated options add to one list in place: copying it for each one made a long run of them slow to read.
    if (!REPEAT.has(spec.key)) { flags.set(spec.key, value); expansions.set(spec.key, expands); continue; }
    if (!flags.has(spec.key)) { flags.set(spec.key, []); expansions.set(spec.key, []); }
    flags.get(spec.key).push(value); expansions.get(spec.key).push(expands);
  }
  if (flags.has('body') && flags.has('body-file') && !table.asGiven) throw new Error('Conflicting body sources.');
  return { flags, positional, expansions, given };
}
module.exports = Object.freeze({ flagValues, ENV_SPLITS, MORE_WRAPPERS, RUNNERS, SPELLING_MARKS, KEEPS_MOVE, keepsMove, programName, shortens, unwrap, valueFollows, withoutSpellingMarks });
