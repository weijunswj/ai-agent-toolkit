'use strict';

// Every read of GitHub and of git a check makes, and the same check with one of them failed. Load it before the scripts under test:
// they take child_process.spawnSync as they load. Outside `during` each program starts as it always does. Inside, git's answers are
// kept, so many runs cost a few starts, on a full computer too: for good where commits name what is asked, else until a program starts outside `during`, which may move a branch.
const child = require('node:child_process');

const real = child.spawnSync;
const late = () => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error('Toolkit ran out of its own time for reading GitHub'), { code: 'ETIMEDOUT' }) });
const said = stderr => () => ({ status: 1, stdout: '', stderr });
// How GitHub fails a read, and how git does. A refusal (403) is given each time the same is asked, the others once.
const WAYS = Object.freeze({
  gh: { 'HTTP 502': said('gh: Server Error (HTTP 502)'), 'HTTP 403': said('gh: Resource not accessible by integration (HTTP 403)'), 'out of time': late },
  git: { 'git failed': () => ({ status: 128, stdout: '', stderr: 'fatal: unable to read' }), 'out of time': late },
});

const kept = new Map(), moving = new Map();
let run = null;

// The answer to one read inside `during`: `give` is what it gives when it does not fail.
function answer(kind, args, give) {
  const key = `${kind} ${args.join(' ')}`, { fail } = run, at = run.reads.push({ kind, key }) - 1;
  if (fail && (at === fail.at || (fail.way === 'HTTP 403' && key === fail.key))) return WAYS[kind][fail.way]();
  return give(key);
}

child.spawnSync = (file, args, options) => {
  if (!run) moving.clear();
  if (!run || !/(?:^|[\\/])git(?:\.exe)?$/i.test(String(file))) return real(file, args, options);
  return answer('git', args, key => {
    const answers = /refs\/|\bHEAD\b/.test(key) ? moving : kept;
    const id = JSON.stringify([key, options?.cwd, options?.encoding, String(options?.input ?? '')]);
    if (!answers.has(id)) answers.set(id, real(file, args, options));
    return answers.get(id);
  });
};

// What `check()` gives, with the reads it made in order: { value, reads: [{ kind, key }] }. `fail` is { at, key, way }: the read that fails.
function during(check, fail = null) {
  run = { reads: [], fail };
  try { return { value: check(), reads: run.reads }; } finally { run = null; }
}

// gh as a reader starts it, inside `during` or not: `gh(args)` gives its output, or null for what GitHub does not have.
const spawnGh = gh => (file, args) => {
  const give = () => { const stdout = gh(args); return stdout === null ? { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' } : { status: 0, stdout, stderr: '' }; };
  return run ? answer('gh', args, give) : give();
};

module.exports = Object.freeze({ WAYS, during, spawnGh });
