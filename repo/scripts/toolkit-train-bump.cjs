'use strict';

// Whether a commit's or a pull request's files change nothing but what a release writes: the closure guard's reading of a train's
// bump, the programme page's of a change taken back, and the owner list's of a verdict carried over a bump.
const { patchChanges } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');

// One path in the "files" of the list of installed files, as its writer writes it.
const LISTED_PATH = /^    "(?!.*\.\.\/)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+",?$/;
// A merge train's bump commit (bump-version.cjs --next), read from GitHub's commit files: it may
// change only version stamps (a line pair that differs only in the version, as the risk tier reads
// one: a JSON "version", a managed-block marker's toolkit= value, the Projects skill's Version line),
// the readers gates the bump sets (gateMoves), paths in the list of installed files beside a moved version (CI
// holds that list to the code on every head that sets a version), the changelog, and changelog fragments it folds
// (removed) or that eject's bump revert puts back (added). Anything else, a rename or a file without a
// readable patch is not a bump. The readers load only when a train must be proven, so the hook's
// start-up stays as it was.
function trainBumpFiles(files) {
  const { versionOnly } = require('./toolkit-risk-tier.cjs');
  const { CHANGELOG_REL_PATH, isFragment } = require('./toolkit-version-at-merge.cjs');
  const { LIST_REL_PATH } = require('./toolkit-installed-files.cjs');
  let moved;
  return Array.isArray(files) && files.length > 0 && files.every(file => {
    const name = file?.filename;
    if (typeof name !== 'string') return false;
    if (name === CHANGELOG_REL_PATH) return file.status === 'modified';
    if (isFragment(name)) return ['added', 'removed'].includes(file.status);
    if (file.status !== 'modified' || typeof file.patch !== 'string') return false;
    const changes = patchChanges(file.patch);
    if (versionOnly(name, changes, { risky: true })) return true;
    if (moved === undefined) moved = versionMove(files);
    if (name === LIST_REL_PATH) return moved !== null && changes.hunks.length > 0 && [...changes.removed, ...changes.added].every(line => LISTED_PATH.test(line));
    return gateMoves(name, changes, moved);
  });
}
// The Toolkit version a commit moves, from its version file's patch: { from, to }, or null when it does
// not move it exactly once.
function versionMove(files) {
  const { VERSION_REL_PATH } = require('./toolkit-version.cjs');
  const file = files.find(entry => entry?.filename === VERSION_REL_PATH);
  if (!file || file.status !== 'modified' || typeof file.patch !== 'string') return null;
  const { removed, added } = patchChanges(file.patch);
  const value = line => /^\s*"version"\s*:\s*"(\d+\.\d+\.\d+)"\s*,?\s*$/.exec(line)?.[1] || null;
  if (removed.length !== 1 || added.length !== 1 || !value(removed[0]) || !value(added[0]) || value(removed[0]) === value(added[0])) return null;
  return { from: value(removed[0]), to: value(added[0]) };
}
// The readers gates a bump sets (#1808, PR 1891 G2 M4): bump-version.cjs --next sets each gate a branch
// adds or changes to the release it becomes (toolkit-readers-first.cjs setBranchGates), and eject's
// revert of that bump puts it back. In a script folder the readers gates live in, every changed line is a
// gate line paired with the same gate at another value, each pair set to the version the commit moves
// up to (a bump), or, when the version moves down, moved off the version the commit moves from (its
// revert). Any other line, or a gate in a commit that moves no version, is not a bump; nor is a bump up
// that moves a gate off the old version to any other release (PR 1974 G2 L1).
function gateMoves(name, changes, moved) {
  const { GATE } = require('./toolkit-readers-first.cjs');
  if (!moved || !/^(?:repo\/scripts|skills\/[^/]+\/scripts)\/.+\.cjs$/.test(name) || !changes.hunks.length) return false;
  const up = require('./toolkit-version.cjs').compareVersions(moved.to, moved.from) > 0;
  return changes.hunks.every(hunk => hunk.removed.length > 0 && hunk.removed.length === hunk.added.length && hunk.removed.every((line, index) => {
    const [was, now] = [GATE.exec(line), GATE.exec(hunk.added[index])];
    if (!was || !now || was[1] !== now[1] || was[2] === now[2] || line.replace(`'${was[2]}'`, '') !== hunk.added[index].replace(`'${now[2]}'`, '')) return false;
    return up ? now[2] === moved.to : was[2] === moved.from;
  }));
}

module.exports = { trainBumpFiles };
