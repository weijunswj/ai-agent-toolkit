'use strict';

// An edit nobody sees by size or time: the file keeps its size, and its times are put back.
// aged() first gives the file an old time that Git's list knows: Git always reads one written in the same second as that
// list, as each file of a folder made a moment ago is.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function edited(file) {
  const { size, atime, mtime } = fs.statSync(file);
  fs.writeFileSync(file, 'x'.repeat(size));
  fs.utimesSync(file, atime, mtime);
}

function aged(file) {
  fs.utimesSync(file, 1700000000, 1700000000);
  execFileSync('git', ['-C', path.dirname(file), 'update-index', '--refresh']);
  return file;
}

module.exports = Object.freeze({ aged, edited });
