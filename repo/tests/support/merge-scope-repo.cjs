'use strict';

// What the merge scope tests share: a scratch git repository they commit into. On Windows a git start costs far more
// than reading or writing a small file, so the settings and a new commit's id go through git's own files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// A git repository a test writes commits into.
function gitRepo(t, name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `toolkit-eligible-${name}-`));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = args => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  run(['init', '-q', '-b', 'main']);
  // No upkeep of git's own after each commit: that is one more program each time.
  fs.appendFileSync(path.join(root, '.git', 'config'), '[user]\n\tname = t\n\temail = t@example.com\n[maintenance]\n\tauto = false\n');
  return {
    root,
    // Writes `files` (null deletes one) and commits; returns the commit id.
    commit(files, message = 'change') {
      for (const [rel, text] of Object.entries(files)) {
        const target = path.join(root, ...rel.split('/'));
        if (text === null) { fs.rmSync(target, { force: true }); continue; }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, text);
      }
      run(['add', '-A']);
      run(['commit', '-q', '--allow-empty', '-m', message]);
      return fs.readFileSync(path.join(root, '.git', 'refs', 'heads', 'main'), 'utf8').trim();
    },
    reset(commit) { run(['reset', '-q', '--hard', commit]); },
  };
}

module.exports = { gitRepo };
