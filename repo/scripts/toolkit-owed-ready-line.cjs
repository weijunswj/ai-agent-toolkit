'use strict';

// The ready line of the turn-end owed check (toolkit-owed-check-hook.cjs), and the brief reads it and the
// waiting-start and moved-head checks share: the task and pull requests a gate launch is for. It reads only its
// arguments and the return-block parser.

const path = require('node:path');
const { assignmentPrs } = require('./toolkit-owed-landing-items.cjs');
const { onlyAnswers } = require('./toolkit-side-turns.cjs');

const SCRIPTS = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');

// The assignment id an Assignment line starts with (its first word, backticks and asterisks removed), or '' for no
// line and for `none` in any case, a gate outside a programme (the launch hook reads both the same way): real
// lines often add a note after it ("g1-6-s1 (issue #6, round 2)"), and a gate-session record holds the id alone.
// PR 2106 G2d M3: read as an id, `none` let one such gate's start clear another's waiting start.
function assignmentId(line) {
  const id = String(line || '').replace(/[`*]/g, '').trim().split(/\s+/)[0];
  return id.toLowerCase() === 'none' ? '' : id;
}

// The task a brief's Assignment line names (`issue #<n>` or `#<n>`, else the number after the gate in an
// id like `g1-<n>-...`), or null: the ready line never guesses one.
function taskOf(assignment) {
  const text = String(assignment || '');
  const match = /#(\d+)\b/.exec(text) || /^`?[a-z][a-z0-9]*-(\d+)\b/i.exec(text.trim());
  return match ? Number(match[1]) : null;
}

// The pull requests a gate launch is for, from the first of these that names any: the `pr<N>` parts of its
// Assignment id (assignmentPrs), the pull requests its Assignment line names in plain text ("PR 1891", "pull
// request #1891"), its `Job: PR <n>` line, the merge train it reviews (trainOf; these four are the ones it states:
// statedPrs), then, for any gate but a train's review, every pull request link in its brief; none when it names none. PR 1974 G2 M3: the 8 Dec
// 2026 review g2-1808-s6 named PR 1891 only in plain text ("Assignment: g2-1808-s6 (issue ...#1808, PR 1891,
// round 1, full review)"), so it matched no builder and the ready line said its review had not started while it
// ran. A plain mention elsewhere in the brief is not read (PR 2079 G2 M2): a brief that cites a sibling ("builds
// on the rows PR 1891 left open") would clear that sibling's ready line. A mention is the word PR (any case) or "pull
// request" standing on its own, then the number, so an id part (`-pr5`) or a longer number is not one. The id
// is the line's first word (backticks dropped), so `g2-7-pr5 (round 2)` names PR 5 as `g2-7-pr5` does. A planner's or
// builder's brief links the work it follows, never its own pull request, so its links are not read (PR 2219 G2 L12:
// another pull request's failed review decided for it); the app shows its own.
const jobPrs = jobs => jobs.map(job => /^`?PR #?(\d+)\b/.exec(job)).filter(Boolean).slice(0, 1).map(match => Number(match[1]));
const PLAIN_PR = /(?<![\w-])(?:pr|pull request)[ \t]*#?(\d+)(?!\w)/gi;
const plainPrs = text => [...new Set([...String(text || '').matchAll(PLAIN_PR)].map(match => Number(match[1])))];
const parsedBrief = brief => require('./toolkit-gate-route.cjs').parseBrief(brief, { opening: false });
const taskLine = brief => (({ task }) => (task === null ? '' : `Task: ${task}`))(parsedBrief(String(brief || '')));
// The merge train a review is of, as { pr }, null for its number where the brief gives none, or null for any other gate:
// its id says so (`g2-7-train40`, `g2-train-40`, `g2t-7-next-train`), or its Job or Task line opens on it ("a delta review
// of merge train PR 40", "Task: #7 merge train PR 40 (members ...)"). It states that pull request and links its members',
// which are other builds' work (PR 2307 G2 M1).
const TRAIN_ID = /^(?:g2t-|g2[a-z]?-(?:\d+-)?train(\d+)|g2[a-z]?-train-(\d+))/i;
const TRAIN_LINE = /\b(?:review|recheck|check|delta) of (?:the )?(?:merge )?train (?:PR|pull request)[ \t]*#?(\d+)\b|^\W*Task:[ \t]*[^#\n]{0,80}#\d+[ \t]*(?:\([^)\n]*\))?[ \t]*:?[ \t]*(?:the )?(?:merge )?train (?:PR|pull request)[ \t]*#?(\d+)\b/im;
function trainOf(brief) {
  const { assignment, job } = parsedBrief(brief);
  const id = TRAIN_ID.exec(assignmentId(assignment));
  const line = TRAIN_LINE.exec(`Job: ${job ?? ''}\n${taskLine(brief)}`);
  const number = id?.[1] ?? id?.[2] ?? line?.[1] ?? line?.[2];
  return id || line ? { pr: number ? Number(number) : null } : null;
}
function statedPrs(brief) {
  const { assignment, job } = parsedBrief(brief);
  for (const found of [assignmentPrs(assignmentId(assignment)), plainPrs(assignment), jobPrs([job ?? ''])]) if (found.length) return found;
  return [trainOf(brief)?.pr].filter(Boolean);
}
function launchPrs(brief) {
  const stated = statedPrs(brief);
  if (stated.length || trainOf(brief) || Object.hasOwn(NEXT_GATE, require('./toolkit-gate-route.cjs').declaredGate(parsedBrief(brief)))) return stated;
  return [...new Set([...String(brief || '').matchAll(/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)\b/g)].map(match => Number(match[1])))];
}

// The pull request a go-ahead gives a parked `gate`, as launchPrs gives them: its `Job: PR <n>` line's. A review's
// else names it as what to review (the pull request after "review" or "recheck", or with the commit to read), so one
// it only mentions first never takes it (PR 2219 G2 L6), and last the first pull request it names. A planner or builder
// is given work, not a pull request, so only a Job line counts there.
const REVIEWS_PR = [/\b(?:re-?)?(?:review|check|delta)(?:[ \t]+of)?[ \t:]+(?:the[ \t]+)?(?:pr|pull request)[ \t]*#?(\d+)(?!\w)/i, /(?<![\w-])(?:pr|pull request)[ \t]*#?(\d+)[ \t]+at[ \t]+(?:head[ \t]+)?`?[0-9a-f]{7,40}\b/i];
function messagePrs(text, gate) {
  const body = String(text || '');
  const [job] = jobPrs(require('./toolkit-gate-brief.cjs').briefFields(body.split(/\r?\n/)).jobs);
  const reviewed = () => REVIEWS_PR.map(pattern => pattern.exec(body)?.[1]).find(Boolean) ?? plainPrs(body)[0] ?? /\/pull\/(\d+)\b/.exec(body)?.[1];
  const found = job ?? (gate === 'G2' ? reviewed() : undefined);
  return found === undefined ? [] : [Number(found)];
}

// Whether a planner's or builder's closing `text` hands its work over in plain words: it opens with the verdict its next
// gate waits for and, for a builder, names a commit. All 113 such closings of the 30 days to 20 Dec 2026 read so, 56 of
// them with an old background job still open (PR 2218 waited 2 hours as paused); a note that only promises one ("I'll
// send READY_FOR_G2 once CI is green") does not, nor does one whose verdict word is followed by a wait ("READY_FOR_G2:
// waiting on CI at abc1234", PR 2229 G2 M1). No real hand-over of those 30 days opens its words after the verdict so.
const HANDS_OVER = { G0: /^[\s*_`#>-]*PLAN_READY\b[*_`.]*(?=\s*(?:[:([`*]|$))/, G1: /^[\s*_`#>-]*READY_FOR_G2\b[*_`.]*(?=\s*(?:[:([`*]|at\b|PR\b|https:|[0-9a-f]{7,40}\b|$))/ };
// Its wait words opening a text with no verdict word before them wait as well (plainReturn asks that of one line's value).
const STILL_WAITS = /^[\s*_`#>-]*(?:(?:PLAN_READY|READY_FOR_G2)\b[\s*_`.:]*)?(?:not|wait(?:s|ing)?|pending|once|when|after|until|as soon as|still|soon|blocked|hold(?:s|ing)?|held)\b/i;
function saysReady(text, gate) {
  const opening = String(text || '').split('\n').find(line => line.trim()) || '';
  return Boolean(HANDS_OVER[gate]?.test(opening)) && !STILL_WAITS.test(opening) && (gate !== 'G1' || /\b[0-9a-f]{7,40}\b/.test(text));
}

// The return a builder closes with in plain lines, as real closings write it (57 in the 30 days to 31 Dec 2026, 56 of them read as
// a pause, #1808 row 384): a line that holds `return_id: <id>` and nothing else but a note in brackets, and a `head:` or
// `at_head:` line that opens with the full commit. The last such id counts. A note on either that says it is still to come
// (TO_COME; one that opens on the checks speaks of them) or that it is a draft makes it none; "as expected" and "out of draft" say
// the opposite. So does a return quoted from another chat, told by `>`, by the id of another gate, or by the line just above it, a
// sentence that ends in a colon ("The other builder closed so:"; a label of one or two words, as "toolkit-return:", is none), unless
// it plainly leads in the builder's own ("Here is my return:", OWN; #1808 row 453). Of 121 real ones by 31 Dec 2026 none had such a note or id, and one
// such a line. Null for any other text, and where a verdict line asks for none or waits, or a status line says anything but
// ready (saysReady): a note that work goes on is no return. A verdict in other words ("G2 delta", "READY_TO_LAND") is kept as it is, and two different commits give no `at_head`: like a
// block that says so, that return is a result to read and never ready for review.
const LABELLED = /^[ \t]*(?:- )?(return_id|verdict_requested|verdict|status|at_head|head):(.*)$/i;
const ASKS_NONE = /^(?:$|(?:none|no|n\/a|-)(?![\w-]))/i;
const TO_COME = /^(?![\s,;(-]*(?:the )?(?:CI|checks?|tests?)\b).*\b(?:not|yet|to come|to follow|follows?|coming|will|wait(?:s|ing)?|pending|once|when|until|later|soon|tomorrow|tonight|still|planned|example|expected|if|unless|provided|assuming)\b/i;
const DRAFT = /\bdraft\b/i;
const NO_NOTE = /\b(?:as|than) (?:expected|planned|agreed)\b(?=\s*(?:[,.;:)]|$))|\b(?:not|no longer|out of)(?: an?| the| in)? draft\b/gi;
const comes = words => (said => TO_COME.test(said) || DRAFT.test(said))(words.replace(NO_NOTE, ''));
const OTHER_GATE = /^g[02]-/i;
const QUOTES = /^\S+(?:[ \t]+\S+){2,}:$/;
const OWN = /^(?:(?:here(?: is|'s)|below is|this is) )?(?:(?:and|so) )*(?:(?:the|my|our|this (?:build|round)'s) )?(?:(?:final|plain) )*(?:return|hand-?over)(?: block)?(?: for (?:(?:the|this|its) )?(?:reviewer|review|controller|round|build))*:$/i;
function plainReturn(text) {
  const found = { return_id: [], head: [], verdict: [], status: [] };
  let above = '', quoted = false;
  for (const line of String(text || '').split(/\r?\n/).map(row => row.replace(/^[ \t]*```.*|[*`]/g, ''))) {
    const [, label, value] = LABELLED.exec(line) || [];
    if (label?.toLowerCase() === 'return_id') quoted = QUOTES.test(above) && !OWN.test(above);
    if (label) found[{ at_head: 'head', verdict_requested: 'verdict' }[label.toLowerCase()] ?? label.toLowerCase()].push(value.trim());
    else if (line.trim() && !/^[ \t]*(?:- )?[\w-]+:[ \t]*\S/.test(line)) above = line.trim();
  }
  const [, id, note = ''] = /^([\w.-]+)(?:[ \t]+(\([^()]*\)))?$/.exec(found.return_id.at(-1) ?? '') ?? [];
  const given = found.head.map(value => /^([0-9a-f]{40})\b(.*)$/i.exec(value)).filter(Boolean);
  const heads = [...new Set(given.map(([, commit]) => commit.toLowerCase()))];
  const ready = value => saysReady(`${value}\n${heads[0]}`, 'G1');
  if (!id || quoted || OTHER_GATE.test(id) || !heads.length || [note, ...given.map(([,, rest]) => rest)].some(comes) || !found.status.every(ready) || found.verdict.some(value => ASKS_NONE.test(value) || STILL_WAITS.test(value))) return null;
  return { return_id: id, verdict_requested: found.verdict.find(value => !ready(value)) ?? 'READY_FOR_G2', at_head: heads.length === 1 ? heads[0] : null };
}
// The return a closing `text` of a gate carries: its last toolkit-return block's, null for a block of its own that cannot be read, or a
// builder's plain lines after that block or without one; undefined for none, and for a builder's quote of another gate's.
function returnIn(text, gate) {
  const said = String(text || '');
  const at = said.lastIndexOf('```toolkit-return');
  const plain = gate === 'G1' ? plainReturn(at < 0 ? said : said.slice(at).split('\n```').slice(1).join('\n')) : null;
  const block = plain || at < 0 ? {} : require(path.join(SCRIPTS, 'programme-checkpoint.cjs')).parseReturnBlock(said);
  const found = plain ?? block.entry ?? (block.error ? null : undefined);
  return gate === 'G1' && OTHER_GATE.test(found?.return_id) ? undefined : found;
}
const handsOver = (text, gate) => saysReady(text, gate) || (gate === 'G1' && plainReturn(text) !== null);

// Whether a review's closing `text` gives its verdict: the machine line anywhere, or its opening line says PASS or FAIL
// in capitals, or says in words that reviews or pull requests pass or fail. The bare word is read in capitals only (PR
// 2229 G2 M1): progress lines say "Head tests pass" or "33 of 270 fail" in lower case. In words, the first pass or fail
// of the opening clause is a verdict when the words before it name a review or pull request and no CI, checks or tests
// ("All four PRs pass their round 3 recheck", not "Still on the checks: all five rows pass"). Of 2,179 closings of
// reviews on this computer in the 30 days to 21 Dec 2026, this reads every verdict the plain words gave and none of
// 30 progress lines with "pass" or "fail" in them.
// The machine line, and a return's (of the values one may hold, programme-state.cjs REQUESTED_VERDICTS, these two say a result).
const VERDICT_LINE = /^verdict_requested:[ \t]*(PASS|FAIL)\b|\bToolkit-G2:[ \t]*(PASS|FAIL)\b/m;
const VERDICT_WORD = /\b(?:PASS|FAIL)\b/;
const VERDICT_VERB = /\b(?:pass(?:es|ed)?|fail(?:s|ed)?)\b/i;
const REVIEWED = /\b(?:PRs?|pull requests?|(?:re-?)?reviews?|rechecks?|G2s?|rounds?)\b/i;
const RUN_WORD = /\b(?:CI|checks?|tests?)\b/i;
function reviewSays(opening) {
  const clause = opening.split(';')[0];
  const verb = VERDICT_VERB.exec(clause);
  const before = verb ? clause.slice(0, verb.index) : '';
  return REVIEWED.test(before) && !RUN_WORD.test(before);
}
function givesVerdict(text) {
  const opening = String(text || '').split('\n').find(line => line.trim())?.slice(0, 500) || '';
  return VERDICT_LINE.test(String(text || '')) || VERDICT_WORD.test(opening) || reviewSays(opening);
}

// A turn whose end is a result whatever still runs: it carries a return block or hands its work over in plain words
// (handsOver), it is a review's verdict, or it asked the owner something.
const reports = (turn, launch) => turn.asks || returnIn(turn.text, launch?.gate) !== undefined || handsOver(turn.text, launch?.gate) || /\bToolkit-G2:/.test(turn.text) || (launch?.gate === 'G2' && (/\b(?:PASS|FAIL)\b/.test(turn.text) || givesVerdict(turn.text)));
// A turn that did no work is no result to act on (INT-TK421-1525, S1): one with no tool call (an
// acknowledgement, "Parked", "Holding", a held session's READY), or a background-task wake that wrote
// nothing and sent nothing. On 2-3 Dec 2026, 36 of 116 stops listed such a turn.
const noWork = turn => turn.tools === 0 || (turn.from === 'task' && turn.writes === 0 && turn.sends === 0);
// Whether a turn after a hand-over takes nothing back: it did no work, or only answered a message from `self` (null: from any
// chat) and left no job running.
const takesNothing = (turn, self) => noWork(turn) || (onlyAnswers(turn, self ?? turn.by) && turn.waits.size === 0);
// How long a message the chat has not read holds its hand-over back: a job sent after the hand-over (JOB), or any other message.
// This chat's own counts from the later of the two, another chat's from the hand-over, so that several in a row do not hold it with
// no end. A message to a chat between turns is read within seconds, so one unread for longer never reached it, and the hand-over is
// then told with that said.
const UNREAD_MS = Object.freeze({ JOB: 60 * 60 * 1000, OTHER: 15 * 60 * 1000 });
// A message counts as the one a chat read when it was sent up to this long before the time this chat's own row of it shows.
const SENT_SLACK_MS = 5000;
// Where a gate chat stands: the one answer the ready line, the finished-checks line (toolkit-owed-checks-done.cjs) and the board's
// chat signs (toolkit-claude-chat-signs.cjs) ask for (#1808 rows 271, 278, 384 and 412). `read` is its log (sideTurns) and
// `orders` the messages this chat (`self`) sent it ({ at, order }: when, and whether it gives an assignment or a job). Returns:
// - `turn`: the newest turn that says where it stands, or null; one after a hand-over that takes nothing back is passed over;
// - `handed`: whether that turn handed over or gave a result. A question to the owner beside it does not count;
// - `spent`: whether an order overtook that hand-over: a job it read after it, or a message not read yet (`waits`). Messages wait
//   while a chat is busy, so the builder of PR 2492 handed over at 21:02Z on 30 Dec 2026 with an order of 20:30Z unread, then
//   worked on it. Its hand-over was real for its commit, but a review of it would be of a head about to change, so nothing is
//   said until its next one;
// - `waits`: whether a message it has not read holds the hand-over back now (UNREAD_MS), one another chat sent it included
//   (`queued` of sideTurns, #1808 row 457), and `unread`: the newest such message, however long ago, as { at, by }, `by` null
//   for this chat's own, or null;
// - `taken`: when it last read a job given to it, by its own log, or -Infinity: what it did before that is overtaken too;
// - `kept`: where its calls since it last handed over may have made a commit and not pushed from that folder since, { since,
//   folders }: when that was, and the folders of a `git commit` among them; else null (keptHere);
// - `round`: when the newest job sent before that turn ended was sent, or -Infinity: a hand-over is told once in each round;
// - `asked`: the newest turn since both that asks the owner something, or null.
function whereStands(read, launch, { self = null, orders = [], nowMs = Infinity } = {}) {
  const hands = item => reports({ ...item, asks: false }, launch);
  const at = read.turns.findLastIndex(item => hands(item) || !takesNothing(item, self));
  const turn = read.turns[at] ?? null;
  // A row that holds several messages shows the first one's time, so the others are known by their words (150 of 2,823 in 30 days).
  const isOf = (item, order) => item.by === self && (item.bodies.includes(order.text) ? item.at : item.sentAt ?? item.at) >= order.at - SENT_SLACK_MS;
  const handed = turn !== null && hands(turn);
  // An order from before the rows read may have been read before them too.
  const left = [...orders.filter(order => order.at >= read.from && !read.heard.some(item => isOf(item, order))).map(({ at: sent, order }) => ({ at: sent, order, by: null })),
    // This chat's own messages are known by its own log, and by their words where the app names only a pipe.
    ...read.queued.filter(item => item.by !== self && (/^local_/.test(item.by) || !orders.some(order => item.text.includes(order.text))))].sort((one, other) => one.at - other.at);
  const waits = handed && left.some(order => nowMs - (order.by === null ? Math.max(order.at, turn.lastAt) : turn.lastAt) < (order.order && order.at > turn.lastAt ? UNREAD_MS.JOB : UNREAD_MS.OTHER));
  const taken = Math.max(-Infinity, ...read.heard.filter(item => item.job).map(item => item.at));
  const last = read.turns.findLastIndex(hands);
  const made = new Map();
  for (const { what, folder } of last < 0 ? [] : read.turns.slice(last + 1).flatMap(item => item.kept)) { if (what === 'push') made.delete(folder); else made.set(folder, made.get(folder) || what === 'commit'); }
  const kept = made.size ? { since: read.turns[last].lastAt, folders: [...made.keys()].filter(folder => made.get(folder)) } : null;
  const spent = waits || (handed && taken > turn.lastAt);
  const round = Math.max(-Infinity, ...orders.filter(order => order.order && order.at <= turn?.lastAt).map(order => order.at));
  const unread = left.at(-1) ?? null;
  return { turn, handed, spent, waits, unread, taken, kept, round, asked: read.turns.slice(Math.max(at, 0)).findLast(item => item.asks && item.lastAt > taken) ?? null };
}
// What a line about such a chat adds, where git in the build's own folder shows a commit made since that no branch of `origin`
// holds, or why that could not be told (#1808 row 452): the words of its calls took a trial merge, another repository's commit, a
// failed one and a search for one too. Git has until `by` (on performance.now()'s clock).
function keptHere(stands, entry, { by, deps }) {
  const made = stands?.kept ? require('./toolkit-unsaved-work.cjs').madeSince(entry.cli, stands.kept, by - performance.now(), deps) : false;
  if (typeof made === 'string') return `; it may have made a commit after its hand-over, and whether GitHub holds it could not be told: ${made}`;
  return made ? '; it made a commit after its hand-over and has not pushed it, so newer work is only on its computer' : '';
}
// Whether `turn` of `turns` ends in its gate's closing word (a hand-over or a verdict) for the first time, or at
// another commit than before. That is a result however little the turn itself did: a builder that pushed earlier often
// only reads its green checks and closes (#1030 row 136). The same closing said again is none.
// So is each reply whose return is passed over as quoted, the same one again too (#1807 row 219): it may be the chat's own.
const passedOver = text => text.includes('```toolkit-return') && Object.values(require(path.join(SCRIPTS, 'programme-checkpoint.cjs')).parseReturnBlock(text)).every(part => part === null);
const closesGate = (turn, launch) => handsOver(turn.text, launch?.gate) || (launch?.gate === 'G2' && givesVerdict(turn.text)) || passedOver(turn.text);
const commitIn = text => /\b[0-9a-f]{7,40}\b/.exec(text)?.[0].slice(0, 7);
function firstClosing(turn, turns, launch) {
  if (!closesGate(turn, launch)) return false;
  const before = turns.slice(0, turns.indexOf(turn)).filter(item => closesGate(item, launch));
  const commit = commitIn(turn.text);
  return passedOver(turn.text) || !before.length || Boolean(commit && before.every(item => commitIn(item.text) !== commit));
}

// The ready line (#1808 row 8). On 7-8 Dec 2026 six builders returned READY_FOR_G2 while their six
// reviews sat parked with no go-ahead, and each showed only as a session result not acted on. A G1 that
// stands at a hand-over no order overtook (`stands`, whereStands) and requests READY_FOR_G2 or ACCEPT at a full
// head SHA is ready for review; a G0 that requests PLAN_READY or ACCEPT is ready for its build. The return
// is read default-deny (returnIn), and the task from the launch's Assignment line (taskOf); else no ready turn, and the
// turn stays a generic result. The return counts
// from the first turn that carried it since the last job the chat read (same return_id and at_head), so a repeated block is not
// ready again (PR 1974 G2 M1), and one given again after a newer job is (#1808 row 384); the next gate is matched by `gates` (toolkit-owed-parked-gates.cjs ParkedGates nextOf) to this
// build, so parallel builders on a task keep their own lines (G2 M2). Where parked chats of the task do not say which
// build they are for, the line says so and names none. Null for no ready turn, and for a builder whose every pull request
// is merged or closed, whose turn is then an ordinary result;
// else its items, none once a matched next gate started or got its go-ahead after the return, once a programme
// record here consumed it, or when the owner said No to the start made for it. Its `tell(prs)` words the line for the pull
// requests still open, for a caller that read them live.
//
// It is judged for each of the builder's pull requests on its own, since one may be at review while the next waits
// (#1808 row 287). One whose review has its go-ahead and gave no verdict yet (`gates.atWork`) names no other review: at
// most `NEW_HEAD` says once that the review at work needs the new head, where that head is known to be this pull
// request's and nobody gave it to that review. On 23 Dec 2026 a builder that merged main while its first review ran was
// called ready again, and its recheck was named as next. One whose commit has a verdict already, given after the last job the
// builder read (`gates.judged`), needs no review of that commit: the verdict to read is named instead, unless this chat recorded that
// review since (#1808 row 460). A verdict answers the hand-overs before it: one given after a message this chat sent the builder
// since that verdict (`orders`) is new, whatever the message said (PR 2048 failed on its description alone, and its commit stayed).
//
// Returns { items, settles, again }: `settles` the pull requests (or true for all) whose next gate this line says
// enough about, so none is asked to be parked for them; `again(landing)` judges it once more with a live read of the
// pull requests (`landing`), where that may change it.
const NEW_HEAD = 'Send each review named the new head now, as a message (`Job: PR <n> at <full head SHA>`), which an open chat takes in any turn. Start and wake no other review of that pull request while this one is at work.';
// The commits a text names, so a review that was given a head is not told of it again.
const commitsIn = text => [...String(text ?? '').matchAll(/\b[0-9a-f]{7,40}\b/g)].map(match => match[0]);
// The states of a pull request whose work is over.
const OVER = new Set(['MERGED', 'CLOSED']);
const NEXT_GATE = Object.freeze({ G1: { next: 'G2', asks: ['READY_FOR_G2', 'ACCEPT'] }, G0: { next: 'G1', asks: ['PLAN_READY', 'ACCEPT'] } });
const wordsOf = command => command.split(/\s+/).map(word => word.replace(/^(?:--assignment=)?['"]?|['"]$/g, ''));
function readyLine(given) {
  const { entry, launch, turns, stands, orders, transcript, own, cover, gates, landing = null } = given;
  const gate = NEXT_GATE[launch.gate];
  const task = taskOf(launch.assignment);
  if (!gate || !task || !stands.handed || stands.spent) return null;
  const returned = item => returnIn(item.text, launch.gate);
  const block = returned(stands.turn);
  if (!block || !gate.asks.includes(block.verdict_requested) || (launch.gate === 'G1' && !/^[0-9a-f]{40}$/.test(block.at_head || ''))) return null;
  const same = item => (found => found?.return_id === block.return_id && (found.at_head || '') === (block.at_head || ''))(returned(item));
  const handedAfter = at => turns.find(item => item.lastAt > Math.max(at, stands.taken) && same(item))?.lastAt ?? null;
  const shown = entry.prs.filter(pr => pr.repo === own);
  const prs = [...new Set(shown.filter(pr => !OVER.has(pr.state)).map(pr => pr.number))];
  if (shown.length && !prs.length) return null;
  const ours = gates.ours(launch);
  // A `return --consume <id>` record naming exactly this return (never a longer id that starts with it).
  const consumes = command => {
    const words = wordsOf(command);
    return words.includes('return') && words.some((word, index) => word === `--consume=${block.return_id}` || (word === '--consume' && words[index + 1] === block.return_id));
  };
  const all = gates.nextOf(launch, prs, landing);
  // Each pull request on its own; a plan, or a build that shows none yet, is one piece of work (null).
  const each = launch.gate === 'G1' && prs.length ? prs : [null];
  const judged = new Map(launch.gate === 'G1' ? each.map(number => [number, gates.judged(all, number, block.at_head, stands.taken, transcript.messages, landing)]).filter(([, found]) => found) : []);
  // When each was handed over anew since its verdict: the verdict then says nothing of that hand-over.
  const anew = new Map([...judged].map(([number, { at }]) => [number, handedAfter(orders.find(order => order.at > at)?.at ?? Infinity)]).filter(([, at]) => at !== null));
  for (const number of anew.keys()) judged.delete(number);
  const since = number => anew.get(number) ?? handedAfter(-Infinity);
  const consumed = number => transcript.records.some(record => record.at > since(number) && consumes(record.command));
  if (each.every(consumed)) return { items: [], settles: true };
  // A start of the next gate that waits for the owner's next message covers it too (#2069 S2).
  const begun = number => all.some(item => !item.held && (item.goAheadAt ?? item.at) > since(number) && gates.isFor(item, number)) || cover?.next(gate.next, task, number === null ? prs : [number], since(number), ours);
  const open = each.filter(number => !consumed(number) && !begun(number));
  if (!open.length) return { items: [], settles: [] };
  const atWork = new Map(launch.gate === 'G1' ? open.map(number => [number, gates.atWork(all, number, landing)]).filter(([, review]) => review) : []);
  // The head GitHub shows on a pull request, or null where it was not read.
  const headOf = number => (landing?.open || []).find(pr => pr.number === number)?.head_sha ?? null;
  // Beside one at review, another waits only where a return handed over the head it has now, or that head is not known.
  const handedOver = number => { const head = headOf(number); return head === null || turns.some(item => (found => gate.asks.includes(found?.verdict_requested) && found.at_head === head)(returned(item))); };
  const rest = open.filter(number => !atWork.has(number) && !judged.has(number) && (open.length === each.length && !atWork.size && !judged.size || handedOver(number)));
  const told = [...atWork].filter(([number, review]) => {
    const head = headOf(number);
    if (head === null ? each.length > 1 : head !== block.at_head) return false;
    const given = commit => block.at_head.startsWith(commit);
    const before = item => item.lastAt <= (review.goAheadAt ?? review.at) && returned(item)?.at_head === block.at_head;
    return !review.commits.some(given) && !turns.some(before) && !transcript.messages.some(message => review.names.includes(message.target) && message.commits.some(given));
  });
  const news = told.map(([number, review]) => {
    const tell = () => ({ text: `${number === null ? `#${task}` : `PR #${number} (#${task})`} was handed over at ${block.at_head.slice(0, 7)} while its review ${review.title || '(no title)'} (session_id ${review.session}) is at work, and that review was not given this head` });
    return { key: `newhead:${number}:${block.at_head}:${review.session}`, section: 'newhead', daily: false, ...tell(), covers: number === null ? [] : [`${number}:${block.at_head}`], prs: number === null ? [] : [number], tell, builder: entry.session, since: since(number) };
  });
  const recorded = ({ review, at }) => review !== null && transcript.records.some(record => record.at > at && wordsOf(record.command).includes(assignmentId(review.assignment)));
  news.push(...[...judged].filter(([number, found]) => open.includes(number) && !recorded(found)).map(([number, { review, verdict, at }]) => ({ key: `judged:${number}:${block.at_head}:${verdict}`, section: 'result', session: review?.session ?? entry.session, reportedAt: at,
    text: `${number === null ? `#${task}` : `PR #${number} (#${task})`} at ${block.at_head.slice(0, 7)} has its verdict, ${verdict}, ${review === null ? 'posted on the pull request' : `from its review ${review.title || '(no title)'} (session_id ${review.session})`}: read that verdict and record it before any other review of this commit` })));
  const again = !landing && launch.gate === 'G1' && prs.length ? { again: read => readyLine({ ...given, landing: read }) } : {};
  if (!rest.length) return { items: news, settles: [], ...again };
  const line = lineFor(rest[0] === null ? prs : rest);
  return { items: [...line.items, ...news], settles: rest.length === each.length ? true : rest, ...again };

  // The line for the pull requests `prs`, whose next gate has not started.
  function lineFor(prs) {
    const next = gates.nextOf(launch, prs, landing);
    // A launch still held waits for its go-ahead whenever it was made (a review parked beside its builder).
    const parked = gates.turnOf(next);
    const unsure = parked ? [] : gates.unmatched(launch);
    // One the owner said No to is never asked for again: the work that now waits on it is said once.
    const refused = parked || unsure.length ? null : cover?.refused(gate.next, task, prs, { since: launch.at, served: next.length > 0, sole: at => gates.soleTask(at), ours });
    if (unsure.length) gates.spareFor(launch);
    gates.wakes(parked ? [parked] : unsure);
    const name = launch.gate === 'G1' ? 'review' : 'build';
    const state = parked ? `its ${name} ${parked.title || '(no title)'} (session_id ${parked.session}) is parked with no go-ahead`
      : unsure.length ? `no ${launch.gate === 'G1' ? 'reviewer' : 'builder'} matched: ${unsure.length === 1 ? `1 ${name} of #${task} is parked and does not say` : `${unsure.length} ${name}s of #${task} are parked and none says`} which ${launch.gate === 'G1' ? 'build' : 'plan'} it is for. Read ${unsure.length === 1 ? 'its brief and send it the go-ahead if it is for this one' : 'their briefs and send the go-ahead to the one for this'}, else start one whose Task line says \`${launch.gate === 'G1' ? 'built' : 'planned'} by ${assignmentId(launch.assignment)}\``
      : `its ${name} has not started`;
    const work = numbers => (numbers.length ? `PR ${numbers.map(number => `#${number}`).join(', ')} (#${task})` : `#${task}${gates.madeBy(launch)}`);
    const tell = numbers => {
      const what = launch.gate === 'G1' ? `${work(numbers)} is ready for review at ${block.at_head.slice(0, 7)}` : `#${task}'s plan is ready (${block.return_id})`;
      const unread = stands.unread === null ? '' : `; it has not read ${stands.unread.by === null ? 'your message' : `a message of another chat (${stands.unread.by})`} of ${new Date(stands.unread.at).toISOString().slice(0, 16)}Z`;
      return { text: `${what}; ${refused ? `the owner said no to its ${name}'s start` : state}${unread}`, ...(refused ? {} : { name: parked || unsure.length ? null : `the ${name} of ${work(numbers)}`, covers: launch.gate === 'G1' ? numbers.map(number => `${number}:${block.at_head}`) : [] }) };
    };
    const from = Math.max(...rest.map(since));
    const key = `${entry.session}:${block.return_id}:${block.at_head || ''}${stands.round > (launch.goAheadAt ?? launch.at) ? `:${stands.round}` : ''}${rest.some(number => anew.has(number)) ? `:${from}` : ''}`;
    if (refused) return { items: [{ key: `${refused.kind}:${key}`, section: refused.kind, daily: false, ...tell(prs), prs, tell }] };
    return { items: [{ key: `ready:${key}:${parked ? parked.session : unsure.length ? 'unmatched' : ''}`, section: 'ready', next: gate.next, parked: Boolean(parked) || unsure.length > 0, unmatched: unsure.length > 0, ...tell(prs), prs, tell, builder: entry.session, since: from }] };
  }
}

// How long one look reads on for the starts of long turns (`back` of sideTurns), all builders together: the longest of 30 days,
// 46.5 MB, took 0.6 s with every core busy.
const BACK_MS = 5000;
// Where a chat stands now and its ready line: { stands, ready }, each null where there is none. One to be called ready whose turn
// began before the part of its log that is read may have a message of that turn unread, so that turn's start is looked for first
// (`backBy`, when that ends). Where it is not found the build waits and is not called ready: `untold` is the item that says
// so, and whether this computer ran out of time for it. Each look tries again, and says it again every 15 minutes, never at every turn
// end (#1808 row 412). That start is looked for as well where only another chat may have a message unread; not found, the
// build is called ready, since nothing says there is one.
function readyNow({ read, entry, launch, self, orders, nowMs, backBy, ...given }) {
  const judge = () => {
    const stands = read && NEXT_GATE[launch?.gate] ? whereStands(read, launch, { self, orders, nowMs }) : null;
    return { stands, ready: stands && !stands.waits ? readyLine({ ...given, entry, launch, orders, turns: read.turns, stands }) : null };
  };
  const first = judge();
  if (!first.ready?.items.length || !read.back) return first;
  const since = read.from;
  const found = read.back(backBy);
  if (found || !orders.some(order => order.at < since)) return judge();
  return { ...first, stands: { ...first.stands, waits: true }, untold: { key: `untold:${entry.session}:${Math.floor(nowMs / UNREAD_MS.OTHER)}`, section: 'result', session: entry.session, reportedAt: entry.endedAt, text: `${entry.title || '(no title)'}: session_id ${entry.session}, handed over, but whether it has read your messages could not be told${found === null ? ', as this computer ran out of time while it read its log' : ' from its log'}: read its chat, or wait for the next look` } };
}

module.exports = Object.freeze({ BACK_MS, NEW_HEAD, NEXT_GATE, VERDICT_LINE, assignmentId, commitsIn, firstClosing, keptHere, launchPrs, messagePrs, noWork, plainPrs, readyNow, reports, returnIn, statedPrs, taskLine, taskOf, trainOf, whereStands });
