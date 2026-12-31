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

const { NEXT_GATE, assignmentId, commitsIn, plainPrs, returnIn, taskOf } = require('./toolkit-owed-ready-line.cjs');
const { FIRST_TURN_LINE } = require('./toolkit-gate-brief.cjs');
const { BuildLinks, passedOn } = require('./toolkit-owed-builds.cjs');
const { LaneOrder } = require('./toolkit-owed-lane-order.cjs');

// A parked gate with no live work it may be for is named for archiving once it waited this long.
const UNUSED_MS = 48 * 60 * 60 * 1000;
// A builder counts as at work until this long after its last move, however long ago it started. No text says it is: one that
// moved an hour ago may have stopped, as toolkit-owed-checks-done.cjs then says.
const ACTIVE_MS = 24 * 60 * 60 * 1000;

// How to park a gate, and how to set a parked one going; one home for every text that says either.
const PARK = `its brief holds the line \`${FIRST_TURN_LINE}\`, its Assignment line the free id named (an id used once is refused later), and a review's Job line \`review next\` and its Task line \`built by <the builder's assignment id>\`, since a task may have several builds. Assign that id only with the go-ahead, so a parked chat takes no lane`;
const GO_AHEAD = 'A message to an open chat needs no owner turn, so do this now, in any turn, for each parked session: raise it to its brief\'s Route effort (set_session_effort, then confirm it with get_session), assign its id to the task, then send its go-ahead with `Job: PR <n> at <full head SHA>` for a review, or the plan for a build. The assign of a build or plan checks the queue order again, as for any start. A first refusal with `QUEUE_ORDER` asks a question: where each task it names can take no more lanes, run it again with the reason in `--queue-full`, as the refusal prints it, then send the go-ahead; where one can take a lane, start the next plan or build of that task instead, a parked one first. That a task has no chat open yet is no reason: open its chat first, and only where none can open before the lane would stand empty name it in `--queue-no-chat`, which owes it the next free lane. Never leave the lane empty over it. On any other refusal send no go-ahead, leave the chat parked and do what the refusal says. If the raise fails, try it once more; if it fails again send no go-ahead, start a fresh parked one in the next turn that allows starts, and record the failed raise on the task';

// Every step from a build's hand-over to its review at work, in order, for a chat of `host`; `command` builds a runnable
// programme.cjs line. The failure it prevents: told only "record it, then start its next gate", a controller finds the order
// by refusals: the assign is refused until the return is recorded, the review's own bind until it is assigned (#1808 row 179).
// This computer keeps no copy of where the task stands, so each step that is refused in some state says so, and what to do then.
function reviewSteps(command, host) {
  const { assignCommand, reopenCommand } = require('../../skills/github-program-reconciler/scripts/programme-gate-start.cjs');
  const { recordArgs } = require('../../skills/github-program-reconciler/scripts/programme-gate-starts.cjs');
  const review = { issue: '<n>', assignment: '<the review\'s id>' };
  const write = args => `\`${command(`${args} --controller --session <your writer name>`)}\``;
  return `For each build handed over, in this order: 1) record its return: ${write('return --issue <n> --record <return_id> --assignment <its assignment id> --at-head <full head SHA>')}; where that is refused, since its fix order was only a message or nothing was recorded for it, leave this step out. 2) Assign its review: ${write(assignCommand({ ...review, role: 'G2', supersede: true }))}; leave out \`--supersede --reason <why>\` where nothing holds that job, and add \`--slice <name>\` where the build has one. Where its last review was accepted, that is refused too, so run this in its place: ${write(reopenCommand({ ...review, role: 'G2' }))}. 3) Name the review's chat on it, the parked one or the one started now: ${write(recordArgs({ ...review, host, session: '<its session_id>' }))}. 4) Raise that chat to the effort its brief's Route pins (set_session_effort) and confirm it with get_session. 5) Send it the go-ahead with \`Job: PR <n> at <full head SHA>\`.`;
}

// What to do about a review that looks dead (ParkedGates.dead).
const DEAD_REVIEW = 'Read each chat now, its last rows first. If it still works, leave it and start no other review of that pull request. If it does not, stop its turn, then give its pull request to the next reviewer, a parked one first.';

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

