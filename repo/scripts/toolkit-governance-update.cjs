'use strict';

// Whether a repository's merged programme file is behind this Toolkit, and the update pull request already
// open for it, for `toolkit governance` and `programme-update` (toolkit-governance.cjs). Reads only; the one
// rule for what an update holds is toolkit-governance-summary.cjs programmeUpdate.

const bindingCache = require('./toolkit-governance-binding.cjs');
const cleanupRoute = require('./toolkit-governance-cleanup.cjs');
const governance = require('./toolkit-governance-state.cjs');
const summary = require('./toolkit-governance-summary.cjs');

// Whether an open programme file update (its head's programme file `text`) still sets less than this
// Toolkit derives, by the one rule (toolkit-governance-summary.cjs programmeUpdate). A head that cannot
// be read or parsed is not judged behind: the update stays the step, as before. Nor is one a newer
// Toolkit made (its min_toolkit above this release, or one this release cannot compare): raising
// rewrites min_toolkit to this release's target, which would lower it. One at or above the target (the
// newest release older copies must update to) is not behind either, so it stays the step.
function openBehind(text, { running, branchChecks, ownChecks, keyReadable }) {
  let binding = null;
  try { binding = typeof text === 'string' ? JSON.parse(text.replace(/^\uFEFF/, '')) : null; } catch { binding = null; }
  if (!binding || typeof binding !== 'object') return false;
  if (Object.hasOwn(binding, 'min_toolkit')) {
    let newer = true;
    try { newer = require('./toolkit-version.cjs').compareVersions(String(binding.min_toolkit), String(running)) > 0; } catch { newer = true; }
    if (newer) return false;
  }
  return Boolean(summary.programmeUpdate({ binding, running, branchChecks, ownChecks, keyReadable }));
}

// Whether the merged programme file is behind this Toolkit (toolkit-governance-summary.cjs
// programmeUpdate), from a fresh read only: { offer, open } (an update pull request already open),
// { offer: null, open: null, refresh } (it waits for Toolkit's refresh pull request), or null. Reads
// the default branch's protection (never in tests without a reader). With task auto-merge on,
// `task_auto_merge` is true, and an open update that only raises min_toolkit carries `lands`: the
// controller lands it with no merge card (the merge hold's own rule, minToolkitRaise), so it is
// never the owner's step (PR 1774's owner test, 4 December 2026).
function mergedUpdate(state, merged, read, { registryOptions, readProtection, protectionGiven = false, switchTransport = null }) {
  if (!merged || !read?.fresh || !state.root || !state.repository) return null;
  let running = null;
  try { running = require('./toolkit-version.cjs').readToolkitVersion(); } catch { running = null; }
  let branchChecks = null;
  if (protectionGiven || (registryOptions.testOnly !== true && process.env.TOOLKIT_GOVERNANCE_OFFLINE !== '1')) {
    try { branchChecks = summary.branchRequiredChecks(readProtection(state.repository)); } catch { branchChecks = null; }
  }
  let keyReadable = Object.hasOwn(merged, 'min_toolkit');
  if (!keyReadable) {
    try { const copies = cleanupRoute.sweepCopiesWithoutMinToolkit(state.root); keyReadable = !copies.tooOld.length && !copies.unchecked.length; } catch { keyReadable = false; }
  }
  const ownChecks = summary.mergedOwnChecks(state.root, state.merged?.commit);
  const offer = summary.programmeUpdate({ binding: merged, running, branchChecks, ownChecks, keyReadable });
  if (!offer) return null;
  let open = null;
  if (switchTransport) { try { open = switchTransport.openProgrammeUpdate(state.repository); } catch { open = null; } }
  // One refresh, one binding pull request: while Toolkit's refresh pull request is open and adds a
  // check of Toolkit's own that the update would not list, the update waits for it to land, so the
  // owner never merges two binding pull requests in a row (SQAG, 28 November 2026: one for min_toolkit
  // and checks, then one for personal-data once the guard landed). Listing the check before its
  // workflow is on the default branch would require a check no job produces yet. An update already
  // open stays the step, and says so, since it was made before the refresh added the check.
  let refresh = null;
  if (switchTransport) { try { refresh = switchTransport.openRefresh(state.repository); } catch { refresh = null; } }
  const coming = refresh ? refresh.checks.filter(check => !offer.required_checks.includes(check)) : [];
  const waiting = coming.length ? { number: refresh.number, url: refresh.url, checks: coming } : null;
  if (open && waiting) return { offer, open, refresh: waiting };
  // An open update an older Toolkit made, which still sets less than this one (an older min_toolkit,
  // say): merging it would leave the file behind, so it is never the step. The offer stands as if
  // none were open, and the yes, or programme-update, raises that update in place.
  const autoMerge = governance.mergedSwitches(merged).task === 'after-gates';
  const switched = result => (autoMerge ? { ...result, task_auto_merge: true } : result);
  if (open && openBehind(open.text, { running, branchChecks, ownChecks, keyReadable })) return switched({ offer, open: null, raise: open });
  if (open) {
    // The merged text this computer read, as the update was prepared from (toolkit-governance.cjs #prepareProgrammeUpdate);
    // the merge hold compares the two texts again at merge time.
    let mergedText = null;
    try { mergedText = bindingCache.readBindingCache(governance.readIdentity(state.root), governance.userStateDirectory(registryOptions))?.text ?? null; } catch { mergedText = null; }
    const userHome = registryOptions.testOnly === true ? registryOptions.userHome : undefined;
    const raiseOnly = typeof mergedText === 'string' && typeof open.text === 'string' && require('./toolkit-auto-merge-eligible.cjs').minToolkitRaise(mergedText, open.text, { userHome }) !== null;
    return switched({ offer, open: autoMerge && raiseOnly ? { ...open, lands: true } : open });
  }
  if (waiting) return { offer: null, open: null, refresh: waiting };
  return switched({ offer, open });
}

