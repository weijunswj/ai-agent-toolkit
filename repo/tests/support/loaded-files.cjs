'use strict';

// Every file a script loads or starts with node, itself first, through each file it loads or starts: worked out from
// the code, so a test does not need a list by hand that the next split of a file would leave behind. A file that is
// required and is no script (JSON) counts too. A load or start that cannot be followed is an error, never a file left
// out, unless the hook scope file says what that start is. A file that is only read is no load, and code held in a
// string (eval, vm) is not read.
const fs = require('node:fs');
const path = require('node:path');
const { SCOPE, TreeReader, graph, siteMismatch } = require('../../scripts/toolkit-hook-graph.cjs');
const repoRoot = path.resolve(__dirname, '..', '..', '..');

// The starts the scope file explains, by file: check-hook-scope.cjs holds them to the code. A tree without one explains none.
function explainedStarts(root) {
  const scope = path.join(root, ...SCOPE.split('/'));
  return new Map(fs.existsSync(scope) ? JSON.parse(fs.readFileSync(scope, 'utf8')).dynamic_spawns.map((item) => [item.file, item]) : []);
}

function filesLoadedBy(script, root = repoRoot) {
  const explained = explainedStarts(root);
  const nodes = graph(new TreeReader(root), [script], { spawns: true, dynamicSpawns: explained });
  const lost = [...nodes].flatMap(([file, { unresolved, unresolvedSpawns, specScripts }]) => {
    const start = siteMismatch('dynamic_spawns', explained.get(file) || { file, sites: [] }, unresolvedSpawns);
    const unlisted = specScripts.filter((name) => !nodes.has(name)).map((name) => `starts ${name}, which dynamic_spawns does not list`);
    return [...unresolved, ...(start ? [start] : []), ...unlisted].map((site) => `${file}: ${site}`);
  });
  if (lost.length) throw new Error(`cannot tell every file that ${script} loads:\n${lost.join('\n')}`);
  return [...new Set([...nodes].flatMap(([file, { data }]) => [file, ...data]))];
}

module.exports = { filesLoadedBy };
