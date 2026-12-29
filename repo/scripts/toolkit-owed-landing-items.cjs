'use strict';

// Items the turn-end owed check (toolkit-owed-check-hook.cjs) lists from its live landing read: the round
// cap's holds, pull requests whose head moved past their G2 PASS with no review running, and free build
// slots. It reads only its arguments. A part it could not judge is one of `notes` ({ kind, text }) or, for a moved
// head, of `unfinished` ({ what, cause, why }), for toolkit-owed-unread.cjs.

const { heldWhy } = require('./toolkit-owed-unread.cjs');

const { LANDING, landingText, picksWithout, startPicks } = require('../../skills/github-program-reconciler/scripts/programme-queue-numbers.cjs');

const oneLine = (text, max = 80) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// The pull requests an Assignment id names: its `pr<N>` parts (g2-1808-pr1974).
function assignmentPrs(assignment) {
  return [...String(assignment || '').matchAll(/(?:^|[-_.])pr(\d+)(?=$|[-_.])/gi)].map(match => Number(match[1]));
}

// The moved-head line (#1808, INT-TK421-1703): each pull request the live landing read found with its head
// moved past its last passing review, needing a delta review (`landing.moved`), while no review of that head
// is assigned or running. A review counts when it started after that PASS was written: a G2 this chat
// launched whose brief names the pull request (launchPrs; held ones too, archived ones not), or an open G2
// assignment recorded on this computer (an id starting g2) whose id, or the brief of the launch it was recorded for,
// names pr<N>, or where neither names a pull request, whose task is the one the attention cache's builders give for it
// (one naming another pull request is that one's, such as a train review beside the task's own), or a G2 start for it that waits for the owner's next message (`cover`,
// toolkit-claude-waiting-launches.cjs coverOf, #2069 S2). `covered` holds the `<pr>:<head>` pairs a ready line
// already names, so one pull request is never named twice. A head whose check got no answer (`unread`, why) is
// not known to need one: `unfinished` names it with the two commits to compare by hand, and it is never in `items`.
// `assignmentId` reads the id of an Assignment line (toolkit-owed-ready-line.cjs, which requires this file).
// A head that is only a builder's save (it asks GitHub for no checks) is work half done: it waits for no review, and is
// named for its builder once it has stood for SAVE_MS.
const SAVE_MS = 2 * 60 * 60 * 1000;
function movedHeads({ repository, landing, transcript, recorded, cache, covered, cover, assignmentId, nowMs }) {
  const launchedFor = assignment => transcript.launches.filter(launch => assignmentId(launch.assignment) === assignment).flatMap(launch => launch.prs);
  const items = [];
  const unread = [];
  for (const entry of landing.moved || []) {
    if (covered.has(`${entry.number}:${entry.head}`)) continue;
    const since = Date.parse(entry.at);
    const after = at => !Number.isFinite(since) || at > since;
    const task = (cache?.builders || []).find(builder => builder.pr === entry.number)?.issue ?? null;
    const launched = transcript.launches.some(launch => launch.gate === 'G2' && launch.prs.includes(entry.number) && !transcript.archived.includes(launch.session) && after(launch.at));
    const forThis = ({ assignment, issue }) => { const named = [assignmentPrs(assignment), launchedFor(assignment)].find(prs => prs.length) || []; return named.length ? named.includes(entry.number) : task !== null && issue === task; };
    const assigned = (recorded || []).some(record => !record.closed && /^g2/i.test(record.assignment) && forThis(record) && after(Date.parse(record.at)));
    if (launched || assigned || cover?.review(entry.number, since)) continue;
    // Either way, so a wrong clock never hides one for good.
    if (entry.save !== undefined && Math.abs(nowMs - Date.parse(entry.save)) < SAVE_MS) continue;
    if (entry.unread) { unread.push(entry); continue; }
    const why = entry.carried === false ? 'more than a clean main merge or a version-only bump' : 'the commits since could not be read in full';
    items.push({ key: `moved:${entry.number}:${entry.head}`, section: 'moved', live: true, name: `the recheck of PR #${entry.number}`, ...(task ? { fact: `PR_HEAD_MOVED:${task}` } : {}),
      text: `PR #${entry.number}${task ? ` (#${task})` : ''} moved from its G2 PASS at ${String(entry.from).slice(0, 7)} to ${String(entry.head).slice(0, 7)} (${why}), and no review of that head is assigned or running${entry.save === undefined ? '' : '. That head is only a save with no checks asked for: ask its builder to finish and hand over before any review'}` });
  }
  const unfinished = unread.map(entry => ({ ...entry.unread, what: `whether PR #${entry.number}'s G2 PASS still stands (compare by hand: gh api repos/${repository}/compare/${entry.from}...${entry.head}; assign a delta review unless only merges of main or a version bump came since)` }));
  return { items, unfinished };
}

// A pull request handed over at a head that is only a save (`saves`: the `<pr>:<head>` pairs the live read found) had no
// checks asked for, so its ready line says what is missing.
function sayOnlySaved(items, saves = []) {
  for (const item of items) {
    if (item.section === 'ready' && item.covers?.some(pair => saves.includes(pair))) item.text += '. That head is only a save with no checks asked for: have its builder push an ordinary commit first, and review that head';
  }
}

// The round cap's holds (#1467 S2, #1030 S3, review-cap.cjs), from the live landing read: an open pull
// request whose G2 PASS at its head lists findings that land as rows with no row, or a `then=text` Low
// whose row is not ticked (rows owed), or whose count lines or findings block do not read (invalid), is
// the controller's step this turn, never a builder's fix round. Each stops the turn once per head and set
// of findings. A task page the read could not get is one of `notes`.
function reviewCapItems(landing) {
  const out = { items: [], notes: [] };
  for (const entry of landing.verdicts || []) {
    if (entry.verdict !== 'PASS') continue;
    const at = `PR #${entry.number} at ${String(entry.head).slice(0, 7)}`;
    if (entry.state === 'rows') {
      const unticked = entry.unticked || [];
      const on = entry.tasks.map(task => `#${task}`).join(' or ');
      const missing = entry.unrowed.filter(id => !unticked.includes(id));
      const earlier = entry.unrowed.filter(id => (entry.carried || []).includes(id));
      const parts = [missing.length ? `lists ${missing.join(', ')} with no row on ${on}: add \`- [ ] **PR ${entry.number} G2 <id> (<kind>):** ...\` DONE WHEN rows` : null,
        unticked.length ? `lists ${unticked.join(', ')} (then=text) with ${unticked.length === 1 ? 'its row' : 'their rows'} not ticked on ${on}: fix the pull request body or wording, then tick ${unticked.length === 1 ? 'it' : 'them'}` : null].filter(Boolean);
      out.items.push({ key: `reviewcap:${entry.number}:${entry.head}:rows:${entry.unrowed.join(',')}${unticked.length ? `:unticked:${unticked.join(',')}` : ''}`, section: 'reviewcap', live: true,
        text: `${at}: its round-${entry.round} G2 PASS ${parts.join('; it ')}${earlier.length ? ` (${earlier.join(', ')} from an earlier round's verdict)` : ''}` });
    } else if (entry.state === 'invalid') {
      out.items.push({ key: `reviewcap:${entry.number}:${entry.head}:invalid`, section: 'reviewcap', live: true, text: `${at}: its G2 PASS cannot land: ${oneLine(entry.reason, 200)}` });
    } else if (entry.state === 'unread') {
      out.notes.push({ kind: 'task-page', text: `${at}: ${oneLine(entry.reason, 200)}, so whether ${entry.unrowed.length ? 'its G2 findings have rows' : 'its G2 PASS can land'} was not checked` });
    }
  }
  return out;
}

// Free build slots are owed work (#1467, owner 11 Dec 2026), at a controller's turn end: the open-PR cap (landing-route.cjs OPEN_PR_CAP)
// less the open task work is how many new G1 builds may start now. The work is counted as assign counts it
// (programme-state.cjs buildLoad, landing-route.cjs openPrLoad): the open task pull requests from this turn
// end's live landing read, plus the builds with no PR yet from the attention cache's lanes part (its
// `builds`, programme-state.cjs buildTasks), less the idle pull requests of a task another open task blocks (its
// `blocked`, INT-TK421-1759; a cache without it leaves none out); G0 and fix rounds on an open PR take no slot. Each free slot
// gets one pick, in the order the lanes take them (programme-state.cjs pickOrder), as
// the cache holds them (leaving out a task the sweep
// names to start stacked or whose own pull request waits for the owner's merge card), filled in that order with no
// lane going back to a home (INT-TK1808-9, -10). A task with a chat at work (the cache's `working`) stays in its
// place, named for another conflict-free slice beside its running one, as many as it has. Where a lane cap is set,
// each start needs a free lane (programme-queue-numbers.cjs startPicks). A ready pull request holds only its own task's next build
// (INT-TK1467-1, landing-route.cjs loadReport `held`), so a task it holds is left out of the picks and the rest
// are named beside it. With no free slot nothing is listed. The failure it prevents: on 11 Dec 2026 the check
// named one task while 3 of the then 8 slots sat free, the free count shown only in the landing finder's load
// line. A pick whose start already waits for the owner's next message (`cover`, toolkit-claude-waiting-launches.cjs
// coverOf, #2069 S2) keeps its slot and is named as waiting, never asked for again. `loadReport(builds)` is
// landing-route.cjs loadReport over that count and `liveLanes()` the lane cap. Returns { items, notes, picked };
// `picked` only when it named picks, so the free-lane item, which names a single pick, is left out only then:
// at the cap, or with no pick to name, a merge waiting for the owner's card still names its free lane, which a G0,
// G2 or fix round can take. `governed` are the tasks a governance row waits on that can start
// (governanceStarts): they come before any queue pick (#1546 row 161). `held` are the tasks whose own ready pull request
// waits to land, for the builds to park (nextBuilds).
function freeSlots({ repository, cache, landing, loadReport, liveLanes, cover, governed = [] }) {
  const out = { items: [], notes: [], picked: false, held: [] };
  if (!landing.read || !Array.isArray(landing.open)) return out;
  const builds = cache?.lanes?.builds;
  // A ready pull request holds its own task whether or not the builds with none could be read.
  const report = loadReport(Array.isArray(builds) ? builds : []);
  out.held = report.held;
  if (!Array.isArray(builds)) {
    // A cache with no lanes part at all (NOT_RECORDED: never written by a Toolkit that keeps lanes, or held by
    // the cloud sweep) says nothing, as the free-lane check says nothing until a merge waits; lanes an older
    // Toolkit wrote, or a list its writer could not read, is a note.
    if (!cache?.lanes && (!cache || cache.lanes_unknown === 'NOT_RECORDED')) return out;
    out.notes.push({ kind: 'cache:builds', text: `free build slots were not checked: the attention cache does not hold the builds the open-PR cap counts (${cache?.lanes ? 'an older Toolkit wrote it, or it had more builds than it keeps' : heldWhy(cache?.lanes_unknown)})` });
    return out;
  }
  const free = report.cap - report.count;
  if (free <= 0) return out;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const held = new Set(report.held);
  let live = null;
  try { live = liveLanes(); } catch { live = null; }
  // A free lane goes to a landing first, one for all that can land together: each the picks hold and nobody else does takes one before any build.
  const lands = picksWithout(cache.lanes.picks || [], landing.ownerWait || []).filter(entry => entry.group === LANDING && !governed.includes(entry.issue));
  const lanesFree = Number.isInteger(live) ? Math.max(0, live - cache.lanes.in_use - lands.length) : Infinity;
  const startable = nextBuilds({ cache, landing, held: report.held }).filter(entry => !governed.includes(entry.issue));
  const ahead = governed.filter(issue => !held.has(issue)).slice(0, Math.min(free, lanesFree));
  const chosen = [...ahead, ...startPicks(startable, { lanesFree: lanesFree - ahead.length, limit: free - ahead.length }).map(entry => entry.issue)];
  const running = new Set((cache.lanes.working || []).map(entry => entry.issue));
  const waiting = chosen.filter(issue => cover?.build(issue));
  const picks = chosen.filter(issue => !waiting.includes(issue));
  if (!picks.length) return out;
  const refused = waiting.filter(issue => cover.refused('G0', issue) || cover.refused('G1', issue));
  const queuedUp = waiting.filter(issue => !refused.includes(issue));
  const already = `${queuedUp.length ? `; ${queuedUp.map(issue => `#${issue}`).join(', ')} already wait${queuedUp.length === 1 ? 's' : ''} to start at the owner's next message` : ''}${refused.length ? `; the start of ${refused.map(issue => `#${issue}`).join(', ')} was refused and is held` : ''}`;
  const short = chosen.length < free ? `; ${lanesFree < free ? `only ${plural(lanesFree, 'lane')} free (${plural(cache.lanes.in_use, 'lane')} in use, cap ${live}${lands.length ? `, and ${lands.map(entry => landingText(entry.landing)).join(', then ')} ${lands.length === 1 && lands[0].landing.prs.length === 1 ? 'lands' : 'land'} first` : ''})` : 'no more tasks can start'}` : '';
  const first = picks.filter(issue => ahead.includes(issue));
  const queued = picks.filter(issue => !ahead.includes(issue));
  const governs = first.length ? `${first.map(issue => `#${issue}`).join(', ')} first, as governance waits on ${first.length === 1 ? 'it' : 'them'} (it goes before any queue pick)${queued.length ? ', then ' : ''}` : '';
  const list = issues => issues.map(issue => `#${issue}${running.has(issue) ? ' (another conflict-free slice beside its running one, as many as it has)' : ''}`).join(', then ');
  const owed = queued.filter(issue => startable.some(entry => entry.issue === issue && entry.owed));
  const rest = queued.filter(issue => !owed.includes(issue));
  const lowest = [owed.length ? `${list(owed)} first, as an earlier start skipped ${owed.length === 1 ? 'it' : 'them'} with no chat to open` : '', rest.length ? `fill in the order lanes are taken: ${list(rest)}` : ''].filter(Boolean).join(', then ');
  out.items.push({ key: `slots:${picks.join(',')}:${report.count}`, section: 'slots', daily: true, live: true, name: `the next gate of ${picks.map(issue => `#${issue}`).join(', ')}`,
    text: `${report.line}. ${plural(free, 'build slot')} free: ${governs}${lowest} (a task that waits or is a controller chore is skipped${held.size ? `, and so is one whose own ready PR waits to land` : ''})${already}${short}` });
  out.picked = true;
  return out;
}

// The cache's picks a build or plan may be named for, in the order they are taken: never a task whose earlier work is not
// finished (its own pull request waits to land, a landing or `held`, or its own waits for the owner's merge card), nor one the
// sweep names to start stacked. None while the open pull requests were not read, since that cannot be told then.
function nextBuilds({ cache, landing, held = [] }) {
  if (!landing.read) return [];
  const { waiting, stacked } = aside({ cache, landing, held });
  return (cache?.lanes?.picks || []).filter(entry => entry.group !== LANDING && !stacked.includes(entry.issue) && !waiting.includes(entry.issue));
}
// The tasks left out of those: `waiting`, whose own pull request waits to land or for the owner's merge card, and
// `stacked`, which the sweep names to start stacked.
function aside({ cache, landing, held = [] }) {
  const stacked = (cache?.net || []).filter(entry => entry.code === 'MERGE_WAIT_IDLE' && ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.issue);
  const owners = (cache?.lanes?.picks || []).filter(entry => (landing.ownerWait || []).includes(entry.pr)).map(entry => entry.issue);
  return { waiting: [...held, ...owners], stacked };
}

module.exports = Object.freeze({ aside, assignmentPrs, freeSlots, movedHeads, nextBuilds, oneLine, reviewCapItems, sayOnlySaved });
