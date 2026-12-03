'use strict';

// Gates that skipped the one recording path (assign, then bind or return --record, then
// return --consume), and accepted plans nobody builds: the sweep's GATE_UNRECORDED and
// PLAN_WITHOUT_BUILD judgements. Evidence in, findings out; it reads nothing and records no gate.
//
// GATE_UNRECORDED counts only evidence from after the check started (`since`, the parent's
// private.gate_check_since, set by the first pass that ran it), so older gaps are never raised:
// - G2 (a review or recheck): a `Toolkit-G2:` verdict from an account that can write here, on one of
//   the task's open pull requests, written after `since`, at a head H, while no G2 is live on the task
//   and its state records no review verdict at H. Its head is H.
// - G1: one of the task's open pull requests opened after `since` while the task has never had a G1
//   (not its gate, not in its gate trail or gate sessions).
// - G0: the task's handover file names a plan while the task, opened after `since`, has never had a G0.
// The kind is the gate (G0, G1, G2), so a disposed finding comes back only for new evidence (another
// head for a G2). It resolves once the gate is on record.
//
// PLAN_WITHOUT_BUILD: an ACTIVE task whose G0 was consumed ACCEPT, with no assignment since, more than
// PLAN_WITHOUT_BUILD_HOURS after the acceptance (its gate trail time, else private.plan_seen_at, the
// first pass that saw an acceptance with no time).

const PLAN_WITHOUT_BUILD_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
const LIVE_GATE_STATES = Object.freeze(['ASSIGNED', 'ACTIVE', 'SUBMITTED', 'WAITING_OWNER']);
const FINISHED_CLASSES = Object.freeze(['COMPLETED', 'RETIRED']);
const short = sha => String(sha || '').slice(0, 7);
const list = value => (Array.isArray(value) ? value : []);

// Whether the task has ever had a gate of `role`: its gate now, its gate trail or its gate sessions.
function hadRole(doc, role) {
  return doc?.gate?.role === role || doc?.gate?.assignment?.role === role
    || list(doc?.private?.gate_history).some(entry => entry?.role === role)
    || list(doc?.private?.gate_sessions).some(entry => entry?.role === role);
}

// The pull request numbers the task's state knows.
function taskPrs(doc) {
  return new Set([doc?.pr, ...list(doc?.prs)].map(pr => pr?.number).filter(Number.isInteger));
}

// The accepted plan an ACTIVE task holds with no assignment since: { at } (the acceptance time from the
// gate trail, or null for one consumed before the trail kept times), or null.
function acceptedPlan(doc) {
  const gate = doc?.gate;
  if (doc?.lifecycle !== 'ACTIVE' || gate?.role !== 'G0' || gate.state !== 'RETIRED' || !gate.assignment?.id) return null;
  const entry = list(doc.private?.gate_history).findLast(item => item?.assignment === gate.assignment.id && item.verdict === 'ACCEPT'
    && ['CONSUMED', 'OWNER_ANSWERED'].includes(item.ended));
  if (!entry) return null;
  return { at: typeof entry.at === 'string' && Number.isFinite(Date.parse(entry.at)) ? entry.at : null };
}

// The findings for the tasks given. `evidence` holds what the pass read, each null when it was not read:
// `verdicts` [{ number, head, verdict, at }] (every writer verdict per open pull request, newest per
// head), `prs` [{ number, created_at }] (the open pull requests), `plans` Map(issue -> plan link).
// `issues` maps a task to its GitHub issue ({ state, created_at }) where the pass read it.
function gateGaps({ outcomes, docs, issues = new Map(), since, now, evidence = {} }) {
  const findings = [];
  const from = Date.parse(since || '');
  const at = Date.parse(now);
  for (const outcome of list(outcomes)) {
    const doc = docs.get(outcome.issue);
    const issue = issues.get(outcome.issue);
    if (!doc || FINISHED_CLASSES.includes(outcome.class) || issue?.state === 'closed') continue;
    const plan = acceptedPlan(doc);
    const accepted = Date.parse(plan?.at || doc.private?.plan_seen_at || '');
    if (plan && Number.isFinite(accepted) && at - accepted > PLAN_WITHOUT_BUILD_HOURS * HOUR_MS) {
      findings.push({ code: 'PLAN_WITHOUT_BUILD', issue: outcome.issue,
        detail: `its G0 plan was accepted ${plan.at ? 'at' : 'first seen at'} ${new Date(accepted).toISOString().slice(0, 16)}Z and no G1 has been assigned since` });
    }
    if (!Number.isFinite(from)) continue;
    const prs = taskPrs(doc);
    const g2Live = doc.gate?.role === 'G2' && LIVE_GATE_STATES.includes(doc.gate.state);
    const reviewed = new Set(list(doc.review?.verdicts).map(entry => entry?.head));
    const heads = new Set();
    for (const verdict of list(evidence.verdicts)) {
      if (!prs.has(verdict.number) || g2Live || reviewed.has(verdict.head) || heads.has(verdict.head) || !(Date.parse(verdict.at) > from)) continue;
      heads.add(verdict.head);
      findings.push({ code: 'GATE_UNRECORDED', issue: outcome.issue, head: verdict.head, kind: 'G2',
        detail: `a G2 ${verdict.verdict} at ${short(verdict.head)} on PR #${verdict.number} is not on record for this task` });
    }
    const opened = list(evidence.prs).filter(pr => prs.has(pr.number) && Date.parse(pr.created_at) > from);
    if (opened.length && !hadRole(doc, 'G1')) {
      findings.push({ code: 'GATE_UNRECORDED', issue: outcome.issue, kind: 'G1',
        detail: `PR ${opened.map(pr => `#${pr.number}`).join(', ')} opened with no G1 on record for this task` });
    }
    const link = evidence.plans?.get(outcome.issue);
    if (link && Date.parse(issue?.created_at) > from && !hadRole(doc, 'G0')) {
      findings.push({ code: 'GATE_UNRECORDED', issue: outcome.issue, kind: 'G0', detail: `its handover file names a plan (${link}) with no G0 on record for this task` });
    }
  }
  return findings;
}

module.exports = Object.freeze({ PLAN_WITHOUT_BUILD_HOURS, hadRole, acceptedPlan, gateGaps });
