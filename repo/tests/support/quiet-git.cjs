'use strict';

// Turns off the clean-up Git starts by itself in the background after a commit, a fetch or a push, for one repository a
// fixture made. It outlives the command that started it, with a lock file in the repository: a copy taken meanwhile held a
// file more than the next one, and a folder being removed was written to again.
const fs = require('node:fs');
const path = require('node:path');

const QUIET = '[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n';
// The same for one call, where a repository's own config has to stay plain: the evidence store refuses a checkout with more in it.
const QUIET_CALL = Object.freeze(['-c', 'gc.auto=0', '-c', 'maintenance.auto=false']);

// `folder` is a checkout or a bare repository, right after Git made it. Written to its config file: a `git config` for
// each setting would start Git twice more.
function quietGit(folder) {
  const own = path.join(folder, '.git');
  fs.appendFileSync(path.join(fs.existsSync(own) ? own : folder, 'config'), QUIET);
}

module.exports = Object.freeze({ QUIET_CALL, quietGit });
