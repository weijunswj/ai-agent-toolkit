'use strict';

// A branch that adds a readers gate sets it to its own next release before the merge bump (the
// documented pre-bump form, which the real readers-first check accepts while the branch's fragment
// carries an "Older copies must update" section). A test that copies this checkout as a scratch
// "main" has no such fragment, so it holds every gate above `version` (the checkout's version) at
// `release`, the newest release that copy's CHANGELOG says older copies must update to, where an
// already shipped gate would sit. The failure this prevents: every pull request that adds a readers
// gate fails those tests on its review head until the bump.
const path = require('node:path');
const { compareVersions } = require(path.join(__dirname, '..', '..', 'scripts', 'toolkit-version.cjs'));

const GATE_LINE = /^(const [A-Z][A-Z0-9_]*_READERS_SINCE = ')(\d+\.\d+\.\d+)(';)/gm;

function pinPendingGates(text, { version, release = version }) {
  return String(text).replace(GATE_LINE, (line, start, gate, end) => (compareVersions(gate, version) > 0 ? `${start}${release}${end}` : line));
}

module.exports = Object.freeze({ pinPendingGates });
