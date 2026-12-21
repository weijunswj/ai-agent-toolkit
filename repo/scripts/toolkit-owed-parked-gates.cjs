'use strict';

// Parked gates, for the turn-end owed check (toolkit-owed-check-hook.cjs), its waiter and the prompt hook.
//
// The Claude desktop app lets a controller start a session only in a turn the owner opened (or a side-session event
// right after one), but send a message to an open one in any turn. So a gate is started early and parked: its brief
// holds its first turn to READY, and the go-ahead is a message once its work is ready.
//
// The failure it prevents: a review that was never parked waits for the owner's next message. On 19 Dec 2026 a
// pull request failed its first review at night and nobody was parked for its recheck, and before that the
// controller asked the owner to say "start" for ready reviews.
//
// It reads only what it is given. It never starts, messages or archives anything, and it changes no lane, queue
// number or merge approval. Accepted gap: a builder another chat or computer started is not this chat's to park for.

const { NEXT_GATE, assignmentId, taskOf } = require('./toolkit-owed-ready-line.cjs');
const { FIRST_TURN_LINE } = require('./toolkit-gate-brief.cjs');
const { startPicks } = require('../../skills/github-program-reconciler/scripts/programme-queue-numbers.cjs');

// A parked gate with no live builder for its task is named for archiving once it waited this long.
const UNUSED_MS = 48 * 60 * 60 * 1000;
// A builder is at work until this long after its last move, however long ago it started.
const ACTIVE_MS = 24 * 60 * 60 * 1000;

// How to park a gate, and how to set a parked one going; one home for every text that says either.
const PARK = `its brief holds the line \`${FIRST_TURN_LINE}\`, its Assignment line the free id named (an id used once is refused later), and a review's Job line \`review next\`. Assign that id only with the go-ahead, so a parked chat takes no lane`;
const GO_AHEAD = 'A message to an open chat needs no owner turn, so do this now, in any turn, for each parked session: raise it to its brief\'s Route effort (set_session_effort, then confirm it with get_session), assign its id to the task, then send its go-ahead with `Job: PR <n> at <full head SHA>` for a review, or the plan for a build. If the raise fails, try it once more; if it fails again send no go-ahead, start a fresh parked one in the next turn that allows starts, and record the failed raise on the task';

