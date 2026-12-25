'use strict';

// Whether a command line only reads the git repository it runs in, for a hook whose own checks could
// not run. The failure it prevents: when the shell reader or the governance check cannot load (a
// broken or half-updated install), the hooks hold every call in a repository, so even `git status`
// stops and the agent cannot look at what is wrong. With this, a call it proves a plain read still
// runs; every other call is held as before, and when this module itself cannot load the hold stays.
//
// Default-deny over one small subset, read the same under bash, PowerShell (5.1 and 7) and cmd.exe:
// one line of plain words separated by spaces or tabs, each word made only of letters, digits and
// `. _ / : = + ~ ^ -` (so no quotes, escapes, variables, globs, substitutions, redirects, operators,
// comments, line breaks or commas, which Windows PowerShell reads as an array and drops in front of
// a word); first word `git` or `git.exe`; the next word is the subcommand, one of status, log, diff,
// show and rev-parse (so no option before it: no -c, -C, --git-dir, --work-tree or --exec-path);
// after it, short options (`-s`, `-sb`, `-5`), the long options listed below exactly as written (git
// accepts a shortened long option, so a prefix list such as "not --output" would miss `--outp=x`),
// `--`, and plain revisions or paths. A revision or path word starts with a letter, digit, `_` or
// `.` (so cmd.exe's `^` cannot drop to leave an option, and no absolute or home path), is not a drive
// path (`C:x`), has no `..` segment (git reads a path outside the work tree as `diff --no-index`),
// has no `~` after `=` or `:` (bash expands it to the home folder), and names neither Toolkit's own
// folder (`.ai-agent-toolkit`) nor its user-state, in any letter case; neither may any folder the
// call runs in (`folders`). Anything else is not a plain read. It never runs or reads anything
// itself and loads nothing.

const PROGRAM = /^git(?:\.exe)?$/;
const READS = new Set(['status', 'log', 'diff', 'show', 'rev-parse']);
const LINE = /^[A-Za-z0-9._/:=+~^ \t-]*$/;
const SHORT_OPTION = /^-[A-Za-z0-9]+$/;
const LONG_OPTIONS = new Set([
  '--short', '--porcelain', '--porcelain=v1', '--porcelain=v2', '--branch', '--oneline', '--stat', '--shortstat', '--numstat',
  '--name-only', '--name-status', '--cached', '--staged', '--graph', '--decorate', '--all', '--reverse', '--first-parent',
  '--patch', '--no-color', '--abbrev-ref', '--show-toplevel', '--is-inside-work-tree', '--verify', '--git-dir',
]);
const MAX_COUNT = /^--max-count=[0-9]{1,9}$/;
const TOOLKIT_PLACE = /\.ai-agent-toolkit|user-state/i;
// Longer than any plain read an agent types; past it nothing is read.
const MAX_CHARS = 4096;

function pathWord(word) {
  return /^[A-Za-z0-9_.]/.test(word) && !/^[A-Za-z]:/.test(word) && !/(?:^|\/)\.{2,}(?:\/|$)/.test(word) && !/[=:]~/.test(word) && !TOOLKIT_PLACE.test(word);
}

function plainGitRead(command, { folders = [] } = {}) {
  if (!Array.isArray(folders) || folders.some(folder => typeof folder !== 'string' || TOOLKIT_PLACE.test(folder))) return false;
  if (typeof command !== 'string' || command.length > MAX_CHARS || !LINE.test(command)) return false;
  const words = command.split(/[ \t]+/).filter(Boolean);
  if (words.length < 2 || !PROGRAM.test(words[0]) || !READS.has(words[1])) return false;
  return words.slice(2).every(word => word === '--' || SHORT_OPTION.test(word) || LONG_OPTIONS.has(word) || MAX_COUNT.test(word) || pathWord(word));
}

module.exports = Object.freeze({ LONG_OPTIONS: Object.freeze([...LONG_OPTIONS]), plainGitRead });
