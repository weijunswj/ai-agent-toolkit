'use strict';

// Landing route: how the ready pull requests land right now, under the owner's landing rule
// (INT-TK421-1443 and -1444: if main can merge, merge; if it cannot, make or board a train; if a train
// fails, split). It is the one home of that rule: the merge-train finder (`toolkit-merge-train.cjs find`)
// builds its manifest from it, and attention builds its ready-pull-request findings from it. Pure: it
// reads only what it is given, and it never reads GitHub.
//
// The rule, by main's state:
//   - Main free (its required checks done, nothing landing), no open train: one ready pull request
//     merges alone (LAND_ALONE); two or more ready at once go as one train on main (TRAIN_NEW).
//   - Main busy with its required checks after a merge, no open train: even one ready pull request
//     starts a train on main (TRAIN_NEW); later ready ones board it.
//   - A lone landing in flight (an open pull request that carries its own version bump, with a required
//     check still running at its head), no open train: main is busy, but a train built now would sit on
//     the old main and fight that landing over one version. The ready ones wait for it (WAIT_FOR) and
//     start the next train once it merges. Once its checks are done main counts as free again, so a
//     merge waiting only for the owner's card holds nothing.
//   - An open train: the last train in the queue (the newest at the end of a chain) takes joiners
//     (JOIN) while it waits behind another train, or, at the front, while main's required checks run.
//     It is closed to joiners once they finish, once a boarding failed (a member ejected after red CI,
//     or a joiner or member dropped for a conflict: the train body's `Ejected:` lines and `### Ejected`
//     conflict rows, or an `Ejected:` line in a writer's comment on the train pull request, posted at
//     once because its body is not edited while its CI runs), or with `nextTrain`: the ready ones then
//     start the next train behind it (STACK_ONTO). A full train boards none and the rest start the next train (`later`).
//   - With an open train, a lone landing in flight is not looked at: the train rules hold (a rare case).
//
//   landingRoute({ branch, mainRunning, lone, trains, ready, maxMembers, nextTrain })
//     branch       the default branch's name
//     mainRunning  whether main's required checks are running at its head
//     lone         the pull request numbers landing alone now (see above), any order
//     trains       the open train pull requests, oldest first: { pr, branch, base, head, aboard, closed }
//                  with `aboard` the members it holds and `closed` a failed boarding (failedBoarding)
//     ready        the ready pull request numbers, oldest first
//     maxMembers   a train's cap
//     nextTrain    start the next train behind the last one instead of joining it
//   returns { main, route, tip, others, board, later, wait_for }
//     main      'free', 'running' (main's required checks) or 'lone' (a lone landing in flight)
//     route     NONE (nothing ready), LAND_ALONE, TRAIN_NEW, JOIN, STACK_ONTO or WAIT_FOR
//     tip       the train joined or stacked onto, else null; others: the other chain ends, if any
//     board     the ready pull requests the route takes now; later: the ones left for the next train
//     wait_for  the lone landing waited for (WAIT_FOR only), else null

const { WRITERS } = require('./g2-verdict.cjs');

const ROUTES = Object.freeze(['NONE', 'LAND_ALONE', 'TRAIN_NEW', 'JOIN', 'STACK_ONTO', 'WAIT_FOR']);
// A train's cap: `toolkit-merge-train.cjs build` refuses a seventh member.
const TRAIN_CAP = 6;

// The train new members stack onto: the newest open train no other open train is stacked on, and the
// other chain ends, if any. { tip: null, others: [] } when no train is open.
function stackTip(trains) {
  const bases = new Set(trains.map(entry => entry.base));
  const ends = trains.filter(entry => !bases.has(entry.branch));
  const tip = ends.length ? ends[ends.length - 1] : (trains[trains.length - 1] || null);
  return { tip, others: ends.filter(entry => entry !== tip) };
}

// Whether a train pull request's body records a failed boarding: an `Ejected:` line (a member that
// boarded and left again, after red CI or a failed delta review) or a row of its `### Ejected` table
// whose reason is a conflict with the train (build's or join's). A row for a member already on main
// is not a failure. `comments` are the train pull request's comments (REST `author_association` or
// GraphQL `authorAssociation`): an `Ejected:` line in one from an account that can write here counts
// too, since eject and join have it posted there at once while the body waits for the train's CI.
function failedBoarding(body, comments = []) {
  const ejected = line => /^Ejected: #\d+ /.test(line.trim());
  const writer = comment => WRITERS.includes(comment && (comment.author_association || comment.authorAssociation));
  if ((Array.isArray(comments) ? comments : []).some(comment => writer(comment) && String(comment.body || '').split(/\r?\n/).some(ejected))) return true;
  const lines = String(body || '').split(/\r?\n/).map(line => line.trim());
  if (lines.some(ejected)) return true;
  const start = lines.findIndex(line => /^#{2,3} Ejected$/.test(line));
  if (start < 0) return false;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6} /.test(line)) break;
    const cells = line.split('|').map(cell => cell.trim());
    if (/^#\d+$/.test(cells[1] || '') && /^conflicts with the train\b/.test(cells[3] || '')) return true;
  }
  return false;
}

function landingRoute({ branch, mainRunning = false, lone = [], trains = [], ready = [], maxMembers, nextTrain = false }) {
  if (!Number.isInteger(maxMembers) || maxMembers < 1) throw new TypeError('landingRoute needs a train cap');
  const { tip, others } = stackTip(trains);
  const waiting = tip ? [] : [...new Set(lone)].filter(Number.isInteger).sort((a, b) => a - b);
  const main = waiting.length ? 'lone' : mainRunning ? 'running' : 'free';
  const out = (route, board, later, extra = {}) => ({ main, route, tip: null, others: [], board, later, wait_for: null, ...extra });
  if (!ready.length) return out('NONE', [], []);
  if (waiting.length) return out('WAIT_FOR', [], [...ready], { wait_for: waiting[0] });
  if (!tip) {
    if (ready.length < 2 && main === 'free') return out('LAND_ALONE', [...ready], []);
    return out('TRAIN_NEW', ready.slice(0, maxMembers), ready.slice(maxMembers));
  }
  const open = !nextTrain && !tip.closed && (tip.base !== branch || mainRunning);
  if (open) {
    const room = Math.max(0, maxMembers - (Number.isInteger(tip.aboard) ? tip.aboard : 0));
    return out('JOIN', ready.slice(0, room), ready.slice(room), { tip, others });
  }
  return out('STACK_ONTO', ready.slice(0, maxMembers), ready.slice(maxMembers), { tip, others });
}

// Why a ready landing waits for the owner's merge card rather than the controller's own merge, or []
// when the controller merges it itself (gate rules, task auto-merge): the repository's task auto-merge
// switch is not on (`after-gates`), its scope hits the merge-authority list (`scopeReasons`, from
// toolkit-auto-merge-eligible.cjs eligibility), or a member is RISKY (`risky`: the RISKY members, as
// `#n`). The merge train's land route and attention's idle-lane check both decide "waits for the
// owner" here.
function waitsForOwner({ autoMerge, autoMergeReason = null, scopeReasons = [], risky = [] }) {
  const reasons = [];
  if (autoMerge !== 'after-gates') reasons.push(`task auto-merge is off here${autoMergeReason ? ` (${autoMergeReason})` : ''}`);
  for (const hit of scopeReasons) reasons.push(`${hit.path}: ${hit.why}`);
  if (risky.length) reasons.push(`RISKY members wait for the owner's merge card: ${risky.join(', ')}`);
  return reasons;
}

module.exports = { ROUTES, TRAIN_CAP, failedBoarding, landingRoute, stackTip, waitsForOwner };
