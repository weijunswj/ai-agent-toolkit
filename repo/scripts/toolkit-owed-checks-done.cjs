'use strict';

// A build left waiting on checks that finished (#1808 row 258): the pull request of a G1 chat this controller chat
// started, whose checks have all finished at its head for DONE_MS while that chat neither works nor hands over. The
// turn-end owed check (toolkit-owed-check-hook.cjs) names it, and the session waiter (toolkit-claude-session-waiter.cjs)
// wakes the controller for it, each once per head and finish.
//
// The failure it prevents: a builder's own background watch of its checks ended with nobody told (the app closed, the
// watch was stopped or never started), so its green or red pull request sat for hours as "still at work".
//
// Two steps: which builds wait is read from this computer's files alone, and GitHub is asked, in one request, only
// while one does. It never reads the checks themselves as good or bad for landing: it says when they finished.

const path = require('node:path');

const SCRIPTS = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');
const { BACK_MS, keptHere } = require('./toolkit-owed-ready-line.cjs');
const DONE_MS = 15 * 60 * 1000;
// Whether a background job only watches for checks to finish: it asks GitHub for them, and every other command of its line
// reads, waits or trims what is read (quoted or escaped text that runs nothing reads as Q). Once the checks finished it has
// nothing left to do, and 51 of 758 such watches in 30 days never told their end. One not known here counts as work.
const WATCH = /\bgh[ \t]+(?:pr[ \t]+checks|run[ \t]+watch)\b/;
const QUOTED = /\\[^]|'[^']*'|"(?:[^"`$\\]|\\[^]|\$(?!\())*"/g;
const REDIRECT = />>?&?[ \t]*[^\s;&|()]+/g;
const WATCH_PART = /^(?:(?:while|until|do|if|then|else|!|timeout[ \t]+\w+)[ \t]+)*(?:gh[ \t]+(?:pr[ \t]+(?:checks|view)|run[ \t]+(?:watch|view|list)|api)\b|git[ \t]+(?:rev-parse|log|fetch|ls-remote)\b|(?:cd|sleep|seq|date|echo|printf|cat|tail|head|grep|jq|awk|sort|uniq|cut|tr|wc|for|true|break|exit|done|fi|Start-Sleep|Select-Object|Select-String)\b|\[|\w+=\S*$|\$?$)/;
const onlyWatches = command => WATCH.test(command) && command.replace(QUOTED, 'Q').replace(REDIRECT, '').split(/[;&|()`\n]+/).every(part => WATCH_PART.test(part.trim()));
// A chat whose newest call has no result yet is at work for this long: of 598 builders' chats in the 14 days to 23 December
// 2026, 111 foreground commands ran 15 to 36 minutes. A longer one may have been left open by an app that closed. So is one
// whose background job was started no longer ago and is not back (#1808 row 271; of 672 in 30 days, 10 ran longer), but for a
// watch of the checks themselves (onlyWatches).
const CALL_MS = 60 * 60 * 1000;
// The pull requests one read asks GitHub for, far more than the build limit allows.
const BUILDS_MAX = 30;
const STEP = 'Read each builder\'s chat now and send it on: its checks finished, so it fixes a red one or hands over. A builder that no longer answers is interrupted and its work goes to a new chat.';

// The builds that may wait: [{ entry, pr, returns, order, due, stands, told }], one per open pull request of `repository` the app
// shows as a live G1 chat's own, unless that chat worked in the last DONE_MS (CALL_MS in a call or a background job), handed over,
// or waits for the owner's answer (whereStands). `returns` are the times of its hand-overs since the last job it read. One that
// read a job and did nothing on it since is named whenever its checks finished, so a round that ends in silence is always told
// (#1808 row 412): `order` is when it read that job, and `due` when it is named, CALL_MS later for one that had handed over. A chat
// whose transcript cannot be read is left out: its result is listed as unread. The chat is read up to now: the app stamps a
// turn's edge as the turn starts too, so a read up to that edge named a builder at work.
function waitingBuilds({ repository, transcript, side, archived, self = null, nowMs }) {
  const { SideTranscripts, sideTurns } = require('./toolkit-side-turns.cjs');
  const { reports, whereStands } = require('./toolkit-owed-ready-line.cjs');
  const own = String(repository).toLowerCase();
  const transcripts = new SideTranscripts(transcript.file);
  return side.started.flatMap(entry => {
    const launch = transcript.launches.find(item => item.session === entry.session);
    const prs = entry.prs.filter(pr => pr.repo === own && pr.state === 'OPEN');
    if (launch?.gate !== 'G1' || launch.held || archived.has(entry.session) || !prs.length) return [];
    const found = transcripts.find(entry.cli);
    const read = found && sideTurns(found.file, found.id, -Infinity, nowMs);
    if (!read?.turns.length) return [];
    const newest = read.turns.at(-1);
    const works = nowMs - newest.lastAt < (newest.open.size ? CALL_MS : DONE_MS) || read.jobs.some(job => nowMs - job.at < CALL_MS && !onlyWatches(job.command));
    const returns = read.turns.filter(turn => reports(turn, launch));
    const names = [...entry.names, ...launch.names];
    const orders = transcript.messages.filter(message => names.includes(message.target));
    const stands = whereStands(read, launch, { self, orders, nowMs });
    const overtaken = stands.taken > (stands.turn?.lastAt ?? -Infinity);
    if (stands.asked || (!overtaken && (works || stands.handed))) return [];
    const due = !overtaken ? -Infinity : works ? Infinity : stands.handed ? stands.taken + CALL_MS : -Infinity;
    const told = Math.max(-Infinity, ...orders.map(message => message.at));
    return prs.map(pr => ({ entry, pr: pr.number, returns: returns.map(turn => turn.lastAt).filter(at => at > stands.taken), order: overtaken ? stands.taken : null, due, stands, told }));
  }).slice(0, BUILDS_MAX);
}

// When every check at a pull request's head finished, as GitHub's answer for it says: { head, at, green, pushed }, with
// `running` while one still runs (`at` is then Infinity, so nothing counts as told since), or null when it has none, is not open, or
// its head is a save that asked for no checks: what another app checked there is not every check.
function finishOf(pull) {
  const commit = pull?.commits?.nodes?.[0]?.commit;
  const rollup = commit?.statusCheckRollup;
  if (pull?.state !== 'OPEN' || !rollup || commit.oid !== pull.headRefOid) return null;
  if (require(path.join(SCRIPTS, 'required-checks.cjs')).skipsChecks(commit.message)) return null;
  const pushed = Date.parse(commit.committedDate);
  const checks = (rollup.contexts?.nodes || []).filter(Boolean);
  // The whole reads FAILURE from its first red check on, so each one says for itself whether it still runs.
  const runs = check => (check.__typename === 'CheckRun' ? !check.completedAt : ['PENDING', 'EXPECTED'].includes(check.state));
  if (['PENDING', 'EXPECTED'].includes(rollup.state) || checks.some(runs)) return { head: commit.oid, at: Infinity, green: false, pushed, running: true };
  const times = checks.map(check => Date.parse(check.completedAt ?? check.createdAt)).filter(Number.isFinite);
  if (!times.length) return null;
  return { head: commit.oid, at: Math.max(...times), green: rollup.state === 'SUCCESS', pushed, running: false };
}
const CHECKS = 'state headRefOid commits(last:1) { nodes { commit { oid message committedDate statusCheckRollup { state contexts(last:100) { nodes { __typename ... on CheckRun { completedAt } ... on StatusContext { state createdAt } } } } } } }';

// { items, pending, failed? }: `items` are the builds of waitingBuilds whose checks finished DONE_MS ago or more, with no
// hand-over since the head was written and no message to the chat since they finished, or since the job it read and left, if that
// is later; `pending` the chats this is still to come for, which a waiter has to wake the controller for. Where governance reads are
// off (a test run) it reads nothing unless a transport is given, nor while `gate` is shut (toolkit-owed-live-reads.cjs LiveGate).
function checksDone({ repository, transcript, side, archived, self, env, deps, gate }) {
  const NOTHING = { items: [], pending: [] };
  const live = require('./toolkit-owed-live-reads.cjs');
  const nowMs = deps.nowMs ?? Date.now();
  if (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1') return NOTHING;
  const builds = waitingBuilds({ repository, transcript, side, archived, self, nowMs });
  if (!builds.length) return NOTHING;
  const unread = failure => ({ ...NOTHING, failed: { name: 'buildChecks', what: 'whether the checks of the builds still open have finished', ...failure } });
  const open = gate || new live.LiveGate();
  if (open.shut) return open.shut.after ? NOTHING : unread(open.shut);
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const prs = [...new Set(builds.map(build => build.pr))];
  const { found, failure } = live.askRepository({ state, deps, gate: open, repository, operation: 'buildChecks', fields: prs.map(number => `p${number}: pullRequest(number:${number}) { ${CHECKS} }`) });
  if (!found) return unread(failure);
  const pending = [];
  const by = performance.now() + BACK_MS;
  const items = builds.flatMap(({ entry, pr, returns, order, due, stands, told }) => {
    const done = finishOf(found[`p${pr}`]);
    if (done === null || told > Math.max(done.at, order ?? -Infinity) || returns.some(at => at > done.pushed)) return [];
    if (done.running || nowMs < Math.max(done.at + DONE_MS, due)) { pending.push(entry); return []; }
    return [{ key: `checksdone:${pr}:${done.head}:${done.at}${order === null ? '' : `:${order}`}`, section: 'checksdone', live: true, session: entry.session,
      text: `PR #${pr} at ${done.head.slice(0, 7)}: every check finished ${Math.floor((nowMs - done.at) / 60000)} minutes ago (${done.green ? 'all passed' : 'not all passed'}), and its builder ${entry.title || '(no title)'} (session_id ${entry.session}) has not handed over${order === null ? '' : ` since the order it read at ${new Date(order).toISOString().slice(0, 16)}Z`}${keptHere(stands, entry, { by, deps })}` }];
  });
  return { items, pending: [...new Set(pending)] };
}

// The turn end's list with what checksDone finds: its items, what `waiter(pending)` asks for to wake this chat when a build
// still to finish does, and a read that failed as unread.
function addTo({ items, unread }, reads, waiter) {
  const { items: done, pending, failed } = checksDone(reads);
  items.push(...done, ...waiter(pending));
  if (failed) unread.live(failed.what, failed);
}

module.exports = Object.freeze({ DONE_MS, STEP, addTo, checksDone, finishOf, waitingBuilds });
