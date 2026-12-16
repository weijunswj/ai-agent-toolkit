'use strict';

// Whether a shell command may hold a landing the merge hold did not read (toolkit-merge-hold.cjs).
//
// The hold reads landings as plain text: `gh pr merge`, and a pull request's merge path beside
// `gh api`. This reader asks the other question: with those taken out, can anything left in the
// command still be a landing? One rule, whatever runs the words: a place where the shell may put gh,
// a subcommand and a landing word is one the hold must have read, or the command is refused. So it
// looks at every place in the text, not at a list of wrappers (find -exec, watch, a git alias, a
// script fed to a shell, a tool it has never heard of).
//
// How a place is read:
//   - the text is read as each shell may spell it (quotes, escapes, carets, braces and line
//     continuations undone: toolkit-shell-call.cjs spellingReadings);
//   - what the shell fills in later is a HOLE: a variable, `$(...)`, a backtick span, a PowerShell
//     `& (...)`, an xargs or find `{}`. What stands inside one is read as a command of its own. A hole may
//     be any word or several, so `$G pr merge`, `gh pr $V` and `gh $N merge` are refused as they stand;
//   - where more is hidden (`gh $A`, `$G $P $V`, `$G pr $V`), a hole counts as a landing word only when
//     the text holds that word somewhere no plainly written gh command accounts for (`A="pr merge 7"`),
//     so `gh "$@"` or `$CMD $file` beside an unrelated word passes.
// Landings: gh pr merge; gh repo sync; a gh alias for either, or one loaded from a file; gh api to a
// merge path, to a path or GraphQL merge the hold always refuses, or a write to a path not written out.
// gh's subcommands are read in their own lower case, so prose such as "the PR merge card" is no landing.
//
// The cost is linear in the command's length. The text is only ever read, never run. Text that merely
// quotes a landing (a commit message with `$G pr merge` in it) is refused like the plain form is:
// nothing in the text shows which of the two it is.
// Not covered: a name built by a program (python's "g" + "h"), a file's contents, and a command whose
// every word is hidden with no landing word in the text.

const { spellingReadings } = require('./toolkit-shell-call.cjs');

const HOLE = '\u0001';
// Stands where a landing the hold judges was: it ends a command, and is no word.
const READ = '\u0002';
const VARIABLE = /\$(?:\{[^}\n]{0,200}\}|(?:(?:env|script|global|local|private|using|variable):)?[A-Za-z_]\w*|[@*#?0-9])(?:\[[^\]\s]{0,64}\]|\.[A-Za-z]\w{0,64}(?:\(\))?)*/y;
const CMD_VARIABLE = /%[A-Za-z_]\w{0,64}%/g;
const SEPARATOR = /[;|&\r\n()\u0002]/;
// The options gh takes before a subcommand: with the next word as the value, or with it attached.
const VALUE_OPTION = /^(?:-R|--repo|--hostname)$/;
const JOINED_OPTION = /^(?:-R.|--repo=|--hostname=)/;
// A redirection, with the next word as its file, or with it attached. A here-string (<<<) is input
// for the program, so its words are read.
const REDIRECT = /^\d*(?:>{1,2}|<{1,2})$/;
const JOINED_REDIRECT = /^\d*(?:>{1,2}|<{1,2})[^<>]|^<<<$/;
const FEEDS_WORDS = /\b(?:xargs|parallel)\b/;
// A gh command whose subcommand words are both written out: its words are accounted for.
const PLAIN_GH = /(^|[^\w-])gh(?:\.exe)?(?:[ \t]+-\S+)*[ \t]+(?:api|[a-z][a-z-]*[ \t]+[a-z][a-z-]*)(?![\w=-])/g;
const WORD_BREAK = /[\s=,;|&(){}[\]<>:\u0001\u0002]+/;
// Programs whose words are only printed, and a command that only prints: nothing it prints goes on to
// a file or a program, and nothing in it is filled in.
const PRINTS = /^(?:echo|printf|write-output|write-host)$/i;
const ONLY_PRINTS = /^\s*(?:echo|printf|write-output|write-host)\s[^|<>&;`$()\r\n]*$/i;
const PULL_MERGE = /\bpulls\/[^\s/]{1,200}\/merge(?![\w-])|\u0001\/merges?(?![\w-])/;
const HIDDEN_MUTATION = /\bmutation[^{]{0,300}\{\s{0,20}[^\s({]{0,80}\u0001/;
const HIDDEN_HEAD = /\bgit\/refs\/heads\/[^\s\u0001]{0,200}\u0001/;

// The text with every hole in place of what the shell fills in, and what stood inside each one as a
// command of its own after it. `spans` reads a backtick pair as bash's substitution; without it a
// backtick is PowerShell's escape and stays for the spelling readings to drop.
function withHoles(text, spans) {
  const inner = [];
  const open = [];
  let out = [];
  const enter = kind => { open.push({ kind, out }); out = []; };
  const leave = () => { const last = open.pop(); inner.push(out.join('')); out = last.out; out.push(HOLE); };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '$' && text[index + 1] === '(') { enter('('); index += 1; continue; }
    if (char === '$') {
      VARIABLE.lastIndex = index;
      const name = VARIABLE.exec(text);
      if (name) {
        // A default or a pattern in the braces (${V:-merge}) is text of its own.
        if (name[0][1] === '{') inner.push(name[0].slice(2, -1));
        out.push(HOLE);
        index += name[0].length - 1;
        continue;
      }
    } else if (char === '`' && spans && text[index - 1] !== '\\') {
      if (open.length && open[open.length - 1].kind === '`') leave(); else enter('`');
      continue;
    } else if (char === '(') {
      let before = out.length - 1;
      while (before >= 0 && (out[before] === ' ' || out[before] === '\t')) before -= 1;
      // PowerShell runs what `& (...)` or `. (...)` gives; any other parenthesis groups commands.
      if (before >= 0 && (out[before] === '&' || out[before] === '.')) { out.push(' '); enter('('); continue; }
      open.push({ kind: ')', out: null });
    } else if (char === ')' && open.length) {
      if (open[open.length - 1].kind === '(') { leave(); continue; }
      if (open[open.length - 1].kind === ')') open.pop();
    }
    out.push(char);
  }
  while (open.length) if (open[open.length - 1].out) leave(); else open.pop();
  return [out.join(''), ...inner].join('\n');
}

