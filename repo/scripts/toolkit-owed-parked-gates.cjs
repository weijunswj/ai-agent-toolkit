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

// A review's verdict as its closing text gives it: the machine line, else the first word of the kind in plain words.
// The verdict on the pull request comes first, since 131 of 213 failed reviews of 30 days closed with no machine
// line (PR 2219 G2 H2); read this way the closing words agree with the posted verdict in 908 of 931 reviews.
const VERDICT = /^verdict_requested:[ \t]*(PASS|FAIL)\b|\bToolkit-G2:[ \t]*(PASS|FAIL)\b/gm;
const IN_WORDS = /\b(PASS|FAIL)\b|\b(?:(pass)(?:es|ed)|(fail)(?:s|ed|ing))\b/;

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
  #pullRequests(launch) {
    const shown = this.#shown(launch).filter(pr => pr.repo === this.#own);
    return [...new Set([...shown.map(pr => pr.number), ...launch.prs])];
  }

  // The launches that are the next gate of `launch` (a G0 or G1 for `task` with the pull requests `prs`). One that
  // names no pull request counts only while parked, as a spare for one builder, or once its go-ahead went to the
  // task's only builder.
  nextOf(launch, task, prs) {
    const next = this.#launches.filter(item => item.gate === NEXT_GATE[launch.gate].next && taskOf(item.assignment) === task && !this.#gone(item));
    if (!prs.length) return next.filter(item => !item.held || this.#free(item, launch));
    const named = next.filter(item => item.prs.some(number => prs.includes(number)) || (!item.prs.length && item.goAheadAt && this.#builders(launch.gate, task).length === 1));
    if (named.some(item => item.held)) return named;
    const spare = next.find(item => item.held && !item.prs.length && this.#free(item, launch));
    return spare ? [...named, spare] : named;
  }
  #free(item, launch) { return !this.#given.has(item.session) || this.#given.get(item.session) === launch.session; }
  // Keeps `item` for `launch`, so no other builder is told it has that spare.
  give(item, launch) { this.#given.set(item.session, launch.session); }
  settle(launch) { this.#settled.add(launch.session); }

  // A free assignment id: neutral, so it stays right whichever round uses it, and never used here before.
  #freeId(base) {
    for (let count = 1; ; count += 1) {
      const id = `${base}-${count}`;
      if (this.#used.has(id)) continue;
      this.#used.add(id);
      return id;
    }
  }

  // What the review `launch` of the pull requests `prs` came to: PASS, FAIL, FIX (a PASS that owes a fix), null while
  // it is at work, NONE once it ended with no verdict to be found, or UNKNOWN where that was not looked for (a turn
  // end right after a stop reads nothing live). Read from `landing`, the turn end's live read of the pull requests,
  // then from its closing words.
  #outcome(launch, prs, landing) {
    const since = launch.goAheadAt ?? launch.at;
    const posted = (landing?.newest || []).filter(entry => prs.includes(entry.number) && Date.parse(entry.at) > since);
    if (posted.length) {
      if (posted.some(entry => entry.verdict === 'FAIL')) return 'FAIL';
      return posted.some(entry => (landing.verdicts || []).some(item => item.number === entry.number && item.head === entry.head && item.state === 'fix')) ? 'FIX' : 'PASS';
    }
    const entry = this.#side.get(launch.session);
    const read = entry ? this.#readOf(entry) : null;
    const text = (read?.turns || []).filter(turn => turn.lastAt > since && turn.tools > 0).map(turn => String(turn.text || ''));
    const line = text.flatMap(part => [...part.matchAll(VERDICT)]).at(-1);
    if (line) return line[1] || line[2];
    if (!entry || entry.running || read?.paused || !(entry.endedAt > since) || (read && !text.length)) return null;
    const words = IN_WORDS.exec(text.at(-1) || '');
    if (words) return (words[1] || words[2] || words[3]).toUpperCase();
    return landing?.read || landing?.failed ? 'NONE' : 'UNKNOWN';
  }
  // Whether a launch got its go-ahead below the effort its brief pins: the raise failed, or none was made.
  #below(launch) { return Boolean(launch.goAheadAt && launch.pin && (launch.raise ? launch.raise.failed : launch.effort && launch.effort !== launch.pin)); }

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
      const next = this.nextOf(launch, task, prs).filter(item => item.held || item.at > launch.at);
      const parked = next.find(item => item.held);
      if (parked) { this.give(parked, launch); continue; }
      const started = next.filter(item => !item.held);
      const last = started.at(-1);
      if (cover?.next(gate.next, task, prs, last?.at) || cover?.refused(gate.next, task, prs, { since: launch.at, served: Boolean(last) })) continue;
      const of = prs.length ? `PR ${prs.map(number => `#${number}`).join(', ')} (#${task})` : `#${task}`;
      if (launch.gate === 'G0') {
        if (!last) add(`build:${launch.session}`, `the build of ${of}`, this.#freeId(`g1-${task}`), 'its planner is at work and no build is parked beside it');
        continue;
      }
      const base = `g2-${task}${prs.map(number => `-pr${number}`).join('')}`;
      if (!last) { add(`review:${launch.session}`, `the review of ${of}`, this.#freeId(base), 'its builder is at work and no review is parked beside it'); continue; }
      const outcome = this.#outcome(last, [...new Set([...prs, ...this.#pullRequests(last)])], landing);
      const why = { FAIL: 'its review failed', FIX: 'its review passed with a fix owed', NONE: this.#below(last) ? null : 'its review ended and its verdict could not be found' }[outcome];
      if (why) add(`review:${launch.session}:${started.length}`, `the recheck of ${of}`, this.#freeId(base), `${why} and nobody is parked for the next round`);
      else if (outcome === null && started.length === 1 && this.#side.has(last.session)) add(`review:${launch.session}:1`, `the recheck of ${of}`, this.#freeId(base), 'its first review is at work and nobody is parked in case it fails');
    }
    const pick = picks ? startPicks(lanes?.picks || [], { returning: lanes?.returning || [], lanesFree: Infinity, limit: 1 })[0]?.issue : null;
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
      text: `${item.title || '(no title)'} (session_id ${item.session}) got its go-ahead below its ${item.pin} effort: ${item.raise ? 'the raise failed' : 'no raise was made'}. Raise it now, then tell it to carry on`,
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
