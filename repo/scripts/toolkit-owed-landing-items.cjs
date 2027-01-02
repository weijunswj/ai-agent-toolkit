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
// The name of the live read whether a moved pull request's G2 PASS still stands.
const stillStands = number => `stands:${number}`;
const LANES_UNREAD = 'this computer\'s controller settings file for this repository cannot be used, so free lanes were not checked (toolkit-controller-settings.cjs show --here says what is wrong with it)';
function movedHeads({ repository, landing, transcript, archived, recorded, cache, covered, cover, assignmentId, nowMs }) {
  const launchedFor = assignment => transcript.launches.filter(launch => assignmentId(launch.assignment) === assignment).flatMap(launch => launch.prs);
  const items = [];
  const unread = [];
  for (const entry of landing.moved || []) {
    if (covered.has(`${entry.number}:${entry.head}`)) continue;
    const since = Date.parse(entry.at);
    const after = at => !Number.isFinite(since) || at > since;
    const task = (cache?.builders || []).find(builder => builder.pr === entry.number)?.issue ?? null;
    const launched = transcript.launches.some(launch => launch.gate === 'G2' && launch.prs.includes(entry.number) && !archived.has(launch.session) && after(launch.at));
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
  const unfinished = unread.map(entry => ({ ...entry.unread, name: stillStands(entry.number), what: `whether PR #${entry.number}'s G2 PASS still stands (compare by hand: gh api repos/${repository}/compare/${entry.from}...${entry.head}; assign a delta review unless only merges of main or a version bump came since)` }));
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

// The lanes now and what wants one, as a start counts them (programme-lane-limit.cjs), for everything a turn end says of free lanes. The attention
// cache (`cache.lanes`, which holds some) has the facts and the picks of the last pass, each task's own as the last accepted write left them; this
// counts them (LaneCount) together with what only this computer knows now: the landing steps here (`here.marks`, LandingMarks read), a start recorded here
// (`here.recorded`) that the cache does not show yet, and the starts that wait for the owner's next message (`cover`), each of which takes one free lane whatever
// its task, unless it is on a pull request that moves or that a job stands for. `live` is the lane cap. Null where a fact is missing, so how many are in use is not known. Returns { inUse, open, free, starts, begun, picks, lands, stands }: `begun` are the tasks such a start is for, never named to start again, `open` lanes hold nothing, `free` are those left for new
// work once each landing that can go on and each start that waits has one, and `stands` names the free lanes, the waiting starts and the tasks governance waits on (`governed`), for a recorded wait.
// The failure it prevents: a start, a landing step and a refused start each took a lane that the turn end went on calling free (1 Jan 2027).
function lanesNow({ cache, landing, cover, live, governed = [], here: { marks = { steps: [], waits: [] }, recorded = [] } = {} }) {
  const { LandingMarks } = require('../../skills/github-program-reconciler/scripts/programme-landing-marks.cjs'), { LaneCount } = require('../../skills/github-program-reconciler/scripts/programme-lane-cycles.cjs');
  const { lanes, lanes_as_of: asOf } = cache;
  if (!lanes.work) return null;
  const count = new LaneCount(lanes.work), lanesOf = steps => count.of(steps).lanes;
  const seen = issue => Math.max(...[asOf, ...(lanes.patched ?? []).filter(entry => entry.issue === issue).map(({ at }) => at)].map(at => Date.parse(at ?? 0)));
  // Each start is counted after those before it, as one more piece on the pull requests it names, a review that names none on its task's.
  const under = LandingMarks.landings(marks.steps), before = lanesOf(under);
  const known = ({ assignment, task, prs = [] }) => {
    const own = lanes.work.find(({ issue }) => issue === task), bare = /^g2/i.test(assignment ?? '') && !prs.length, held = lanesOf(under);
    if (lanes.work.some(({ jobs }) => jobs.some(job => assignment && job.assignment === assignment)) || (bare && own?.jobs.some(({ moves }) => moves))) return true;
    under.push({ prs: bare ? own?.pulls.map(({ pr }) => pr).filter(number => count.works(task, number)) ?? [] : prs });
    return lanesOf(under) === held;
  };
  const unseen = (recorded ?? []).filter(({ issue, assignment, closed, at }) => !closed && Date.parse(at) > seen(issue) && !known({ assignment, task: issue, prs: assignmentPrs(assignment) }));
  const inUse = before + unseen.length, open = live - inUse;
  const starts = cover?.lanes(start => unseen.some(({ assignment }) => assignment === start.assignment) || known(start)) ?? [];
  const line = lanes.prs ? LandingMarks.line(marks.waits, new Set(lanes.prs)) : [];
  const picks = picksWithout(LandingMarks.inLine(lanes.picks, line, marks.steps.flatMap(({ prs }) => prs)), landing.ownerWait || []), lands = picks.filter(({ group }) => group === LANDING);
  const aside = new Set((cache.held_landings || []).map(({ pr, head }) => `${pr}:${head}`)), kept = ({ pr: number }) => !(landing.open || []).some(pr => pr.number === number && (pr.draft || aside.has(`${number}:${pr.head_sha}`)));
  // A start on a pull request that wants to land is that landing's next step, so the two take one lane.
  const wanted = lands.filter(pick => (pick.landing?.prs ?? [pick]).some(kept)), onIts = ({ prs }) => wanted.some(pick => (pick.landing?.prs ?? [pick]).some(({ pr }) => prs.includes(pr)));
  const free = Math.max(0, open - wanted.length - starts.filter(start => !onIts(start)).length);
  const begun = new Set([...unseen.map(({ issue }) => issue), ...starts.filter(({ gate }) => gate !== 'G2').map(({ task }) => task)]);
  return { inUse, open, free, starts, begun, picks, lands, stands: `lanes:${free}:${starts.map(({ assignment, title }) => assignment || title).sort().join(',')}:${governed.join(',')}` };
}
// The lanes in use and the cap in words, with the lanes that waiting starts take.
const lanesText = ({ inUse, starts }, live, unit = '') => `${inUse}${unit && ` ${unit}${inUse === 1 ? '' : 's'}`} in use${starts.length ? ` and ${starts.length} for ${starts.length === 1 ? 'a start that waits' : 'starts that wait'}` : ''}, cap ${live}`;

// Free lanes are owed work (#1467, owner 11 Dec 2026), at a controller's turn end: the lanes free for plans and builds (lanesNow)
// are how many may start now. Each free lane gets one pick, in the order the lanes take them
// (programme-state.cjs pickOrder), as the cache holds them (leaving out a task the sweep names to start stacked or whose own
// pull request waits for the owner's merge card), with no lane going back to a home (INT-TK1808-9, -10). A task with a chat at
// work (the cache's `working`) stays in its place, named for another conflict-free slice beside its open work, as many as it
// has. A ready pull request holds only its own task's next build (INT-TK1467-1, landing-route.cjs readyReport `held`), so a
// task it holds is left out of the picks and the rest are named beside it. No other number limits builds (INT-TK1808-6). With
// no free lane nothing is listed. The failure it prevents: on 11 Dec 2026 the check named one task while 3 lanes sat free.
// A start that waits for the owner's next message (`cover`, toolkit-claude-waiting-launches.cjs coverOf, #2069 S2) keeps its lane and is
// named as waiting, never asked for again; a parked one keeps the lane of its own task's pick, and one the owner said No to keeps none. `report` is landing-route.cjs readyReport and
// `liveLanes()` the lane cap. Returns { items, notes, picked }; `picked` only when it named picks, so the free-lane item,
// which names a single pick, is left out only then. `governed` are the tasks a governance row waits on that can start
// (governanceStarts): they come before any queue pick (#1546 row 161). `held` are the tasks whose own ready pull request
// waits to land, for the builds to park (nextBuilds). Where landings take every free lane, or nothing else can start, the item
// names those the ready items do not (`lands`): one that needs a repair stood there for a day with no word.
function freeSlots({ cache, landing, report, liveLanes, cover, governed = [], here }) {
  const out = { items: [], notes: [], picked: false, held: [] };
  if (!landing.read || !Array.isArray(landing.open)) return out;
  // A ready pull request holds its own task whether or not the lanes could be read.
  out.held = report().held;
  // A cache with no lanes part at all (NOT_RECORDED: never written by a Toolkit that keeps lanes, or held by the cloud
  // sweep) says nothing, as the free-lane check says nothing until a merge waits; lanes its writer could not read are a note.
  if (!cache?.lanes) {
    if (cache && cache.lanes_unknown !== 'NOT_RECORDED') out.notes.push({ kind: 'cache:lanes', text: lanesNotHeld(cache.lanes_unknown) });
    return out;
  }
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const held = new Set(out.held);
  const ahead = governed.filter(issue => !held.has(issue));
  const startable = nextBuilds({ cache, landing, held: out.held }).filter(entry => !governed.includes(entry.issue));
  let live = null;
  try { live = liveLanes(); } catch { live = null; }
  const now = lanesNow({ cache, landing, cover, live: live ?? 0, governed, here });
  if (!now) return out;
  const { open, free, inUse } = now;
  const lands = now.lands.filter(entry => !governed.includes(entry.issue));
  const said = new Set((landing.items || []).map(item => item.pr)), repairs = lands.filter(entry => !entry.landing.prs.every(({ pr }) => said.has(pr)));
  if (!ahead.length && !startable.length && !repairs.length) return out;
  if (!Number.isInteger(live)) {
    out.notes.push({ kind: 'settings', text: LANES_UNREAD });
    return out;
  }
  const running = new Set([...(cache.lanes.working || []), ...startable.filter(entry => entry.more)].map(entry => entry.issue));
  const declined = issue => Boolean(cover?.build(issue) && (cover.refused('G0', issue) || cover.refused('G1', issue)));
  const chosen = startPicks([...ahead, ...startable.map(entry => entry.issue)].filter(issue => !now.begun.has(issue)).map(issue => ({ issue, more: running.has(issue) || declined(issue) })), { lanesFree: free }).map(entry => entry.issue);
  const waiting = chosen.filter(issue => cover?.build(issue));
  const picks = chosen.filter(issue => !waiting.includes(issue));
  if (!picks.length) {
    const named = lands.slice(0, Math.max(0, open)).filter(entry => repairs.includes(entry));
    if (!named.length) return out;
    out.items.push({ key: `slots:land:${named.map(entry => entry.landing.prs.map(({ pr }) => pr)).join(',')}:${inUse}`, section: 'slots', daily: true, live: true, lands: named.length, name: `the landing of ${named.map(entry => landingText(entry.landing)).join(', then of ')}`,
      text: `${plural(open, 'lane')} free (${lanesText(now, live)}): ${named.map(entry => `land ${landingText(entry.landing)}`).join(', then ')} before any new gate` });
    out.picked = true;
    return out;
  }
  const refused = waiting.filter(declined);
  const queuedUp = [...now.starts.map(({ task, title }) => (task === null ? `"${oneLine(title)}"` : `#${task}`)), ...waiting.filter(issue => !refused.includes(issue)).map(issue => `#${issue}`)];
  const already = `${queuedUp.length ? `; ${[...new Set(queuedUp)].join(', ')} already wait${queuedUp.length === 1 ? 's' : ''} to start at the owner's next message` : ''}${refused.length ? `; the start of ${refused.map(issue => `#${issue}`).join(', ')} was refused and is held` : ''}`;
  const landsFirst = lands.length ? `, and ${lands.map(entry => landingText(entry.landing)).join(', then ')} ${lands.length === 1 && lands[0].landing.prs.length === 1 ? 'lands' : 'land'} first` : '';
  const first = picks.filter(issue => ahead.includes(issue));
  const queued = picks.filter(issue => !ahead.includes(issue));
  const governs = first.length ? `${first.map(issue => `#${issue}`).join(', ')} first, as governance waits on ${first.length === 1 ? 'it' : 'them'} (it goes before any queue pick)${queued.length ? ', then ' : ''}` : '';
  const list = issues => issues.map(issue => `#${issue}${running.has(issue) ? ' (another conflict-free slice beside its open work, as many as it has)' : ''}`).join(', then ');
  const owed = queued.filter(issue => startable.some(entry => entry.issue === issue && entry.owed));
  const rest = queued.filter(issue => !owed.includes(issue));
  const lowest = [owed.length ? `${list(owed)} first, as an earlier start skipped ${owed.length === 1 ? 'it' : 'them'} with no chat to open` : '', rest.length ? `fill in the order lanes are taken: ${list(rest)}` : ''].filter(Boolean).join(', then ');
  out.items.push({ key: `slots:${picks.join(',')}:${inUse}:${now.stands}`, stands: now.stands, section: 'slots', daily: true, live: true, name: `the next gate of ${picks.map(issue => `#${issue}`).join(', ')}`,
    text: `${plural(free, 'lane')} free (${lanesText(now, live)}${landsFirst}): ${governs}${lowest} (a task that waits or is a controller chore is skipped${held.size ? `, and so is one whose own ready PR waits to land` : ''})${already}${chosen.length < free ? '; no more tasks can start' : ''}${held.size ? `; ${report().line}` : ''}` });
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

// What both free-lane reads (freeSlots, the hook's freeLanes) say where the cache holds no lanes, so it is said once.
const lanesNotHeld = why => `free lanes were not checked: the attention cache does not hold the lanes in use (${heldWhy(why)})`;

module.exports = Object.freeze({ LANES_UNREAD, lanesNotHeld, aside, assignmentPrs, freeSlots, lanesNow, lanesText, movedHeads, nextBuilds, oneLine, reviewCapItems, sayOnlySaved, stillStands });
