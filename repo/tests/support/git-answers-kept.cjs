'use strict';

// Loaded first by a test file that asks git about the same few commits many times over: on Windows starting git is nearly
// all of such a file's time. A question that nothing done later in the repository can answer otherwise goes to git once,
// and the same question gets that answer again. Only the known shapes below count as that: files, messages, parents and
// ranges of commits named by their whole id. Everything else runs each time, and so does a question that failed, found
// nothing or named something missing.
// Not covered: a git setting, an attributes file, `git replace`, and a commit taken out of its repository can change a
// kept answer. A test file that does one of these between two questions does not load this.
const children = require('node:child_process');
const path = require('node:path');

const READS = new Set(['cat-file', 'diff', 'diff-tree', 'log', 'ls-tree', 'merge-base', 'rev-list', 'rev-parse', 'show']);
// A whole id, its parents, its commit or tree, a file in it, or a range that ends at another whole id.
const ID = /^[0-9a-f]{40}(?:(?:\^(?:\d+|\{(?:commit|tree)?\})?)*(?::[^\0]*)?|\.{2,3}[0-9a-f]{40})$/;
const FLAG = /^(?:-\d+|-[rz]|--(?:batch|batch-check|first-parent|full-tree|ignore-submodules=none|is-ancestor|name-only|no-relative|no-renames|no-show-signature|parents|quiet|remerge-diff|reverse|verify))$/;
// Ids, parents and the message only: names, notes, dates counted from now and shortened ids change.
const FORMAT = /^--format=(?=.*%)(?:[^%]|%(?:[BHPTbs]|x[0-9a-f]{2}))+$/;

// Whether these arguments of git, and the lines it is given to read, ask only for what stays as it is.
function lasting(args, input = '') {
  const [command, ...rest] = args[0] === '--no-replace-objects' ? args.slice(1) : args;
  const words = rest.includes('--') ? rest.slice(0, rest.indexOf('--')) : rest;
  const flags = words.filter(word => word.startsWith('-'));
  const reads = command === 'cat-file' && flags.some(flag => flag.startsWith('--batch'));
  const names = [...words.filter(word => !word.startsWith('-') && !(command === 'cat-file' && /^(?:blob|commit|tree)$/.test(word))), ...(reads ? String(input).split('\n').filter(Boolean) : [])];
  if (!READS.has(command) || !names.length || !names.every(name => ID.test(name)) || !flags.every(flag => FLAG.test(flag) || FORMAT.test(flag))) return false;
  if (command === 'diff' && (!flags.includes('--name-only') || (names.length < 2 && !names[0].includes('..')))) return false; // one commit is against the folder
  return !['log', 'show'].includes(command) || names.every(name => name.includes(':')) || flags.some(flag => FORMAT.test(flag)); // else its notes show too
}

const kept = new Map();
const { spawnSync } = children;
children.spawnSync = (program, args, options = {}) => {
  if (!/^git(?:\.exe)?$/i.test(path.basename(String(program))) || !Array.isArray(args) || !lasting(args, options.input)) return spawnSync(program, args, options);
  const question = JSON.stringify([args, { ...options, cwd: path.resolve(String(options.cwd ?? '')), env: options.env ?? process.env, timeout: 0, input: String(options.input ?? '') }]);
  if (kept.has(question)) return { ...kept.get(question) };
  const answer = spawnSync(program, args, options);
  if (answer.status === 0 && answer.stdout?.length && !/ missing$/m.test(String(answer.stdout))) kept.set(question, { ...answer });
  return answer;
};

module.exports = { lasting };
