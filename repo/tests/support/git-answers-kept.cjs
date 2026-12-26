'use strict';

// Loaded first by a test file that asks git about the same few commits many times over: on Windows starting git is nearly
// all of such a file's time. What git says of a commit named by its whole id never changes, so each such question goes to
// git once, and the same question gets that answer again. Everything else runs each time: a question that names a branch,
// reads the folder or shows the names or notes of a commit, a command that writes, and one whose answer was a failure or that found nothing.
const children = require('node:child_process');
const path = require('node:path');

const READS = new Set(['cat-file', 'diff', 'diff-tree', 'log', 'ls-tree', 'merge-base', 'rev-list', 'rev-parse', 'show']);
const ID = /^[0-9a-f]{40}(?:$|[\^:]|\.{2,3}[0-9a-f]{40}$)/;
const OTHER_REFS = /^--(?:all|batch-all-objects|branches|decorate|exclude|glob|not|notes|reflog|remotes|tags)\b/;
// A date counted from now, and the names and notes of a commit, in a format or without one.
const CHANGING = /^--(?:after|before|since|until)\b|%[dDNSg(]/;
const FORMAT = /^--(?:format|pretty)=.*%/;

// Whether these arguments of git, and the lines it is given to read, ask only about commits and files named by whole id.
function lasting(args, input = '') {
  const [command, ...rest] = args[0] === '--no-replace-objects' ? args.slice(1) : args;
  const words = rest.includes('--') ? rest.slice(0, rest.indexOf('--')) : rest;
  const flags = words.filter(word => word.startsWith('-'));
  const names = [...words.filter(word => !word.startsWith('-') && !(command === 'cat-file' && /^(?:blob|commit|tree)$/.test(word))), ...String(input).split('\n').filter(Boolean)];
  if (!READS.has(command) || !names.length || !names.every(name => ID.test(name))) return false;
  if (command === 'diff' && names.length < 2 && !names[0].includes('..')) return false; // one commit against the folder
  if (['log', 'show'].includes(command) && !names.every(name => name.includes(':')) && !flags.some(flag => FORMAT.test(flag))) return false; // its notes show too
  return !flags.some(flag => OTHER_REFS.test(flag) || CHANGING.test(flag));
}

const kept = new Map();
const { spawnSync } = children;
children.spawnSync = (program, args, options = {}) => {
  if (!/^git(?:\.exe)?$/i.test(path.basename(String(program))) || !Array.isArray(args) || !lasting(args, options.input)) return spawnSync(program, args, options);
  const question = JSON.stringify([args, { ...options, timeout: 0, input: String(options.input ?? '') }]);
  if (kept.has(question)) return { ...kept.get(question) };
  const answer = spawnSync(program, args, options);
  if (answer.status === 0 && answer.stdout?.length) kept.set(question, { ...answer });
  return answer;
};

module.exports = { lasting };
