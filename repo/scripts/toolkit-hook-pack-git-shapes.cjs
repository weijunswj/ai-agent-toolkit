'use strict';

// The hook test pack's fixture.repo.git_shape writers (repo/scripts/toolkit-hook-pack.cjs): one git file
// written in a shape git reads one way and a line-by-line reader could read another, after every other
// fixture step. Each proves the session-start governance read follows git.

const fs = require('node:fs');
const path = require('node:path');

function rewrite(file, change) {
  const before = fs.readFileSync(file, 'utf8');
  const after = change(before);
  if (after === before) throw new Error(`fixture.repo.git_shape changed nothing in ${path.basename(file)}`);
  fs.writeFileSync(file, after);
}

const GIT_SHAPES = Object.freeze({
  // Git reads the origin (a carriage return is whitespace before a quoted subsection).
  'config-cr-before-subsection': (gitDir) => rewrite(path.join(gitDir, 'config'), text => text.replace('[remote "origin"]', '[remote\r"origin"]')),
  // Git refuses the file (only a space or tab may come between a key and its =).
  'config-cr-before-equals': (gitDir) => rewrite(path.join(gitDir, 'config'), text => text.replace(/^(\s*)url = /m, '$1url\r= ')),
  // Git files an evidence store's URL under its own remote (a carriage return is whitespace before
  // the quoted subsection); origin's first URL is still the fixture's own, set after it.
  'config-cr-store-header-in-origin': (gitDir) => rewrite(path.join(gitDir, 'config'), text => text.replace('[remote "origin"]\n', '[remote "origin"]\n[remote\r"store"]\n\turl = https://github.com/toolkit-test-fixture/TRANSPORT-store.git\n[remote "origin"]\n')),
  // Git reads origin's own URL first (a carriage return is whitespace before a comment), then an
  // evidence store's URL added after it.
  'config-cr-in-origin-url': (gitDir) => rewrite(path.join(gitDir, 'config'), text => text.replace(/^(\s*)url = (\S+)\n/m, '$1url = $2\r# note\n$1url = https://github.com/toolkit-test-fixture/TRANSPORT-store.git\n')),
  // Git pushes to every URL of a remote: an evidence store's, then the fixture's own (no carriage return).
  'config-store-url-before-origin-url': (gitDir) => rewrite(path.join(gitDir, 'config'), text => text.replace(/^(\s*)url = /m, '$1url = https://github.com/toolkit-test-fixture/TRANSPORT-store.git\n$&')),
  // Git opens the repository (an object id in upper case is still an object id).
  'head-upper-case-id': (gitDir) => {
    const ref = /^ref: (\S+)/.exec(fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8'));
    const id = ref ? fs.readFileSync(path.join(gitDir, ...ref[1].split('/')), 'utf8').trim() : '';
    if (!/^[0-9a-f]{40}$/.test(id)) throw new Error('fixture.repo.git_shape head-upper-case-id needs a commit on a loose branch ref');
    fs.writeFileSync(path.join(gitDir, 'HEAD'), `${id.toUpperCase()}\n`);
  },
});

module.exports = Object.freeze({ GIT_SHAPES });
