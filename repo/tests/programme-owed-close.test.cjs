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
// One file of a change as GitHub lists it: the lines taken out and put in. And the same file taken back.
const edited = (filename, out, into, extra = {}) => ({ filename, status: 'modified', patch: ['@@ -1 +1 @@', ...out.map(line => `-${line}`), ...into.map(line => `+${line}`)].join('\n'), ...extra });
const undone = ({ filename, status, previous_filename: from, patch }) => ({ filename: from || filename, status: { added: 'removed', removed: 'added' }[status] || status, ...(from ? { previous_filename: filename } : {}),
  ...(patch === undefined ? {} : { patch: patch.replace(/^[-+]/gm, sign => (sign === '-' ? '+' : '-')) }) });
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
  // A file given by name alone has one line changed in it. A revert puts back what the files it shares with the reverted one had.
  fx.changed = new Map(); fx.counted = new Map();
  fx.files = number => (fx.changed.get(number) || [`f${number}.js`]).map(entry => (typeof entry === 'string' ? edited(entry, [`${entry} before`], [`${entry} after`]) : entry));
  fx.revert = (number, of, files = fx.files(of).map(undone), line = `Reverts #${of}`, land = true) => { fx.changed.set(number, files.map(name => (typeof name === 'string' ? fx.files(of).filter(entry => entry.filename === name).map(undone)[0] || name : name))); if (land) fx.land(number, FREE.replace('UAT: NOT', `${line}\n\nUAT: NOT`)); else fx.openPr(number, FREE.replace('UAT: NOT', `${line}\n\nUAT: NOT`)); };
  const plain = fx.github.request.bind(fx.github);
  fx.github.request = (method, endpoint, body, options) => {
    const files = /\/pulls\/(\d+)\/files\?/.exec(endpoint), of = Number(/\/issues\/(\d+)\/timeline\?/.exec(endpoint)?.[1]);
    if (method === 'GET' && files) return { status: 200, json: fx.files(Number(files[1])) };
    // GitHub's own facts on one pull request, and which one brought a commit in: for a train's member, the train.
    const one = /\/pulls\/(\d+)$/.exec(endpoint), commit = /\/commits\/([0-9a-f]+)\/pulls$/.exec(endpoint)?.[1];
    if (method === 'GET' && commit) {
      const landed = [...fx.github.prs.values()].filter(pr => pr.merged), at = landed.filter(pr => pr.head.startsWith(commit)), train = landed.filter(pr => /## Merge train/.test(pr.body) && pr.body.includes(`\`${commit}`));
      return { status: at.length ? 200 : 422, json: (train.length ? train : at).map(pr => ({ number: pr.number, body: pr.body, head: { sha: pr.head } })) };
    }
    // GitHub names who opened an issue; the owner did, unless a test says otherwise.
    if (method === 'GET' && /\/issues\/\d+$/.test(endpoint)) { const answer = plain(method, endpoint, body, options); return answer.json?.number ? { ...answer, json: { user: { login: 'owner' }, author_association: 'OWNER', ...answer.json, ...fx.opened } } : answer; }
    if (method === 'GET' && one) { const answer = plain(method, endpoint, body, options), number = Number(one[1]); return answer.json?.number ? { ...answer, json: { ...answer.json, changed_files: fx.counted.get(number) ?? (fx.changed.get(number) || [1]).length } } : answer; }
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
const listed = (fx, pr) => { const row = `|\`x\`|${pr}|MERGED|[${sha(60).slice(0, 7)}](https://github.com/acme/app/commit/${sha(60)})|`, issue = fx.github.issues.get(TASK); issue.body = issue.body.replace('|---|---|---|---|\n', `|---|---|---|---|\n${row}\n`); assert.ok(issue.body.includes(row)); return fx.close(); };
const said = (fx, by = 61, number = 60) => { fx.result(`REVERTED by #${by}`, number); return fx; };
const reverted = (...revert) => { const fx = owed(60); fx.revert(61, 60, ...revert); return said(fx); };
// The controller records the UAT on the task's page at a commit, as `update` stores it, and a sweep draws it.
const uat = (fx, at = 60, state = 'PASSED') => { fx.own(60); fx.sweep(); fx.patch(doc => { doc.uat = { ...doc.uat, state, at_head: sha(at) }; }); return fx; };
// The same task named by a closing word, as a new pull request would.
const closes = fx => fx.close('gh pr create -R acme/app --title "Part" --body "Closes #30"');
const page = (fx, change) => { const issue = fx.github.issues.get(TASK), before = issue.body; issue.body = change(before); assert.notEqual(issue.body, before); return fx.close(); };
// Member 60 landed with train 62, which 63 reverts, and the record names 63.
const trainReverted = (files = ['f60.js', 'other.js'], line = 'Reverts #62') => { const fx = carried(); fx.changed.set(62, ['f60.js', 'other.js']); fx.revert(63, 62, files, line); return said(fx, 63); };
// #60 changed `was`, #61 reverts it with `now`.
const files = (was, now) => { const fx = owed(60); fx.changed.set(60, was); fx.revert(61, 60, now); return both(said(fx)); };
const file = (status, filename, previous_filename) => ({ filename, status, ...(previous_filename ? { previous_filename } : { patch: `@@ -1 +1 @@\n${status === 'removed' ? '-' : '+'}its line` }) });
const TWO = edited('app.js', ['save old', 'load old'], ['save new', 'load new']);
const PICTURE = status => ({ filename: 'logo.png', status });
const noCommit = (method, endpoint) => /\/commits\/[0-9a-f]+\/pulls/.test(endpoint);
Object.assign(BREAKS, {
  'L1, a UAT recorded as settled at a pull request\'s own head settles it, on the page and at a close alike': [
    ['passed', () => { const fx = uat(owed(60)); return `${both(fx)} ${closes(fx)} | ${fx.everywhere()}`; }, `close goes through goes through | ${READY}`],
    ['not required', () => both(uat(owed(60), 60, 'NOT_REQUIRED')), 'close goes through'],
    ['kept from an earlier head', () => both(uat(owed(60), 60, 'UAT_RETAINED')), 'close goes through'],
    ['at the head of another pull request', () => { const fx = uat(owed(60), 59); return `${both(fx)} ${closes(fx)}`; }, '60 #60 #60'],
    ['at a commit GitHub does not know', () => both(uat(owed(60), 98)), '60 #60'],
    ['at the head of one of two', () => both(uat(owed(60, 61))), '61 #61'],
    ['at a member\'s head, landed with its train', () => both(uat(carried())), 'close goes through'],
    ['on a page changed by hand', () => { const fx = uat(owed(60), 59); fx.sweep(); return page(fx, body => body.replace(new RegExp(`(UAT: PASSED.*)${sha(59).slice(0, 7)}`), `$1${sha(60).slice(0, 7)}`)); }, '#60'],
    ['said in the page\'s own text', () => { const fx = owed(60); fx.sweep(); return page(fx, body => `<!-- Task status: DONE \u00b7 UAT: PASSED at ${sha(60).slice(0, 7)} -->\n${body}`); }, '#60'],
    ['on an issue somebody without write access opened', () => { const fx = uat(owed(60)); fx.sweep(); fx.github.permissions.set('passer', 'read'); fx.opened = { user: { login: 'passer' }, author_association: 'NONE' }; return fx.close(); }, '#60'],
    ['the lists cannot be read after it', () => { const fx = uat(owed(60)); fx.sweep(); fx.down('all'); return fx.sweep(); }, 'unread'],
    ['the lists cannot be read, the test owed on the page', () => { const fx = owed(60); fx.sweep(); uat(fx, 59); fx.down('all'); return fx.sweep(); }, '60'],
    ['which pull request it was cannot be read', () => { const fx = uat(owed(60)); fx.sweep(); fx.fails = noCommit; return fx.close(); }, 'unread'],
    ['the same, with the owner\'s pass on the task', () => { const fx = uat(owed(60)); fx.result('PASSED'); fx.sweep(); fx.fails = noCommit; return fx.close(); }, 'goes through'],
  ],
  'L4, a record counts from the merge on': [
    ['a pass in the moment of the merge', () => { const fx = owed(60); fx.result('PASSED'); fx.github.prs.get(60).mergedAt = fx.now(); return both(fx); }, 'close goes through'],
    ['a pass before it, and one after', () => { const fx = owed(60); fx.result('PASSED'); fx.later(MINUTE); fx.github.prs.get(60).mergedAt = fx.now(); fx.result('PASSED'); return both(fx); }, 'close goes through'],
    ['a failure before it only', () => { const fx = owed(60); fx.result('FAILED'); fx.later(MINUTE); fx.github.prs.get(60).mergedAt = fx.now(); return both(fx); }, '60 #60'],
  ],
  'L6, the page\'s own rows are read once, as drawn': [
    ['linked by hand, drawn open and merged since', () => { const fx = ready(); fx.openPr(60, OWES.replace(`Refs #${TASK}\n\n`, ''), { contexts: GREEN }); fx.github.issuePrLinks.set(TASK, { timeline: [...fx.timeline], closing: [60] }); fx.sweep(); fx.merge(60); return fx.close(); }, '#60'],
    ['a row shown as an example outside the block', () => { const fx = ready(); fx.land(60, OWES.replace(`Refs #${TASK}\n\n`, '')); fx.timeline.pop(); return page(fx, body => `${body}\n|x|#60|MERGED|-|\n`); }, 'goes through'],
  ],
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
    ['a deleted one on the page', () => listed(ready(), '#99'), 'goes through'],
    ['one of another repository', () => listed(ready(), 'other/app#60'), 'goes through'],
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
    ['the revert owes a test of its own', () => { const fx = owed(60); fx.land(61, OWES.replace('UAT: OWNER', 'Reverts #60\n\nUAT: OWNER')); fx.changed.set(61, fx.files(60).map(undone)); return both(said(fx)); }, '61 #61'],
    ['its train taken back whole', () => { const fx = trainReverted(); return `${both(fx)} | ${fx.everywhere()}`; }, `close goes through | ${READY}`],
    ['its train taken back, but not its own file', () => both(trainReverted(['other.js'])), '60 #60'],
    ['its train taken back in part, said in the line', () => both(trainReverted(undefined, 'Reverts #62 (part)')), '60 #60'],
    ['its train taken back, and that reverted', () => { const fx = trainReverted(); fx.revert(64, 63); return both(fx); }, '60 #60'],
    ['a train that only names it, landed a day later', () => { const fx = owed(60); fx.later(24 * HOUR); fx.land(62, TRAIN.replace(/OWNER_TEST_NEEDED .*/, 'NOT_REQUIRED (nothing to run)')); fx.revert(63, 62, ['f60.js']); return both(said(fx, 63)); }, '60 #60'],
    ['the revert landed with a train, and that train was reverted', () => { const fx = reverted(); fx.land(62, TRAIN.replaceAll('#60', '#61').replace(sha(60), sha(61)).replace(/OWNER_TEST_NEEDED .*/, 'NOT_REQUIRED (nothing to run)')); fx.github.prs.get(61).mergedAt = fx.now(); said(fx); fx.revert(63, 62, ['f60.js']); return both(fx); }, '60 #60'],
    ['both merged into another branch only', () => { const fx = reverted(); for (const number of [60, 61]) fx.github.prs.get(number).base = 'release'; return fx.close(); }, '#60'],
    ['a revert whose own revert went to another branch', () => { const fx = reverted(); fx.revert(63, 61); fx.github.prs.get(63).base = 'release'; return both(fx); }, 'close goes through'],
    ['recorded by a teammate who can write here', () => { const fx = owed(60); fx.revert(61, 60); fx.github.permissions.set('mate', 'write'); fx.result('REVERTED by #61', 60, { login: 'mate', association: 'CONTRIBUTOR' }); return both(fx); }, 'close goes through'],
    ['its file list cut short', () => { const fx = reverted(); fx.counted.set(60, 2); return both(fx); }, 'unread unread'],
    ['the revert\'s file list cut short', () => { const fx = reverted(); fx.counted.set(61, 2); return both(fx); }, 'unread unread'],
    ['a renamed file, renamed back', () => files([file('renamed', 'new.js', 'old.js')], [file('renamed', 'old.js', 'new.js')]), 'close goes through'],
    ['a renamed file, only edited', () => files([file('renamed', 'new.js', 'old.js')], [edited('new.js', ['a'], ['b'])]), '60 #60'],
    ['a renamed file, its old name added beside it', () => files([file('renamed', 'new.js', 'old.js')], [file('added', 'old.js')]), '60 #60'],
    ['a renamed file, taken back as one deleted and one added', () => files([file('renamed', 'new.js', 'old.js')], [file('added', 'old.js'), file('removed', 'new.js')]), 'close goes through'],
    ['a renamed file, renamed to a third name', () => files([file('renamed', 'new.js', 'old.js')], [file('renamed', 'third.js', 'new.js')]), '60 #60'],
    ['an added file, deleted', () => files([file('added', 'a.js')], [file('removed', 'a.js')]), 'close goes through'],
    ['an added file, only edited', () => files([file('added', 'a.js')], [edited('a.js', ['a'], ['b'])]), '60 #60'],
    ['a deleted file, added again', () => files([file('removed', 'a.js')], [file('added', 'a.js')]), 'close goes through'],
    ['its files cannot be read', () => { const fx = reverted(); fx.fails = (method, endpoint) => /\/files\?/.test(endpoint); return both(fx); }, 'unread unread'],
    ['its files cannot be read, over an older pass', () => { const fx = owed(60); fx.result('PASSED'); fx.revert(61, 60); said(fx); fx.fails = (method, endpoint) => /\/files\?/.test(endpoint); return both(fx); }, 'unread unread'],
    ['another repository\'s pull request of the same number', () => both(reverted(undefined, 'Reverts other/app#60')), '60 #60'],
    ['this repository named in the line, as GitHub writes it', () => both(reverted(undefined, 'Reverts acme/app#60')), 'close goes through'],
  ],
});
// ---- the second review's findings, and every other way found to break the rule behind each ----

// Two members landed with train 62: 60 with `first` as its text, 61 with `second`.
const boarded = (first, second, extra = {}) => { const fx = ready(); fx.land(60, first, extra); fx.land(61, second, extra); fx.land(62, TRAIN.replace(/(\| #60 \|.*\n)/, `$1| #61 | \`${sha(61)}\` | NORMAL | patch | G2 PASS |\n`).replace('test after the merge: #60', 'test after the merge: #60, #61')); for (const number of [60, 61]) fx.github.prs.get(number).mergedAt = fx.now(); return fx; };
const MENTION = OWES.replace(/#30/g, '#31') + '\n\nSee also #30.', NONE = OWES.replace(/Refs #30\n\nRows #30: 1\n\n/, '');
// One file changed by #60 in train 62 beside what another member changed in it.
const shared = undo => { const fx = carried(); fx.changed.set(60, [edited('app.js', ['save old'], ['save new'])]); fx.changed.set(62, [TWO]); fx.revert(63, 62, undo); return both(said(fx, 63)); };
const pending = (fx, state = 'PENDING') => { fx.patch(doc => { doc.uat = { ...doc.uat, state, at_head: sha(60) }; doc.private = { ...doc.private, agent_uat: { state: 'PASSED', at_head: sha(60), evidence: 'run' } }; }); fx.sweep(); return fx; };
Object.assign(BREAKS, {
  'M5, the owner\'s newest word stands over a recorded UAT': [
    ['a member that landed with its train, then failed', () => { const fx = uat(carried()); fx.sweep(); fx.result('FAILED'); return `${both(fx)} | ${fx.everywhere()}`; }, '60 #60 | 60 60 60 | - - 60 60'],
    ['failed for one of two, both recorded elsewhere', () => { const fx = uat(owed(60, 61)); fx.result('PASSED', 61); fx.result('FAILED', 60); return both(fx); }, '60 #60'],
    ['failed for another pull request', () => { const fx = uat(owed(60, 61)); fx.result('PASSED', 61); fx.result('FAILED', 59); return both(fx); }, 'close goes through'],
    ['failed, by an account that could not be checked', () => { const fx = uat(owed(60)); mate(fx, 'FAILED'); return both(fx); }, '60 unread'],
    ['passed, by an account that could not be checked', () => { const fx = uat(owed(60)); mate(fx, 'PASSED'); return both(fx); }, 'close goes through'],
    ['a pass edited after it was posted', () => { const fx = uat(owed(60)); fx.result('PASSED'); const last = [...fx.github.comments.values()].at(-1); fx.later(MINUTE); last.updated_at = fx.now(); return both(fx); }, '60 #60'],
    ['the comments cannot be read', () => { const fx = uat(owed(60)); fx.down('comments'); return `${fx.asked('status --issue 30')} ${fx.close()} ${closes(fx)}`; }, 'unread unread unread'],
    ['failed before the merge, for an earlier head', () => { const fx = owed(60); fx.result('FAILED'); fx.later(MINUTE); fx.github.prs.get(60).mergedAt = fx.now(); return both(uat(fx)); }, 'close goes through'],
  ],
  'L7, taken back whole is told by the lines': [
    ['one of two changes in a file', () => files([TWO], [edited('app.js', ['save new'], ['save old'])]), '60 #60'],
    ['only another line of the same file', () => files([TWO], [edited('app.js', [], ['a log line'])]), '60 #60'],
    ['the change made once more', () => files([TWO], [TWO]), '60 #60'],
    ['both changes in a file', () => files([TWO], [undone(TWO)]), 'close goes through'],
    ['both, with one line kept in another place', () => files([TWO], [edited('app.js', ['save new', 'load new'], ['save old', 'load old', 'save new'])]), '60 #60'],
    ['whole, with another file mended beside it', () => files([TWO], [undone(TWO), edited('note.md', ['a'], ['b'])]), 'close goes through'],
    ['a renamed and edited file, only its name put back', () => files([edited('new.js', ['a'], ['b'], { status: 'renamed', previous_filename: 'old.js' })], [file('renamed', 'old.js', 'new.js')]), '60 #60'],
    ['a renamed and edited file, both put back', () => files([edited('new.js', ['a'], ['b'], { status: 'renamed', previous_filename: 'old.js' })], [edited('old.js', ['b'], ['a'], { status: 'renamed', previous_filename: 'new.js' })]), 'close goes through'],
    ['the same as one deleted and one added', () => files([edited('new.js', ['a'], ['b'], { status: 'renamed', previous_filename: 'old.js' })], [edited('old.js', [], ['a', 'c'], { status: 'added' }), edited('new.js', ['b', 'c'], [], { status: 'removed' })]), 'close goes through'],
    ['the same, the old file with the new line in it', () => files([edited('new.js', ['a'], ['b'], { status: 'renamed', previous_filename: 'old.js' })], [edited('old.js', [], ['b', 'c'], { status: 'added' }), edited('new.js', ['b', 'c'], [], { status: 'removed' })]), '60 #60'],
    ['a deleted file, added again with other lines', () => files([file('removed', 'a.js')], [edited('a.js', [], ['something else'], { status: 'added' })]), '60 #60'],
    ['an added file, deleted after it grew', () => files([file('added', 'a.js')], [edited('a.js', ['its line', 'one more'], [], { status: 'removed' })]), 'close goes through'],
    ['an added picture, deleted', () => files([PICTURE('added')], [PICTURE('removed')]), 'close goes through'],
    ['a changed picture: GitHub shows no lines', () => files([PICTURE('modified')], [PICTURE('modified')]), 'unread unread'],
    ['a train taken back, another member in the same file', () => shared([undone(TWO)]), 'close goes through'],
    ['the same, only the other member\'s line', () => shared([edited('app.js', ['load new'], ['load old'])]), '60 #60'],
    ['a revert whose own revert was taken back by half', () => { const fx = owed(60); fx.changed.set(60, [TWO]); fx.revert(61, 60); said(fx); fx.revert(63, 61); fx.revert(64, 63, [edited('app.js', ['save new'], ['save old'])]); return both(fx); }, '60 #60'],
  ],
  'L9, a train is left out only for a member that is this task\'s own': [
    ['one member mentions the task, the other names none', () => both(boarded(MENTION, NONE)), '62 #62'],
    ['the same, the one that mentions it passed', () => { const fx = boarded(MENTION, NONE); fx.result('PASSED', 60); return both(fx); }, '62 #62'],
    ['one mentions the task, the other is its own and passed', () => { const fx = boarded(MENTION, OWES); fx.result('PASSED', 61); return both(fx); }, 'close goes through'],
    ['the same, not passed', () => both(boarded(MENTION, OWES)), '61 #61'],
    ['one names no task but is on the page, and passed', () => { const fx = boarded(MENTION, NONE); fx.github.issuePrLinks.set(TASK, { timeline: [...fx.timeline], closing: [61] }); fx.sweep(); fx.result('PASSED', 61); return both(fx); }, 'close goes through'],
  ],
  'L10, after a revert the UAT still recorded as owed goes to NOT_REQUIRED': [
    ['the record alone, then NOT_REQUIRED at that head', () => { const fx = reverted(); fx.own(60); fx.sweep(); const held = pending(fx).close(); return `${/NOT_REQUIRED/.test(held)} ${/never record a pass that did not happen/i.test(held)} ${both(pending(fx, 'NOT_REQUIRED'))} ${closes(fx)}`; }, 'true true close goes through goes through'],
    ['the revert itself reverted after that', () => { const fx = reverted(); fx.own(60); fx.sweep(); pending(fx, 'NOT_REQUIRED'); fx.revert(63, 61); return `${both(fx)} ${closes(fx)}`; }, '60 #60 #60'],
    ['failed, reverted and recorded, then NOT_REQUIRED', () => { const fx = owed(60); fx.result('FAILED'); fx.revert(61, 60); said(fx); fx.own(60); fx.sweep(); return both(pending(fx, 'NOT_REQUIRED')); }, 'close goes through'],
    ['failed and only recorded as NOT_REQUIRED', () => { const fx = owed(60); fx.result('FAILED'); fx.own(60); fx.sweep(); return both(pending(fx, 'NOT_REQUIRED')); }, '60 #60'],
  ],
});
// Every order of up to three of the owner's words for one pull request, beside each UAT the page can record: P passed, F failed,
// R reverted and so on GitHub, U reverted by one that is not there. The newest that is true decides: F keeps the test owed,
// P and R settle it. With no true word a U keeps it owed, and with no word at all the recorded UAT decides. An account
// that cannot write here then says the opposite, which changes nothing.
const WORDS = { P: 'PASSED', F: 'FAILED', R: 'REVERTED by #61', U: 'REVERTED by #99' };
const orders = Array.from({ length: 3 }).reduce(all => [...all, ...all.filter(order => order.length === all.at(-1).length).flatMap(order => Object.keys(WORDS).map(word => order + word))], ['']);
const settledBy = (order, recorded) => { const newest = order.replace(/U/g, '').at(-1); return newest ? newest !== 'F' : order === '' && recorded; };
for (const [state, at, recorded] of [[null, 60, false], ['PASSED', 60, true], ['NOT_REQUIRED', 60, true], ['UAT_RETAINED', 60, true], ['PASSED', 59, false], ['NOT_REQUIRED', 59, false], ['UAT_RETAINED', 59, false]]) {
  test(`BREAKS M5, every order of the owner's words with ${state ? `UAT ${state} at ${at === 60 ? 'the head' : 'another head'}` : 'no UAT recorded'}`, () => {
    const fx = owed(60); fx.revert(61, 60); fx.github.permissions.set('passer', 'read'); fx.own(60); fx.sweep();
    if (state) { uat(fx, at, state); fx.sweep(); }
    const before = new Set(fx.github.comments.keys()), wrong = {};
    for (const order of orders) {
      for (const id of [...fx.github.comments.keys()]) if (!before.has(id)) fx.github.comments.delete(id);
      for (const word of order) fx.result(WORDS[word]);
      const settled = settledBy(order, recorded), expected = settled ? 'close goes through goes through' : '60 #60 #60';
      for (const last of ['', settled ? 'FAILED' : 'PASSED']) {
        if (last) fx.result(last, 60, { login: 'passer', association: 'NONE' });
        const got = `${fx.asked('status --issue 30')} ${fx.close()} ${closes(fx)}`;
        if (got !== expected) wrong[`${order || 'no word'}${last && `, then somebody else says ${last}`}`] = got;
      }
    }
    assert.deepEqual(wrong, {});
  });
}
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, run, expected] of inputs) test(`BREAKS ${place}: ${what}`, () => {
  let got; try { got = run(); } catch (error) { got = `${error.code || error.name}: ${error.message}`; }
  if (expected instanceof RegExp) assert.match(got, expected); else assert.equal(got, expected);
});
