'use strict';

// A task whose owner's test is owed, or could not be read, is never called ready to close: on the page, in the lists, in
// `status` or by an explicit close (#1808 rows 357 to 360). And one that is ready still is. Real refresh passes and
// commands over a fake GitHub; A2A_SOURCE_ROOT runs an older source.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { HOUR, MINUTE, ROOT, SCRIPTS, TASK, controller, fixture, sha, state } = require('./support/stale-findings-fixture.cjs');
const cache = require(path.join(SCRIPTS, 'programme-attention-cache.cjs'));
const closure = require(path.join(ROOT, 'repo/scripts/toolkit-issue-closure.cjs'));

const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [x] 1. One\n\nNearest child: none, a new area.\n';
const OWES = `Refs #${TASK}\n\nRows #${TASK}: 1\n\nUAT: OWNER_TEST_NEEDED (open the page and press Save)\nAgent UAT: PASSED (by hand)`;
const FREE = OWES.replace('OWNER_TEST_NEEDED (open the page and press Save)', 'NOT_REQUIRED (nothing to run)');
const GREEN = [{ __typename: 'CheckRun', databaseId: 1, name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', isRequired: false, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } } }];
// A pull request a person opened, and one a teammate did.
const MINE = { author: 'owner', login: 'owner' }, THEIRS = { author: 'mate', login: 'mate' };

// What a text asks of the finished task: the pull request whose test it names, `close`, `unread`, or `-`.
const word = text => /UAT on PR #(\d+)/.exec(text)?.[1] ?? (/its merged pull requests are not read yet/.test(text) ? 'unread' : /close it|OK to close/.test(text) ? 'close' : '-');
const down = { closed: endpoint => /\/pulls\?state=closed/.test(endpoint), pulls: endpoint => /\/pulls(\?|\/|$)/.test(endpoint), login: endpoint => endpoint === 'user',
  links: (endpoint, body) => /graphql/.test(endpoint) && /closedByPullRequestsReferences/.test(body), all: (...read) => down.pulls(...read) || down.links(...read), comments: endpoint => /\/issues\/30\/comments/.test(endpoint) };
function world() {
  const fx = fixture({ page: PAGE });
  fx.timeline = [];
  fx.land = (number, body = OWES, extra = {}) => { fx.openPr(number, body, { contexts: GREEN, ...extra }); fx.merge(number); fx.timeline.push(number); fx.github.issuePrLinks.set(TASK, { timeline: [...fx.timeline] }); };
  // The task's own pull request, known by its branch.
  fx.own = number => fx.patch(doc => { doc.candidate = { ...(doc.candidate || {}), branch: `task/${number}` }; });
  // One that owes a test and names no task, linked to this one from GitHub's sidebar.
  fx.byHand = number => { fx.land(number, OWES.replace(`Refs #${TASK}\n\n`, '')); fx.timeline.pop(); fx.github.issuePrLinks.set(TASK, { timeline: [...fx.timeline], closing: [number] }); assert.equal(fx.sweep(), String(number)); };
  fx.down = which => { fx.fails = which ? (method, endpoint, body) => down[which](endpoint, JSON.stringify(body ?? null)) : () => false; };
  fx.result = (verdict, number = 60, who = { login: 'owner', association: 'OWNER' }) => { fx.later(MINUTE); fx.github.addComment(TASK, { body: `OWNER-UAT-RESULT: PR #${number} ${verdict}\n---\nDone.`, createdAt: fx.now(), ...who }); };
  fx.sweep = () => { fx.later(10 * MINUTE); fx.report = fx.pass(); return fx.cell(); };
  fx.cell = () => word((fx.github.issues.get(421).body.split('\n').find(row => /\|#30\|/.test(row)) || ''));
  // A pass as the cloud sweep of an organisation's repository makes it: no signed-in user, so whose account it is stays unknown.
  fx.cloud = () => {
    fx.later(HOUR);
    const transport = Object.create(fx.github);
    transport.request = (method, endpoint, body, options) => (fx.fails(method, endpoint, body) ? { status: 502, json: null } : method === 'GET' && endpoint === 'repos/acme/app' ? { status: 200, json: { full_name: 'acme/app', owner: { login: 'acme', type: 'Organization' }, default_branch: 'main' } }
      : fx.github.request(method, endpoint, body, options));
    new state.Reconciler({ store: fx.store, reader: new state.ProgrammeGraphReader({ transport, repository: 'acme/app', login: 'example-bot', cloudOwner: 'acme' }), mutator: new state.GitHubMutator({ transport, repository: 'acme/app' }),
      binding: fx.binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '9.9.9', refreshFacts: true, now: fx.now }).run({ apply: true });
    return fx.cell();
  };
  // The turn-end list (chores and findings) and the owner's own list, as `attention` leaves them for the turn end.
  fx.lists = () => {
    const said = JSON.parse(fx.prints('attention', '--json')), kept = cache.readCache('acme/app', fx.deps());
    const chore = (kept.lanes?.chores?.items || []).some(item => item.issue === TASK && item.kind === 'close') ? 'close' : '-';
    const found = [...said.findings, ...kept.net].some(entry => entry.issue === TASK && ['READY_TO_CLOSE', 'OWNER_OK_CLOSE'].includes(entry.code)) ? 'ready' : '-';
    const step = (kept.owner_steps || []).filter(entry => entry.issue === TASK).map(entry => (entry.kind === 'uat' ? String(entry.pr) : entry.kind)).join() || '-';
    return `${chore} ${found} ${step} ${word(said.owner_waits.filter(wait => wait.issue === TASK).map(wait => wait.ask).join())}`;
  };
  fx.asked = command => word(fx.prints(command).split('\n').filter(line => /Sign-off due|close it|UAT on PR|not read yet/.test(line)).join('\n'));
  // Everywhere at once: page, status, show --queue, then the lists.
  fx.everywhere = () => `${fx.cell()} ${fx.asked('status --issue 30')} ${fx.asked('show --queue')} | ${fx.lists()}`;
  // An explicit close of the task, as the shell guard answers it.
  fx.close = (command = `gh issue close ${TASK} -R acme/app`) => {
    const answer = closure.issueClosureDecision({ tool_name: 'Bash', tool_input: { command }, cwd: ROOT }, { transport: fx.deps().transport });
    return !answer ? 'goes through' : answer.status === 'unknown' ? 'unread' : /merged PR (#\d+(?:, #\d+)*)/.exec(answer.deny)?.[1] ?? answer.deny;
  };
  // What GitHub's timeline gives the closure guard: every pull request linked to the task, and for any other number those whose
  // body names it. `changed`: the files a pull request changed, one of its own unless a test says otherwise.
  fx.changed = new Map();
  fx.revert = (number, of, files = fx.changed.get(of) || [`f${of}.js`], line = `Reverts #${of}`, land = true) => { fx.changed.set(number, files); if (land) fx.land(number, FREE.replace('UAT: NOT', `${line}\n\nUAT: NOT`)); else fx.openPr(number, FREE.replace('UAT: NOT', `${line}\n\nUAT: NOT`)); };
  const plain = fx.github.request.bind(fx.github);
  fx.github.request = (method, endpoint, body, options) => {
    const files = /\/pulls\/(\d+)\/files\?/.exec(endpoint), of = Number(/\/issues\/(\d+)\/timeline\?/.exec(endpoint)?.[1]);
    if (method === 'GET' && files) return { status: 200, json: (fx.changed.get(Number(files[1])) || [`f${files[1]}.js`]).map(file => (typeof file === 'string' ? { filename: file, status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' } : file)) };
    if (method !== 'GET' || !of) return plain(method, endpoint, body, options);
    return { status: 200, json: (of === TASK ? fx.timeline : [...fx.github.prs.keys()].filter(number => new RegExp(`#${of}\\b`).test(fx.github.prs.get(number).body))).map(number => { const pr = fx.github.prs.get(number); return { event: 'cross-referenced', source: { issue: { number, body: pr.body, repository_url: 'https://api.github.com/repos/acme/app', pull_request: { merged_at: pr.merged ? pr.mergedAt : null } } } }; }) };
  };
  return fx;
}
// A task ready to close, its close named everywhere.
const READY = 'close close close | close ready - -';
const ready = () => { const fx = world(); fx.own(59); fx.land(59, FREE); fx.verdict(59, 'PASS'); fx.sweep(); return fx; };

test('row 357, red-first: a pass that does not know its account still finds the owner test a person\'s merged pull request owes', () => {
  const fx = world();
  fx.sweep(); fx.land(60, OWES, MINE); fx.down('login');
  assert.equal(fx.sweep(), '60', 'one failed login read');
  const org = world();
  org.sweep(); org.land(60, OWES, MINE);
  assert.deepEqual([org.cloud(), org.cloud(), org.sweep(), org.cloud()], ['60', '60', '60', '60'], 'an organisation\'s cloud sweep, then a computer');
});

test('row 357: an organisation\'s cloud sweep, whose login is never known, settles on a close by itself', () => {
  const org = world();
  org.sweep(); org.land(60, OWES, MINE); org.cloud(); org.result('PASSED');
  assert.deepEqual([org.cloud(), org.cloud()], ['close', 'close'], 'once the owner\'s pass is recorded');
  const free = world();
  free.sweep(); free.land(60, FREE, MINE);
  assert.deepEqual([free.cloud(), free.sweep()], ['close', 'close'], 'after one good read');
});

test('row 358, red-first: the lists, status and show --queue say what the page says', () => {
  const fx = ready();
  assert.equal(fx.everywhere(), READY);
  fx.land(60); fx.sweep();
  assert.equal(fx.everywhere(), '60 60 60 | - - 60 60', 'a test is owed');
  fx.result('PASSED'); fx.sweep();
  assert.equal(fx.everywhere(), READY, 'and passed');
  fx.down('closed'); fx.sweep(); fx.down('all');
  assert.equal(fx.everywhere(), 'unread unread unread | - - - -', 'nothing can be read');
  fx.down(); fx.sweep();
  assert.equal(fx.everywhere(), READY, 'one good read later');
});

test('row 358, red-first: a close handed to the owner is asked for only while no test is owed and all is read', () => {
  const fx = ready();
  fx.ok(`ack --finding ${fx.open('READY_TO_CLOSE').id} --owner`, '--next', 'your OK to close it');
  assert.equal(fx.everywhere(), 'close close close | - ready close_ok close');
  fx.down('closed'); fx.sweep(); fx.down('all');
  assert.equal(fx.everywhere(), 'unread unread unread | - - - -');
  fx.down(); fx.sweep();
  assert.equal(fx.everywhere(), 'close close close | - ready close_ok close', 'the hand-over is kept');
  fx.land(60); fx.sweep();
  assert.equal(fx.everywhere(), '60 60 60 | - - 60 60');
});

test('row 359, red-first: an explicit close is refused while the owner\'s test is owed, and names the pull request', () => {
  const fx = ready();
  assert.equal(fx.close(), 'goes through');
  fx.land(60);
  assert.equal(fx.close(), '#60');
  assert.equal(fx.close(`gh issue close ${TASK} -R acme/app --reason "not planned"`), '#60');
  fx.down('comments');
  assert.equal(fx.close(), 'unread', 'the owner\'s result could not be read');
  fx.down(); fx.result('PASSED');
  assert.equal(fx.close(), 'goes through', 'the same close, once the pass is recorded');
});

test('row 359: a pull request that only mentions the task never keeps it from closing', () => {
  const fx = ready();
  fx.land(61, OWES.replace(/#30/g, '#31') + '\n\nSee also #30.');
  fx.sweep();
  assert.deepEqual([fx.cell(), fx.close()], ['close', 'goes through']);
});

test('row 360, red-first: after a full read failure nobody is asked for a test nobody owes', () => {
  const fx = world();
  fx.own(60);
  fx.land(60, FREE); fx.sweep();
  assert.equal(fx.cell(), 'close');
  fx.down('all');
  assert.deepEqual([fx.sweep(), fx.sweep()], ['unread', 'unread']);
  assert.equal(fx.everywhere(), 'unread unread unread | - - - -');
  fx.down();
  assert.equal(fx.sweep(), 'close');
});

// ---- the break list: every place in this change that passes a pull request over, settles a test, keeps or drops a close, or
// lets one through, each with inputs that meet its condition as coded and must still be owed, unread or refused (or, for a
// ready task, still close). `expected` was written before the run. ----

const owed = (...numbers) => { const fx = ready(); for (const number of numbers) fx.land(number); return fx; };
const TRAIN = `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n| #60 | \`${sha(60)}\` | NORMAL | patch | G2 PASS |\n\nUAT: OWNER_TEST_NEEDED (each member's own test after the merge: #60)\n\nRefs #${TASK}`;
const other = fx => { fx.later(MINUTE); fx.prints('reconcile --issue 31 --apply', '--session', controller.session, '--controller', '--json'); return fx.cell(); };
// The page after a sweep, then what the explicit close is answered.
const both = fx => `${fx.sweep()} ${fx.close()}`;
const BREAKS = {
  'a merged pull request is passed over: its line owes nothing': [
    ['the newest owes nothing, the one behind it does', () => { const fx = owed(60); fx.land(61, FREE); return both(fx); }, '60 #60'],
    ['a teammate opened the one that owes', () => { const fx = ready(); fx.land(60, OWES, THEIRS); return both(fx); }, '60 #60'],
    ['another one is still open', () => { const fx = owed(60); fx.openPr(61, FREE); return `${fx.sweep()} ${fx.close()} | ${fx.lists()}`; }, '- #60 | - - - -'],
    ['its line cannot be read', () => { const fx = ready(); fx.land(60, ''); fx.down('pulls'); return fx.sweep(); }, 'unread'],
    ['a merge train carried it', () => { const fx = owed(60); fx.land(62, TRAIN); fx.github.prs.get(60).mergedAt = fx.now(); return fx.sweep(); }, '60'],
  ],
  'a test is settled': [
    ['PASSED, then a newer FAILED', () => { const fx = owed(60); fx.result('PASSED'); fx.result('FAILED'); return both(fx); }, '60 #60'],
    ['the pass is for the second of two', () => { const fx = owed(60, 61); fx.result('PASSED', 61); return both(fx); }, '60 #60'],
    ['the pass is for the first of two', () => { const fx = owed(60, 61); fx.result('PASSED', 60); return both(fx); }, '61 #61'],
    ['somebody passing by said so', () => { const fx = owed(60); fx.github.permissions.set('passer', 'read'); fx.result('PASSED', 60, { login: 'passer', association: 'NONE' }); return both(fx); }, '60 #60'],
    ['the recorded UAT is itself still owed', () => { const fx = owed(60); fx.own(60); fx.sweep(); fx.patch(doc => { doc.uat = { ...doc.uat, state: 'PENDING', at_head: sha(60) }; doc.private = { ...doc.private, agent_uat: { state: 'PASSED', at_head: sha(60), evidence: 'run' } }; }); fx.sweep(); return fx.lists(); }, /^- - 60 /],
  ],
  'a task not read keeps what is known, never a new ask': [
    ['two owed, one passed, then nothing can be read', () => { const fx = owed(60, 61); fx.result('PASSED', 61); fx.sweep(); fx.down('all'); return `${fx.sweep()} ${fx.sweep()}`; }, '60 60'],
    ['a test that passed, then nothing can be read', () => { const fx = owed(60); fx.result('PASSED'); fx.sweep(); fx.down('all'); return `${fx.sweep()} | ${fx.lists()}`; }, 'unread | - - - -'],
    ['a new owed one merged after the last pass: the commands read it', () => { const fx = owed(60); return `${fx.asked('status --issue 30')} ${fx.asked('show --queue')} | ${fx.lists()}`; }, '60 60 | - - 60 60'],
    ['only the owner\'s result cannot be read', () => { const fx = owed(60); fx.down('comments'); return `${fx.asked('status --issue 30')} ${fx.close()} | ${fx.lists()}`; }, 'unread unread | - - - -'],
    ['another task is drawn after a failed list, then a good pass', () => { const fx = ready(); fx.down('closed'); const said = [fx.sweep()]; fx.down(); said.push(other(fx), fx.sweep()); return said.join(' '); }, 'unread unread close'],
    ['an organisation\'s sweep whose lists fail once', () => { const fx = ready(); fx.land(60, FREE, MINE); fx.down('links'); const said = [fx.cloud()]; fx.down(); said.push(fx.cloud()); return said.join(' '); }, 'unread close'],
  ],
  'a close finding is dropped': [
    ['a ready task beside the one that owes keeps its own', () => {
      const fx = owed(60);
      fx.patch(doc => { doc.candidate = { ...(doc.candidate || {}), branch: 'task/70' }; }, 31);
      fx.openPr(70, FREE.replace(/#30/g, '#31'), { contexts: GREEN }); fx.merge(70); fx.github.issuePrLinks.set(31, { timeline: [70] }); fx.sweep();
      return `${Boolean(fx.open('READY_TO_CLOSE', 31))} ${Boolean(fx.open('READY_TO_CLOSE'))}`;
    }, 'true false'],
    ['the list was not read, and the same finding is on it already', () => { const fx = ready(); fx.down('closed'); fx.sweep(); return String(fx.open('READY_TO_CLOSE')); }, 'null'],
    ['it comes back after one good read', () => { const fx = ready(); fx.down('closed'); fx.sweep(); fx.down(); fx.sweep(); return String(fx.open('READY_TO_CLOSE')?.state); }, 'new'],
    ['a test owed since the last pass, the finding still stored', () => { const fx = owed(60); return `${Boolean(fx.open('READY_TO_CLOSE'))} ${fx.lists()}`; }, 'true - - 60 60'],
  ],
  'an explicit close goes through': [
    ['a second close behind one that may', () => owed(60).close('gh issue close 31 -R acme/app; gh issue close 30 -R acme/app'), '#60'],
    ['by its state, through the API', () => owed(60).close('gh api -X PATCH repos/acme/app/issues/30 -f state=closed'), /#60|unread/],
    ['two are owed', () => owed(60, 61).close(), '#60, #61'],
    ['a pull request linked by hand, which GitHub\'s timeline does not name', () => { const fx = ready(); fx.byHand(60); return fx.close(); }, '#60'],
    ['the same, and it cannot be read', () => { const fx = ready(); fx.byHand(60); fx.down('pulls'); return fx.close(); }, 'unread'],
    ['the timeline cannot be read', () => { const fx = ready(); fx.fails = (method, endpoint) => /timeline/.test(endpoint); return fx.close(); }, 'unread'],
    ['the test failed', () => { const fx = owed(60); fx.result('FAILED'); return fx.close(); }, '#60'],
  ],
  'a linked pull request is taken as only mentioning the task': [
    ['it names the task after another one', () => { const fx = ready(); fx.land(60, OWES.replace('Refs #30', 'Refs #31, #30')); return both(fx); }, '60 #60'],
    ['it only mentions the task, and one behind it owes', () => { const fx = owed(60); fx.land(61, OWES.replace(/#30/g, '#31') + '\n\nSee also #30.'); return both(fx); }, '60 #60'],
    ['it names no task, but its branch is the task\'s own', () => { const fx = ready(); fx.byHand(60); fx.timeline.push(60); return fx.close(); }, '#60'],
    ['linked by hand, and older than the page\'s table shows', () => { const fx = ready(); fx.byHand(60); for (let number = 61; number < 75; number += 1) fx.land(number, FREE); fx.github.issuePrLinks.set(TASK, { timeline: [...fx.timeline], closing: [60] }); return both(fx); }, '60 #60'],
  ],
  'a finished task is not looked at': [
    ['kept open by a note, a close asked for all the same', () => { const fx = owed(60); fx.patch(doc => { doc.private = { ...doc.private, keep_open: { reason: 'a later part', covers: [59, 60], at: fx.now() } }; }); fx.sweep(); return fx.close(); }, '#60'],
    ['on hold, a close asked for all the same', () => { const fx = owed(60); fx.patch(doc => { doc.lifecycle = 'HOLD'; }); fx.sweep(); return `${fx.lists().slice(0, 3)} ${fx.close()}`; }, '- - #60'],
    ['set back to planned after the merge', () => { const fx = owed(60); fx.patch(doc => { doc.lifecycle = 'PLANNED'; }); fx.sweep(); return `${fx.lists().slice(0, 3)} ${fx.close()}`; }, '- - #60'],
    ['a second finished task beside it', () => {
      const fx = owed(60);
      fx.patch(doc => { doc.candidate = { ...(doc.candidate || {}), branch: 'task/70' }; }, 31);
      fx.openPr(70, OWES.replace(/#30/g, '#31'), { contexts: GREEN }); fx.merge(70); fx.github.issuePrLinks.set(31, { timeline: [70] }); fx.sweep();
      return fx.prints('show --queue').split('\n').filter(line => /#3[01]\b.*Sign-off due/.test(line)).map(word).join(' ');
    }, '60 70'],
  ],
};
// ---- the first review's findings, and every other way found to break the rule behind each ----

const mate = (fx, verdict, association = 'CONTRIBUTOR') => { fx.github.permissions.set('mate', 'write'); fx.result(verdict, 60, { login: 'mate', association }); fx.fails = (method, endpoint) => /collaborators\/.+\/permission/.test(endpoint); };
const carried = () => { const fx = owed(60); fx.land(62, TRAIN); fx.github.prs.get(60).mergedAt = fx.now(); return fx; };
// The parent, every task of it closed, closed by hand.
const parent = change => { const fx = ready(); for (const [number, issue] of fx.github.issues) if (number !== 421) issue.state = 'closed'; change?.(fx); return fx.close('gh issue close 421 -R acme/app'); };
const listed = (fx, row) => { const issue = fx.github.issues.get(TASK); issue.body = issue.body.replace('|---|---|---|---|\n', `|---|---|---|---|\n${row}\n`); assert.ok(issue.body.includes(row)); return fx.close(); };
const said = (fx, by = 61, number = 60) => { fx.result(`REVERTED by #${by}`, number); return fx; };
const reverted = (...revert) => { const fx = owed(60); fx.revert(61, 60, ...revert); return said(fx); };
Object.assign(BREAKS, {
  'M1 and M3, a close is refused only for a test really owed on this task\'s own work': [
    ['a pass posted before the pull request merged', () => { const fx = ready(); fx.openPr(60, OWES); fx.timeline.push(60); fx.github.issuePrLinks.set(TASK, { timeline: [60] }); fx.result('PASSED'); fx.later(MINUTE); fx.merge(60); return both(fx); }, '60 #60'],
    ['a train whose member the owner passed', () => { const fx = carried(); fx.result('PASSED'); return both(fx); }, 'close goes through'],
    ['the same train, the member not passed', () => both(carried()), '60 #60'],
    ['the same train, the member failed', () => { const fx = carried(); fx.result('FAILED'); return both(fx); }, '60 #60'],
    ['a table naming a member that landed a day before', () => { const fx = owed(60); fx.result('PASSED'); fx.later(24 * HOUR); fx.land(62, TRAIN); return both(fx); }, '62 #62'],
    ['a member of a train, the train itself not linked', () => { const fx = owed(60); fx.result('PASSED'); return both(fx); }, 'close goes through'],
    ['a finished parent: its rows are tasks', () => parent(), 'goes through'],
    ['a finished parent with a timeline too long to read', () => parent(fx => { fx.fails = (method, endpoint) => /issues\/421\/timeline/.test(endpoint); }), 'goes through'],
    ['the same parent, its done tasks unlinked', () => { const fx = ready(); const plain = fx.github.request.bind(fx.github); fx.fails = (method, endpoint) => /issues\/421\/timeline/.test(endpoint); fx.github.request = (method, endpoint, ...rest) => { const answer = plain(method, endpoint, ...rest); return /issues\/421\/sub_issues/.test(endpoint) ? { status: 200, json: [] } : /issues\/421$/.test(endpoint) ? { ...answer, json: { ...answer.json, sub_issues_summary: { total: 0 } } } : answer; }; return fx.close('gh issue close 421 -R acme/app'); }, 'goes through'],
    ['a task page with a parent\'s table pasted in', () => { const fx = owed(60); const issue = fx.github.issues.get(TASK); issue.body = issue.body.replace(/(<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->)/, '| Task | Child # | Status | Waiting on | Last Updated (SGT) | Queue # |\n|---|---|---|---|---|---|\n|x|#31|DONE|-|-|-|\n$1'); return fx.close(); }, '#60'],
    ['a parent with a task still open', () => parent(fx => { fx.github.issues.get(30).state = 'open'; }), /open/],
    ['a pull request closed and never merged', () => { const fx = ready(); fx.openPr(61, OWES); fx.github.prs.get(61).state = 'CLOSED'; fx.timeline.push(61); return both(fx); }, 'close goes through'],
    ['a deleted one on the page', () => listed(ready(), '|-|#99|MERGED|-|'), 'goes through'],
    ['one of another repository', () => listed(ready(), '|-|other/app#60|MERGED|-|'), 'goes through'],
    ['a very old one with no UAT line', () => { const fx = ready(); fx.land(61, 'Refs #30'); return both(fx); }, 'close goes through'],
    ['one on the page that could not be read', () => { const fx = ready(); fx.byHand(60); fx.down('pulls'); return fx.close(); }, 'unread'],
    ['one that owes behind a closed one and a train', () => { const fx = carried(); fx.openPr(63, FREE); fx.github.prs.get(63).state = 'CLOSED'; fx.timeline.push(63); return both(fx); }, '60 #60'],
  ],
  'M2, a result nobody could judge is not read yet': [
    ['a pass', () => { const fx = owed(60); mate(fx, 'PASSED'); return `${both(fx)} | ${fx.everywhere()}`; }, 'unread unread | unread unread unread | - - - -'],
    ['the same, one good read later', () => { const fx = owed(60); mate(fx, 'PASSED'); fx.sweep(); fx.down(); return `${both(fx)} | ${fx.everywhere()}`; }, `close goes through | ${READY}`],
    ['a pass, over an older pass that counts', () => { const fx = owed(60); fx.result('PASSED'); mate(fx, 'PASSED'); return both(fx); }, 'close goes through'],
    ['a pass, over an older failure that counts', () => { const fx = owed(60); fx.result('FAILED'); mate(fx, 'PASSED'); return both(fx); }, 'unread unread'],
    ['a failure, over an older pass that counts', () => { const fx = owed(60); fx.result('PASSED'); mate(fx, 'FAILED'); return both(fx); }, '60 unread'],
    ['a pass, the page naming the test already', () => { const fx = owed(60); fx.sweep(); mate(fx, 'PASSED'); return both(fx); }, '60 unread'],
    ['an organisation\'s cloud sweep', () => { const fx = owed(60); mate(fx, 'PASSED'); const seen = [fx.cloud(), fx.cloud()]; fx.down(); return [...seen, fx.cloud()].join(' '); }, 'unread unread close'],
    ['a pass that counts, with one nobody could judge on another pull request', () => { const fx = owed(60, 61); fx.result('PASSED', 61); mate(fx, 'PASSED'); return fx.sweep(); }, 'unread'],
    ['somebody without write access, read', () => { const fx = owed(60); mate(fx, 'PASSED'); fx.down(); fx.github.permissions.set('mate', 'read'); return both(fx); }, '60 #60'],
  ],
  'M4, a change taken back whole owes no test, and only then': [
    ['reverted and recorded', () => { const fx = reverted(); return `${both(fx)} | ${fx.everywhere()}`; }, `close goes through | ${READY}`],
    ['reverted, and nobody recorded it', () => { const fx = owed(60); fx.revert(61, 60); return both(fx); }, '60 #60'],
    ['a part taken back, said in the line', () => both(reverted(undefined, 'Reverts #60 (part)')), '60 #60'],
    ['a part taken back: one file of two', () => { const fx = owed(60); fx.changed.set(60, ['a.js', 'b.js']); fx.revert(61, 60, ['a.js']); return both(said(fx)); }, '60 #60'],
    ['whole, but for a changelog note a release folded', () => { const fx = owed(60); fx.changed.set(60, ['a.js', { filename: 'repo/docs/changelog.d/x.md', status: 'added', patch: '@@ -0,0 +1 @@\n+### Fixed' }]); fx.revert(61, 60, ['a.js']); return both(said(fx)); }, 'close goes through'],
    ['a revert that is not merged', () => { const fx = owed(60); fx.revert(61, 60, undefined, undefined, false); return said(fx).close(); }, '#60'],
    ['a revert closed unmerged', () => { const fx = owed(60); fx.revert(61, 60, undefined, undefined, false); fx.github.prs.get(61).state = 'CLOSED'; return both(said(fx)); }, '60 #60'],
    ['a revert itself reverted', () => { const fx = reverted(); fx.sweep(); fx.revert(63, 61); return both(fx); }, '60 #60'],
    ['a revert itself reverted in part', () => { const fx = reverted(); fx.revert(63, 61, undefined, 'Reverts #61 (part)'); return both(fx); }, '60 #60'],
    ['a revert whose own revert was reverted too', () => { const fx = reverted(); fx.revert(63, 61); fx.revert(64, 63); return both(fx); }, 'close goes through'],
    ['a revert whose own revert was reverted only in part', () => { const fx = reverted(); fx.revert(63, 61); fx.revert(64, 63, undefined, 'Reverts #63 (part)'); return both(fx); }, '60 #60'],
    ['a revert whose own revert was reverted, and that one too', () => { const fx = reverted(); fx.revert(63, 61); fx.revert(64, 63); fx.revert(65, 64); return both(fx); }, '60 #60'],
    ['a revert merged into another branch', () => { const fx = reverted(); fx.github.prs.get(61).base = 'release'; return both(fx); }, '60 #60'],
    ['two that revert each other in their words', () => { const fx = reverted(undefined, 'Reverts #60\nReverts #63'); fx.revert(63, 61); return both(fx); }, '60 #60'],
    ['a revert whose own revert is only open', () => { const fx = reverted(); fx.revert(63, 61, undefined, undefined, false); return fx.close(); }, 'goes through'],
    ['the record names a pull request that reverts another', () => { const fx = owed(60); fx.revert(61, 59); return both(said(fx)); }, '60 #60'],
    ['the record names a pull request that does not exist', () => both(said(owed(60), 99)), '60 #60'],
    ['recorded before the revert merged', () => { const fx = said(owed(60)); fx.later(MINUTE); fx.revert(61, 60); return both(fx); }, '60 #60'],
    ['recorded by somebody without write access', () => { const fx = owed(60); fx.revert(61, 60); fx.github.permissions.set('passer', 'read'); fx.result('REVERTED by #61', 60, { login: 'passer', association: 'NONE' }); return both(fx); }, '60 #60'],
    ['a newer failure after it', () => { const fx = reverted(); fx.result('FAILED'); return both(fx); }, '60 #60'],
    ['one of two taken back', () => { const fx = owed(60, 65); fx.revert(61, 60); return both(said(fx)); }, '65 #65'],
    ['the revert owes a test of its own', () => { const fx = owed(60); fx.land(61, OWES.replace('UAT: OWNER', 'Reverts #60\n\nUAT: OWNER')); fx.changed.set(61, ['f60.js']); return both(said(fx)); }, '61 #61'],
    ['its files cannot be read', () => { const fx = reverted(); fx.fails = (method, endpoint) => /\/files\?/.test(endpoint); return both(fx); }, 'unread unread'],
    ['its files cannot be read, over an older pass', () => { const fx = owed(60); fx.result('PASSED'); fx.revert(61, 60); said(fx); fx.fails = (method, endpoint) => /\/files\?/.test(endpoint); return both(fx); }, 'unread unread'],
    ['another repository\'s pull request of the same number', () => both(reverted(undefined, 'Reverts other/app#60')), '60 #60'],
    ['this repository named in the line, as GitHub writes it', () => both(reverted(undefined, 'Reverts acme/app#60')), 'close goes through'],
  ],
});
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, run, expected] of inputs) test(`BREAKS ${place}: ${what}`, () => {
  let got; try { got = run(); } catch (error) { got = `${error.code || error.name}: ${error.message}`; }
  if (expected instanceof RegExp) assert.match(got, expected); else assert.equal(got, expected);
});
