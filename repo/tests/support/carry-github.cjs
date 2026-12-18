'use strict';

// A scratch git repository, and the GitHub answers (compare, commits and contents) the carry reader reads, taken
// from it in GitHub's REST shapes, so a test judges real git merges.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPOSITORY = 'example/repo';

// Git in a scratch folder, with a fixed identity and no host settings that change line endings.
function repo(dir) {
  const run = (args, ok = [0]) => {
    const result = spawnSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 });
    if (!ok.includes(result.status)) throw new Error(`git ${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return result;
  };
  const git = (args, ok) => ({ out: run(args, ok).stdout.trim() });
  const status = (args, ok) => run(args, ok).status;
  const write = (file, lines) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), `${lines.join('\n')}\n`); };
  const commit = message => { run(['add', '-A']); run(['commit', '-q', '-m', message]); return git(['rev-parse', 'HEAD']).out; };
  return { run, git, status, write, commit };
}

// GitHub's REST answers, read from a scratch repository (default branch: main), each read once. As GitHub does,
// a changed file carries its count of changed lines and the blob it is after the change (for a removed file, the
// blob it was), and one whose patch is over `patchLines` lines has no patch. `asked` lists every endpoint read.
// `reshape(file)` may change one file's entry, and `contents(file, bytes)` what GitHub sends for a file's text.
function restTransport(dir, git, { patchLines = Infinity, reshape = file => file, contents = (file, bytes) => ({ encoding: 'base64', content: bytes.toString('base64') }) } = {}) {
  const resolve = ref => (/^[0-9a-f]{40}$/.test(ref) ? ref : git(['rev-parse', ref]).out);
  // One diff for all files, cut at each file's header (file names here hold no spaces).
  const files = (a, b) => {
    const raw = new Map(git(['diff', '--raw', '--no-abbrev', '-M', a, b]).out.split('\n').filter(Boolean).map(line => line.split('\t')).map(([facts, ...names]) => [names.at(-1), facts.split(' ')]));
    return git(['diff', '--no-color', '-U3', a, b]).out.split(/^diff --git /m).slice(1).map(part => {
      const filename = / b\/(\S+)\n/.exec(part)[1];
      const [, , was, now, code] = raw.get(filename);
      const patch = part.includes('@@') ? part.slice(part.indexOf('@@')) : '';
      const changes = patch.split('\n').filter(line => /^[-+]/.test(line)).length;
      return reshape({ filename, sha: code === 'D' ? was : now, status: { M: 'modified', A: 'added', D: 'removed' }[code] || 'renamed', changes, ...(!changes || changes > patchLines ? {} : { patch }) });
    });
  };
  const answer = endpoint => {
    let match;
    if (endpoint === `repos/${REPOSITORY}`) return { default_branch: 'main' };
    if ((match = new RegExp(`^repos/${REPOSITORY}/compare/([^.]+)\\.\\.\\.([^?]+)`).exec(endpoint))) {
      const [a, b] = [resolve(decodeURIComponent(match[1])), resolve(decodeURIComponent(match[2]))];
      const mergeBase = git(['merge-base', a, b]).out;
      const state = a === b ? 'identical' : mergeBase === a ? 'ahead' : mergeBase === b ? 'behind' : 'diverged';
      const commits = git(['rev-list', '--reverse', '--parents', `${a}..${b}`]).out.split('\n').filter(Boolean)
        .map(line => line.split(' ')).map(([sha, ...parents]) => ({ sha, parents: parents.map(parent => ({ sha: parent })) }));
      return { status: state, total_commits: commits.length, commits, merge_base_commit: { sha: mergeBase }, files: files(mergeBase, b) };
    }
    if ((match = new RegExp(`^repos/${REPOSITORY}/commits/([0-9a-f]{40})$`).exec(endpoint))) return { sha: match[1], files: files(`${match[1]}^`, match[1]) };
    if ((match = new RegExp(`^repos/${REPOSITORY}/contents/(.+)\\?ref=([0-9a-f]{40})$`).exec(endpoint))) {
      const file = match[1].split('/').map(decodeURIComponent).join('/');
      const shown = spawnSync('git', ['show', `${match[2]}:${file}`], { cwd: dir, maxBuffer: 1 << 28 });
      return shown.status === 0 ? contents(file, shown.stdout) : null;
    }
    return null;
  };
  // Every answer a reader asks for, recorded for the finder's --live file.
  const api = {};
  const answers = new Map();
  const asked = [];
  const transport = { request: (method, endpoint) => {
    asked.push(endpoint);
    if (method === 'GET' && !answers.has(endpoint)) answers.set(endpoint, answer(endpoint));
    const json = method === 'GET' ? answers.get(endpoint) : null;
    if (json) api[endpoint] = json;
    return json ? { status: 200, json } : { status: 404, json: null };
  } };
  return { api, asked, transport };
}

module.exports = Object.freeze({ REPOSITORY, repo, restTransport });