// How a programme file update lands: the merge hold lets one that only raises min_toolkit through on
// task auto-merge; any other waits for the owner's merge card.
// How a programme file update that only raises min_toolkit lands under task auto-merge: the eligibility
// check for its exact head first, alone, then the merge only on exit 0 (the owner's auto mode rule lets
// the merge through only after that check answered ready in the session; 10 Dec 2026, an update merged
// without it was refused). `pull` is { number, head, base } when known.
function landsLine(pull) {
  const { LandingCommands } = require('./toolkit-landing-commands.cjs');
  const commands = new LandingCommands();
  const head = pull?.head || '<its full head>';
  const number = pull?.number || '<n>';
  return `run ${commands.eligibility({ base: `origin/${pull?.base || '<default branch>'}`, head })} alone (its body saved to that file first) and, on exit 0 only, ${LandingCommands.merge(number, head)} (${LandingCommands.unread}; ${commands.refused(number, head)})`;
}
const RAISE_LANDS = pull => `It only raises min_toolkit, so with task auto-merge on it lands once its checks pass: ${landsLine(pull)}, with one notice to the owner after and no merge card; with it off, the owner merges it with the merge card.`;
const UPDATE_LANDS = pull => `With task auto-merge on, an update that only raises min_toolkit lands once its checks pass: ${landsLine(pull)}, with one notice to the owner after; any other goes to the owner's merge card.`;
// The owner's own words for the same, in the governance setup's summary: what happens, not the commands.
const RAISE_LANDS_OWNER = 'It only raises min_toolkit, so with task auto-merge on it lands once its checks pass, with one notice to the owner after and no merge card; with it off, the owner merges it with the merge card.';

module.exports = Object.freeze({ mergedUpdate, openBehind, UPDATE_LANDS, RAISE_LANDS, RAISE_LANDS_OWNER });
