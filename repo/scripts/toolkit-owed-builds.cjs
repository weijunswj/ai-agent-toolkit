'use strict';

// Which build a gate chat belongs to: the one place the turn-end owed check (toolkit-owed-check-hook.cjs), its waiter and
// the waiting starts ask. A task may have several builds at work, so its number alone never says it.
//
// The failure it prevents: every line that paired a review with its builder matched them by the task number. On 22 Dec
// 2026 the ready line of one build named another build's parked reviewer twice, and a build parked for a task's next rows
// was called finished because another build of the task had returned.
//
// It reads only the briefs, pull requests and chats it is given. Where they do not say which build, it says so.

const { NEXT_GATE, assignmentId, commitsIn, messagePrs, plainPrs, statedPrs, taskLine, taskOf, trainOf } = require('./toolkit-owed-ready-line.cjs');

// The gate whose work each gate takes on.
const BEFORE = Object.freeze(Object.fromEntries(Object.entries(NEXT_GATE).map(([gate, { next }]) => [next, gate])));

// The assignment id of the build (or plan) a brief says its work comes from, as real briefs write it: "built by
// g1-7-lanes", "the PR its builder g1-7-2 opens", "the PR from builder g1-7-a". And the earlier round a recheck
// follows: "the recheck after round 1 by g2-7-lanes".
const MADE_BY = /\b(?:built by|planned by|builder|planner)[ \t]*:?[ \t]+[`*]*(g[01][a-z]?-\d[\w.-]*)/gi;
const ROUND_BY = /\bby[ \t]+[`*]*(g2[a-z]?-\d[\w.-]*)/gi;
const idsIn = (text, pattern) => [...new Set([...String(text).matchAll(pattern)].map(match => match[1].toLowerCase().replace(/[.-]+$/, '')))];

// The slice an assignment id names (`g1-7-lanes` and `g2-7-lanes-2` are both `lanes`), or '' for a neutral id: numbers,
// rounds and pull requests name none.
const sliceOf = id => String(id).toLowerCase().replace(/^[a-z]+\d*[a-z]*-\d+/, '').split('-').filter(part => part && !/^(?:\d+|r\d+|pr\d+)$/.test(part)).join('-');
const idOf = item => assignmentId(item.assignment).toLowerCase();
// Every id a chat has had on its task: a fix round gives a builder a new one, while its reviewer's brief names the first.
const idsOf = item => item.ids || [idOf(item)];

// What a brief says of the work it is for: { prs, makers, rounds, others, train }: the pull requests it states, never one
// it only links; from its Assignment, Job and Task lines alone (the rest may mention the builds beside it), the builds (or
// plans) it names and the earlier rounds it follows; whether its Task line gives a pull request (`others`); and whether it
// is a merge train's review (`train`).
function workNamed(brief) {
  const { declaredGate, parseBrief } = require('./toolkit-gate-route.cjs');
  const parsed = parseBrief(brief, { opening: false });
  const before = { G1: 'g0', G2: 'g1' }[declaredGate(parsed)];
  const lines = [parsed.assignment, parsed.job, taskLine(brief)].filter(Boolean).join('\n');
  return { prs: statedPrs(brief), makers: before ? idsIn(lines, MADE_BY).filter(id => id.startsWith(before)) : [], rounds: idsIn(lines, ROUND_BY),
    others: plainPrs(taskLine(brief)).length > 0, train: trainOf(brief) !== null };
}

class BuildLinks {
  #launches; #prsOf; #goesOn; #gone;
  #found = new WeakMap();
  // `prsOf(launch)`: a build's own pull requests; `goesOn(launch)`: whether more may come of it; `gone(launch)`: archived.
  constructor({ launches, prsOf, goesOn, gone }) {
    this.#launches = launches; this.#prsOf = prsOf; this.#goesOn = goesOn; this.#gone = gone;
  }

  // The builds (or plans) of `item`'s task, held ones too.
  ofTask(item) {
    const task = taskOf(item.assignment);
    return task === null ? [] : this.#launches.filter(other => other.gate === BEFORE[item.gate] && taskOf(other.assignment) === task);
  }