// The readings of a command's text a shell may make, holes in place.
function readingsOf(text) {
  const plain = text.replace(/\^/g, '').replace(/\$(?:\{IFS\}|IFS\b)/g, ' ').replace(/\{\}/g, HOLE)
    .replace(CMD_VARIABLE, HOLE).replace(/\d*>&\d*/g, ' ').replace(/&>/g, '>')
    // A quoted list is one word after another: ["gh", "pr"], 'pr','merge'.
    .replace(/(["'])\s{0,8},\s{0,8}(?=["'])/g, '$1 ');
  const bases = [withHoles(plain, false)];
  if (plain.includes('`')) bases.push(withHoles(plain, true));
  const readings = new Set();
  for (const base of bases) {
    // Quotes dropped and the path marks kept (C:\tools\gh.exe), a written line break or tab a blank.
    readings.add(base.replace(/["'`]/g, '').replace(/\\[nrt]/g, ' ').replace(/\\/g, '/'));
    for (const reading of spellingReadings(base)) readings.add(reading);
  }
  return [...readings];
}

// A word without the marks around it.
function bareWord(word) {
  let end = word.length;
  while (end > 0 && /[^\w\u0001@/<>-]/.test(word[end - 1])) end -= 1;
  return word.slice(0, end).replace(/^[^\w\u0001@/.\\<>=-]+/, '');
}
// Every command of a reading, as words.
function commandsOf(reading) {
  return reading.split(SEPARATOR).map(part => part.split(/\s+/).map(bareWord).filter(Boolean)).filter(words => words.length > 0);
}

// How a word fits the name a landing needs: 2 as written, 1 when a hole in it may make it so, else 0.
function fits(word, name) {
  if (word === undefined) return 0;
  if (word === name) return 2;
  if (/^@[A-Za-z_]\w*$/.test(word)) return 1;
  if (word.length > 64 || !word.includes(HOLE)) return 0;
  const pieces = word.split(HOLE);
  let at = pieces[0].length;
  if (!name.startsWith(pieces[0]) || !name.endsWith(pieces.at(-1)) || at + pieces.at(-1).length > name.length) return 0;
  for (const piece of pieces.slice(1, -1)) { const found = name.indexOf(piece, at); if (found < 0) return 0; at = found + piece.length; }
  return 1;
}
// The same for the gh program: a path to it, its Windows spellings, or a mark before it (!gh, x=gh).
function fitsGh(word) {
  if (word.startsWith('@') || (word.startsWith('-') && !word.includes('=')) || JOINED_OPTION.test(word) || JOINED_REDIRECT.test(word)) return 0;
  if (/(?:^|[^\w-])gh(?:\.(?:exe|cmd|bat|ps1))?$/i.test(word)) return 2;
  return fits(word.slice(Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1).replace(/\.(?:exe|cmd|bat|ps1)$/i, '').toLowerCase(), 'gh');
}
const isHole = word => /^\u0001+$/.test(word) || /^@[A-Za-z_]\w*$/.test(word);

// The places the next subcommand word may stand from `at`: past options and redirections, and past
// holes too, since a hole may be an option or nothing. The words' end is a place (undefined).
function places(words, at) {
  const found = [];
  let index = at;
  while (found.length < 5) {
    for (let step = 1; index < words.length && step; index += step) {
      const word = words[index];
      step = VALUE_OPTION.test(word) || REDIRECT.test(word) ? 2 : JOINED_OPTION.test(word) || JOINED_REDIRECT.test(word) ? 1 : 0;
    }
    found.push(index);
    if (index >= words.length || !isHole(words[index])) break;
    index += 1;
  }
  return found;
}

// Where gh api's path stands in the words after api, or -1 when that cannot be told.
function endpointAt(rest) {
  let at = 0;
  while (at < rest.length && rest[at].startsWith('-')) {
    if (/^(?:-X|--method|--hostname|--cache)$/.test(rest[at])) at += 2;
    else if (/^(?:-X[A-Za-z]+|--(?:method|hostname|cache)=.+|-i|--(?:include|paginate|silent|slurp|verbose))$/.test(rest[at])) at += 1;
    else return -1;
  }
  return at < rest.length && !REDIRECT.test(rest[at]) && !JOINED_REDIRECT.test(rest[at]) ? at : -1;
}

// One reading of the command: its commands, and the words no plain gh command accounts for. Each
// answer about the whole text or a whole command is worked out once (`known`), so a command that
// repeats a gh word costs no more than its length.
class Reading {
  constructor(text, alwaysRefused) {
    this.text = text;
    this.alwaysRefused = alwaysRefused;
    this.commands = commandsOf(text);
    this.fed = FEEDS_WORDS.test(text);
    this.loose = null;
    this.known = new Map();
  }

  once(about, question, work) {
    if (!this.known.has(about)) this.known.set(about, new Map());
    const answers = this.known.get(about);
    if (!answers.has(question)) answers.set(question, work());
    return answers.get(question);
  }

  // Whether the text holds each name somewhere a plainly written gh command does not account for.
  names(...names) {
    this.loose = this.loose || new Set(this.text.replace(PLAIN_GH, '$1 ').split(WORD_BREAK).map(word => (fitsGh(word || '-') === 2 ? 'gh' : word)));
    return names.every(name => this.loose.has(name));
  }

  lands() { return this.commands.some(words => words.some((word, at) => { const gh = fitsGh(word); return gh > 0 && this.landsAt(words, at, gh); })); }

  // Whether the words from a gh (gh 2) or a hole that may be gh (gh 1) at `at` may land. `aliased`
  // is set for the words a gh alias stands for.
  landsAt(words, at, gh, aliased = false) {
    for (const noun of places(words, at + 1)) {
      if (this.pairAt(words, noun, gh, 'pr', 'merge') || this.pairAt(words, noun, gh, 'repo', 'sync')) return true;
      // $A merge 7, with A="gh pr".
      if (gh === 1 && words[noun] === 'merge' && this.names('gh', 'pr')) return true;
      const api = fits(words[noun], 'api');
      // A command's first api word answers for its later ones.
      if (api && (api === 2 || this.names('api', ...(gh === 1 ? ['gh'] : []))) && this.once(words, 'api', () => this.apiLands(words.slice(noun + 1)))) return true;
      if (!aliased && words[noun] === 'alias' && this.aliasLands(words, noun + 1)) return true;
    }
    return false;
  }

  pairAt(words, at, gh, noun, verb) {
    const named = at >= words.length && this.fed ? 1 : fits(words[at], noun);
    if (!named) return false;
    for (const place of places(words, at + 1)) {
      const done = place >= words.length && this.fed ? 1 : fits(words[place], verb);
      if (done === 2 && gh + named > 2) return true;
      // `gh pr $V` names no command this can read.
      if (done === 1 && gh === 2 && named === 2 && noun === 'pr') return true;
      if (!done && !(named === 1 && (at >= words.length || isHole(words[at])))) continue;
      const needed = [...(gh === 1 && named + done < 4 ? ['gh'] : []), ...(named === 1 ? [noun] : []), ...(done === 2 ? [] : [verb])];
      if (this.names(...needed)) return true;
    }
    return false;
  }

  // gh alias set <name> <what gh runs for it>, or gh alias import <file>, which this cannot read.
  aliasLands(words, at) {
    return places(words, at).some(place => {
      if (words[place] === 'import') return true;
      if (!fits(words[place], 'set')) return false;
      let name = place + 1;
      while (words[name]?.startsWith('-')) name += 1;
      return this.once(words, 'last merge', () => words.findLastIndex(word => word.includes('merge'))) > name || this.landsAt(words, name, 2, true);
    });
  }

  // `rest` is the words after api.
  apiLands(rest) {
    if (this.once(this, 'api', () => PULL_MERGE.test(this.text) || HIDDEN_MUTATION.test(this.text) || this.alwaysRefused(this.text))) return true;
    const given = rest.join(' ');
    if (HIDDEN_HEAD.test(given) && /\bPATCH\b|\bsha=/.test(given)) return true;
    const method = /(?:^|\s)(?:-X|--method)[\s=]{0,4}([A-Za-z]+)/.exec(given)?.[1].toUpperCase() || (/(?:^|\s)(?:-[fF]|--(?:raw-)?field|--input)\b/.test(given) ? 'POST' : 'GET');
    if (method === 'GET' || method === 'DELETE') return false;
    // A write whose path is not written out to its end. A path right after api, or after options whose
    // value is one word, is the path; after any other option a value's words may stand before it.
    const at = endpointAt(rest);
    return (at < 0 ? rest : rest.slice(at, at + 1)).some(word => word.endsWith(HOLE) && !word.startsWith('-') && !word.includes('=')
      && (/\/merges?(?![\w-])/.test(this.text) || (method === 'PUT' && (isHole(word) || /\bpulls\//.test(word)))));
  }
}

// `g pr merge 7`, where g is an alias, a function or a renamed gh: the three stand as words of one
// command, so a quoted mention ("the pr merge card") is none, and what follows is what a merge takes.
function renamedGh(commands) {
  return commands.some(({ words }) => {
    const program = words.findIndex(word => !/^[A-Za-z_]\w*=/.test(word));
    if (program < 0 || PRINTS.test(words[program])) return false;
    const gh = words.findIndex(word => fitsGh(word) === 2);
    return words.some((word, at) => word === 'merge' && at > program + 1 && words[at - 1] === 'pr' && (gh < 0 || gh > at)
      && (at + 1 === words.length ? at === program + 2 : /^(?:#?\d+$|-|https?:\/\/|\{\}|["'`]*\$)/.test(words[at + 1])));
  });
}

// Whether `text` may hold a landing besides the ones in `judged`, the patterns of the landings the
// hold reads and judges itself (each with the whole landing up to its end as its match, or up to its
// first argument when `keep` names that group). `commands` are the shared shell reader's commands and
// `alwaysRefused` tests a text for the API writes no approval covers.
function mayHoldUnreadLanding(text, { judged = [], commands = [], alwaysRefused = () => false } = {}) {
  if (ONLY_PRINTS.test(text)) return false;
  let rest = String(text).replace(/[\u0001\u0002]/g, ' ');
  for (const { pattern, keep } of judged) rest = rest.replace(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`), (...match) => `${READ}${keep ? match[keep] : ''}`);
  return renamedGh(commands) || readingsOf(rest).some(reading => new Reading(reading, alwaysRefused).lands());
}

// What the hold says when it refuses such a landing.
const UNREAD_LANDING = 'this command may merge a pull request, or write to a default branch, in a form Toolkit cannot read whole (its words behind another program, an alias, a variable, a substitution, quotes or escapes), so it is refused. Run a merge as its own plain command, `gh pr merge <number> --match-head-commit <sha>`. If the command only mentions merging, reword it, or put the text in a file and pass the file.';

// The API calls no approval covers, and a test of a text for them or for a write to the default branch,
// whose name `branchOf` gives; it is asked once, when needed.
const ALWAYS_REFUSED_API = /\b(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeBranch|updateRefs?)\b|\brepos\/[^\s/]+\/[^\s/]+\/merges\b/;
function alwaysRefusedApi(branchOf) {
  let ref = null;
  return text => {
    if (ALWAYS_REFUSED_API.test(text)) return true;
    if (!text.includes('git/refs/heads/')) return false;
    ref = ref || new RegExp(`\\bgit\\/refs\\/heads\\/(?:${branchOf().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|main|master)\\b`);
    return ref.test(text);
  };
}

// Whether one reading of a command's text holds the words of a landing the hold refuses or judges, in
// any order (`echo pr merge 5 | xargs gh`), gh itself filled in (`$G pr merge`) or its command (`gh pr $V`).
// The hold's screen when it cannot read the command or fails. Never narrower than the reading above: a
// test compares them.
function landingWords(text) {
  const named = /(?:\b|\\[nrt])(?:merge|sync|alias|api)\b/i.test(text);
  if (/\bgh\b/i.test(text)) return named || /\bpr\s+["']?[$`(]/i.test(text);
  return named && /[$`(%]/.test(text) && /\b(?:pr|repo|api)\b/i.test(text);
}

module.exports = Object.freeze({ UNREAD_LANDING, alwaysRefusedApi, landingWords, mayHoldUnreadLanding });
