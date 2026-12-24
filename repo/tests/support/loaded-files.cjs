'use strict';

// Every file a script loads, itself first, through each file it loads: worked out from the code, so a test does not
// need a list by hand that the next split of a file would leave behind. A load that cannot be followed is an error,
// never a file left out. Code held in a string (eval, vm) is not read.
const path = require('node:path');
const { TreeReader, graph } = require('../../scripts/toolkit-hook-graph.cjs');
const repoRoot = path.resolve(__dirname, '..', '..', '..');

function filesLoadedBy(script, root = repoRoot) {
  const nodes = graph(new TreeReader(root), [script]);
  const lost = [...nodes].flatMap(([file, { unresolved }]) => unresolved.map((site) => `${file}: ${site}`));
  if (lost.length) throw new Error(`cannot tell every file that ${script} loads:\n${lost.join('\n')}`);
  return [...nodes.keys()];
}

module.exports = { filesLoadedBy };
