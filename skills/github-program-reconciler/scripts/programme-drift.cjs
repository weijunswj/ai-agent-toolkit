'use strict';

// Drift findings (pure). When part of a programme falls behind its state, the reconciler says so,
// so no gap waits for someone to notice it by hand. The reconciler gathers the facts of one pass and
// these functions decide. Each finding resolves by itself on the first full pass that no longer sees
// it. A finding names a task, a task page or a PR page; the pass's own report carries the detail.
//
// What the reconciler already reports is not repeated here: a native child that is not on the graph
// is added to it (CHILD_ADDED), an open issue under no registered parent is NEEDS_PLACEMENT, a page
// too large for its write is BODY_TOO_LARGE, and a page the layout holds is PAGE_LAYOUT_HELD.

// The codes and their next steps are rows of the reconciler's finding table (FINDING_CODES).
const DRIFT_CODES = Object.freeze(['CHILD_NOT_NATIVE', 'BLOCKS_MISSING', 'BLOCK_BEHIND', 'PR_NAV_MISSING', 'NEXT_ACTION_STALE']);

// Issues an open task PR names that are not on the graph are read one at a time, at most this many
// per pass; the rest wait for a later pass.
const REFERENCE_READS = 5;

// Findings the same pass raised that already say why a page was not redrawn.
const EXPLAINING_CODES = new Set(['MANAGED_BLOCK_BROKEN', 'PAGE_LAYOUT_HELD', 'BODY_TOO_LARGE', 'BODY_OVER_BUDGET']);

// The state revision a task page was drawn from (the STATUS block's `State revision <n>` line), or
// null when the page shows none. A page drawn at the stored revision shows the stored state, whatever
// Toolkit version drew it: an older look is redrawn by the sweep's rotation, and is not drift.
function drawnRevision(body) {
  const match = /State revision (\d+) \(issue-\d+\.json\)/.exec(String(body || ''));
  return match ? Number(match[1]) : null;
}

// pages: [{ number, block: 'missing' | 'behind' | 'current', planned, explained, holding: [effect kinds] }]
function pageDrift(pages) {
  const findings = [];
  for (const page of pages) {
    if (page.planned || page.explained || page.block === 'current') continue;
    const held = page.holding?.length ? `; held by ${page.holding.join(', ')} left in flight` : '';
    if (page.block === 'missing') findings.push({ code: 'BLOCKS_MISSING', issue: page.number, detail: `the open task page has no generated blocks and none were planned${held}` });
    else findings.push({ code: 'BLOCK_BEHIND', issue: page.number, detail: `the page shows an older state than the stored document and no redraw was planned${held || '; no effect is in flight'}` });
  }
  return findings;
}

// prs: [{ number, nav: 'present' | 'missing' | 'broken', planned }]
function prNavDrift(prs) {
  return prs.filter(pr => pr.nav !== 'present' && !pr.planned)
    .map(pr => ({ code: 'PR_NAV_MISSING', issue: pr.number, detail: pr.nav === 'broken' ? 'the PATH block markers on the PR page are broken, so it is not redrawn' : 'the open task PR has no PATH block and none was planned' }));
}

// The issues open task PRs name that are not on this graph: { number, prs } in issue order.
function referenceCandidates({ references, taskPrs, parentIssue, catalogued, registered, knownPrs }) {
  const list = [];
  for (const [number, prs] of references) {
    const tasks = prs.filter(pr => taskPrs.has(pr));
    if (!tasks.length || number === parentIssue || catalogued.has(number) || registered.has(number) || knownPrs.has(number)) continue;
    list.push({ number, prs: tasks });
  }
  return list.sort((a, b) => a.number - b.number);
}

