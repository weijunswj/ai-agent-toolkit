'use strict';

// How a return and a gate's start find the pull request of each head their task returned on
// (programme-job-heads.cjs, programme-joined-reads.cjs): together, in a call or two, whatever the task's age. The failure this
// prevents: a task keeps the pull requests of 20 heads, so on an older one every return asked GitHub for each other head in a
// call of its own, 24 to 74 of them, and took over a minute before it saved anything (#2366 row 54).

const test = require('node:test');
const assert = require('node:assert/strict');
const { LaneWorld, head } = require('./support/lane-world.cjs');
const { joinedCalls } = require('../../skills/github-program-reconciler/scripts/programme-joined-reads.cjs');

const TASK = 424;
const OTHER = 425;
const PR = 900;
const FIX = 901;
const TRAIN = 950;
const TRAIN_HEAD = 'c'.repeat(40);
const trainBody = rows => ['## Merge train', '', '| Member | Reviewed head | Tier | Bump | Review |', '|---|---|---|---|---|', ...rows.map(([pr, at]) => `| #${pr} | \`${at}\` | NORMAL | patch | G2 |`), ''].join('\n');

// #424 with its slice `docs` on pull request #900, returned at `turns` heads no pass has listed, its newest one last, and the
// chat of the review of that one at work. Each pull request but the newest state of #900 is as GitHub lists it now.
function world({ turns = 3, before = () => {} } = {}) {
  const on = new LaneWorld({ tasks: [TASK, OTHER] });
  on.gate(TASK, 'G1', 'g1-docs', { slice: 'docs' });
  for (let turn = 1; turn <= turns; turn += 1) {
    on.pr(PR, [TASK], turn);
    const back = on.back(TASK, 'g1-docs', head(PR, turn));
    if (turn < turns) on.ok(`return --issue ${TASK} --consume ${back} --verdict REOPEN`);
  }
  on.gate(TASK, 'G2', 'g2-docs', { slice: 'docs', over: true });
  on.change(TASK, doc => { const { pr_heads: _heads, ...rest } = doc.private; return { ...doc, prs: [], private: rest }; });
  before(on);
  return on;
}
const verdict = (on, word, number = PR, at = head(PR, 3)) => on.github.addComment(number, { body: `Toolkit-G2: ${word} ${at} tier=NORMAL\nRoute: host-verified ${ROUTE}/xhigh pin=owner-claude/REVIEWER`, association: 'OWNER' });
const ROUTE = require('../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].routes.BUILDER.model;

// Runs `command` as the real transport joins its reads, or each read alone (`alone`), and gives { result, error, calls }:
// `calls` as [name, asked], a start of `gh` each, up to and with the write of the task. `change(json, query)` may change what
// GitHub answers a joined call, and return a status to refuse it with.
function ran(on, command, { alone = false, change = () => null } = {}) {
  const calls = [];
  const counted = Object.assign(Object.create(on.github), { request: (method, path, body) => {
    calls.push(`${method} ${path}${path === 'graphql' ? ` ${/query (\w+)/.exec(body.query)?.[1] || ''}` : ''}`);
    const answer = on.github.request(method, path, body);
    if (!/^query joinedReads/.test(body?.query || '')) return answer;
    const copy = structuredClone(answer.json);
    const status = change(copy, body.query);
    return { ...answer, status: status || answer.status, json: copy };
  } });
  const plain = on.deps;
  on.deps = write => ({ ...plain.call(on, write), transport: alone ? counted : joinedCalls(counted) });
  try {
    const { result, error } = on.run(command);
    const saved = calls.findIndex(name => name.startsWith('PUT ') && name.includes(`issue-${TASK}.json`));
    return { result, error, calls, before: saved === -1 ? calls : calls.slice(0, saved) };
  } finally { on.deps = plain; }
}
const lists = calls => calls.filter(name => /\/commits\/[0-9a-f]{40}\/pulls/.test(name)).length;
const pages = calls => calls.filter(name => /\/pulls\/\d+$/.test(name)).length;
const RECORD = `return --issue ${TASK} --record r-new --assignment g2-docs --at-head ${head(PR, 3)}`;
const consume = word => `return --issue ${TASK} --consume r-new --verdict ${word}`;
// What a command left on the task, its times aside.
const left = on => JSON.parse(JSON.stringify(on.child(TASK), (key, value) => (/(^|_)at$/.test(key) && !/head/.test(key) && key !== 'volatile' ? undefined : key === 'volatile' ? undefined : value)));

test('red-first: a return and a fix round make as many calls on a task with 12 old heads as on one with 3', () => {
  const most = { [RECORD]: 2, [consume('REOPEN')]: 3, [`assign --issue ${TASK} --slice docs --role G1 --assignment g1-fix --for-pr ${PR} --supersede --reason fixes --queue-skip INT-TEST-1`]: 7 };
  const seen = [3, 12].map(turns => {
    const on = world({ turns, before: made => verdict(made, 'FAIL') });
    return Object.keys(most).map(command => {
      // Each command meets the heads as a task does that keeps too few of them.
      on.change(TASK, doc => { const { pr_heads: _heads, ...rest } = doc.private; return { ...doc, private: rest }; });
      const { error, before } = ran(on, command);
      assert.equal(error, null, `${command}: ${error?.message}`);
      assert.ok(before.length <= most[command], `${turns} heads, ${command}: ${before.length} calls before its save, ${most[command]} at most:\n${before.join('\n')}`);
      return before.length;
    });
  });
  assert.deepEqual(seen[1], seen[0]);
});

test('red-first: a task with more old heads than one call may read asks in two, and each head keeps its pull request', () => {
  const on = world({ turns: 60 });
  const { error, calls, before } = ran(on, RECORD);
  assert.equal(error, null, error?.message);
  assert.deepEqual([lists(calls), before.length], [0, 3], calls.join('\n'));
  assert.deepEqual(on.child(TASK).private.pr_heads.at(-1), { pr: PR, head: head(PR, 60) });
});

test('red-first: a head its train carried to main costs one call more, for its member\'s page', () => {
  const on = world({ before: made => verdict(made, 'PASS') });
  landed(on, [[PR, NEWEST]]);
  const { error, calls, before } = ran(on, RECORD);
  assert.equal(error, null, error?.message);
  assert.deepEqual([lists(calls), pages(calls)], [0, 0], calls.join('\n'));
  assert.ok(before.length <= 3, before.join('\n'));
  assert.deepEqual(on.child(TASK).private.pr_heads.find(entry => entry.head === NEWEST), { pr: PR, head: NEWEST });
});

test('red-first: a start that needs a lane reads every cycle\'s pull request and every returned head in one call, and the journals once', () => {
  const on = world({ turns: 6 });
  on.built(OTHER, FIX);
  on.lanes(2);
  const { error, calls } = ran(on, `assign --issue ${TASK} --slice more --role G1 --assignment g1-more --queue-skip INT-TEST-1`);
  assert.equal(error?.code, 'LANE_CAP', error?.message);
  assert.match(error.message, /every lane is in use \(2 of 2: /);
  assert.deepEqual([lists(calls), pages(calls), calls.filter(name => name.endsWith(' journalTimes')).length], [0, 0, 1], calls.join('\n'));
  assert.ok(calls.length <= 5, calls.join('\n'));
});

// The break list. Each row is what GitHub holds or answers (`on` changes the board, `change` a joined answer), the command that
// meets it, and the right answer, written before the code ran: the outcome, or the refusal's code. Every row runs with its reads
// joined and with each read alone, and both leave the same document. `alone`: the joined
// answer proves nothing, so the lists or pages are asked for again, each alone.
const part = (json, query, words, change) => {
  for (const [, name, text] of query.matchAll(/\b(r\d+):repository\(owner:\$\w+,name:\$\w+\)\{((?:commit|pull):[\s\S]*?)(?= r\d+:|\}$)/g)) if (text.startsWith(words) && json.data?.[name]) change(json.data[name], text);
};
const commits = change => (json, query) => part(json, query, 'commit:', answer => { if (answer.commit) change(answer.commit); });
const pulls = change => (json, query) => part(json, query, 'pull:', answer => { if (answer.pull) change(answer.pull); });
const every = change => commits(commit => commit.associatedPullRequests.nodes.forEach(change));
const landed = (on, members, { at = TRAIN_HEAD, merged = members } = {}) => {
  const when = on.now();
  on.github.addPr(TRAIN, { head: at, merged: true, state: 'MERGED', mergedAt: when, contexts: [], branch: 'toolkit/train-950', body: trainBody(members) });
  on.github.commitPulls.set(at, [TRAIN]);
  for (const [number, to] of merged) {
    Object.assign(on.github.prs.get(number), { merged: true, state: 'MERGED', mergedAt: new Date(Date.parse(when) + 1000).toISOString() });
    on.github.commitPulls.set(to, [TRAIN]);
  }
};
const NEWEST = head(PR, 3);
const ACCEPTED = 'RETIRED';
const other = (on, { names = [TASK], author } = {}) => { on.pr(FIX, names); if (author) on.github.prs.get(FIX).author = author; };

const PLACES = {
  'a commit\'s list is taken as whole (programme-joined-reads.cjs commitPullsAnswer)': [
    ['plain: GitHub gave only a part of the list', { change: commits(commit => { commit.associatedPullRequests.totalCount += 1; }), right: ACCEPTED, alone: true }],
    ['a second one behind: every list but the newest head\'s is whole', { change: commits(commit => { if (commit.oid === NEWEST) commit.associatedPullRequests = { totalCount: 1, nodes: [] }; }), right: ACCEPTED, alone: true }],
    ['a second one open: the answer is of another commit', { change: commits(commit => { commit.oid = 'd'.repeat(40); }), right: ACCEPTED, alone: true }],
    ['its read failed: GitHub refuses the joined call, and each list alone too', { change: () => 502, on: world => world.github.intercept(call => (/\/commits\/[0-9a-f]{40}\/pulls/.test(call.path) ? { status: 502, json: { message: 'bad gateway' } } : undefined)), right: 'GH_FAILED', alone: true }],
  ],
  'a GraphQL pull request is taken as the REST one (pullOf)': [
    ['plain: a merged one whose merge commit is missing', { on: world => landed(world, [[PR, NEWEST]]), change: every(node => { node.mergeCommit = null; }), right: ACCEPTED, alone: true }],
    ['a second one behind: another account opened it, and says nothing in its state', { on: world => { world.github.prs.get(PR).author = 'someone-else'; }, right: 'EVIDENCE_MISSING' }],
    ['a second one open: its author was deleted', { change: every(node => { node.author = null; }), right: ACCEPTED, alone: true }],
    ['its read failed: the call names an error beside its data', { change: json => { json.errors = [{ message: 'timeout' }]; }, right: ACCEPTED, alone: true }],
  ],
  'a pull request\'s page (pullAnswer)': [
    ['plain: the answer is of another number', { on: world => landed(world, [[PR, NEWEST]]), change: pulls(node => { node.number += 1; }), right: ACCEPTED, alone: true }],
    ['a second one behind: a train with a member that did not land with it', { on: world => { other(world); landed(world, [[PR, NEWEST], [FIX, head(FIX)]], { merged: [[FIX, head(FIX)]] }); for (const turn of [1, 2, 3]) world.github.commitPulls.set(head(PR, turn), [TRAIN]); }, right: 'EVIDENCE_MISSING' }],
    ['a second one open: merged says one thing and the state another', { on: world => landed(world, [[PR, NEWEST]]), change: pulls(node => { node.state = 'OPEN'; }), right: ACCEPTED, alone: true }],
    ['its read failed, joined and alone', { on: world => { landed(world, [[PR, NEWEST]]); world.github.intercept(call => (/\/pulls\/900$/.test(call.path) ? { status: 502, json: { message: 'bad gateway' } } : undefined)); }, right: 'GH_FAILED', alone: true }],
  ],
  'the rows of a train that need a page (JobHeads #rows)': [
    ['plain: the head was boarded', { on: world => landed(world, [[PR, NEWEST]]), right: ACCEPTED }],
    ['a second one behind: the head is older than the boarded one, and one of the member\'s commits', { on: world => { world.github.prs.get(PR).head = 'e'.repeat(40); landed(world, [[PR, 'e'.repeat(40)]]); world.github.commitPulls.set(NEWEST, [TRAIN]); world.github.pullCommits.set(PR, [NEWEST, 'e'.repeat(40)]); }, right: ACCEPTED }],
    ['a second one open: two trains list the head, and only the second carried its member', { on: world => {
      landed(world, [[PR, NEWEST]]);
      world.github.addPr(TRAIN + 1, { head: 'f'.repeat(40), state: 'CLOSED', contexts: [], branch: 'toolkit/train-951', body: trainBody([[PR, NEWEST]]) });
      world.github.commitPulls.set(NEWEST, [TRAIN + 1, TRAIN]);
    }, right: ACCEPTED }],
    ['its read failed: the commits of the member', { on: world => {
      world.github.prs.get(PR).head = 'e'.repeat(40); landed(world, [[PR, 'e'.repeat(40)]]); world.github.commitPulls.set(NEWEST, [TRAIN]);
      world.github.intercept(call => (/\/pulls\/900\/commits/.test(call.path) ? { status: 502, json: { message: 'bad gateway' } } : undefined));
    }, right: 'GH_FAILED' }],
  ],
  'the pull request a return is judged by comes from the lists\' own call (JobHeads pull)': [
    ['plain: it moved on after its review', { on: world => world.pr(PR, [TASK], 4), right: ACCEPTED }],
    ['a second one behind: a FAIL after the PASS', { on: world => { world.github.clock += 1000; verdict(world, 'FAIL'); }, right: 'REVIEW_FAILED' }],
    ['a second one open: another pull request of the task, with no verdict', { on: world => { other(world); world.change(TASK, doc => ({ ...doc, prs: [{ number: FIX, state: 'OPEN', merge_sha: null }] })); }, right: ACCEPTED }],
    ['its read failed: the comments', { on: world => world.github.intercept(call => (/\/issues\/900\/comments/.test(call.path) ? { status: 502, json: { message: 'bad gateway' } } : undefined)), right: 'GH_FAILED' }],
  ],
};
for (const [place, rows] of Object.entries(PLACES)) {
  for (const [input, { on: change = () => {}, change: answer, right, alone = false }] of rows) {
    test(`break list: ${place} | ${input}`, () => {
      const [joined, single] = [false, true].map(one => {
        const on = world({ before: made => verdict(made, 'PASS') });
        on.ok(RECORD);
        on.change(TASK, doc => { const { pr_heads: _heads, ...rest } = doc.private; return { ...doc, prs: [], private: rest }; });
        const stood = JSON.stringify(left(on));
        on.github.clock += 1000;
        change(on);
        const { error, calls } = ran(on, consume('ACCEPT'), { alone: one, change: answer });
        const doc = left(on);
        if (error) assert.deepEqual(JSON.stringify({ ...doc, prs: [] }), JSON.stringify({ ...JSON.parse(stood), prs: [] }), 'a refusal writes nothing');
        return { is: error ? error.code : doc.private.jobs.find(job => job.name === 'docs').gate.state, doc, asked: lists(calls) + pages(calls) };
      });
      assert.equal(joined.is, right);
      assert.deepEqual([joined.is, joined.doc], [single.is, single.doc], 'joined or alone, the same');
      if (alone) assert.ok(joined.asked > 0, 'what the joined answer did not prove is asked for alone');
    });
  }
}

// A start judges one picture of the board, so what that picture holds is not read again: the task's document for a fix round and
// each journal folder. The write itself still reads the document right before it.
const START = `assign --issue ${TASK} --slice more --role G1 --assignment g1-more --queue-skip INT-TEST-1`;
const FIX_ROUND = `assign --issue ${TASK} --slice more --role G1 --assignment g1-more --for-pr ${FIX} --queue-skip INT-TEST-1`;
const moved = (world, at, change) => { let done = false; world.github.intercept(call => { if (!done && at(call)) { done = true; change(); } return undefined; }); };
const openList = call => call.method === 'GET' && /\/pulls\?state=open|\/pulls$/.test(call.path) && !call.path.includes('state-store');
for (const [place, rows] of Object.entries({
  'the task\'s document of the board stands for a second read (refuseStart)': [
    ['plain: a fix round on a pull request that is not the task\'s', FIX_ROUND, on => other(on, { names: [OTHER] }), 'USAGE'],
    ['a second one behind: another chat took the slice since the board was read', FIX_ROUND, on => { other(on); moved(on, openList, () => on.change(TASK, doc => { doc.private.jobs.find(job => job.name === 'docs').next_action = 'Changed meanwhile'; return doc; })); }, null, on => assert.equal(on.child(TASK).private.jobs.find(job => job.name === 'docs').next_action, 'Changed meanwhile')],
    ['a second one open: the pull request belongs to the other slice', `${FIX_ROUND.replace(String(FIX), String(PR))}`, () => {}, 'PR_HELD'],
    ['its read failed: the open pull requests', FIX_ROUND, on => { other(on); on.github.intercept(call => (openList(call) ? { status: 502, json: { message: 'bad gateway' } } : undefined)); }, 'READ_FAILED'],
  ],
  'a journal folder read once stands for the whole start (BoardFactsReader folders)': [
    ['plain: no journal at all', START, () => {}, null],
    ['a second one behind: a full cap, and the new gate has none either', START, on => { on.built(OTHER, FIX); on.lanes(2); }, 'LANE_CAP'],
    ['a second one open: two tasks at work', START, on => on.gate(OTHER, 'G0', 'g0-other'), null],
    ['its read failed: each folder is then listed alone', START, on => on.github.intercept(call => (call.path === 'graphql' && /query journalTimes/.test(call.body.query) ? { status: 502, json: { message: 'bad gateway' } } : undefined)), null],
  ],
})) {
  for (const [input, command, change, right, also = () => {}] of rows) {
    test(`break list: ${place} | ${input}`, () => {
      const [joined, single] = [false, true].map(alone => {
        const on = world();
        change(on);
        const { error } = ran(on, command, { alone });
        also(on);
        return [error?.code ?? null, left(on)];
      });
      assert.equal(joined[0], right);
      assert.deepEqual(joined, single);
    });
  }
}
