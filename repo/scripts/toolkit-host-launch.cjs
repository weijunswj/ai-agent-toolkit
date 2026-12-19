'use strict';

// Whether a shell command starts a Claude or Codex session: the merge hold's launch rule (toolkit-merge-hold.cjs)
// refuses one whose text holds the letters merge. The hold hands in how it reads a command (HostLaunches); the text
// is only ever read, never run. What it does not read is in the hold's Not covered list.

const { SHELLS, spellingReadings } = require('./toolkit-shell-call.cjs');

// A coding-agent host program: a word whose last path part is exactly claude, claude-code or codex,
// with an optional @<version> and .exe, .cmd or .ps1 (C:/tools/codex.cmd, @openai/codex,
// @anthropic-ai/claude-code@latest). A word that only holds one of these names inside it, such as a
// session name (claude-code-desktop-controller-8), is not one. The word is read as written and as the shell
// spells it (c\laude, $'\x63laude'), but a variable's name ($claude) is no program.
const HOST_PROGRAM = /^(?:claude(?:-code)?|codex)$/i;
function hostProgram(word) {
  const given = String(word || '');
  return [given, ...(given.includes('\\') && !given.includes('$') ? spellingReadings(given) : [])]
    .some(one => HOST_PROGRAM.test(one.split(/[\\/]/).pop().replace(/@[^@]*$/, '').replace(/\.(?:exe|cmd|ps1)$/i, '')));
}
// Claude or Codex named as a word anywhere: what a text the readers cannot read in full is held for.
const HOST_NAMED = /\b(?:claude|codex)\b/i;
// The launch wrappers the launch rule reads past to the program a command runs, with their dash options.
// PowerShell's `.` runs the program after it, and bash's coproc may give it a name (`coproc C { claude; }`).
const LAUNCH_WRAPPER = /^(?:env|npx|bunx|pnpm|dlx|exec|nohup|start|coproc|\.)$/i;
// The window titles a text gives cmd's start: what stands in quotes right after a start and its options. Read again as
// cmd's own words a title has lost its quotes, so each is looked for in the text, in that place alone.
const START_TITLE = /\bstart(?:\s{1,16}(?:\/d\s{1,16}(?:[^\s"']{1,200}|"[^"\n]{0,200}")|\/[a-z]{1,16}(?::[^\s"']{0,64})?)){0,8}\s{1,16}\\?(["'])([^"'\n]{0,200}?)\\?\1/gi;
const startTitles = text => new Set([...text.matchAll(START_TITLE)].map(([, , title]) => title));
// The place of the program cmd's start runs: past its options (/d's folder too) and its window title. A host's own name
// is never stepped over: PowerShell's start takes no title, and bash hands start its words without their quotes.
const MOST_TITLE_WORDS = 16;
function afterStart(words, from, titles) {
  let index = from;
  const options = () => { while (/^\/[a-z]+(?::\S*)?$/i.test(words[index] || '') && !hostProgram(words[index])) index += /^\/d$/i.test(words[index]) ? 2 : 1; };
  options();
  if (titles.size && !hostProgram(words[index])) for (let end = Math.min(words.length - 1, index + MOST_TITLE_WORDS); end > index; end -= 1) if (titles.has(words.slice(index, end).join(' '))) { index = end; break; }
  options();
  return index;
}
// The word a command runs: the first after NAME=value assignments and the wrappers. Given the text's `titles`, what
// start and coproc may take before their program is passed over too.
function programOf(words, titles = null) {
  let index = 0;
  while (index < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index]) || LAUNCH_WRAPPER.test(words[index]) || (words[index].startsWith('-') && index > 0))) {
    index += 1;
    if (titles && /^start$/i.test(words[index - 1])) index = afterStart(words, index, titles);
    else if (titles && /^coproc$/i.test(words[index - 1])) index += words[index] === '{' ? 1 : words[index + 1] === '{' ? 2 : 0;
  }
  return words[index];
}
// Whether a command's words start a host, read both ways: which of them a title is can be a guess, so a host in the
// first place always counts.
const startsHost = (words, titles) => hostProgram(programOf(words)) || hostProgram(programOf(words, titles));
// A shell that reads its script from what is piped to it: no script option and no file named. PowerShell's
// `-Command -` leaves the `-` alone.
const READS_STDIN = /^(?:-.*|\/dev\/stdin|\/proc\/self\/fd\/0)$/;
const readsStdin = words => (SHELLS.test(words[0] || '') && words.slice(1).every(word => READS_STDIN.test(word))) || (words.length === 1 && words[0] === '-');
const PRINTS_WORDS = /^(?:echo|printf|write-output|write-host)$/i;
// The scripts a command prints into a shell (`echo 'claude -p x' | bash`), past the programs between them: each
// printed word, since printf's first is its format, and all of them joined, with written line breaks as such.
function pipedScripts(commands) {
  const scripts = []; let printed = [];
  for (const { words, pipes } of commands) {
    if (readsStdin(words)) { scripts.push(...printed); printed = []; }
    if (!pipes) { printed = []; continue; }
    const said = PRINTS_WORDS.test(words[0] || '') ? words.slice(1) : words.length === 1 ? words : [];
    printed.push(...new Set([...said, said.join(' ')].filter(Boolean).map(script => script.replace(/\\[nr]/g, '\n'))));
  }
  return scripts;
}
// A command's text, read on the commands the hold's shell reader finds in it:
//   - commandsOf(text, shell, unread): those commands, or null; unread.cut is set when part of the text is left unread;
//   - segmentOf(command): its leading assignments and program words, wrappers dropped;
//   - spelledOut(text): the text as written and with the shell's quote and escape marks dropped.
class HostLaunches {
  constructor({ commandsOf, segmentOf, spelledOut }) { Object.assign(this, { commandsOf, segmentOf, spelledOut }); }

  read(text, shell) {
    const unread = { cut: false };
    const shared = this.commandsOf(text, shell, unread);
    return { shared, cut: unread.cut };
  }

  // The reader's commands (`read`) keep a quoted NAME=value whole and a heredoc body as data, so a host name in a
  // value, a path argument, a heredoc or a session name starts nothing. The commands it did read always decide; when
  // it could not read the whole text (nested too deeply, or not at all), the text also counts as a launch when it
  // names claude or codex as a word, as written or spelled out (cl"aude"). A $ before a quote is bash's ('claude' and
  // $'claude' are one word), so a text with one is read without it too.
  starts(text, shell, read = this.read(text, shell), depth = 0) {
    const { shared, cut } = read;
    const titles = startTitles(text);
    if ((shared || []).some(command => startsHost(this.segmentOf(command), titles) || startsHost(command.words, titles))) return true;
    if ((shared === null || cut) && this.spelledOut(text).some(reading => HOST_NAMED.test(reading))) return true;
    if (depth > 3) return false;
    const inner = [...(/\$['"]/.test(text) ? [text.replace(/\$(?=['"])/g, '')] : []), ...pipedScripts(shared || [])];
    return inner.some(one => this.starts(one, shell, undefined, depth + 1));
  }
}

module.exports = { HOST_NAMED, HostLaunches, hostProgram };