// A review's verdict as its closing text gives it: the machine line, else its plain words (verdictWords). The verdict
// on the pull request comes first, since 131 of 213 failed reviews of 30 days closed with no machine line (PR 2219 G2
// H2).
const VERDICT = /^verdict_requested:[ \t]*(PASS|FAIL)\b|\bToolkit-G2:[ \t]*(PASS|FAIL)\b/gm;
const WORD = /\b(PASS|FAIL)(?:E?[DS])?\b|\b(?:(pass)(?:es|ed)?|(fail)(?:s|ed)?)\b/g;
const CLAUSE = /[.;!?](?=[\s*)]|$)|\n|, (?:and|but|so|while) |\band (?=(?:PR )?#?\d|PRs? )/;
const OF_REVIEW = /\b(?:G2s?|PRs?|pull requests?|(?:re-?)?review(?:ed|s)?|verdicts?|delta|round|train)\b/i;
const OF_CHECKS = /\b(?:CI|checks?|tests?|jobs?|suites?|runs?|reruns?|shards?|legs?|probes?|mutants?|builds?|push(?:es)?|saves?|calls?|commands?|hooks?|guards?|steps?|code|clone|raise|effort)\b/i;
const UNSURE = /\b(?:no|not|never|any|if|until|once|when|should|would|could|can|must|may|might|will|to|so far|\w+n't)\b(?:[\s*]+\w+)?[\s*]+$/i;
const COUNT = /(?<!\bPRs? #?|\bround )(?<![\w#])\d+[\s*]+$/i;

// PASS, FAIL or null: the first pass or fail said of the review itself, one on a pull request of `prs` before any
// other. A check run, a test, an effort raise or a count ("2 failed checks") is no verdict (PR 2219 G2 L11), nor is one
// still to come. Over 2,280 real closing texts of the 30 days to 20 Dec 2026 it agrees with the verdict posted in the
// same turn in 1,033 of the 1,050 it reads, and reads one in 248 texts that posted none, against 350 for the first
// word of the kind.
function verdictWords(text, prs = []) {
  const found = [];
  for (const match of String(text).matchAll(WORD)) {
    const before = text.slice(0, match.index).split(CLAUSE).at(-1);
    const after = text.slice(match.index + match[0].length).split(CLAUSE)[0];
    if (COUNT.test(before) || UNSURE.test(before)) continue;
    const opens = !/\w/.test(text.slice(0, match.index));
    const reviewed = OF_REVIEW.test(before) || (Boolean(match[1]) && (opens || OF_REVIEW.test(after)));
    if (!reviewed || (OF_CHECKS.test(before) && !/\b(?:G2|review|verdict)\b/i.test(before))) continue;
    found.push({ verdict: (match[1] || match[2] || match[3]).toUpperCase(), named: [...`${before} ${after}`.matchAll(/(?:\bPR |#)#?(\d+)\b/g)].map(item => Number(item[1])) });
  }
  return (found.find(item => item.named.some(number => prs.includes(number))) || found[0])?.verdict ?? null;
}

// Whether a review's title or Assignment line calls it a later round: a recheck or delta, round 2 or more, or an id
// that starts g2r- or g2d-.
const LATER_ROUND = /\b(?:re-?check|re-?review|delta|round[ -]?[2-9])\b/i;
const laterRound = item => /^g2[a-z]/i.test(assignmentId(item.assignment)) || LATER_ROUND.test(`${item.title || ''}\n${item.assignment || ''}`);

// Why a review's next round is parked, by what the review came to.
const NEXT_ROUND = Object.freeze({ FAIL: 'its review failed', FIX: 'its review passed with a fix owed', NONE: 'its review ended and its verdict could not be found' });

const EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);

class ParkedGates {
  #own; #launches; #side; #archived; #readOf; #nowMs; #used;
  // The spare each builder was given: a spare names no pull request, so it serves one builder only.
  #given = new Map();
  // Builders whose next gate the ready line already settles.
  #settled = new Set();

  // `readOf(entry)`: { turns, paused } from a side session's own transcript, or null; `paused` while a job it
  // started is not back.
  constructor({ repository, transcript, side, recorded = [], waiting = [], readOf = () => null, nowMs }) {
    this.#own = String(repository).toLowerCase();
    this.#launches = transcript.launches;
    this.#side = new Map(side.started.map(entry => [entry.session, entry]));
    this.#archived = new Set([...side.archived, ...transcript.archived]);
    this.#readOf = readOf;
    this.#nowMs = nowMs;
    const assignments = [...(transcript.launchedAssignments || []), ...waiting.map(entry => entry.assignment), ...(recorded || []).map(record => record.assignment)];
    this.#used = new Set(assignments.map(assignmentId).filter(Boolean).map(id => id.toLowerCase()));
  }

  #gone(launch) { return this.#archived.has(launch.session); }
  // The builders (or planners) of a task this chat started and that still run or may go on.
  #builders(gate, task) { return this.#launches.filter(item => item.gate === gate && !item.held && taskOf(item.assignment) === task && this.#goesOn(item)); }
  #shown(launch) { return this.#side.get(launch.session)?.prs || []; }
  // Whether a launch's own pull requests all merged or closed.
  #landed(launch) { return this.#shown(launch).length > 0 && this.#shown(launch).every(pr => pr.state === 'MERGED' || pr.state === 'CLOSED'); }
  // Whether a launch moved in the last day: it started, its turn ended or a message reached it.
  #active(launch) {
    const entry = this.#side.get(launch.session);
    return this.#nowMs - Math.max(...[launch.at, entry?.endedAt, entry?.askedAt].filter(Number.isFinite)) < ACTIVE_MS;
  }
  // Whether more may come of a launch: not archived, not landed, and it moved in the last day or has an open pull request.
  #goesOn(launch) { return !this.#gone(launch) && !this.#landed(launch) && (this.#active(launch) || this.#shown(launch).length > 0); }
  // Whether the work this chat started before `at` that may go on is of one task at most: a held start that names no
  // task or number is that task's then, and may be anyone's once two are at work (coverOf `refused`, PR 2225 G2 L2).
  soleTask(at) {
    const tasks = this.#launches.filter(item => NEXT_GATE[item.gate] && !item.held && item.at < at && taskOf(item.assignment) && this.#goesOn(item)).map(item => taskOf(item.assignment));
    return new Set(tasks).size <= 1;
  }
  #pullRequests(launch) {
    const shown = this.#shown(launch).filter(pr => pr.repo === this.#own);
    return [...new Set([...shown.map(pr => pr.number), ...launch.prs])];
  }

  // The launches that are the next gate of `launch` (a G0 or G1 for `task` with the pull requests `prs`). One that
  // names no pull request counts only while parked, as a spare for one builder, or once its go-ahead went to the
  // task's only builder. An archived one counts only as a review that gave its verdict (PR 2219 G2 L8; `landing` as
  // in #outcome).
  nextOf(launch, task, prs, landing) {
    const next = this.#launches.filter(item => item.gate === NEXT_GATE[launch.gate].next && taskOf(item.assignment) === task
      && (!this.#gone(item) || (item.gate === 'G2' && !item.held && ['PASS', 'FAIL', 'FIX'].includes(this.#outcome(item, prs.length ? prs : this.#pullRequests(item), landing)))));
    if (!prs.length) return next.filter(item => !item.held || this.#free(item, launch));
    return next.filter(item => item.prs.some(number => prs.includes(number))
      || (!item.prs.length && (item.held ? this.#free(item, launch) : item.goAheadAt && this.#builders(launch.gate, task).length === 1)));
  }
  // Which of the parked chats in `next` the work of `launch` goes to, or null: the one whose turn it is, so a chat
  // parked for a later round waits until one ran; then the one parked first. Naming the pull request decides only
  // between several builders of the task (PR 2219 G2 L1: a failed review's recheck started in place of the first review).
  turnOf(next, launch) {
    const held = next.filter(item => item.held);
    const later = next.some(item => !item.held);
    const due = held.filter(item => laterRound(item) === later);
    const from = due.length ? due : held;
    const several = this.#builders(launch.gate, taskOf(launch.assignment)).length > 1;
    return (several && from.find(item => item.prs.length)) || from[0] || null;
  }
  #free(item, launch) { return !this.#given.has(item.session) || this.#given.get(item.session) === launch.session; }
  // Keeps `item` for `launch`, so no other builder is told it has that spare.
  give(item, launch) { this.#given.set(item.session, launch.session); }
  settle(launch) { this.#settled.add(launch.session); }
  unsettle(session) { this.#settled.delete(session); }

  // A free assignment id: neutral, so it stays right whichever round uses it, and never used here before.
  #freeId(base) {
    for (let count = 1; ; count += 1) {
      const id = `${base}-${count}`;
      if (this.#used.has(id)) continue;
      this.#used.add(id);
      return id;
    }
  }

  // What the verdicts posted after `since` on the pull requests `prs` say, the last one written on each: FAIL, FIX (a
  // PASS that owes a fix), PASS, or null with none. `landing` is the turn end's live read of the pull requests.
  #posted(since, prs, landing) {
    const last = prs.map(number => (landing?.posted || []).filter(entry => entry.number === number && Date.parse(entry.at) > since).at(-1)).filter(Boolean);
    if (!last.length) return null;
    if (last.some(entry => entry.verdict === 'FAIL')) return 'FAIL';
    return last.some(entry => (landing.verdicts || []).some(item => item.number === entry.number && item.head === entry.head && item.state === 'fix')) ? 'FIX' : 'PASS';
  }
  // What the review `launch` of the pull requests `prs` came to: the verdict posted there, else the one in its closing
  // words, null while it is at work, NONE once it ended with no verdict to be found, or UNKNOWN where that was not
  // looked for (a turn end right after a stop reads nothing live).
  #outcome(launch, prs, landing) {
    const since = launch.goAheadAt ?? launch.at;
    const posted = this.#posted(since, prs, landing);
    if (posted) return posted;
    const entry = this.#side.get(launch.session);
    const read = entry ? this.#readOf(entry) : null;
    const text = (read?.turns || []).filter(turn => turn.lastAt > since && turn.tools > 0).map(turn => String(turn.text || ''));
    const line = text.flatMap(part => [...part.matchAll(VERDICT)]).at(-1);
    if (line) return line[1] || line[2];
    if (!entry || entry.running || read?.paused || !(entry.endedAt > since) || (read && !text.length)) return null;
    const words = verdictWords(text.at(-1) || '', prs);
    if (words) return words;
    return landing?.read || landing?.failed ? 'NONE' : 'UNKNOWN';
  }
  // Whether a launch got its go-ahead and runs below the effort its brief pins: by the effort the app shows its chat
  // has (PR 2219 G2 L4), else because the raise failed or none was made.
  #below(launch) {
    if (!launch.goAheadAt || !launch.pin) return false;
    const [has, pin] = [this.#side.get(launch.session)?.effort, launch.pin].map(effort => EFFORTS.indexOf(effort));
    return has >= 0 && pin >= 0 ? has < pin : Boolean(launch.raise ? launch.raise.failed : launch.effort && launch.effort !== launch.pin);
  }

  // The last review of each pull request of `prs` among `started`, as [{ review, prs }]: one review of several is one
  // entry, and a later review of one never hides what an earlier one said of another (PR 2219 G2 L13). With no pull
  // request, or none a review names, the last review alone.
  #lastReviews(started, prs) {
    const out = new Map();
    for (const number of prs) {
      const review = started.filter(item => !item.prs.length || item.prs.includes(number)).at(-1);
      if (review) out.set(review, [...(out.get(review) || []), number]);
    }
    return out.size ? [...out].map(([review, numbers]) => ({ review, prs: numbers })) : [{ review: started.at(-1), prs: this.#pullRequests(started.at(-1)) }];
  }

  // The gates to start parked: the next gate of every builder and planner at work, the next round of a review at
  // its first round or failed at any, and the lowest queue number that can start (`picks`), each with nobody parked
  // or waiting to start for it and no start the app's safety check refused (`cover.refused`). `landing` is the live
  // read of the open pull requests.
  items({ cover, lanes, landing, picks = true }) {
    const out = [];
    const add = (key, name, id, why) => out.push({ key: `park:${key}`, section: 'park', daily: true, name, id, text: `${name} (assignment id ${id}): ${why}` });
    for (const launch of this.#launches) {
      const gate = NEXT_GATE[launch.gate];
      const entry = this.#side.get(launch.session);
      const task = taskOf(launch.assignment);
      if (!gate || launch.held || !task || !entry || this.#gone(launch) || this.#settled.has(launch.session)) continue;
      const prs = this.#pullRequests(launch);
      if (this.#landed(launch) || !this.#active(launch)) continue;
      const next = this.nextOf(launch, task, prs, landing).filter(item => item.held || item.at > launch.at);
      const started = next.filter(item => !item.held);
      const last = started.at(-1);
      const covered = (numbers, since) => cover?.next(gate.next, task, numbers, since) || cover?.refused(gate.next, task, numbers, { since: launch.at, served: Boolean(last), sole: at => this.soleTask(at) });
      const named = numbers => (numbers.length ? `PR ${numbers.map(number => `#${number}`).join(', ')} (#${task})` : `#${task}`);
      const base = numbers => `g2-${task}${numbers.map(number => `-pr${number}`).join('')}`;
      const parked = this.turnOf(next, launch);
      if (parked && (!parked.prs.length || !last || prs.every(number => parked.prs.includes(number)))) { this.give(parked, launch); continue; }
      if (launch.gate === 'G0') {
        if (covered(prs, last?.at)) continue;
        if (!last) add(`build:${launch.session}`, `the build of ${named(prs)}`, this.#freeId(`g1-${task}`), 'its planner is at work and no build is parked beside it');
        continue;
      }
      const open = prs.filter(number => !this.#shown(launch).some(pr => pr.repo === this.#own && pr.number === number && ['MERGED', 'CLOSED'].includes(pr.state)));
      if (!last) {
        // A review another chat made counts by its verdict.
        const posted = this.#posted(launch.at, open, landing);
        if (covered(prs) || posted === 'PASS') continue;
        if (posted) add(`review:${launch.session}:1`, `the recheck of ${named(open)}`, this.#freeId(base(open)), `${NEXT_ROUND[posted]} and nobody is parked for the next round`);
        else add(`review:${launch.session}`, `the review of ${named(prs)}`, this.#freeId(base(prs)), 'its builder is at work and no review is parked beside it');
        continue;
      }
      const reviews = this.#lastReviews(started, open);
      for (const { review, prs: numbers } of reviews) {
        if (covered(numbers, review.at) || next.some(item => item.held && item.prs.some(number => numbers.includes(number)))) continue;
        const outcome = this.#outcome(review, numbers, landing);
        const key = `review:${launch.session}:${started.length}${reviews.length > 1 ? `:${review.session}` : ''}`;
        const why = outcome === 'NONE' && this.#below(review) ? null : NEXT_ROUND[outcome];
        if (why) add(key, `the recheck of ${named(numbers)}`, this.#freeId(base(numbers)), `${why} and nobody is parked for the next round`);
        else if (outcome === null && started.length === 1 && this.#side.has(review.session)) add(key, `the recheck of ${named(numbers)}`, this.#freeId(base(numbers)), 'its first review is at work and nobody is parked in case it fails');
      }
    }
    // The queue number alone orders the picks (INT-TK1808-10). A task with a chat at work keeps its place in them for
    // another slice, which the controller judges at hand-out, so the first task with none at work is the one parked.
    const running = new Set((lanes?.working || []).map(entry => entry.issue));
    const pick = picks ? startPicks((lanes?.picks || []).filter(entry => !running.has(entry.issue)), { lanesFree: Infinity, limit: 1 })[0]?.issue : null;
    if (pick && !cover?.build(pick) && !this.#launches.some(item => (item.gate === 'G0' || item.gate === 'G1') && taskOf(item.assignment) === pick && !this.#gone(item))) {
      add(`next:${pick}`, `the next gate by queue number, #${pick}`, this.#freeId(`g1-${pick}`), 'nobody is parked for it (a G0 takes a g0 id)');
    }
    return out;
  }

  // The gates that got their go-ahead below the effort their brief pins and have not finished.
  raises({ landing }) {
    const returned = item => (this.#readOf(this.#side.get(item.session))?.turns || []).some(turn => String(turn.text || '').includes('```toolkit-return'));
    const finished = item => returned(item) || (item.gate === 'G2' && ![null, 'NONE'].includes(this.#outcome(item, this.#pullRequests(item), landing)));
    return this.#launches.filter(item => this.#below(item) && !this.#gone(item) && this.#side.has(item.session) && this.#active(item) && !finished(item)).map(item => ({
      key: `raise:${item.session}`, section: 'ready', parked: true,
      text: `${item.title || '(no title)'} (session_id ${item.session}) got its go-ahead below its ${item.pin} effort: ${!item.raise ? 'no raise was made' : item.raise.failed ? 'the raise failed' : `its chat shows ${this.#side.get(item.session).effort}`}. Raise it now, then tell it to carry on`,
    }));
  }

  // The parked gates whose work will not come, as finished side sessions to archive: { session, title, why }.
  unused() {
    const states = new Map([...this.#side.values()].flatMap(entry => entry.prs.filter(pr => pr.repo === this.#own).map(pr => [pr.number, pr.state])));
    const over = number => ['MERGED', 'CLOSED'].includes(states.get(number));
    return this.#launches.filter(item => item.held && this.#side.has(item.session) && !this.#gone(item)).flatMap(item => {
      const task = taskOf(item.assignment);
      const before = Object.keys(NEXT_GATE).find(gate => NEXT_GATE[gate].next === item.gate);
      const builders = before ? this.#launches.filter(other => other.gate === before && !other.held && taskOf(other.assignment) === task) : [];
      const ended = builders.length > 0 && builders.every(other => this.#gone(other) || this.#landed(other) || !this.#side.has(other.session));
      const why = item.prs.length && item.prs.every(over) ? 'its pull request is merged or closed'
        : ended ? 'the work it was parked for ended' : !builders.some(other => this.#side.has(other.session) && this.#goesOn(other)) && item.age > UNUSED_MS ? `no go-ahead came in ${Math.floor(item.age / 3600000)} hours` : null;
      return why ? [{ session: item.session, title: item.title, prs: [], why: `parked and never used: ${why}` }] : [];
    });
  }
}

module.exports = Object.freeze({ GO_AHEAD, PARK, ParkedGates, UNUSED_MS });