// candidates: [{ number, prs, facts }] with facts as the reader returns them, or null when unread.
// An open issue under no registered parent is the inventory's NEEDS_PLACEMENT, so only a closed one
// is reported here; an issue under another registered parent belongs to that programme.
function referenceDrift(candidates, { parentIssue, catalogued, registered }) {
  const findings = [];
  for (const { number, prs, facts } of candidates) {
    if (!facts || facts.is_pull_request || facts.state !== 'closed') continue;
    if (facts.parent === parentIssue || catalogued.has(facts.parent) || registered.has(facts.parent)) continue;
    findings.push({ code: 'CHILD_NOT_NATIVE', issue: number, detail: `open task PR ${prs.map(pr => `#${pr}`).join(', ')} names this closed issue, which is not under the programme parent` });
  }
  return findings;
}

// Whether every step was up to date at one of `moments`: each event by then has a step set at it or since, and so does
// the event the finding was raised for (`facts`), listed now or not. Only the newest time each step was set is kept, so
// a moment made by a step that was set once more is not seen: the answer then stands, never the other way round.
function wasClear({ events, facts, setTimes, moments }) {
  const settled = ({ at, job }, moment) => setTimes(job).some(set => set >= Date.parse(at) && set <= moment);
  return moments.some(moment => (!facts || settled(facts, moment)) && events.every(entry => Date.parse(entry.at) > moment || settled(entry, moment)));
}

// What nextActionDrift judges task `number` by: when its next steps were set, and what this pass read to have happened on
// it: the merge of any of its pull requests, its close, a gate's return on any job (`jobs`, its TaskJobs), and each of its open
// pull requests opened or given a review verdict. One a builder at work accounts for (TaskJobs buildsNow; never a bot's or
// a merge train's) is the expected step and no event, until that builder's gate ends. `unread` when one of those reads is
// missing or failed.
function stepEvents(number, doc, observed, jobs) {
  const { MAIN } = require('./programme-jobs.cjs');
  const { botOpened, openerOf } = require('./own-account.cjs');
  const on = name => (name && name !== MAIN ? { job: name } : {});
  const pr = observed.prs.get(number);
  const issue = observed.issues.get(number);
  const seen = observed.prGraph?.discovery?.get(number);
  // The tracked one as this pass read it, and every other the task has: a slice's merge is an event of its own.
  const merged = new Map([...(seen?.complete ? seen.prs || [] : []), ...(pr ? [pr] : [])].filter(entry => entry.merged_at).map(entry => [entry.number, entry.merged_at]));
  const events = [...[...merged].map(([of, at]) => ({ event: 'merge', at, pr: of, ...on(jobs.holding(of)) })), ...(issue?.closed_at ? [{ event: 'close', at: issue.closed_at }] : []),
    ...jobs.views().flatMap(({ name, doc: view }) => view.gate.returns.map(entry => ({ event: 'returned', at: entry.at, ...on(name) })))];
  const listed = observed.prGraph?.openComplete ? observed.prGraph.openListed : null;
  const { boarding, boarding_unread: failed } = observed.openPrs || { boarding_unread: true };
  const own = new Map((seen?.complete ? seen.prs || [] : []).filter(entry => entry.state === 'OPEN').map(entry => [entry.number, on(jobs.holding(entry.number))]));
  const opened = (listed || []).filter(item => own.has(item.number));
  const expected = jobs.buildsNow(opened.map(item => ({ number: item.number, at: item.created_at, builder: Boolean(openerOf(item)) && !botOpened(item) && !item.train?.length })));
  for (const item of opened) if (!expected.has(item.number)) events.push({ event: 'opened', at: item.created_at, pr: item.number, ...own.get(item.number) });
  for (const item of boarding?.posted || []) if (own.has(item.number)) events.push({ event: 'verdict', at: item.at, pr: item.number, ...own.get(item.number) });
  return { events, unread: !issue || !seen?.complete || !Array.isArray(seen.prs) || !listed || Boolean(failed),
    steps: { own: doc.private?.next_action_at || null, atWork: jobs.live().some(({ name }) => name === MAIN), slices: new Map((doc.private?.jobs || []).map(job => [job.name, job.next_action_at || null])) } };
}

// tasks: [{ number, steps, events, open, unread }]. `events` is what happened on the task: [{ event, at, pr?, job? }],
// `job` the slice it happened on. `steps` says when each next action was last set ({ own, slices: Map(name -> time) },
// null or missing for one from before the time was kept, which is never reported on a guess) and `atWork`, whether the
// task's own job has a gate at work. A slice's event is judged by the newer of the slice's step and the task's own; with
// no gate of the task's own at work, its own step is the one `status --issue` shows as next and is judged alone.
// `open` is the task's open finding, if any. Whatever this pass could or could not read, one whose facts are kept stays
// until the step it was raised for is set again; one with none stays through a pass that did not read every event
// (`unread`). So a read that failed, or a pull request that closed since, never reads as a step that is up to date.
// `kept` is the task's unresolved finding, a disposed one too. Its answer lasts until a moment after it when no step was
// stale: what is stale since is a new finding (`cleared`, the `changed_at` judged), whether or not a pass ran at that
// moment (#1808 row 285). With an event unread, only a step set since the answer proves that moment; without that the
// answer is `held`: it and its facts stay as they are for a pass that can tell.
function nextActionDrift(tasks) {
  const { factsText } = require('./programme-finding-facts.cjs');
  const time = value => Date.parse(value ?? '');
  const findings = [];
  for (const { number, steps, events, open = null, kept = open, unread = false } of tasks) {
    const own = time(steps.own), slices = steps.atWork && steps.slices || new Map();
    // When the step a job's events are judged by was set, as far as it is kept: none for a slice with no time of its own.
    const setTimes = job => (!slices.has(job) ? [own] : Number.isFinite(time(slices.get(job))) ? [time(slices.get(job)), own] : []).filter(Number.isFinite);
    const setAt = job => (setTimes(job).length ? Math.max(...setTimes(job)) : NaN);
    const answered = time(kept?.changed_at), facts = kept?.diagnostics;
    const sure = !unread || [null, ...(steps.slices?.keys() || [])].every(job => !(setAt(job) < answered));
    const stale = events.filter(entry => time(entry.at) > setAt(entry.job)).sort((a, b) => time(b.at) - time(a.at));
    if (stale.length) {
      const [latest] = stale;
      const diagnostics = { ...latest, at: new Date(latest.at).toISOString(), set_at: new Date(setAt(latest.job)).toISOString() };
      const clear = kept && wasClear({ events: events.filter(entry => setTimes(entry.job).length), facts, setTimes,
        moments: [...(facts ? [answered] : []), ...[own, ...[...slices.values()].map(time)].filter(at => at > answered)] });
      if (clear && !sure) findings.push({ code: 'NEXT_ACTION_STALE', issue: number, held: true, ...(facts ? { detail: factsText(kept) } : {}) });
      else findings.push({ code: 'NEXT_ACTION_STALE', issue: number, diagnostics, detail: factsText({ code: 'NEXT_ACTION_STALE', diagnostics }), ...(clear ? { cleared: kept.changed_at } : {}) });
      continue;
    }
    if (!open) continue;
    const unset = facts && !(setAt(facts.job) > time(facts.set_at));
    if (unset || !sure) findings.push({ code: 'NEXT_ACTION_STALE', issue: number, ...(unset ? {} : { held: true }), ...(facts ? { detail: factsText(open) } : {}) });
  }
  return findings;
}

// What says a gate moved: its state, its assignment and its returns.
const gateMark = gate => JSON.stringify([gate?.state ?? null, gate?.assignment?.id ?? null, (gate?.returns || []).map(entry => [entry.return_id, entry.consumed, entry.verdict ?? null])]);
// A pass that retired a gate on its merge (programme-landed-gates.cjs) and left the words set no step.
const retiredByMerge = (was, is) => is?.at(-1)?.ended === 'MERGED' && !(was || []).some(entry => entry.ended === 'MERGED' && entry.assignment === is.at(-1).assignment);
const stepMoved = (was, is, wasTrail, isTrail) => was?.next_action !== is.next_action || (gateMark(was.gate) !== gateMark(is.gate) && !retiredByMerge(wasTrail, isTrail));

// Keeps when each next action was last set, in the document's private part, on every write that creates the document,
// changes the action or moves its gate (the command that moves a gate sets its next action too, the same words or not).
// An older document keeps no time until then, so it is never reported as stale on a guess. With `facts` (the readers
// know them), a named job's step (`next_action_at`) and each return's recording (`at`) keep their times as well.
function stampNextAction(previous, next, now, { facts = false } = {}) {
  if (next?.next_action === undefined) return next;
  if (!previous || stepMoved(previous, next, previous.private?.gate_history, next.private?.gate_history)) next.private = { ...(next.private || {}), next_action_at: now };
  if (!facts) return next;
  const before = new Map((previous?.private?.jobs || []).map(job => [job.name, job]));
  const known = new Set([previous?.gate, ...[...before.values()].map(job => job.gate)].flatMap(gate => gate?.returns || []).map(entry => entry.return_id));
  const jobs = (next.private?.jobs || []).map(job => (!before.has(job.name) || stepMoved(before.get(job.name), job, before.get(job.name).history, job.history) ? { ...job, next_action_at: now } : job));
  if (jobs.length) next.private = { ...next.private, jobs };
  for (const gate of [next.gate, ...jobs.map(job => job.gate)]) for (const entry of gate?.returns || []) if (!known.has(entry.return_id) && entry.at === undefined) entry.at = now;
  return next;
}

module.exports = Object.freeze({ drawnRevision, DRIFT_CODES, REFERENCE_READS, EXPLAINING_CODES, pageDrift, prNavDrift, referenceCandidates, referenceDrift, nextActionDrift, stampNextAction, stepEvents });