  // The builds a gate chat (or a start of one: { gate, assignment, work, prs, at }) is for, as { by, builds, maybe }. A
  // merge train's review is no build's (`train`). Else the first of these that tells decides: the pull request it states,
  // the build it names, the earlier round it follows, the slice in its assignment id, a pull request it only links whose
  // build goes on, then the task's only build (`alone`). That last one is a guess, so it holds only where no other build of
  // the task is parked or at work, and the brief links and its Task line gives no pull request (PR 2307 G2 M1). `by` is null
  // where none tells, and `maybe` holds the builds it may then be for. Builds that share a pull request (a second builder
  // took it over) are one.
  of(item) { return this.#find(item, new Set()); }
  #find(item, seen) {
    if (this.#found.has(item)) return this.#found.get(item);
    seen.add(item);
    const found = this.#read(item, seen);
    this.#found.set(item, found);
    return found;
  }
  #read(item, seen) {
    if (item.work.train) return { by: 'train', builds: [], maybe: [] };
    const all = this.ofTask(item);
    const { prs, makers, rounds } = item.work;
    const match = (by, builds) => ({ by, builds: all.filter(build => builds.includes(build) || this.#prsOf(build).some(number => builds.some(other => this.#prsOf(other).includes(number)))), maybe: [] });
    // The builds found, where they are one build, else null.
    const one = (by, found) => (first => (found.length && found.every(build => first.builds.includes(build)) ? first : null))(match(by, found.slice(0, 1)));
    const having = numbers => all.filter(build => this.#prsOf(build).some(number => numbers.includes(number)));
    const stated = having(prs);
    if (stated.length) return match('pr', stated);
    if (makers.length) return match('maker', all.filter(build => makers.some(id => idsOf(build).includes(id))));
    const earlier = this.#launches.filter(other => other.gate === item.gate && !seen.has(other) && rounds.some(id => idsOf(other).includes(id))).flatMap(other => this.#find(other, seen).builds);
    if (earlier.length) return match('round', earlier);
    // A build whose pull requests are known is never the one of a chat that states another.
    const open = prs.length ? all.filter(build => !this.#prsOf(build).length) : all;
    const slice = sliceOf(idOf(item));
    const links = prs.length ? [] : item.prs;
    const told = one('slice', slice ? open.filter(build => idsOf(build).some(id => sliceOf(id) === slice)) : []) || one('link', having(links).filter(build => this.#goesOn(build)));
    if (told) return told;
    const live = all.filter(build => !this.#gone(build) && (build.held || this.#goesOn(build)));
    const pool = live.length ? live : all.filter(build => !build.held && !this.#gone(build));
    const alone = pool.some(build => build.held || !open.includes(build)) || links.length || item.work.others ? null : one('alone', pool);
    if (alone) return alone;
    const maybe = pool.filter(build => open.includes(build));
    return { by: prs.length && !maybe.length ? 'pr' : null, builds: [], maybe };
  }
}

// What the go-ahead `message` adds to a parked `launch`: the commits it names and, where the brief states no pull request,
// the one it gives, which counts as stated, over one the brief only links.
function givenWork(launch, message) {
  const prs = launch.work.prs.length ? [] : messagePrs(message, launch.gate);
  return { commits: [...launch.commits, ...commitsIn(message)], ...(prs.length ? { prs, work: { ...launch.work, prs } } : {}) };
}

// `transcript` with each launch read by the assignment this computer recorded for its chat last (`recorded`: its gate session
// records, null when they could not be read), one still open first. A chat parked for one task and given another by its
// go-ahead is of that other one; its first message says so only where no record names the chat (#1808 row 365). The record
// holds no pull request, so that is the one its id names, else the one a message gave it last, else, on the same task, what
// its first message says. A chat whose messages were not read (`messages`) is read by its record.
function recordedWork(transcript, recorded) {
  const { gateSessionHash } = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const launches = transcript.launches.map(launch => {
    const own = gateSessionHash(launch.session);
    const mine = (recorded || []).filter(record => record.sessions.at(-1) === own).sort((a, b) => a.closed - b.closed || Date.parse(b.at) - Date.parse(a.at));
    const [last] = mine;
    const stays = taskOf(launch.assignment) === last?.issue;
    if (!last || (last.assignment.toLowerCase() === idOf(launch) && mine.length === 1)) return launch;
    const ids = [...new Set([...mine.filter(record => record.issue === last.issue).map(record => record.assignment.toLowerCase()), ...(stays ? [idOf(launch)] : [])])];
    if (last.assignment.toLowerCase() === idOf(launch)) return { ...launch, ids };
    const assignment = `${last.assignment} (issue #${last.issue})`;
    const sent = (transcript.messages || []).filter(message => launch.names?.includes(message.target));
    const goAhead = launch.gate === 'G2' ? sent.find(message => message.at === launch.goAheadAt)?.prs : null;
    const [given] = sent.findLast(message => message.job.length)?.job ?? goAhead ?? [];
    const work = workNamed(`Gate: ${launch.gate}\nAssignment: ${assignment}${given ? `\nJob: PR ${given}` : ''}`);
    return { ...launch, assignment, ids, ...(stays && !work.prs.length && !work.train ? {} : { work, prs: work.prs }) };
  });
  return { ...transcript, launches };
}

// A message from a gate chat, as its own words: the app wraps them in a tag and adds a note of its own. They go up to the
// last closing tag, and one with no tag is read whole, so nothing of it is left out.
const wordsOf = text => /<cross-session-message\b[^>]*>([\s\S]*)<\/cross-session-message>/.exec(text)?.[1] ?? String(text ?? '');
// The plain news a gate chat sends, each a whole sentence that asks for nothing but the review it is passed on for. Any
// other sentence may ask for more, in words no list knows, so it keeps its message listed (PR 2459 G2 M1). One line too many
// is right here and one too few is the fault: add a sentence only where it can ask for nothing.
const PR = '(?:PR|pull request) #?(?<pr>\\d+)';
const SHA = '(?<commit>[0-9a-f]{7,40})';
const SOME = '(?:no|one|two|three|four|five|six|seven|eight|nine|\\d+)';
// A return's values are the one list's (programme-state.cjs), but for the one that asks the owner something. Read at the first use.
let sentences = null;
const news = () => sentences ??= [
  `(?:${PR}(?: has a|'s) )?(?<fresh>new head)(?: is|[:,])? ${SHA}`, `${PR} is (?:now )?at ${SHA}(?: now)?`, `(?:I )?pushed ${SHA}`,
  '(?:please )?review (?:that|this) one(?:,? (?:and )?not [0-9a-f]{7,40})?',
  `(?:${PR}: )?(?:PASS|FAIL) at ${SHA}(?:(?:,| and|, and) ${SOME} (?:High|Medium|Low)s?)*`,
  `(?:${PR}: )?(?:its |the |all )?(?:CI|checks|tests) (?:(?:is|are) )?(?:still |now )?(?:runs?|running|green|pass|passed|passing)(?: (?:at|on) (?:it|that head|this head|${SHA}))?`,
  '(?:toolkit-return)?', 'return_id: [\\w.-]+', `verdict_requested: (?:${require('../../skills/github-program-reconciler/scripts/programme-state.cjs').REQUESTED_VERDICTS.filter(value => value !== 'WAITING_OWNER').join('|')}|DELTA_REVIEW|none)`, `at_head: ${SHA}`, 'blockers: none',
  `next_action: (?:none|(?:Controller: )?(?:start|launch) (?:the )?(?:(?:first|second|third|next|delta|G2) )*(?:G2|review|recheck)(?: (?:of|on|for) ${PR})?(?: at this head)?)`,
].map(sentence => new RegExp(`^(?:${sentence})$`, 'i'));
// What a message tells, sentence by sentence, as [{ pr, commit, fresh }], null for what a sentence does not name (`fresh`: it
// calls the commit a new head). Null where any sentence of it is no plain news.
function newsIn(text) {
  const told = [];
  for (const sentence of wordsOf(text).split(/[\r\n]+|(?<=[.;!?]) +/)) {
    const words = sentence.replace(/[*`]/g, '').replace(/[ \t]+/g, ' ').trim().replace(/^- /, '').replace(/[.;]$/, '');
    const found = news().map(said => said.exec(words)).find(Boolean);
    if (!found) return null;
    const { pr, commit, fresh } = found.groups ?? {};
    told.push({ pr: pr ? Number(pr) : null, commit: commit?.toLowerCase() ?? null, fresh: Boolean(fresh) });
  }
  return told;
}
const sameCommit = (one, other) => one.startsWith(other) || other.startsWith(one);
// Whether `peer`, a gate chat's message about the pull requests `prs`, was acted on by what this chat sent the other gate
// chats of those: `sent`, each { prs, at, commits }. Every sentence of it is plain news, and for each pull request one such
// message after it names each commit it tells of (a new head may have been given before it came), or is any message where
// it tells of none. A sentence that names no pull request is about the one named before it, else about them all.
function passedOn(peer, prs, sent) {
  const told = prs.length && /\S/.test(wordsOf(peer.text)) ? newsIn(peer.text) : null;
  if (!told) return false;
  let about = prs;
  const owed = told.map(({ pr, commit, fresh }) => { if (pr) about = [pr]; return { about, commit, fresh }; });
  const reached = (pr, commit, fresh) => sent.some(message => (fresh || message.at > peer.at) && message.prs.includes(pr) && (!commit || message.commits.some(given => sameCommit(given.toLowerCase(), commit))));
  const heads = owed.filter(({ commit }) => commit);
  return heads.every(({ about: on, commit, fresh }) => on.every(pr => reached(pr, commit, fresh)))
    && owed.every(({ about: on }) => on.every(pr => heads.some(head => head.about.includes(pr)) || reached(pr, null, false)));
}

module.exports = Object.freeze({ BuildLinks, givenWork, passedOn, recordedWork, workNamed });
