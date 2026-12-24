'use strict';

// Every file a script loads, itself first: worked out from the `require` lines, through each file it loads, so a
// test does not need a list by hand that the next split of a file would leave behind.
const fs = require('node:fs');
const path = require('node:path');
const repoRoot = path.resolve(__dirname, '..', '..', '..');

function filesLoadedBy(script) {
  const loaded = new Set([script]);
  for (const file of loaded) {
    const source = fs.readFileSync(path.join(repoRoot, ...file.split('/')), 'utf8');
    for (const [, name] of source.matchAll(/require\('(\.{1,2}\/[^']+)'\)/g)) loaded.add(path.posix.join(path.posix.dirname(file), name));
  }
  return [...loaded];
}

module.exports = { filesLoadedBy };