// What a review's last message `text` quotes: a line behind `>`, and a verdict line right under a sentence that ends in a colon.
const QUOTED = /^[ \t]*>.*$|^\S+(?:[ \t]+\S+){2,}:[ \t]*\n(?:[ \t]*(?:```.*)?\n)*.*\bToolkit-G2:.*$/gm;
// The verdict that message gives the commit `head`, or null (#1808 row 460): a machine line that names it, else a verdict line or
// words beside an `at_head` line, or a text that names no other commit, with that commit. Of 1,785 last messages of 30 days 214 hold
// a machine line. Two verdicts on that commit, and words of a pull request among `others` or of none but others, say nothing sure.
function lastWord(text, head, number, others) {
  const said = String(text || '').replace(QUOTED, '');
  const lines = [...said.matchAll(/\bToolkit-G2:[ \t]*(PASS|FAIL)[ \t]+([0-9a-f]{7,40})\b/g)];
  if (lines.length) return (found => (found.length === 1 ? found[0] : null))([...new Set(lines.filter(([,, commit]) => head.startsWith(commit)).map(([, verdict]) => verdict))]);
  const at = [...said.matchAll(/^[ \t]*(?:- )?at_head:[ \t]*([0-9a-f]{7,40})\b/gm)].at(-1)?.[1];
  const commits = at ? [at] : commitsIn(said);
  if (!commits.length || !commits.every(commit => head.startsWith(commit))) return null;
  const line = [...said.matchAll(VERDICT)].at(-1);
  const named = number === null ? [] : plainPrs(said);
  if (named.some(other => other !== number && others.includes(other)) || (!line && named.length && !named.includes(number))) return null;
  return line ? line[1] || line[2] : verdictWords(said, number === null ? [] : [number]);
}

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
const NEXT_ROUND = Object.freeze({ FAIL: 'its review failed', FIX: 'its review passed with a fix owed', NONE: 'its review ended and its verdict could not be found', DEAD: 'its review looks dead' });
const GIVEN = Object.freeze(['PASS', 'FAIL', 'FIX']);

const EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);

class ParkedGates {
  #own; #launches; #side; #archived; #readOf; #nowMs; #pauseMs; #used; #ended;
  // Which build each gate chat is for (toolkit-owed-builds.cjs).
  #links;
  // The side sessions whose app file could not be read this time: they count as still going on, never as ended.
  #unread;
  // The pull requests a live read found merged or closed, though the app still shows them open (learn).
  #over = new Set();
  // The spare each builder was given: a parked chat that does not say its build, so it serves one builder only.
  #given = new Map();
  // The builders whose next gate the ready line already settles, each with the pull requests it settles, or true for all.
  #settled = new Map();
  // The parked chats a ready line names, or may mean.
  #due = new Set();

  // `readOf(entry)`: { turns, paused, open, newer, stopped, movedAt } from a side session's own transcript, or null; `open`
  // while a job it started is not back or it is on a newer turn, `paused` the same for `pauseMs` after it last moved,
  // `newer` where it went on past the turn the app shows as its last, `stopped` when it was stopped, where nothing has
  // woken it since, and `movedAt` when it last moved.
  constructor({ repository, transcript, side, archived, recorded = [], waiting = [], readOf = () => null, nowMs, pauseMs = 0 }) {
    this.#own = String(repository).toLowerCase();
    this.#launches = transcript.launches;
    this.#side = new Map(side.started.map(entry => [entry.session, entry]));
    this.#archived = archived;
    this.#unread = side.unread || new Set();
    // Each transcript is read once for all these questions.
    const reads = new Map();
    this.#readOf = entry => { if (!reads.has(entry)) reads.set(entry, readOf(entry)); return reads.get(entry); };
    this.#nowMs = nowMs;
    this.#pauseMs = pauseMs;
    const assignments = [...(transcript.launchedAssignments || []), ...waiting.map(entry => entry.assignment), ...(recorded || []).map(record => record.assignment)];
    this.#used = new Set(assignments.map(assignmentId).filter(Boolean).map(id => id.toLowerCase()));
    this.#ended = new Set((recorded || []).filter(record => record.closed).map(record => String(record.assignment).toLowerCase()));
    this.#links = new BuildLinks({ launches: this.#launches, prsOf: launch => this.#pullRequests(launch), goesOn: launch => this.#goesOn(launch), gone: launch => this.#gone(launch) });
  }

  // Takes in the pull requests `numbers` a live read found merged or closed. A ready line of `items` then names only the
  // ones still open, and is dropped when none is (#1808 row 248).
  learn(numbers, items = []) {
    for (const number of numbers) this.#over.add(number);
    for (const item of items.filter(entry => entry.prs?.some(number => numbers.includes(number)))) {
      const still = item.prs.filter(number => !numbers.includes(number));
      if (still.length) Object.assign(item, item.tell(still));
      else items.splice(items.indexOf(item), 1);
    }
  }

  #gone(launch) { return this.#archived.has(launch.session); }
  #here(launch) { return this.#side.has(launch.session) || this.#unread.has(launch.session); }
  #shown(launch) { return this.#side.get(launch.session)?.prs || []; }
  #closed(pr) { return pr.state === 'MERGED' || pr.state === 'CLOSED' || (pr.repo === this.#own && this.#over.has(pr.number)); }
  // Whether a live read, or the app beside any chat, shows the pull request `number` merged or closed.
  #knownOver(number) { return this.#over.has(number) || [...this.#side.values()].some(entry => entry.prs.some(pr => pr.repo === this.#own && pr.number === number && this.#closed(pr))); }
  // Whether a launch's own pull requests all merged or closed.
  #landed(launch) { return this.#shown(launch).length > 0 && this.#shown(launch).every(pr => this.#closed(pr)); }
  // Whether a launch moved in the last day: it started, its turn ended or a message reached it.
  #active(launch) {
    const entry = this.#side.get(launch.session);
    return this.#nowMs - Math.max(...[launch.at, entry?.endedAt, entry?.askedAt].filter(Number.isFinite)) < ACTIVE_MS;
  }
  // Whether more may come of a launch: not archived, not landed, and it moved in the last day or has an open pull request.
  #goesOn(launch) { return !this.#gone(launch) && !this.#landed(launch) && (this.#active(launch) || this.#shown(launch).length > 0 || this.#unread.has(launch.session)); }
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

  // The pull requests a review is for: the ones it states, else the ones it links, unless something surer than a link
  // says which build it is for.
  #named(item) {
    if (item.work.prs.length) return item.work.prs;
    return ['link', null].includes(this.#links.of(item).by) ? item.prs : [];
  }
  // The launches that are the next gate of `launch`, a planner or builder with the pull requests `prs`: those of this
  // build (BuildLinks), on one of `prs` when they name any. One matched only as the task's sole builder's, and that never
  // waited for a go-ahead, may be a review of older work, so it does not count once the builder has a pull request. An
  // archived one counts only as a review that gave its verdict (PR 2219 G2 L8; `landing` as in #outcome).
  nextOf(launch, prs, landing) {
    return this.#launches.filter(item => {
      if (item.gate !== NEXT_GATE[launch.gate].next) return false;
      const { by, builds } = this.#links.of(item);
      if (!builds.includes(launch)) return false;
      const named = this.#named(item);
      if (prs.length && (named.length ? !named.some(number => prs.includes(number)) : by === 'alone' && !item.held && !item.goAheadAt)) return false;
      return !this.#gone(item) || (item.gate === 'G2' && !item.held && GIVEN.includes(this.#outcome(item, prs.length ? prs : this.#pullRequests(item), landing)));
    });
  }
  // Whether a review is for the pull request `number` (null: whatever its build made): it names that one, or none.
  isFor(item, number) { const named = this.#named(item); return number === null || !named.length || named.includes(number); }
  // The pull requests a build or review is known to be on: a build's own, a review's (#named), else those of the build its
  // brief names. A build that is only its task's sole one is a guess, so it gives none.
  #known(item) {
    if (item.gate !== 'G2') return this.#pullRequests(item);
    const { by, builds } = this.#links.of(item);
    return this.#named(item).length || by === 'alone' ? this.#named(item) : [...new Set(builds.flatMap(build => this.#pullRequests(build)))];
  }
  // Whether the message `peer` from the chat of `launch` was passed on to the other gate chat of its pull request: a build's
  // reviewer, or a review's builder (#1808 row 365). `messages` are this chat's own; one sent to a name two chats share is none's.
  passedOn(peer, launch, messages) {
    const other = { G1: 'G2', G2: 'G1' }[launch?.gate];
    if (!other) return false;
    this.#chats ??= this.#readChats(messages);
    const own = this.#chats.get(launch)?.prs ?? [];
    return passedOn(peer, own, [...this.#chats].flatMap(([item, { prs, sent }]) => {
      const shared = item.gate === other ? prs.filter(number => own.includes(number)) : [];
      return shared.length ? sent.map(message => ({ ...message, prs: shared })) : [];
    }));
  }
  // Each launch with its pull requests and what was sent to it, read once: a turn end asks for every open message, and there
  // may be thousands of either (PR 2459 G2 L5).
  #chats = null;
  #readChats(messages) {
    const byName = new Map(), chats = new Map();
    for (const item of this.#launches) {
      chats.set(item, { prs: this.#known(item), sent: [] });
      for (const name of new Set(item.names)) byName.set(name, [...(byName.get(name) ?? []), item]);
    }
    for (const message of messages) {
      const to = byName.get(message.target) ?? [];
      if (to.length === 1) chats.get(to[0]).sent.push(message);
    }
    return chats;
  }
  // The review among `next` that is at work on the pull request `number`, or null: it has its go-ahead and gave no
  // verdict yet (#1808 row 287).
  atWork(next, number, landing) {
    return next.find(item => item.gate === 'G2' && this.isFor(item, number) && this.#stateOf(item, number === null ? this.#pullRequests(item) : [number], landing).state === 'WORK') ?? null;
  }
  // The verdict the commit `head` of the pull request `number` has, given after `since`, as { review, verdict, at }, or null
  // (#1808 row 460): the newest one posted there, whoever gave it, else the last word (lastWord) of a review among `next` that was
  // last given that commit, by its go-ahead or by a later one of `messages`, this chat's own. `review` is null where none was.
  judged(next, number, head, since, messages, landing) {
    const own = next.filter(item => item.gate === 'G2' && !item.held && this.isFor(item, number))
      .map(review => ({ review, given: messages.filter(message => review.names.includes(message.target) && message.commits.length).at(-1) ?? review }))
      .filter(({ given }) => given.commits.some(commit => head.startsWith(commit)));
    const posted = (landing?.posted || []).filter(entry => entry.number === number && entry.head === head && Date.parse(entry.at) > since).at(-1);
    if (posted) return { review: own.findLast(({ given }) => given.at < Date.parse(posted.at))?.review ?? null, verdict: posted.verdict, at: Date.parse(posted.at) };
    return own.flatMap(({ review, given }) => {
      const turn = this.#turns(review).at(-1);
      if (!turn || this.#side.get(review.session)?.running || turn.lastAt <= Math.max(since, given.at, review.goAheadAt ?? review.at)) return [];
      const verdict = lastWord(turn.text, head, number, this.#pullRequests(review));
      return verdict ? [{ review, verdict, at: turn.lastAt }] : [];
    }).sort((one, other) => one.at - other.at).at(-1) ?? null;
  }
  // Where a review that got its go-ahead stands on the pull requests `prs`, as { state, moved }. A verdict ends it first,
  // whatever its chat shows (OVER), and so does its archive, a stop, or the end of a turn it worked in with no job left to
  // wait for. Else it is at work (WORK) for `pauseMs` after it last `moved`: a row of its own transcript, a message to it,
  // or the turn edge the app shows. Past that it looks dead (DEAD), and the next review is named again. One whose app
  // file cannot be read has only its go-ahead to be timed from.
  #stateOf(item, prs, landing) {
    const since = item.goAheadAt ?? item.at;
    const entry = this.#side.get(item.session);
    if (item.held || this.#gone(item) || !this.#here(item) || GIVEN.includes(this.#outcome(item, prs, landing))) return { state: 'OVER' };
    const read = entry ? this.#readOf(entry) : null;
    if (ParkedGates.#stopped(read, since)) return { state: 'OVER' };
    if (read && !read.open && !entry.running && entry.endedAt > since && read.turns.some(turn => turn.lastAt > since && turn.tools > 0)) return { state: 'OVER' };
    const moved = Math.max(...[since, read?.movedAt, entry?.askedAt, entry?.endedAt].filter(Number.isFinite));
    return { state: this.#nowMs - moved < this.#pauseMs ? 'WORK' : 'DEAD', moved };
  }
  // The reviews that look dead (#stateOf), each said once so that none is hidden (PR 2338 G2 L1 and L4): not one whose
  // assignment is recorded closed or whose every pull request is merged or closed. None while the pull requests were
  // not looked at, since a verdict there comes first.
  dead({ landing }) {
    if (!landing?.read && !landing?.failed) return [];
    return this.#launches.filter(item => item.gate === 'G2' && !this.#ended.has(assignmentId(item.assignment).toLowerCase())).flatMap(item => {
      // Each pull request on its own: a verdict on one says nothing of another.
      const all = this.#pullRequests(item);
      const left = (all.length ? all.filter(number => !this.#knownOver(number)).map(number => [number]) : [[]]).map(prs => ({ prs, ...this.#stateOf(item, prs, landing) })).filter(one => one.state === 'DEAD');
      if (!left.length) return [];
      const [{ moved }] = left;
      const prs = left.flatMap(one => one.prs);
      const hours = Math.floor((this.#nowMs - moved) / 3600000);
      const why = this.#side.has(item.session) ? `and nothing in its chat moved for ${hours} hours` : `its app file cannot be read, and its go-ahead was sent ${hours} hours ago`;
      return [{ key: `deadreview:${item.session}:${moved}`, section: 'deadreview', daily: false,
        text: `${item.title || '(no title)'} (session_id ${item.session})${prs.length ? `, the review of PR ${prs.map(number => `#${number}`).join(', ')}` : ''}: no verdict was found, ${why}` }];
    });
  }
  static #stopped(read, since) { return read?.stopped > since; }
  // Which of the parked chats in `next` is woken, or null: the one whose turn it is, so a chat parked for a later round
  // waits until one ran (PR 2219 G2 L1: a failed review's recheck started in place of the first review); then the one
  // parked first, unless that is only a guess (`alone`) and a later one's brief names this build (PR 2307 G2 M1).
  turnOf(next) {
    const held = next.filter(item => item.held);
    const later = next.some(item => !item.held);
    const due = held.filter(item => laterRound(item) === later);
    const from = due.length ? due : held;
    const by = item => this.#links.of(item).by;
    return (from.length && by(from[0]) === 'alone' && from.find(item => ['maker', 'slice'].includes(by(item)))) || from[0] || null;
  }
  // The chats parked for the next gate of `launch`'s task that may be for it, but do not say which build they are for.
  unmatched(launch) {
    return this.#launches.filter(item => item.held && !this.#gone(item) && item.gate === NEXT_GATE[launch.gate].next && this.#links.of(item).maybe.includes(launch));
  }
  // One of those that no other builder was given, kept for `launch`, or null: such a chat is not asked for again.
  spareFor(launch) {
    const spare = this.unmatched(launch).find(item => [undefined, launch.session].includes(this.#given.get(item.session))) || null;
    if (spare) this.#given.set(spare.session, launch.session);
    return spare;
  }
  // Whether a start not made yet (coverOf's entries) is for `launch`: true or false, or null where it may be.
  ours(launch) {
    return item => {
      const { by, builds, maybe } = this.#links.of(item);
      if (by === null) return maybe.length && !maybe.includes(launch) ? false : null;
      return builds.includes(launch) && (by !== 'alone' || null);
    };
  }
  // Which build is meant where a task has several at work: ", built by <id>", else ''.
  madeBy(launch) {
    const beside = this.#launches.some(item => item !== launch && item.gate === launch.gate && !item.held && taskOf(item.assignment) === taskOf(launch.assignment) && this.#goesOn(item));
    return beside ? `, ${launch.gate === 'G0' ? 'planned' : 'built'} by ${assignmentId(launch.assignment)}` : '';
  }
  // `which`: the pull requests its line settles, or true for the builder whole.
  settle(launch, which) { if (which === true || which.length) this.#settled.set(launch.session, which); else this.unsettle(launch.session); }
  // A ready line names these parked chats, so none of them is one too many.
  wakes(items) { for (const item of items) this.#due.add(item.session); }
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
  // looked for (a turn end right after a stop reads nothing live). One stopped on the way ended.
  #outcome(launch, prs, landing) {
    const since = launch.goAheadAt ?? launch.at;
    const posted = this.#posted(since, prs, landing);
    if (posted) return posted;
    const entry = this.#side.get(launch.session);
    const read = entry ? this.#readOf(entry) : null;
    const text = (read?.turns || []).filter(turn => turn.lastAt > since && turn.tools > 0).map(turn => String(turn.text || ''));
    const line = text.flatMap(part => [...part.matchAll(VERDICT)]).at(-1);
    if (line) return line[1] || line[2];
    const stopped = ParkedGates.#stopped(read, since);
    if (!stopped && (!entry || entry.running || read?.paused || !(entry.endedAt > since) || (read && !text.length))) return null;
    // A stopped turn has no closing words, only the last ones it wrote on the way.
    const words = stopped ? null : verdictWords(text.at(-1) || '', prs);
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
      const review = started.filter(item => !this.#named(item).length || this.#named(item).includes(number)).at(-1);
      if (review) out.set(review, [...(out.get(review) || []), number]);
    }
    return out.size ? [...out].map(([review, numbers]) => ({ review, prs: numbers })) : [{ review: started.at(-1), prs: this.#pullRequests(started.at(-1)) }];
  }

  // The gates to start parked: the next gate of every builder and planner at work, the next round of a review at
  // its first round or failed at any, and the one build or plan kept parked for the project: a planner's next build or the
  // first of `picks` (the tasks that can start, in the order they are taken, nextBuilds). Each has nobody parked or waiting
  // to start for it and no start the owner said No to (`cover.refused`). `landing` is the live read of the open pull
  // requests.
  items({ cover, lanes, landing, picks = [], order = new LaneOrder({ lanes }) }) {
    const out = [];
    const beside = [];
    const add = (key, name, id, why) => out.push({ key: `park:${key}`, section: 'park', daily: true, goesOn: /^g2/i.test(id), name, id, text: `${name} (assignment id ${id}): ${why}` });
    for (const launch of this.#launches) {
      const gate = NEXT_GATE[launch.gate];
      const entry = this.#side.get(launch.session);
      const task = taskOf(launch.assignment);
      if (!gate || launch.held || !task || !entry || this.#gone(launch) || this.#settled.get(launch.session) === true) continue;
      if (this.#landed(launch) || !this.#active(launch)) continue;
      const prs = this.#pullRequests(launch).filter(number => !this.#settled.get(launch.session)?.includes(number) && !this.#shown(launch).some(pr => pr.repo === this.#own && pr.number === number && this.#closed(pr)));
      const next = this.nextOf(launch, prs, landing).filter(item => item.held || item.at > launch.at);
      const ours = this.ours(launch);
      const started = next.filter(item => !item.held);
      const last = started.at(-1);
      const covered = (numbers, since) => cover?.next(gate.next, task, numbers, since, ours) || cover?.refused(gate.next, task, numbers, { since: launch.at, served: Boolean(last), sole: at => this.soleTask(at), ours });
      const named = numbers => (numbers.length ? `PR ${numbers.map(number => `#${number}`).join(', ')} (#${task})` : `#${task}${this.madeBy(launch)}`);
      const base = numbers => `g2-${task}${numbers.map(number => `-pr${number}`).join('')}`;
      const parked = this.turnOf(next);
      if (parked ? !this.#named(parked).length || !last || prs.every(number => this.#named(parked).includes(number)) : this.spareFor(launch)) continue;
      if (launch.gate === 'G0') {
        if (covered(prs, last?.at)) continue;
        if (!last) beside.push({ issue: task, key: `build:${launch.session}`, name: `the build of ${named(prs)}` });
        continue;
      }
      if (!last) {
        // A review another chat made counts by its verdict.
        const posted = this.#posted(launch.at, prs, landing);
        if (covered(prs) || posted === 'PASS') continue;
        if (posted) add(`review:${launch.session}:1`, `the recheck of ${named(prs)}`, this.#freeId(base(prs)), `${NEXT_ROUND[posted]} and nobody is parked for the next round`);
        else add(`review:${launch.session}`, `the review of ${named(prs)}`, this.#freeId(base(prs)), 'its build is not finished and no review is parked beside it');
        continue;
      }
      const reviews = this.#lastReviews(started, prs);
      for (const { review, prs: numbers } of reviews) {
        if (covered(numbers, review.at) || next.some(item => item.held && this.#named(item).some(number => numbers.includes(number)))) continue;
        const outcome = this.#stateOf(review, numbers, landing).state === 'DEAD' ? 'DEAD' : this.#outcome(review, numbers, landing);
        const key = `review:${launch.session}:${started.length}${reviews.length > 1 ? `:${review.session}` : ''}`;
        const why = outcome === 'NONE' && this.#below(review) ? null : NEXT_ROUND[outcome];
        if (why) add(key, `the recheck of ${named(numbers)}`, this.#freeId(base(numbers)), `${why} and nobody is parked for the next round`);
        else if (outcome === null && started.length === 1 && this.#side.has(review.session)) add(key, `the recheck of ${named(numbers)}`, this.#freeId(base(numbers)), 'its first review is at work and nobody is parked in case it fails');
      }
    }
    // One build or plan is kept parked for the project, the next in lane order, however many lanes there are
    // (INT-TK1808-26): with more, chats sat parked for days and went stale. One parked, or whose parked start waits, is that
    // one. A task with chats of its own keeps its place for another slice (INT-TK1808-9), which the controller judges at
    // hand-out.
    if (cover?.parked || this.#parkedBuilds(lanes).length) return out;
    const pick = picks.find(entry => !cover?.build(entry.issue));
    // The planner's build that nothing here is known to come before. Beside a next task, one the lanes do not list gives way.
    const first = beside.find(own => (!pick || order.lists(own.issue)) && ![...beside, pick].some(other => other && order.before(other.issue, own.issue))) || (pick ? null : beside[0]);
    if (first) add(first.key, first.name, this.#freeId(`g1-${first.issue}`), 'its planner is at work and no build is parked beside it');
    else if (pick) {
      const { issue } = pick;
      const chats = this.#launches.filter(item => this.#building(item) && taskOf(item.assignment) === issue).length;
      const more = pick.more || chats > 0 || (lanes?.working || []).some(entry => entry.issue === issue);
      add(`next:${issue}${chats ? `:${chats}` : ''}`, `the next gate ${pick.owed ? 'to start, as an earlier start skipped it with no chat to open' : 'by queue number'}, #${issue}`, this.#freeId(`g1-${issue}`),
        `${more ? 'another conflict-free slice beside its own work, if it has one' : 'nobody is parked for it'} (a G0 takes a g0 id)`);
      out.at(-1).queued = true;
    }
    return out;
  }
  #building(item) { return (item.gate === 'G0' || item.gate === 'G1') && !this.#gone(item) && !this.#landed(item) && this.#here(item); }
  // The builds and plans that sit parked: held, still wanted (unused) and not at work already, as one the owner or
  // another chat sent on is, though this chat sent it nothing.
  #parkedBuilds(lanes) {
    const spent = new Set(this.unused({ lanes }).map(entry => entry.session));
    return this.#launches.filter(item => item.held && this.#building(item) && !spent.has(item.session) && !this.#wentAhead(item));
  }
  #wentAhead(item) {
    const entry = this.#side.get(item.session);
    if (!entry) return false;
    return entry.prs.length > 0 || (entry.running && entry.turns > 0) || (this.#readOf(entry)?.turns || []).slice(1).some(turn => turn.tools > 0);
  }

  // The builds and plans parked beyond the one kept, as { session, title, why, once }, each named once to archive: all
  // but the one whose task is known to start before every other's (`order`, toolkit-owed-lane-order.cjs), of two for
  // one task the earlier. With none known to, none is named, so the next build in lane order never is. A parked
  // reviewer is never one: a reviewer waits for its own build. Nor is a chat that may hold anything but its READY: one
  // whose go-ahead was sent by anyone, whose assignment is recorded or whose effort was raised (its go-ahead is on its
  // way), that a ready line names, the owner asked the app to keep, or that did, wrote or started something, or could
  // not be read.
  surplus({ lanes, recorded, order }) {
    if (!recorded) return [];
    const assigned = new Set(recorded.map(record => record.assignment.toLowerCase()));
    const parked = this.#parkedBuilds(lanes).filter(item => !this.#due.has(item.session) && !item.raise && !assigned.has(assignmentId(item.assignment).toLowerCase()));
    const before = (a, b) => { const [one, two] = [a, b].map(item => taskOf(item.assignment)); return one !== null && one === two ? a.at <= b.at : order.before(one, two) === true; };
    const keep = parked.find(item => parked.every(other => other === item || before(item, other)));
    if (!keep) return [];
    return parked.filter(item => item !== keep && this.#onlyReady(item))
      .map(item => ({ session: item.session, title: item.title, prs: [], once: true, why: `parked for ${taskOf(item.assignment) === null ? 'no task it names' : `#${taskOf(item.assignment)}`}, and only one build or plan is kept parked` }));
  }
  // Whether a parked chat did nothing but answer its brief.
  #onlyReady(item) {
    const entry = this.#side.get(item.session);
    const read = entry && !entry.running && !entry.kept && entry.turns === 1 && !entry.prs.length ? this.#readOf(entry) : null;
    return Boolean(read) && !read.newer && !read.paused && read.turns.length === 1 && read.turns[0].tools === 0 && read.turns[0].text.trim().length > 0;
  }

  // The gates that got their go-ahead below the effort their brief pins and have not finished.
  raises({ landing }) {
    const returned = item => this.#turns(item).some(turn => returnIn(turn.text, item.gate) !== undefined);
    const finished = item => returned(item) || (item.gate === 'G2' && ![null, 'NONE'].includes(this.#outcome(item, this.#pullRequests(item), landing)));
    return this.#launches.filter(item => this.#below(item) && !this.#gone(item) && this.#side.has(item.session) && this.#active(item) && !finished(item)).map(item => ({
      key: `raise:${item.session}`, section: 'ready', parked: true,
      text: `${item.title || '(no title)'} (session_id ${item.session}) got its go-ahead below its ${item.pin} effort: ${!item.raise ? 'no raise was made' : item.raise.failed ? 'the raise failed' : `its chat shows ${this.#side.get(item.session).effort}`}. Raise it now, then tell it to carry on`,
    }));
  }

  // None for a chat the app does not show here.
  #turns(item) { return (this.#side.has(item.session) && this.#readOf(this.#side.get(item.session))?.turns) || []; }

  #parked() { return this.#launches.filter(item => item.held && this.#side.has(item.session) && !this.#gone(item)); }
  // What a caller asks GitHub about by number, as { tasks, prs }: the parked chats' tasks with no open work in `lanes`, and
  // the pull requests the app shows open that GitHub's open list (`open`, null when not read) does not hold, which may lag.
  doubted(lanes, open) { return { tasks: this.#parkedTasks(lanes), prs: open ? this.#shownOpen().filter(number => !open.has(number)) : [] }; }
  #shownOpen() { return [...new Set([...this.#side.values()].flatMap(entry => this.#archived.has(entry.session) ? [] : entry.prs.filter(pr => pr.repo === this.#own && !this.#closed(pr)).map(pr => pr.number)))]; }
  #parkedTasks(lanes) { return [...new Set(this.#parked().map(item => taskOf(item.assignment)).filter(task => task !== null && !ParkedGates.#atWork(lanes, task)))]; }
  static #atWork(lanes, task) { return ['picks', 'working', 'builds', 'blocked'].some(part => (lanes?.[part] || []).some(entry => entry.issue === task)) || (lanes?.held || []).includes(task); }
  // Whether the cached lanes say that `task` has no work left: only where every part was read, and the next tasks do not
  // fill their list, which stops at one per lane (PR 2307 G2 L2).
  static #noWork(lanes, task) {
    const { LANE_PICKS } = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
    return ['picks', 'working', 'builds', 'blocked', 'held'].every(part => Array.isArray(lanes?.[part])) && lanes.picks.length < LANE_PICKS && !ParkedGates.#atWork(lanes, task);
  }

  // The parked gates whose own work is over, as finished side sessions to archive: { session, title, why }. Only its own
  // assignment, pull request, task (`closed`: the closed ones) or build ends one (#1808 row 246: a build parked for a
  // task's next rows was listed because another build of the task returned), so one that does not say its build waits
  // while any build of its task may go on, though a pull request it only links has merged (PR 2307 G2 L1). `open` holds the
  // pull requests GitHub shows open, null when not read. A build takes no pull request and no plan's end ends it: with no
  // go-ahead for UNUSED_MS it is listed only once its task is known to have no work left to start (`lanes`). What could
  // not be read ends nothing.
  unused({ lanes = null, closed = [], open = null } = {}) {
    const over = number => !open?.has(number) && this.#knownOver(number);
    const wentOn = other => (other.held || !this.#landed(other)) && (!this.#gone(other) ? this.#here(other) : this.#shown(other).some(pr => pr.repo === this.#own && !this.#closed(pr) && (open === null || open.has(pr.number))));
    return this.#parked().flatMap(item => {
      const { by, builds } = this.#links.of(item);
      const makers = [null, 'alone', 'link'].includes(by) ? this.#links.ofTask(item) : builds;
      const named = item.gate === 'G2' ? this.#named(item) : [];
      const late = item.age > UNUSED_MS && !makers.some(other => this.#here(other) && (other.held ? !this.#gone(other) : this.#goesOn(other))) && (item.gate === 'G2' || ParkedGates.#noWork(lanes, taskOf(item.assignment)));
      const why = named.length && named.every(over) && (item.work.prs.length || !makers.some(wentOn)) ? 'its pull request is merged or closed'
        : this.#ended.has(assignmentId(item.assignment).toLowerCase()) ? 'its assignment is closed'
          : closed.includes(taskOf(item.assignment)) ? 'its task is closed'
            : item.gate === 'G2' && makers.length > 0 && !makers.some(wentOn) ? 'the work it was parked for ended'
              : late ? `no go-ahead came in ${Math.floor(item.age / 3600000)} hours` : null;
      return why ? [{ session: item.session, title: item.title, prs: [], why: `parked and never used: ${why}` }] : [];
    });
  }
}

// The side sessions `entries` ({ session, title, prs, why?, once? }) as items to archive, `once` for one named only once.
// One whose archive call was refused twice (`refused`: the call and its one retry) is the owner's to archive now, listed once.
function archiveItems(entries, refused) {
  return entries.map(({ session, title, prs, why, once }) => {
    const text = `${title || '(no title)'}: session_id ${session}`;
    if ((refused?.get(session) || 0) >= 2) return { key: `refused:${session}`, section: 'refused', daily: false, text };
    return { key: `${once ? 'spare' : 'side'}:${session}`, section: once ? 'spare' : 'side', daily: !once, text: `${text}${why ? `, ${why}` : prs.length ? `, PR ${prs.map(n => `#${n}`).join(', ')} merged or closed` : ''}` };
  });
}

module.exports = Object.freeze({ DEAD_REVIEW, GO_AHEAD, PARK, ParkedGates, UNUSED_MS, archiveItems, reviewSteps });
