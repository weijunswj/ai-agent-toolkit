'use strict';

// The break list of #1808 rows 296 and 298: every place in the change that lets a start through, leaves a lane or a task
// out, takes two things as the same or says none, each with inputs that meet its condition as coded and must still be
// counted, asked about or shown. `expected` was written before the run. Each input goes through the real commands.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { ownPrs, readyReport } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { LaneWorld, REPOSITORY, head } = require('./support/lane-world.cjs');
const { laneFacts } = require('./support/lane-work.cjs');

const world = () => new LaneWorld({ tasks: [250, 260, 270, 300] });
// #260 built #690, which names other tasks too, and those track it.
function shared(w, others = [250]) {
  w.built(260, 690, { names: [260, ...others] });
  for (const issue of others) w.pass(issue, 690);
}
// The next build of a task whose #140 waits to land.
// #250's own #140 passed and lands, its checks running.
const waiting = w => { w.checking.add(140); w.built(250, 140); w.passed(250, 140); };
const lanes = steps => { const w = world(); steps(w); return w.cycles().join(', ') || 'none'; };
const row = (issue, steps) => { const w = world(); steps(w); return w.row(issue)[1]; };
const NO_TRAIL = doc => { doc.gate.assignment = null; doc.private = { ...doc.private, gate_history: [], gate_sessions: [] }; return doc; };

// Each build at work with the open pull requests that are its own, of those that name its task.
function owns(steps, change = pr => pr) {
  const w = world();
  steps(w);
  const open = [...w.github.prs.values()].map(pr => change({ number: pr.number, state: 'OPEN', head_repo: REPOSITORY, author: 'someone', branch: pr.branch, body: pr.body, created_at: pr.createdAt, train: [] }));
  const claims = state.referencedIssues(open, { repository: REPOSITORY });
  return state.buildTasks(w.docs()).map(build => `${build.issue}: ${ownPrs(build, open.filter(pr => (claims.get(build.issue) || []).includes(pr.number))).join('+') || 'none'}`).sort().join(', ');
}
// Which slice the turn-end check says to pause for a free lane, per chat of the task.
const frees = steps => { const w = world(); steps(w); return w.cached().working.filter(entry => entry.issue === 250).map(entry => String(entry.frees)).sort().join(', '); };
const launched = (w, issue, id, options) => { w.gate(issue, 'G1', id, options); w.launched(issue, id); };
// Whose chat a fix due on a pull request wakes.
const wakes = (pr, steps) => { const w = world(); steps(w); return state.prBuilders(w.parent(), w.docs()).filter(entry => entry.pr === pr).map(entry => entry.session).join(', ') || 'nobody'; };
// A new plan at a full cap: refused, or started.
function atCap(cap, steps, fails = null) {
  const w = world();
  steps(w);
  w.lanes(cap);
  if (fails) w.github.intercept(call => (fails.test(`${call.path} ${call.body?.query || ''}`) ? { status: 502, json: {} } : null));
  const { error } = w.start(300, 'G0', 'g0-300');
  return error ? error.code : 'started';
}

