'use strict';

// Whether a command line only reads a git repository, for a hook whose own checks could not run.
// The failure it prevents: when the shell reader or the governance check cannot load (a broken or
// half-updated install), the hooks hold every call in a repository, so even `git status` stops and
// the agent cannot look at what is wrong. With this, a call it proves a plain read still runs; every
// other call is held as before, and when this module itself cannot load the hold stays.
//
// Default-deny over one small subset: one line of plain words separated by spaces or tabs, each word
// made only of letters, digits and `. _ / : = , + ~ ^ -` (so no quotes, escapes, variables, globs,
// substitutions, redirects, operators, comments or line breaks); first word `git` or `git.exe`; the
// next word is the subcommand, one of status, log, diff, show and rev-parse (so no option before it:
// no -c, -C, --git-dir, --work-tree or --exec-path); after it, short options (`-s`, `-sb`, `-5`),
// the long options listed below exactly as written (git accepts a shortened long option, so a
// prefix list such as "not --output" would miss `--outp=x`), `--`, and plain revisions or paths.
// Anything else is not a plain read. It never runs or reads anything itself and loads nothing.

const PROGRAM = /^git(?:\.exe)?$/;
const READS = new Set(['status', 'log', 'diff', 'show', 'rev-parse']);
const LINE = /^[A-Za-z0-9._/:=,+~^ \t-]*$/;
const SHORT_OPTION = /^-[A-Za-z0-9]+$/;
const LONG_OPTIONS = new Set([
  '--short', '--porcelain', '--porcelain=v1', '--porcelain=v2', '--branch', '--oneline', '--stat', '--shortstat', '--numstat',
  '--name-only', '--name-status', '--cached', '--staged', '--graph', '--decorate', '--all', '--reverse', '--first-parent',
  '--patch', '--no-color', '--abbrev-ref', '--show-toplevel', '--is-inside-work-tree', '--verify', '--git-dir',
]);
const MAX_COUNT = /^--max-count=[0-9]{1,9}$/;
// Longer than any plain read an agent types; past it nothing is read.
const MAX_CHARS = 4096;

function plainGitRead(command) {
  if (typeof command !== 'string' || command.length > MAX_CHARS || !LINE.test(command)) return false;
  const words = command.split(/[ \t]+/).filter(Boolean);
  if (words.length < 2 || !PROGRAM.test(words[0]) || !READS.has(words[1])) return false;
  return words.slice(2).every(word => word === '--' || SHORT_OPTION.test(word) || LONG_OPTIONS.has(word) || MAX_COUNT.test(word) || !word.startsWith('-'));
}

module.exports = Object.freeze({ plainGitRead });
