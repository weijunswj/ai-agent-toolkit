'use strict';

// Whether a shell command starts a Claude or Codex session: the merge hold's launch rule (toolkit-merge-hold.cjs)
// refuses one whose text holds the letters merge. The hold hands in how it reads a command (HostLaunches); the text
// is only ever read, never run. What it does not read is in the hold's Not covered list.

const { CMD_RUNS, RUNNERS, commandWord, lastPart, quoteWords, runsProgram, spellingReadings, textsRun, valueFollows } = require('./toolkit-shell-call.cjs');
const { HOST_NAMED, HOST_PROGRAM, SHELLS, givesInput, unreadPlace } = require('./toolkit-shell-piped.cjs');

// A coding-agent host program: a word whose last path part is exactly claude, claude-code or codex,
// with an optional @<version> and .exe, .cmd or .ps1 (C:/tools/codex.cmd, @openai/codex,
// @anthropic-ai/claude-code@latest). A word that only holds one of these names inside it, such as a
// session name (claude-code-desktop-controller-8), is not one. The word is read as written and as the shell
// spells it (c\laude, $'\x63laude'), but a variable's name ($claude) is no program.
function hostProgram(word) {
  const given = String(word || '');
  return [given, ...(given.includes('\\') && !given.includes('$') ? spellingReadings(given) : [])]
    .some(one => HOST_PROGRAM.test(one.split(/[\\/]/).pop().replace(/@[^@]*$/, '').replace(/\.(?:exe|cmd|ps1)$/i, '')));
}
// The programs that only show or name what stands in a place, and a word the reader gives for a document or a substitution.
const ONLY_READS = /^(?:cat|head|tail|ls|stat|file|wc|grep|cut|sort|tr|od|test|\[|readlink|realpath|echo|printf|cd|pushd|popd|pwd|true|:|__subst__)$/;
const PATTERN_FIRST = /^(?:grep|sed|g?awk)$/; // reads its first word, or the one behind -e, as a pattern
const READ_FILE = /(?:(?:\b(?:done|fi|esac)|[)}])[ \t]*\d*<[ \t]*|\b(?:done|fi|esac)[ \t]+|\bxargs\b[^|;&\n]{0,200}?\s(?:-a[ \t]*|--arg-file[= ]))([^\s<>;|&()]+)/g;
// A place is written plainly only as an argument the reader shows. Held by a value or a loop's list that a shell uses, or standing as the program
// itself, a place that gives input is refused under its plain names too.
const VALUE = /^(\w+)=(.*)$/s; const LOOP_LIST = /\b(?:for|select)[ \t]+(\w+)[ \t]+in[ \t]+([^;\n]*)/g;
const RUNS_WORD = /^(?:\.|source|\$.*)$/; // a program that is no shell by name, and yet runs what it is given
const SPREAD_SCRIPT = /(?:^|[\s;&|(])(?:\.|source|(?:ba|z|da|k)?sh)[ \t][^\n;|&]{0,200}\/(?:dev|proc)\/[^\s"'$]{0,200}\{/i;
const ASSIGNS = /^[A-Za-z_][A-Za-z0-9_]*=/;
// The programs the launch rule reads past to the program they run, with their dash options. `source`
// and PowerShell's `.` run the file after them, and bash's coproc may give its program a name (`coproc C { claude; }`).
const LAUNCH_WRAPPER = /^(?:env|npx|bunx|pnpm|dlx|exec|nohup|start|coproc|source|\.)$/i;
// The words after which npm, yarn and bun run a program (`npm exec claude`); `npm start claude` gives a package's own
// script a word. yarn and bun also run one by its name alone, or after run (`yarn claude`, `bun run claude`).
const PACKAGE_RUNNER = /^(npm|yarn|bun)(?:\.(?:cmd|exe))?$/;
const PACKAGE_RUNS = /^(?:exec|x|dlx)$/;
// Their options whose value may be the next word.
const PACKAGE_VALUE = ['--cwd', '--prefix', '--workspace', '-C', '-w'];
// The package that npx, npm exec and yarn dlx fetch before they run a program (`yarn dlx -p x claude`): the value may be the
// next word, so the program may stand after it.
const PACKAGE_OPTION = /^(?:-p|--package)$/;
// The shared reader drops its own wrappers (sudo, timeout) at a command's start; behind another program they, and the rest of its
// RUNNERS, are read here, under any path.
// What find runs on each file.
const FIND_RUNS = /^-(?:exec|ok)(?:dir)?$/;
// cmd's options for start, those with their value in the next word among them. Git Bash writes each with two slashes,
// since it turns a word that starts with one into a path.
// /d may hold its folder glued on, blanks and all (`/d"x y"` is one word, `/dx y`).
const START_OPTION = /^\/{1,2}(?:[a-z]+(?::.*)?|d.+)$/is;
const START_VALUE = /^\/{1,2}(?:d|node|affinity|machine)$/i;
// What stands in quotes where cmd looks for a window title or a program: after a start and its options, after that
// title, and after cmd's own /c. Read again as cmd's own words it has lost its quotes, so each is looked for in the
// text, in those places alone. A quote inside another shell's quotes is doubled or escaped ('' or `"), the first form here.
const OPTIONS = String.raw`(?:\s{1,16}(?:\/{1,2}(?:d|node|affinity|machine)\s{1,16}(?:[^\s"']{1,200}|"[^"\n]{0,200}")|\/{1,2}[a-z]{1,16}(?::[^\s"']{0,64})?)){0,8}`;
const QUOTED = String.raw`(?:["'\\${'`'}]{2,8}(?=[^\s"'\\${'`'}])([^"'\n${'`'}]{1,200}?)["'\\${'`'}]{1,8}(?=\s)|\\?"([^"\n]{0,200}?)\\?"|\\?'([^'\n]{0,200}?)\\?')`;
const CMD_QUOTED = new RegExp(String.raw`(?:\b(start)\b(?=${OPTIONS}\s{1,16}${QUOTED}(?:${OPTIONS}\s{1,16}${QUOTED})?)|(?<![\w/])\/{1,2}${CMD_RUNS}(?=\s{1,16}${QUOTED}))`, 'gi');
// The folder start's /d names, where it has a blank in it.
const START_FOLDER = /(?<![\w/])\/{1,2}d\s{1,16}\\?"([^"\s]{0,200}\s[^"\n]{0,200}?)\\?"/gi;
// The titles those may be (an empty one always), the host programs among them whose path has a blank in it, and the folders.
function quotedPieces(text) {
  const titles = new Set(['']); const hosts = new Set();
  for (const [, start, ...pieces] of text.matchAll(CMD_QUOTED)) {
    // Three forms of quoting for each place: a title, the program after it, and the one after /c.
    const [title, ...programs] = [0, 3, 6].map(from => pieces.slice(from, from + 3).find(piece => piece !== undefined));
    if (start) titles.add(title);
    for (const piece of [title, ...programs]) if (piece && /\s/.test(piece) && hostProgram(piece)) hosts.add(piece);
  }
  return { titles, hosts, folders: new Set([...text.matchAll(START_FOLDER)].map(([, folder]) => folder)) };
}
const MOST_QUOTED_WORDS = 16;
// Where the words from `from` read as one of `pieces` end, in every way they may.
function endsOf(words, from, pieces) {
  const ends = [];
  if (pieces.size) for (let end = Math.min(words.length, from + MOST_QUOTED_WORDS); end > from; end -= 1) if (pieces.has(words.slice(from, end).join(' '))) ends.push(end);
  return ends;
}
// Whether a command's words start a host: the program they run is one, past NAME=value assignments and the wrappers.
// What start takes before its program can be a guess (a title has no mark of its own), so every place the program may
// stand is looked at, each once; a host's own name is never stepped over, since PowerShell's start takes no title and
// bash hands start its words without their quotes. `scripts` gets each text watch hands to a shell.
function startsHost(words, { titles, hosts, folders }, scripts) {
  const places = [0]; const seen = new Set(); let found = false;
  while (places.length) {
    const at = places.pop(); const word = words[at];
    if (word === undefined || seen.has(at)) continue;
    seen.add(at);
    const name = lastPart(word);
    if (ASSIGNS.test(word) || (word.startsWith('-') && at > 0)) { places.push(at + 1); if (PACKAGE_OPTION.test(word)) places.push(at + 2); continue; }
    const wraps = LAUNCH_WRAPPER.test(word);
    if (!wraps && (hostProgram(word) || endsOf(words, at, hosts).length)) return true;
    if (name === 'find' && !found) { found = true; words.forEach((one, index) => { if (index > at && FIND_RUNS.test(one)) places.push(index + 1); }); }
    const packages = PACKAGE_RUNNER.exec(name)?.[1];
    const past = (from, valued = []) => { let next = from; while (words[next]?.startsWith('-')) next += valueFollows(valued, words[next]) ? 2 : 1; return next; };
    if (packages) {
      const first = past(at + 1);
      for (const next of PACKAGE_VALUE.includes(words[first - 1]) ? [first, past(first + 1)] : [first]) {
        if (PACKAGE_RUNS.test(words[next] || '')) places.push(next + 1);
        // run's own options (`bun run --bun claude`) stand before the program.
        else if (packages !== 'npm' && hostProgram(words[words[next] === 'run' ? past(next + 1) : next])) return true;
      }
    } else if (Object.hasOwn(RUNNERS, name) && !(name === 'command' && /^-[vV]$/.test(words[at + 1] || ''))) {
      // timeout's first word is how long it waits; `command -v claude` only says where claude is.
      const next = past(at + 1, RUNNERS[name]) + (name === 'timeout' ? 1 : 0);
      places.push(next);
      if (name === 'watch' && /\s/.test(words[next] || '')) scripts.add(words[next]);
    }
    if (!wraps) continue;
    places.push(at + 1);
    if (name === 'coproc') places.push(words[at + 1] === '{' ? at + 2 : words[at + 2] === '{' ? at + 3 : at + 1);
    if (name !== 'start') continue;
    const program = from => {
      let next = from;
      while (START_OPTION.test(words[next] || '') && !hostProgram(words[next])) {
        const valued = START_VALUE.test(words[next]);
        const folder = /\/d$/i.test(words[next]);
        // A value may be missing, and the program stand in its place.
        if (valued) places.push(folder ? next + 2 : next + 1);
        next = (folder && endsOf(words, next + 1, folders)[0]) || next + (valued ? 2 : 1);
      }
      places.push(next);
      return next;
    };
    const title = program(at + 1);
    if (!hostProgram(words[title])) for (const end of endsOf(words, title, titles)) program(end);
  }
  return false;
}
// A command's text, read on the commands the hold's shell reader finds in it:
//   - commandsOf(text, shell, unread, how): those commands, or null; unread.cut is set when part of the text is left unread, and `how`
//     says which reading of the text it is (textsRun);
//   - segmentOf(command): its leading assignments and program words, wrappers dropped;
//   - spelledOut(text): the text as written and with the shell's quote and escape marks dropped.
class HostLaunches {
  constructor({ commandsOf, segmentOf, spelledOut }) { Object.assign(this, { commandsOf, segmentOf, spelledOut }); }

  // The reader of one call: each reading of a text is made once, when first asked for. `cut` holds the texts it left part of unread.
  reader(shell) {
    const made = new Map(); const cut = new Set();
    const read = (text, how = {}) => {
      const key = `${how.settled || ''} ${Boolean(how.waits)} ${text}`;
      if (!made.has(key)) { const unread = { cut: false }; made.set(key, this.commandsOf(text, shell, unread, how)); if (unread.cut) cut.add(text); }
      return made.get(key);
    };
    return Object.assign(read, { cut, runs: new Map() });
  }

  // Every reading of the text and of what it hands on, made once for the questions that ask all of them.
  readings(text, shell, read, waits) {
    const key = `${waits} ${text}`; if (!read.runs.has(key)) read.runs.set(key, [...textsRun([text], shell, read, { waits })]);
    return read.runs.get(key);
  }

  // The reader's commands keep a quoted NAME=value whole and a heredoc body as data, so a host name in a
  // value, a path argument, a heredoc or a session name starts nothing. The commands it did read always decide; when
  // it could not read the whole text (nested too deeply, or not at all), the text also counts as a launch when it
  // names claude or codex as a word, as written or spelled out (cl"aude").
  // Gives the launching command, with `handed` where it stands in a text the call hands on, true for a text that could not be read, else false.
  starts(text, shell, read = this.reader(shell), waits = false) {
    const pieces = new Map();
    for (const { text: one, commands, outer, scripts } of textsRun([text], shell, read, { waits })) {
      if (!pieces.has(one)) pieces.set(one, quotedPieces(one));
      const quoted = pieces.get(one);
      // A $ before a quote is bash's alone, so a text with one is read without it too.
      if (/\$['"]/.test(one)) scripts.add(one.replace(/\$(?=['"])/g, ''));
      const started = (commands || []).find(command => startsHost(this.segmentOf(command), quoted, scripts) || startsHost(command.words, quoted, scripts));
      if (started) return { ...started, handed: outer.length > 0 };
      if ((commands === null || read.cut.has(one)) && this.spelledOut(one).some(reading => HOST_NAMED.test(reading))) return true;
    }
    return false;
  }

  texts(text, shell, read = this.reader(shell), waits = false) { return [...new Set(this.readings(text, shell, read, waits).flatMap(one => [one.text, ...(one.commands || []).map(command => quoteWords(command.sourceWords || command.words))]))]; } // and each command as it was written

  // Whether a program that may run it could take a script from a place nobody can read (unreadPlace): the call names such a place, and not
  // every program in it only reads. The two may stand in different commands, since a file, a numbered input or a substitution can bring
  // them together, and what the script says does not count.
  unreadScript(text, shell, read = this.reader(shell), waits = false) {
    if (!/[\\/]/.test(text)) return false;
    let place = false; let runs = false; let base = '';
    for (const { text: one, commands } of this.readings(text, shell, read, waits)) {
      // The reader spreads a brace list, and leaves out what stands behind the end of a loop or a group, and the file xargs reads.
      const spread = /\/(?:dev|proc)\/[^\s"'$]{0,200}\{/i.test(one);
      if (spread && SPREAD_SCRIPT.test(one)) return true;
      place ||= [...one.matchAll(READ_FILE)].some(([, file]) => unreadPlace(file));
      if ((commands || []).some(({ words: [program = ''] }) => RUNS_WORD.test(program) || SHELLS.test(program))) {
        const held = new Set([...commands.flatMap(({ words, allWords = words }) => allWords.map(word => VALUE.exec(word)).filter(Boolean)), ...one.matchAll(LOOP_LIST)].filter(([, , value]) => value.replace(/["']/g, '').split(/\s+/).some(givesInput)).map(([, name]) => name));
        place ||= held.size > 0 && [...one.matchAll(/\$\{?(\w+)/g)].some(([, name]) => held.has(name));
      }
      for (const { words, allWords = words } of commands || []) {
        place ||= givesInput(words[0] ?? '');
        const pattern = PATTERN_FIRST.test(words[0]) ? words.slice(1).find((word, at, rest) => rest[at - 1] === '-e' || (!word.startsWith('-') && !rest.some(one => /^-[ef]/.test(one)))) : undefined;
        place ||= allWords.some(word => (word !== pattern && unreadPlace(word, base)) || (spread && /^\/+(?:dev|proc)\//i.test(word)));
        if (/^(?:cd|pushd)$/.test(words[0]) && words[1]) { base = words[1].startsWith('/') ? words[1] : ''; place ||= /^\/+(?:proc|dev\/)|^(?:\.\.\/){3,}(?:proc|dev)(?:\/|$)/i.test(words[1]); }
        const program = lastPart(words[0] ?? (allWords.includes('xargs') ? 'xargs' : ':'));
        runs ||= !ONLY_READS.test(program);
      }
      if (place && runs) return true;
    }
    return false;
  }

  // Whether a script the text prints into a shell (`echo '...' | rbash`) holds a git push, or could not be read. The hold refuses it as one
  // through a shell the text names.
  printsPush(text, shell, read = this.reader(shell), waits = false) {
    const pushes = words => { const at = words.findIndex(word => !ASSIGNS.test(word)); return runsProgram(words[at], 'git') && words.slice(at + 1).some(word => commandWord(word) === 'push'); };
    return this.readings(text, shell, read, waits).some(({ outer, commands }) => outer.length > 0 && (commands === null || commands.some(command => !command.unreadableGh && pushes(this.segmentOf(command)))));
  }
}

module.exports = { HOST_NAMED, HostLaunches, hostProgram };
