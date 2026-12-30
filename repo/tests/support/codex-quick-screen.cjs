'use strict';

// Codex's quick screen (`flagged` in toolkit-codex-helper-hook.cjs) without the rule of toolkit-folder-screen.cjs, which flags most
// lines that are not plain: with it, a test of any other part of the quick screen would pass whatever that part does. Where a call
// starts still counts. That the hook asks the rule too is tested in toolkit-folder-check-breaks-off.test.cjs.

const FILE = require.resolve('../../scripts/toolkit-folder-screen.cjs');
const screen = require(FILE);
const hook = require('../../scripts/toolkit-codex-helper-hook.cjs');

function flagged(input) {
  const loaded = require.cache[FILE];
  loaded.exports = { ...screen, callMayReach: screen.startsInside };
  try { return hook.flagged(input); } finally { loaded.exports = screen; }
}

module.exports = { flagged };
