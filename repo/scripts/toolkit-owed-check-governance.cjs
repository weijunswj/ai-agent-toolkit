'use strict';

// The owed check's entries about the governance files on this computer, for a controller's session
// (repo/scripts/toolkit-owed-check-hook.cjs): governance rows a table could not read, and the merged
// programme file behind this Toolkit. Local files only; each returns the hook's owed-list items.

// The governance rows not read (INT-TK421-1527): one entry naming them, a new stop whenever the set
// changes or stops being read again, and again daily while it stays. Local read only; none saved or unreadable lists nothing.
function unreadRows(repository, deps) {
  const found = require('./toolkit-governance-parts.cjs').unreadOf(deps.home ? { userHome: deps.home, testOnly: true } : {}, repository);
  if (!found) return [];
  const names = found.unread.map(item => require('./toolkit-governance-table.cjs').NAME[item.key] || item.key);
  const whys = [...new Set(found.unread.map(item => item.why))].join('; ');
  return [{ key: `unread:${found.unread.map(item => item.key).join(',')}:${found.since ?? ''}`, section: 'unread', read: 'local', daily: true,
    text: `${names.join(', ')} on ${repository}: ${whys}${found.since ? ` (since ${found.since.slice(0, 16)}Z)` : ''}` }];
}

// The items a governance table here handed to the controller (#1808 row 132): one entry each, naming
// its task where the table did, until a table reads the row current; a new stop when one changes.
// Local read only; none saved or unreadable lists nothing.
function controllerItems(repository, deps) {
  const found = require('./toolkit-governance-parts.cjs').owedOf(deps.home ? { userHome: deps.home, testOnly: true } : {}, repository);
  if (!found) return [];
  return found.owed.map(item => ({ key: `controllerfix:${item.label}:${item.who}`, section: 'controllerfix', daily: true, text: `${item.label} on ${repository}: ${item.who}` }));
}

