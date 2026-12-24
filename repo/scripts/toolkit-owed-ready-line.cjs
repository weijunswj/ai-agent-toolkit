'use strict';

// The ready line of the turn-end owed check (toolkit-owed-check-hook.cjs), and the brief reads it and the
// waiting-start and moved-head checks share: the task and pull requests a gate launch is for. It reads only its
// arguments and the return-block parser.

const path = require('node:path');
const { assignmentPrs } = require('./toolkit-owed-landing-items.cjs');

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
const jobPrs = text => (match => (match ? [Number(match[1])] : []))(/^[ \t]*`?Job:[ \t]*`?PR #?(\d+)\b/m.exec(text));
const PLAIN_PR = /(?<![\w-])(?:pr|pull request)[ \t]*#?(\d+)(?!\w)/gi;
const plainPrs = text => [...new Set([...String(text || '').matchAll(PLAIN_PR)].map(match => Number(match[1])))];
const parsedBrief = brief => require('./toolkit-gate-route.cjs').parseBrief(brief, { opening: false });
const TASK_LINE = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?Task:.*$/im;
const taskLine = brief => TASK_LINE.exec(String(brief || ''))?.[0] ?? '';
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
  for (const found of [assignmentPrs(assignmentId(assignment)), plainPrs(assignment), jobPrs(`Job: ${job ?? ''}`)]) if (found.length) return found;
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
  const [job] = jobPrs(body);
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
const STILL_WAITS = /^[\s*_`#>-]*(?:PLAN_READY|READY_FOR_G2)\b[\s*_`.:]*(?:not|wait(?:s|ing)?|pending|once|when|after|until|as soon as|still|soon|blocked|hold(?:s|ing)?|held)\b/i;
function handsOver(text, gate) {
  const opening = String(text || '').split('\n').find(line => line.trim()) || '';
  return Boolean(HANDS_OVER[gate]?.test(opening)) && !STILL_WAITS.test(opening) && (gate !== 'G1' || /\b[0-9a-f]{7,40}\b/.test(text));
}

// Whether a review's closing `text` gives its verdict: the machine line anywhere, or its opening line says PASS or FAIL
// in capitals, or says in words that reviews or pull requests pass or fail. The bare word is read in capitals only (PR
// 2229 G2 M1): progress lines say "Head tests pass" or "33 of 270 fail" in lower case. In words, the first pass or fail
// of the opening clause is a verdict when the words before it name a review or pull request and no CI, checks or tests
// ("All four PRs pass their round 3 recheck", not "Still on the checks: all five rows pass"). Of 2,179 closings of
// reviews on this computer in the 30 days to 21 Dec 2026, this reads every verdict the plain words gave and none of
// 30 progress lines with "pass" or "fail" in them.
const VERDICT_LINE = /\bToolkit-G2:[ \t]*(?:PASS|FAIL)\b|^verdict_requested:[ \t]*(?:PASS|FAIL)\b/m;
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
const reports = (turn, launch) => turn.asks || turn.text.includes('```toolkit-return') || handsOver(turn.text, launch?.gate) || /\bToolkit-G2:/.test(turn.text) || (launch?.gate === 'G2' && (/\b(?:PASS|FAIL)\b/.test(turn.text) || givesVerdict(turn.text)));
// A turn that did no work is no result to act on (INT-TK421-1525, S1): one with no tool call (an
// acknowledgement, "Parked", "Holding", a held session's READY), or a background-task wake that wrote
// nothing and sent nothing. On 2-3 Dec 2026, 36 of 116 stops listed such a turn.
const noWork = turn => turn.tools === 0 || (turn.from === 'task' && turn.writes === 0 && turn.sends === 0);
// The newest turn that says where a chat stands, or undefined: one that did work or reports. A turn after a hand-over that
// only read or answered, such as the one a background job's notice opens, takes nothing back.
const standing = (turns, launch) => turns.findLast(turn => !noWork(turn) || reports(turn, launch));
// Whether `turn` of `turns` ends in its gate's closing word (a hand-over or a verdict) for the first time, or at
// another commit than before. That is a result however little the turn itself did: a builder that pushed earlier often
// only reads its green checks and closes (#1030 row 136). The same closing said again is none.
const closesGate = (turn, launch) => handsOver(turn.text, launch?.gate) || (launch?.gate === 'G2' && givesVerdict(turn.text));
const commitIn = text => /\b[0-9a-f]{7,40}\b/.exec(text)?.[0].slice(0, 7);
function firstClosing(turn, turns, launch) {
  if (!closesGate(turn, launch)) return false;
  const before = turns.slice(0, turns.indexOf(turn)).filter(item => closesGate(item, launch));
  const commit = commitIn(turn.text);
  return !before.length || Boolean(commit && before.every(item => commitIn(item.text) !== commit));
}

// The ready line (#1808 row 8). On 7-8 Dec 2026 six builders returned READY_FOR_G2 while their six
// reviews sat parked with no go-ahead, and each showed only as a session result not acted on. A G1 whose
// newest turn that did work (or that carried a return block) requests READY_FOR_G2 or ACCEPT at a full
// head SHA is ready for review; a G0 that requests PLAN_READY or ACCEPT is ready for its build. The block
// is read default-deny (programme-checkpoint.cjs parseReturnBlock), and the task from the launch's
// Assignment line (taskOf); else no ready turn, and the turn stays a generic result. The return counts
// from the first turn that carried it (same return_id and at_head), so a repeated block is not ready again
// (PR 1974 G2 M1); the next gate is matched by `gates` (toolkit-owed-parked-gates.cjs ParkedGates nextOf) to this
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
// called ready again, and its recheck was named as next.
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
function readyLine(given) {
  const { entry, launch, turns, quiet, transcript, own, cover, gates, landing = null } = given;
  const gate = NEXT_GATE[launch.gate];
  const task = taskOf(launch.assignment);
  const carries = item => item.text.includes('```toolkit-return');
  const turn = turns.filter(item => !quiet(item) || carries(item)).at(-1);
  if (!gate || !task || !turn) return null;
  const { parseReturnBlock } = require(path.join(SCRIPTS, 'programme-checkpoint.cjs'));
  const block = parseReturnBlock(turn.text).entry;
  if (!block || !gate.asks.includes(block.verdict_requested) || (launch.gate === 'G1' && !/^[0-9a-f]{40}$/.test(block.at_head || ''))) return null;
  const same = item => carries(item) && (found => found?.return_id === block.return_id && (found.at_head || '') === (block.at_head || ''))(parseReturnBlock(item.text).entry);
  const since = turns.find(same).lastAt;
  const shown = entry.prs.filter(pr => pr.repo === own);
  const prs = [...new Set(shown.filter(pr => !OVER.has(pr.state)).map(pr => pr.number))];
  if (shown.length && !prs.length) return null;
  const ours = gates.ours(launch);
  // A `return --consume <id>` record naming exactly this return (never a longer id that starts with it).
  const consumes = command => {
    const words = command.split(/\s+/).map(word => word.replace(/^['"]|['"]$/g, ''));
    return words.includes('return') && words.some((word, index) => word === `--consume=${block.return_id}` || (word === '--consume' && words[index + 1] === block.return_id));
  };
  const consumed = transcript.records.some(record => record.at > since && consumes(record.command));
  if (consumed) return { items: [], settles: true };
  const all = gates.nextOf(launch, prs, landing);
  // Each pull request on its own; a plan, or a build that shows none yet, is one piece of work (null).
  const each = launch.gate === 'G1' && prs.length ? prs : [null];
  // A start of the next gate that waits for the owner's next message covers it too (#2069 S2).
  const begun = number => all.some(item => !item.held && (item.goAheadAt ?? item.at) > since && gates.isFor(item, number)) || cover?.next(gate.next, task, number === null ? prs : [number], since, ours);
  const open = each.filter(number => !begun(number));
  if (!open.length) return { items: [], settles: [] };
  const atWork = new Map(launch.gate === 'G1' ? open.map(number => [number, gates.atWork(all, number, landing)]).filter(([, review]) => review) : []);
  // The head GitHub shows on a pull request, or null where it was not read.
  const headOf = number => (landing?.open || []).find(pr => pr.number === number)?.head_sha ?? null;
  // Beside one at review, another waits only where a return handed over the head it has now, or that head is not known.
  const handedOver = number => { const head = headOf(number); return head === null || turns.some(item => carries(item) && (found => gate.asks.includes(found?.verdict_requested) && found.at_head === head)(parseReturnBlock(item.text).entry)); };
  const rest = open.filter(number => !atWork.has(number) && (open.length === each.length && !atWork.size || handedOver(number)));
  const told = [...atWork].filter(([number, review]) => {
    const head = headOf(number);
    if (head === null ? each.length > 1 : head !== block.at_head) return false;
    const given = commit => block.at_head.startsWith(commit);
    const before = item => carries(item) && item.lastAt <= (review.goAheadAt ?? review.at) && parseReturnBlock(item.text).entry?.at_head === block.at_head;
    return !review.commits.some(given) && !turns.some(before) && !transcript.messages.some(message => review.names.includes(message.target) && message.commits.some(given));
  });
  const news = told.map(([number, review]) => {
    const tell = () => ({ text: `${number === null ? `#${task}` : `PR #${number} (#${task})`} was handed over at ${block.at_head.slice(0, 7)} while its review ${review.title || '(no title)'} (session_id ${review.session}) is at work, and that review was not given this head` });
    return { key: `newhead:${number}:${block.at_head}:${review.session}`, section: 'newhead', daily: false, ...tell(), covers: number === null ? [] : [`${number}:${block.at_head}`], prs: number === null ? [] : [number], tell, builder: entry.session, since };
  });
  const again = !landing && (atWork.size || open.length < each.length) ? { again: read => readyLine({ ...given, landing: read }) } : {};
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
      return { text: `${what}; ${refused ? `the owner said no to its ${name}'s start` : state}`, ...(refused ? {} : { name: parked || unsure.length ? null : `the ${name} of ${work(numbers)}`, covers: launch.gate === 'G1' ? numbers.map(number => `${number}:${block.at_head}`) : [] }) };
    };
    const key = `${entry.session}:${block.return_id}:${block.at_head || ''}`;
    if (refused) return { items: [{ key: `${refused.kind}:${key}`, section: refused.kind, daily: false, ...tell(prs), prs, tell }] };
    return { items: [{ key: `ready:${key}:${parked ? parked.session : unsure.length ? 'unmatched' : ''}`, section: 'ready', next: gate.next, parked: Boolean(parked) || unsure.length > 0, unmatched: unsure.length > 0, ...tell(prs), prs, tell, builder: entry.session, since }] };
  }
}

module.exports = Object.freeze({ NEW_HEAD, NEXT_GATE, assignmentId, commitsIn, firstClosing, launchPrs, messagePrs, noWork, plainPrs, readyLine, reports, standing, statedPrs, taskLine, taskOf, trainOf });
