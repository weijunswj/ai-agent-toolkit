'use strict';

// The programs that start another one (`sudo`, `env`, `setsid`): which of their options take a value, and the command that stands
// behind them. The shared reader (toolkit-shell-call.cjs) loads this and hands RUNNERS and valueFollows on. It only reads the words
// it is given, and never runs them.

const path = require('node:path');
const { Onward } = require('./toolkit-shell-layout.cjs');

function programName(word) {
  return (/[\\/:]/.test(word) ? path.win32.basename(path.posix.basename(word)) : word).replace(/\.exe$/i, '').toLowerCase();
}

// The programs unwrap() reads through, with the options of each whose value is the next word, as each program's own help gives
// them (GNU's, and macOS's and FreeBSD's where they have more). One with a ? takes its value glued on alone (`xargs -iR`, `--replace=R`), so the next word is the program or its option.
const WRAPPERS = { nohup: [], builtin: [], call: [], winpty: [], command: [], time: ['-f','-o','--format','--output'], sudo: ['-a','-u','-g','-h','-p','-C','-T','-D','-R','-U','-r','-t','-c','--user','--group','--host','--prompt','--close-from','--command-timeout','--chdir','--chroot','--other-user','--role','--type','--login-class','--auth-type'], doas: ['-u','-a'], nice: ['-n','--adjustment'], timeout: ['-k','-s','--kill-after','--signal'], env: ['-u','--unset','-C','--chdir','-a','--argv0','--env0-from','-P','-L','-U'], xargs: ['-I','-J','-R','-S','-L','-n','-P','-d','-E','-s','-a','-i?','-l?','-e?','--max-args','--max-procs','--delimiter','--process-slot-var','--max-chars','--arg-file'], exec: ['-a'], setsid: [], stdbuf: ['-i','-o','-e','--input','--output','--error'], ionice: ['-c','-n','--class','--classdata'], busybox: [], wsl: ['-d','-u','--distribution','--user','--cd','--shell-type'] }; const ENV_SPLITS = /^-(?:[iv0]*S|-s)/;
// Those that only a shell is looked for behind (`hides`): a guarded gh write behind one stays hidden, so it is refused and asked about nowhere, and
// one named by the words of any other program there (`setsid grep a gh issue close 1`) is refused as well.
const HIDES = /^(?:setsid|stdbuf|ionice|busybox|wsl)$/;
// One more, whose words are a script (watchedScript), so only a document's reading and the launch check read through it (toolkit-host-launch.cjs).
const RUNNERS = Object.freeze({ ...WRAPPERS, watch: ['-n', '-q', '-s', '--interval', '--equexit', '--shotsdir'] });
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
// Strip only the documented wrapper subset, keeping expansion flags aligned with words.
function unwrap(command, wrappers = WRAPPERS) {
  let at = 0; let tight = null; let movesTarget = false; let hidden = false; let hides = false; let script; let scriptExpanding = false;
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
      drop(1); if (HIDES.test(name)) hidden = hides = true;
      while ((command.words.length - at)) {
        if (/^[A-Za-z_]\w*=/.test(word(0))) { if (/^GH_REPO=/.test(word(0))) movesTarget = true; drop(1); continue; }
        if (word(0) === '--') { drop(1); break; }
        const split = name === 'env' && (/^-[iv0]*S=?(.*)$/s.exec(word(0)) || (shortens(word(0), '--split-string') && /^[^=]*=?(.*)$/s.exec(word(0))));
        if (split) { script = (split[1] || word(1))?.replace(/\\_/g, ' '); scriptExpanding = Boolean(command.expanding[at + (split[1] ? 0 : 1)]); drop(split[1] ? 1 : 2); break; }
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
  return { words: rest, expanding: command.expanding.slice(at), movesTarget, hidden, hides, script, scriptExpanding };
}

module.exports = Object.freeze({ ENV_SPLITS, RUNNERS, programName, shortens, unwrap, valueFollows });