// Queue 1 is at work; 306 (2) and 390 (3) are ahead of the start of 250 (4), which skips 390.
const [LOW, SHORT, SKIP, START] = [210, 306, 390, 250];
const GOOD = 'files g1-low';
const full = pairs => ['--queue-full', Object.entries(pairs).map(([issue, why]) => `${issue}=${why}`).join('; ')];
const noChat = (...issues) => ['--queue-no-chat', issues.join(',')];
function line(...skips) {
  const w = new LaneWorld({ tasks: [LOW, SHORT, SKIP, START] });
  w.gate(LOW, 'G1', 'g1-low');
  if (skips.length) skip(w, 'g0-start', ...skips);
  return w;
}
function skip(w, id, ...skips) {
  const { error } = w.start(START, 'G0', id, { queue: [...full(Object.fromEntries([LOW, SHORT, SKIP].filter(issue => !skips.includes(issue)).map(issue => [issue, GOOD]))), ...noChat(...skips)] });
  assert.equal(error, null, error?.message);
}
// What a refusal names: the choices that hold nothing (`over`), else the tasks ahead (`first`), the format (`unread`), or started.
function asks(answers, { skips = [], w = line(), issue = START, role = 'G0', options = {} } = {}) {
  const { error } = w.start(issue, role, `${role.toLowerCase()}-${issue}-x`, { ...options, queue: [...(Object.keys(answers).length ? full(answers) : []), ...(skips.length ? noChat(...skips) : [])] });
  if (!error) return 'started';
  const numbers = text => text.match(/#\d+/g).join(' ');
  if (error.code === 'USAGE') return `unread ${numbers(/says of (.*?) is not one/.exec(error.message)[1])}`;
  assert.equal(error.code, 'QUEUE_ORDER', error.message);
  const held = error.message.split('waiting on the owner. ')[1].split('A lane takes')[0];
  const over = held.split('. ').map(part => /^#\d+(?=: )/.exec(part)?.[0]).filter(Boolean);
  return over.length ? `over ${over.join(' ')}` : `first ${numbers(/: (#\d+ \(.*?\)) comes? first/.exec(error.message)[1])}`;
}
const said = (why, steps = () => {}) => { const w = line(); steps(w); return asks({ [LOW]: GOOD, [SHORT]: GOOD, [SKIP]: why }, { w }); };
// The start of #250's next builder, with #210 ahead of it: started where it is asked nothing.
const goesOn = (steps, options = {}) => { const w = new LaneWorld({ tasks: [LOW, START] }); w.built(START, 140); steps(w); return asks({}, { w, role: 'G1', options }); };
const next = (w, steps = () => {}) => { steps(w); return `#${w.ok('show --queue').queue.next}`; };
const later = (w, steps) => { steps(w); return [...require('../../skills/github-program-reconciler/scripts/programme-queue-answers.cjs').owedFirst(w.docs(), 20)].sort((a, b) => a - b).map(issue => `#${issue}`).join(' ') || 'nobody'; };

// [the place, the input, what comes out, the right answer]
const BREAKS = [
  // programme-lane-cycles.cjs #owner: a pull request several tasks track is one lane, of one of them.
  ['one owner', 'a second shared pull request of the same builder, and the other task\'s own build', () => lanes(w => { w.checking.add(690); w.checking.add(691); shared(w); w.passed(260, 690); w.reopened(260, 'G1', 'g1-691'); w.built(260, 691, { names: [250, 260], fresh: false, tracks: 690, others: [691] }); w.pass(250, 691); w.gate(250, 'G1', 'g1-own'); }), '#250 G1, #260 PR #690, #260 PR #691'],
  ['one owner', 'three tasks track it, and two have a build of their own behind it', () => lanes(w => { shared(w, [250, 270]); w.gate(250, 'G1', 'g1-250'); w.gate(270, 'G1', 'g1-270'); }), '#250 G1, #260 PR #690, #270 G1'],
  ['one owner', 'two shared ones open, each task tracking the other\'s', () => lanes(w => { shared(w); w.built(250, 697, { names: [250, 260], tracks: 690, others: [697] }); w.pass(260, 697, [690]); }), '#250 PR #697, #260 PR #690'],
  ['one owner', 'the builder\'s trail cannot be read any more, and the other task has a build', () => lanes(w => { w.checking.add(690); shared(w); w.passed(260, 690); w.change(260, NO_TRAIL); w.gate(250, 'G1', 'g1-own'); }), '#250 G1, #260 PR #690'],
  // programme-lane-cycles.cjs #held: the tracked pull request stands for a build whose own is not known.
  ['stands for a build', 'the task\'s own one waits to land and a slice is at work', () => lanes(w => { waiting(w); w.gate(250, 'G1', 'g1-b', { slice: 'b' }); }), '#250 slice main PR #140, #250 slice b G1'],
  ['stands for a build', 'a second slice behind the first, neither with a pull request', () => lanes(w => { waiting(w); w.gate(250, 'G1', 'g1-b', { slice: 'b' }); w.gate(250, 'G1', 'g1-c', { slice: 'c' }); }), '#250 slice main PR #140, #250 slice b G1, #250 slice c G1'],
  ['stands for a build', 'two tasks track one that neither returned on, both building, so it is shown on neither', () => lanes(w => { w.gate(250, 'G1', 'g1-a'); w.gate(260, 'G1', 'g1-b'); w.pr(690, [250, 260]); w.pass(250, 690); w.pass(260, 690); }), '#250 G1, #260 G1'],
  ['stands for a build', 'a returned head GitHub knows no pull request of, its review at work', () => lanes(w => { w.gate(250, 'G1', 'g1-a'); w.back(250, 'g1-a', head(999)); w.gate(250, 'G2', 'g2-a', { over: true }); }), '#250 G2'],
  // programme-jobs.cjs open: a pull request an entry says is merged or closed holds no lane.
  ['closed ones left out', 'an older one merged, the newer still open', () => lanes(w => { waiting(w); w.merged(140); w.reopened(250, 'G1', 'g1-141'); w.built(250, 141, { fresh: false, others: [140] }); }), '#250 PR #141'],
  ['closed ones left out', 'the tracked one merged and the next build already at work', () => lanes(w => { waiting(w); w.merged(140); w.pass(250, 140); w.reopened(250, 'G1', 'g1-next'); }), '#250 G1'],
  ['closed ones left out', 'two open beside a merged one', () => lanes(w => { w.checking.add(141); w.checking.add(142); waiting(w); w.merged(140); for (const n of [141, 142]) { w.reopened(250, 'G1', `g1-${n}`); w.built(250, n, { fresh: false, others: [140, ...(n === 142 ? [141] : [])] }); w.passed(250, n); } }), '#250 PR #141, #250 PR #142'],
  ['closed ones left out', 'only the other task\'s page was read since it merged', () => lanes(w => { shared(w); w.merged(690); w.pass(250, 690); }), '#260 PR #690'],
  // landing-route.cjs ownPrs: a pull request another builder made does not stand in for a build.
  ['its own pull request', 'two slices building beside another task\'s pull request that names theirs', () => owns(w => { shared(w); w.gate(250, 'G1', 'g1-a', { slice: 'a' }); w.gate(250, 'G1', 'g1-b', { slice: 'b' }); }), '250: none, 250: none, 260: 690'],
  ['its own pull request', 'two other tasks build beside it', () => owns(w => { shared(w, [250, 270]); w.gate(250, 'G1', 'g1-a'); w.gate(270, 'G1', 'g1-b'); }), '250: none, 260: 690, 270: none'],
  ['its own pull request', 'a fix round on it beside a new build of the same task', () => owns(w => { shared(w); w.gate(250, 'G1', 'g1-fix', { slice: 'fix', fix: 690 }); w.gate(250, 'G1', 'g1-new', { slice: 'new' }); }), '250: 690, 250: none, 260: 690'],
  ['its own pull request', 'GitHub gave no time it was opened', () => owns(w => { shared(w); w.gate(250, 'G1', 'g1-a'); }, pr => ({ ...pr, created_at: null })), '250: none, 260: 690'],
  // programme-lane-cycles.cjs frees: a chat whose stop frees no lane is not named as one to pause.
  ['frees a lane', 'a build beside the task\'s own one that waits to land', () => frees(w => { waiting(w); w.reopened(250, 'G1', 'g1-141'); w.launched(250, 'g1-141'); }), 'main'],
  ['frees a lane', 'a second slice at work behind it', () => frees(w => { shared(w); launched(w, 250, 'g1-a', { slice: 'a' }); launched(w, 250, 'g1-b', { slice: 'b' }); }), 'a, b'],
  ['frees a lane', 'one slice on its pull request and one with none', () => frees(w => { launched(w, 250, 'g1-a', { slice: 'a' }); w.pr(140, [250]); w.back(250, 'g1-a', head(140)); w.pass(250, 140); w.gate(250, 'G1', 'g1-fix', { slice: 'a', over: true, fix: 140 }); w.launched(250, 'g1-fix'); launched(w, 250, 'g1-b', { slice: 'b' }); }), 'a, b'],
  ['frees a lane', 'a plan beside a pull request whose builder no record names', () => frees(w => { shared(w); w.change(260, NO_TRAIL); w.gate(250, 'G0', 'g0-a'); w.launched(250, 'g0-a'); }), 'main'],
  // programme-state.cjs prBuilders: one builder is woken for a pull request several tasks hold.
  ['whose fix', 'a third task\'s newer build tracks it too', () => wakes(690, w => { launched(w, 260, 'g1-690'); shared2(w); launched(w, 250, 'g1-a'); w.pass(250, 690); launched(w, 270, 'g1-b'); w.pass(270, 690); }), 'chat-g1-690'],
  ['whose fix', 'the builder is a slice\'s, with another slice at work', () => wakes(690, w => { launched(w, 260, 'g1-690', { slice: 'a' }); shared2(w); launched(w, 260, 'g1-b', { slice: 'b' }); }), 'chat-g1-690'],
  ['whose fix', 'both tasks built it, the later one last', () => wakes(690, w => { launched(w, 260, 'g1-690'); shared2(w); w.pass(250, 690); launched(w, 250, 'g1-fix', { fix: 690 }); }), 'chat-g1-fix'],
  ['whose fix', 'no return says who made it', () => wakes(690, w => { launched(w, 260, 'g1-690'); w.pr(690, [250, 260]); w.pass(260, 690); }), 'chat-g1-690'],
  // programme-own-prs.cjs onOwnLane: a row speaks of its own lane, not of the other task's pull request.
  ['whose words', 'the shared one waits to land, its own build has none yet', () => row(250, w => { shared(w); w.passed(260, 690); w.gate(250, 'G1', 'g1-own'); }), 'new build - G1'],
  ['whose words', 'its own second one is in a fix round', () => row(250, w => { shared(w); w.built(250, 697, { tracks: 690, others: [697] }); w.reviewed(250, 697, 'FAIL'); w.gate(250, 'G1', 'g1-fix', { over: true, fix: 697 }); }), 'PR #697 - G1 fix'],
  ['whose words', 'the builder\'s own row still says what its pull request waits for', () => row(260, w => { shared(w); w.passed(260, 690); w.gate(250, 'G1', 'g1-own'); }), 'PR #690 - merge due'],
  ['whose words', 'a review nobody finished, on the task\'s own one', () => row(250, w => { shared(w); w.built(250, 697, { tracks: 690, others: [697] }); w.gate(250, 'G2', 'g2-697', { over: true }); w.ok('interrupt --issue 250 --reason lost'); }), 'PR #697 - G2 interrupted'],
  // programme-job-heads.cjs cyclesNow: what merged since the last pass holds no lane at a start.
  ['read live', 'the shared one merged, the other task\'s build goes on', () => atCap(1, w => { shared(w); w.gate(250, 'G1', 'g1-own'); w.merged(690); }), 'LANE_CAP'],
  ['read live', 'one of a task\'s two merged behind the other', () => atCap(1, w => { waiting(w); w.reopened(250, 'G1', 'g1-141'); w.built(250, 141, { fresh: false, tracks: 140, others: [141] }); w.merged(140); }), 'LANE_CAP'],
  ['read live', 'a second task\'s pull request still open', () => atCap(1, w => { w.built(250, 140); w.built(270, 270); w.merged(140); }), 'LANE_CAP'],
  ['read live', 'GitHub does not answer about it', () => atCap(1, w => { w.built(250, 140); w.merged(140); }, /pullRequest|pulls/), 'LANE_CAP'],

  // programme-jobs.cjs worked: a builder goes on with its job's pull request, so it takes no lane of its own, unless its work is new.
  ['goes on, no lane', 'its review passed', () => lanes(w => { waiting(w); w.gate(250, 'G1', 'g1-next'); }), '#250 PR #140, #250 G1'],
  ['goes on, no lane', 'a new plan was assigned since, over the failed review', () => lanes(w => { w.built(250, 140); w.reviewed(250, 140, 'FAIL'); w.gate(250, 'G0', 'g0-new', { over: true }); w.gate(250, 'G1', 'g1-next', { over: true }); }), '#250 G1'],
  ['goes on, no lane', 'another slice, its own review failed too', () => lanes(w => { w.built(250, 140); w.reviewed(250, 140, 'FAIL'); w.gate(250, 'G1', 'g1-b', { slice: 'b' }); }), '#250 slice main PR #140, #250 slice b G1'],
  ['goes on, no lane', 'the fix round opened a second pull request, the first still open', () => lanes(w => { w.built(250, 140); w.reviewed(250, 140, 'FAIL'); w.gate(250, 'G1', 'g1-141', { over: true }); w.built(250, 141, { fresh: false, others: [140] }); }), '#250 PR #141'],
  // programme.cjs refuseStart: a builder that goes on with an open pull request is not asked about the queue.
  ['goes on, not asked', 'its review passed', () => goesOn(w => w.passed(START, 140)), 'first #210'],
  ['goes on, not asked', 'its pull request merged', () => goesOn(w => { w.reviewed(START, 140, 'FAIL'); w.merged(140); w.pass(START, 140); }, { over: true }), 'first #210'],
  ['goes on, not asked', 'a new slice beside the failed one', () => goesOn(w => w.reviewed(START, 140, 'FAIL'), { slice: 'b' }), 'first #210'],
  ['goes on, not asked', 'a plan over the failed review', () => { const w = new LaneWorld({ tasks: [LOW, START] }); w.built(START, 140); w.reviewed(START, 140, 'FAIL'); return asks({}, { w, options: { over: true } }); }, 'first #210'],
  // programme-queue-answers.cjs readQueueFull: only a fixed choice is an answer, so a missing chat is none in any words.
  ['reads as a choice', 'plain words', () => said('has no builder chat open yet'), 'unread #390'],
  ['reads as a choice', 'behind the word of a choice', () => said('waits its chat'), 'unread #390'],
  ['reads as a choice', 'beside a good choice', () => said('files g1-low, its builder is being set up'), 'unread #390'],
  ['reads as a choice', 'two tasks, one with the owner\'s next message', () => asks({ [LOW]: GOOD, [SHORT]: 'owner writes', [SKIP]: 'pr chat' }), 'unread #306 #390'],
  // programme-queue-answers.cjs choiceOver: a choice passes only where what it names is at work or open now.
  ['holds its rows', 'the build of another task as its own', () => said('building g1-low'), 'over #390'],
  ['holds its rows', 'its build was interrupted with no pull request', () => said('building g1-gone', w => { w.gate(SKIP, 'G1', 'g1-gone'); w.ok(`interrupt --issue ${SKIP} --reason over`); }), 'over #390'],
  ['holds its rows', 'a pull request that closed', () => said('pr 141', w => { w.built(SKIP, 690); w.pr(141, [SKIP]); w.merged(141); w.pass(SKIP, 690, [141]); }), 'over #390'],
  ['holds its rows', 'a name that is only a word, beside a good choice', () => said('files g1-low, building chat'), 'over #390'],
  // programme-gate-start.cjs refuseOutOfOrder: --queue-no-chat lets a start past the tasks it names.
  ['skipped by option', 'one of two named, the other with no answer', () => asks({ [LOW]: GOOD }, { skips: [SKIP] }), 'first #210 #306 #390'],
  ['skipped by option', 'one named, another\'s chat missing too', () => asks({ [LOW]: GOOD, [SHORT]: 'no chat yet' }, { skips: [SKIP] }), 'unread #306'],
  ['skipped by option', 'only a task that is not ahead is named', () => asks({ [LOW]: GOOD, [SHORT]: GOOD }, { skips: [START] }), 'first #210 #306 #390'],
  ['skipped by option', 'the task named was skipped before: it is asked about again', () => { const w = line(SKIP); w.ok(`interrupt --issue ${START} --reason over`); return asks({ [LOW]: GOOD, [SHORT]: GOOD }, { w }); }, 'first #390 #210 #306'],
  // programme-queue-answers.cjs owedFirst: a skipped task is owed no more once a new plan or build of it starts later.
  ['paid', 'a review of a slice', () => later(line(), w => { w.gate(SKIP, 'G1', 'g1-s', { slice: 's' }); w.pr(140, [SKIP]); w.back(SKIP, 'g1-s', head(140)); w.pass(SKIP, 140); skip(w, 'g0-start', SKIP); w.gate(SKIP, 'G2', 'g2-s', { slice: 's', over: true }); }), '#390'],
  ['paid', 'skipped again after its own build', () => later(line(SKIP), w => { w.ok(`interrupt --issue ${START} --reason over`); w.gate(SKIP, 'G1', 'g1-s', { slice: 's', queue: [] }); skip(w, 'g0-again', SKIP); }), '#390'],
  ['paid', 'two skipped, one started', () => later(line(SHORT, SKIP), w => w.gate(SKIP, 'G0', 'g0-390', { queue: full({ [SHORT]: GOOD }) })), '#306'],
  ['paid', 'its own list of chats is gone', () => later(line(SKIP), w => w.change(SKIP, doc => { const { gate_sessions: gone, ...kept } = doc.private; return { ...doc, private: kept }; })), '#390'],
  // programme-queue-answers.cjs gotGoing: a start of its own pays, unless it was interrupted with no chat of it ever open.
  ['got going', 'interrupted with no chat, a review of another build since', () => later(line(SKIP), w => { w.gate(SKIP, 'G1', 'g1-s', { slice: 's' }); w.ok(`interrupt --issue ${SKIP} --slice s --reason none`); w.gate(SKIP, 'G2', 'g2-s'); }), '#390'],
  ['got going', 'closed and interrupted, no launch ever recorded', () => later(line(SKIP), w => { w.gate(SKIP, 'G0', 'g0-s'); w.ok(`interrupt --issue ${SKIP} --reason none`); w.ok(`gate-session --issue ${SKIP} --assignment g0-s --closed`); }), '#390'],
  ['got going', 'three in a row that never opened', () => later(line(SKIP), w => { w.gate(SKIP, 'G0', 'g0-1'); for (const n of [2, 3]) w.gate(SKIP, 'G0', `g0-${n}`, { over: true }); w.ok(`interrupt --issue ${SKIP} --reason none`); }), '#390'],
  ['got going', 'a slice never opened, the task\'s own fix round at work', () => { const w = line(); w.built(SKIP, 140); skip(w, 'g0-start', SKIP); return later(w, () => { w.gate(SKIP, 'G1', 'g1-s', { slice: 's' }); w.ok(`interrupt --issue ${SKIP} --slice s --reason none`); w.reviewed(SKIP, 140, 'FAIL'); w.gate(SKIP, 'G1', 'g1-fix', { over: true, slice: 'main' }); }); }, '#390'],
  // programme-state.cjs pickOrder and tasksAhead: an owed task that takes no lane is not put first, and its own start passes lower numbers.
  ['owed first', 'the first owed is blocked, the second is not', () => next(line(SHORT, SKIP), w => w.change(SHORT, doc => ({ ...doc, blockers: ['waits for a supplier reply'] }))), '#390'],
  ['owed first', 'two owed go by number', () => next(line(SHORT, SKIP)), '#306'],
  ['owed first', 'the later of two owed is asked about the first only', () => asks({}, { w: line(SHORT, SKIP), issue: SKIP }), 'first #306'],
  ['owed first', 'the start that skipped it is over and its record of the reason was replaced', () => next(line(SKIP), w => { w.launched(START, 'g0-start'); w.ok(`gate-session --issue ${START} --assignment g0-start --host codex-app --host-session chat-other-b --replace --reason ${'w'.repeat(480)}`); w.ok(`gate-session --issue ${START} --assignment g0-start --closed`); }), '#390'],
  // The turn-end texts (toolkit-owed-landing-items.cjs, toolkit-owed-lane-order.cjs): what is named first, and why.
  ['named first', 'plain', () => named([{ issue: 11, owed: true }, { issue: 6 }]), '#11 first, as an earlier start skipped it with no chat to open, then fill in the order lanes are taken: #6'],
  ['named first', 'one at work, with another behind it', () => named([{ issue: 11, owed: true }, { issue: 12, owed: true }, { issue: 6 }], { working: [11] }), '#11 (another conflict-free slice beside its open work, as many as it has), then #12 first, as an earlier start skipped them with no chat to open, then fill in the order lanes are taken: #6'],
  ['named first', 'governance waits on another', () => named([{ issue: 11, owed: true }], { governed: [41] }), '#41 first, as governance waits on it (it goes before any queue pick), then #11 first, as an earlier start skipped it with no chat to open'],
  ['named first', 'a mark that does not read', () => named([{ issue: 11, owed: 'yes' }, { issue: 6 }]), 'fill in the order lanes are taken: #11, then #6'],
];
// #690 returned by the build already at work on #260.
function shared2(w) { w.pr(690, [250, 260]); w.back(260, 'g1-690', head(690)); w.pass(260, 690); }
// The free slot line for these picks, from the turn-end file as it reads back.
function named(picks, { working = [], governed = [] } = {}) {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const { freeSlots } = require('../scripts/toolkit-owed-landing-items.cjs');
  const lanesPart = cache.lanesOf(laneFacts({ in_use: 1, picks: picks.map(entry => ({ pr: null, ...entry })), chores: { items: [], count: 0 }, held: [], builds: [], working: working.map(issue => ({ issue, session: 'a'.repeat(32), queue: 9 })), blocked: [] }));
  const { items } = freeSlots({ cache: { lanes: lanesPart, net: [] }, landing: { read: true, open: [], ownerWait: [] }, governed, liveLanes: () => 9, report: () => readyReport({}) });
  return /free \(.*?\): (.*) \(a task that waits/.exec(items[0].text)[1];
}

for (const [place, input, run, expected] of BREAKS) test(`breaks (rows 296 and 298): ${place}: ${input}`, () => assert.equal(run(), expected));

test('the break list keeps four inputs for each place', () => {
  const count = Map.groupBy(BREAKS, ([place]) => place);
  assert.deepEqual([...count].filter(([, rows]) => rows.length !== 4).map(([place]) => place), []);
});