// The tasks those items name (`task #n`), lowest first: work a governance row waits on takes the next lane
// before any queue pick (#1546 row 161: a task governance filed has no queue number, so the
// pick order never reached it).
function governanceTasks(repository, deps) {
  const found = require('./toolkit-governance-parts.cjs').owedOf(deps.home ? { userHome: deps.home, testOnly: true } : {}, repository);
  if (!found) return [];
  return [...new Set(found.owed.flatMap(item => [...item.who.matchAll(/#(\d+)\b/g)].map(match => Number(match[1]))))].filter(issue => Number.isSafeInteger(issue) && issue > 0).sort((a, b) => a - b);
}

// The tasks a governance row waits on (governanceTasks) that can start:
// none of their chats at work and no build at work. With the working chats or builds not
// known, none is named, since one may already be at work (#1546 row 161).
function governanceStarts(cache, tasks) {
  const working = cache?.lanes?.working;
  const builds = cache?.lanes?.builds;
  if (!tasks.length || !Array.isArray(working) || !Array.isArray(builds)) return [];
  const busy = new Set([...working, ...builds].map(entry => entry.issue));
  return tasks.filter(issue => !busy.has(issue));
}

// Governance setup goes first (#1546 row 161, INT-TK421-1768): with every lane in use, a gate gives its lane to the task
// a governance row waits on. A lane is held only while work moves, so interrupting a gate frees its lane unless other work of
// its pull request goes on, such as its checks (the cache's `frees`): of those that do the one with the highest queue number is named, its chat keeping
// its context for the assignment that goes on from there. With none, the entry says so and what does start the
// governance gate (#1808 row 218). Lanes that cannot be read are the free-lane check's note. `liveLanes` reads the lane cap.
// A task another open task blocks with nobody at work on it (the cache's `blocked`) is left out: it takes no lane.
// A lane already paused for that task (`paused`, toolkit-owed-check-paused.cjs) is enough: no second one is named.
function governancePause({ cache, governed, liveLanes, paused = [], landing = {}, cover, here }) {
  if (!governed.length || !cache?.lanes || paused.some(entry => entry.for === governed[0])) return [];
  let live = null;
  try { live = liveLanes(); } catch { live = null; }
  if (!Number.isInteger(live)) return [];
  const { lanesNow, lanesText } = require('./toolkit-owed-landing-items.cjs'), now = lanesNow({ cache, landing, cover, live, here });
  if (!now || now.open > 0) return [];
  const task = governed[0];
  const item = (which, step) => [{ key: `govpause:${task}:${which}`, section: 'govpause', daily: true, live: true,
    text: `every lane is in use (${lanesText(now, live, 'lane')}) while governance waits on #${task}: ${step}` }];
  const blocked = new Set((cache.lanes.blocked || []).map(entry => entry.issue));
  const others = cache.lanes.working.filter(entry => !governed.includes(entry.issue) && !blocked.has(entry.issue));
  const free = others.filter(entry => entry.frees);
  const then = `start #${task}'s gate in its lane, and assign the interrupted gate again once #${task}'s gate is done`;
  if (others.some(entry => entry.frees === null) || free.some(entry => entry.queue === null)) {
    return item('unknown', `interrupt the gate that has the highest queue number (not every working gate's lane or queue number is known here, so show --queue names it), ${then}`);
  }
  if (!free.length) return item('none', `no pause or interrupt of a gate frees a lane now, as checks still run on each pull request. #${task}'s gate starts once one of them is done, or the owner raises the cap (toolkit governance, Live lanes)`);
  const top = free.reduce((best, entry) => (entry.queue > best.queue ? entry : best));
  return item(top.issue, `interrupt #${top.issue}'s gate on slice ${top.frees}, the one with the highest queue number (${top.queue}) whose lane an interrupt frees, ${then}`);
}

// The programme file behind this Toolkit (INT-TK421-1531): the merged programme file, from this
// computer's cache of it, compared with the release this check runs from, with setup's own rule
// (toolkit-governance-summary.cjs programmeUpdate) moving min_toolkit up to the newest release older
// copies must update to (INT-TK421-1542: a release without that CHANGELOG section moves nothing), and
// adding what a newer release derives from an answer already given (Dependabot following
// the auto-merge answer). It lists one entry naming what the update changes; the controller opens the
// pull request with `toolkit-governance.cjs programme-update`, which applies the same rule. An auto-merge
// answer never given is the owner's: its own entry says to ask once, and the update never holds it.
// Nothing is stored: an entry goes once the merged file holds it, and a later release that older copies
// must update to lists it again. No programme file, governance off or anything unreadable lists nothing,
// and a file with no min_toolkit gets no update entry (setup decides whether its pinned copies can read
// the key). Local files only: the CHANGELOG this copy ships names the releases older copies must update to.
// The failure this prevents: a governed repository's programme file stays at an old min_toolkit for good,
// since nothing but the owner typing toolkit governance ever offered the update.
function programmeBehind(root, deps) {
  try {
    const read = (deps.mergedBindingRead || require('./toolkit-governance-state.cjs').mergedBindingRead)(root, deps.home ? { userHome: deps.home, testOnly: true } : {});
    const binding = read?.binding;
    if (!binding || binding.governance !== 'enabled') return [];
    const items = [];
    // An owner choice is never derived: an auto-merge answer never given is asked once, in this chat.
    if (!['after-gates', 'off'].includes(binding.task_prs?.auto_merge)) {
      items.push({ key: 'behind:choice:auto-merge', section: 'behind', daily: false, text: 'the merged programme file holds no auto-merge answer: ask the owner once, on or off' });
    }
    if (!Object.hasOwn(binding, 'min_toolkit')) return items;
    const running = deps.runningVersion || require('./toolkit-version.cjs').TOOLKIT_VERSION;
    const needed = deps.neededRelease ? deps.neededRelease(running) : undefined;
    const update = require('./toolkit-governance-summary.cjs').programmeUpdate({ binding, running, needed });
    if (!update) return items;
    const words = require('./toolkit-governance-proposal.cjs').updateWords(update);
    // The release it falls behind: the one min_toolkit moves to, which is this copy's own only while no
    // newer release went without the section.
    const target = update.min_toolkit?.to || running;
    const why = target === running ? '' : ` (the newest release older copies must update to; this copy is ${running})`;
    return [{ key: `behind:${update.min_toolkit?.to || ''}:${update.dependency_updates ? JSON.stringify(update.dependency_updates) : ''}`, section: 'behind', daily: false,
      text: `the merged programme file is behind Toolkit ${target}${why}: the update ${words}` }, ...items];
  } catch { return []; }
}

module.exports = Object.freeze({ unreadRows, controllerItems, governanceTasks, governanceStarts, governancePause, programmeBehind });
