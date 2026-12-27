'use strict';

// The programme page and its files never leave out an owed test, an account they could not ask about or a decision without
// saying so (#1808 rows 340, 341 and 342). Real refresh passes and commands over a fake GitHub; A2A_SOURCE_ROOT runs an older source.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { MINUTE, SCRIPTS, TASK, controller, fixture, state } = require('./support/stale-findings-fixture.cjs');
const load = name => require(path.join(SCRIPTS, name));

// People by name: [association the App reads, permission here]. `left` could write once; `gone` is a login GitHub does not know.
const PEOPLE = { owner: ['OWNER', 502], quiet: ['CONTRIBUTOR', 'write'], passer: ['CONTRIBUTOR', 'read'], failed: ['CONTRIBUTOR', 502], down: ['NONE', 503], left: ['NONE', 'none'], gone: ['NONE', null], ghost: ['NONE'] };
const BOT = { login: 'helper[bot]', userType: 'Bot', association: 'NONE' };
const by = name => (name === 'bot' ? BOT : { login: name, association: PEOPLE[name][0] });
const permit = github => { for (const [login, [, permission]] of Object.entries(PEOPLE)) if (permission !== undefined) github.permissions.set(login, permission); return github; };
const say = (fx, name, body, issue = TASK) => { fx.later(MINUTE); return fx.github.addComment(issue, { body, createdAt: fx.now(), ...by(name) }); };

// ---- row 340: the sign-off cell ----

const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [x] 1. One\n\nNearest child: none, a new area.\n';
const OWES = `Refs #${TASK}\n\nRows #${TASK}: 1\n\nUAT: OWNER_TEST_NEEDED (open the page and press Save)\nAgent UAT: PASSED (by hand)`;
const FREE = OWES.replace('OWNER_TEST_NEEDED (open the page and press Save)', 'NOT_REQUIRED (nothing to run)');
const RESULT = (word, pr = 60) => `OWNER-UAT-RESULT: PR #${pr} ${word}\n---\nDone.`;

// What the parent page asks of finished task #30 after each drawing of it: `close`, the pull request whose test it names, or `none`.
function pageSays(steps) {
  const fx = fixture({ page: PAGE });
  permit(fx.github);
  const seen = [];
  const cell = () => {
    const due = /Sign-off due: ([^|]*)/.exec(fx.github.issues.get(421).body.split('\n').find(row => /\|#30\|/.test(row)) || '')?.[1];
    const words = due?.replace(/; quiet since .*$/, '');
    return !words ? 'none' : words === 'Controller: close it' ? 'close' : words.startsWith('its merged pull requests are not read yet') ? 'unread' : /^Owner: UAT on PR #(\d+) /.exec(words)?.[1] ?? words;
  };
  const command = issue => { fx.later(MINUTE); fx.prints(`reconcile ${issue ? `--issue ${issue} ` : ''}--apply`, '--session', controller.session, '--controller', '--json'); seen.push(cell()); };
  steps({
    // GitHub links a pull request to the task its body names as soon as it is open.
    fx, open: (number, body = OWES) => { fx.openPr(number, body); fx.github.issuePrLinks.set(TASK, { timeline: [...(fx.github.issuePrLinks.get(TASK)?.timeline || []), number] }); }, merge: number => fx.merge(number), result: (name, word, pr) => say(fx, name, RESULT(word, pr)),
    // The task knows its pull request by its branch alone, so one opened and merged between two sweeps is new to the page.
    branch: number => fx.patch(doc => { doc.candidate = { ...(doc.candidate || {}), branch: `task/${number}` }; }),
    pass: () => { fx.later(10 * MINUTE); fx.pass(); seen.push(cell()); }, task: () => command(TASK), other: () => command(31), whole: () => command(null),
    // GitHub answers 502 to the reads \`test\` picks, until it is called with none.
    down: test => { fx.fails = (method, endpoint, body) => Boolean(test?.(endpoint, JSON.stringify(body ?? null))); },
    // What a command that draws the cell says of the task.
    asked: command => { const text = fx.prints(command).split('\n').filter(line => !/#31\b/.test(line)).join('\n'); seen.push(/Controller: close it/.test(text) ? 'close' : /UAT on PR #(\d+)/.exec(text)?.[1] ?? 'none'); },
    // A controller command that changes nothing about the task's pull requests.
    touch: () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'touch-')), file = path.join(dir, 'patch.json');
      try { fs.writeFileSync(file, JSON.stringify({ next_action: `Wait ${fx.now()}` })); fx.ok(`update --issue ${TASK} --patch`, file); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      seen.push(cell());
    },
    body: (number, body) => { fx.later(MINUTE); fx.github.prs.get(number).body = body; },
  });
  return seen.join(' ');
}
const fresh = act => { act.branch(60); act.open(60); act.merge(60); };

test('row 340, red-first: a test no pass read is owed from the first drawing on, whoever draws it', () => {
  assert.equal(pageSays(act => { fresh(act); act.task(); act.result('failed', 'FAILED'); act.pass(); act.pass(); }), '60 60 60', 'the task\'s own reconcile draws first');
  assert.equal(pageSays(act => { fresh(act); act.whole(); act.result('failed', 'FAILED'); act.pass(); act.pass(); }), '60 60 60', 'the whole reconcile draws first');
  assert.equal(pageSays(act => { fresh(act); act.task(); act.result('down', 'PASSED'); act.pass(); act.pass(); }), '60 60 60', 'a PASSED nobody could judge');
});

test('row 340, red-first: a page that asks to close says the test is owed once one is and its result cannot be read', () => {
  assert.equal(pageSays(act => { act.open(60, FREE); act.pass(); act.merge(60); act.pass(); act.body(60, OWES); act.result('failed', 'FAILED'); act.pass(); act.pass(); }), 'none close 60 60');
  assert.equal(pageSays(act => { act.open(60); act.merge(60); act.result('owner', 'PASSED'); act.pass(); act.result('down', 'FAILED'); act.pass(); }), 'close 60', 'a newer result nobody could read');
});

test('row 340: a pull request that owes no test, or whose test passed, still says close from the first drawing', () => {
  assert.equal(pageSays(act => { act.branch(60); act.open(60, FREE); act.merge(60); act.task(); act.pass(); }), 'close close');
  assert.equal(pageSays(act => { fresh(act); act.result('owner', 'PASSED'); act.task(); act.pass(); }), 'close close');
  assert.equal(pageSays(act => { fresh(act); act.result('owner', 'PASSED'); act.pass(); act.other(); act.fx.patch(doc => { doc.next_action = 'Wait'; }); act.other(); }), 'close close close', 'another task\'s reconcile, before and after a step was written');
});

// A list of closed pull requests that GitHub could not give, and a task's own links that it could not.
const CLOSED = endpoint => /\/pulls\?state=closed/.test(endpoint);

test('row 340, red-first: a finished task whose merged pull requests could not be read never says close', () => {
  assert.equal(pageSays(act => { act.open(60); act.merge(60); act.down(CLOSED); act.pass(); act.pass(); act.down(); act.pass(); }), 'unread unread 60', 'its first drawing');
  assert.equal(pageSays(act => { act.open(59, FREE); act.merge(59); act.pass(); act.open(60); act.merge(60); act.down(CLOSED); act.pass(); act.down(); act.pass(); }), 'close unread 60', 'a second one merged between two sweeps');
  assert.equal(pageSays(act => { act.open(59, FREE); act.merge(59); act.pass(); act.down(CLOSED); act.pass(); act.down(); act.pass(); }), 'close unread close', 'nothing merged, and nobody could know');
});

test('row 340, red-first: of two merged pull requests the one that owes is named, whichever is the task\'s own', () => {
  const both = act => { act.branch(60); act.open(60, FREE); act.merge(60); act.pass(); act.open(61); act.merge(61); act.pass(); };
  assert.equal(pageSays(act => { both(act); act.fx.patch(doc => { doc.lifecycle = 'HOLD'; }); act.pass(); act.fx.patch(doc => { doc.lifecycle = 'ACTIVE'; }); act.other(); }), 'close 61 none 61');
});

test('row 340, red-first: a controller command on the task never turns an owed test into a close', () => {
  assert.equal(pageSays(act => { act.open(60); act.merge(60); act.pass(); act.touch(); act.other(); act.pass(); }), '60 60 60 60');
});

// ---- row 341: an account a full sweep had no request for ----

const ROWS = (issue, id = 7) => `Task ${issue} rows\n---\nINT-TK421-${id}: PR #60 built no row\n\nRows: none`;
// A programme whose merged pull request #60 waits on a rows record, read by sweeps of `cap` requests.
function sweeping() {
  const fx = fixture();
  permit(fx.github);
  fx.sweep = (cap = 300) => {
    fx.later(60 * MINUTE);
    const from = fx.github.calls.length;
    fx.output = '';
    load('programme.cjs').main(['refresh', '--scheduled', '--json'], { ...fx.deps(), requestCap: cap });
    const report = JSON.parse(fx.output.slice(fx.output.lastIndexOf('\n{') + 1));
    const calls = fx.github.calls.slice(from).map(call => call.path);
    return { report, asked: calls.filter(call => /\/collaborators\//.test(call)).map(call => call.split('/')[4]), calls };
  };
  fx.openPr(60);
  fx.sweep();
  fx.merge(60);
  return fx;
}

test('row 341, red-first: the pass after a full sweep asks for the account it left first, and settles its record', () => {
  const fx = sweeping();
  say(fx, 'quiet', ROWS(TASK));
  // A pass with no request to spare: the reads it must make are its whole cap.
  const tight = fx.sweep(100);
  assert.deepEqual(tight.asked, []);
  assert.match(tight.report.writers_unread, /whether 1 account\(s\) can write here could not be read .*the next refresh asks for the ones it had no request for first/);
  assert.deepEqual(fx.parent().private.accounts_unread, { logins: ['quiet'], tasks: [TASK] });
  assert.ok(fx.open('ROWS_UNTICKED'));
  // Nothing on the task changed since, and it is not its turn.
  const next = fx.sweep();
  assert.deepEqual(next.asked, ['quiet']);
  const first = pattern => next.calls.findIndex(call => pattern.test(call));
  assert.ok(first(/collaborators\/quiet/) < first(/issues\/(?:30|31)\/comments/) || first(/issues\/(?:30|31)\/comments/) === -1, 'before any task is read');
  assert.equal(next.report.writers_unread, undefined);
  assert.equal(fx.open('ROWS_UNTICKED'), null);
  assert.equal(Object.hasOwn(fx.parent().private, 'accounts_unread'), false, 'a whole pass that read them leaves nothing');
});

test('row 341: the ones that waited longest are asked for first, and a task a pass did not reach is still first', () => {
  const { UnreadAccounts } = load('programme-unread-accounts.cjs');
  const { WriterStanding, standing } = load('writer-standing.cjs');
  const pass = (parent, room, records, { read = [30], whole = true } = {}) => {
    const asked = [];
    let left = room;
    const writers = WriterStanding.through({ takeExtra: () => left > 0 && Boolean(left--), request: (method, endpoint) => { const login = endpoint.split('/')[4]; asked.push(login); return { status: 200, json: { permission: 'read', user: { login } } }; } }, 'acme/app', []);
    const accounts = new UnreadAccounts({ parent, writers, tasksOf: number => (number === 60 ? [30] : [number]) });
    const first = accounts.first();
    for (const [login, number] of records) { const comment = { user: { login, type: 'User' }, author_association: 'NONE' }; writers.bind([comment], number); standing(comment); }
    accounts.came(read, whole);
    accounts.put(parent);
    return { asked, first, held: parent.private.accounts_unread };
  };
  const parent = { private: { kept: 1 } };
  const records = [['a', 30], ['b', 60], ['c', 30], ['A', 30]];
  assert.deepEqual(pass(parent, 1, records), { asked: ['a'], first: [], held: { logins: ['b', 'c'], tasks: [30] } }, 'a pull request stands for its task, and one login in two spellings is one');
  assert.deepEqual(pass(parent, 1, records, { whole: false }), { asked: ['b'], first: [30], held: { logins: ['c', 'a', 'b'], tasks: [30] } }, 'a pass that did not reach every task keeps the one it asked for, last');
  assert.deepEqual(pass(parent, 9, [], { read: [] }), { asked: ['c', 'a', 'b'], first: [30], held: { logins: ['c', 'a', 'b'], tasks: [30] } }, 'its task was not read');
  assert.deepEqual(pass(parent, 9, records).held, undefined);
  assert.deepEqual(parent, { private: { kept: 1 } });
});

test('row 341: an entry changed by hand gives only logins and tasks, and an older copy keeps it as it is', () => {
  const { UnreadAccounts } = load('programme-unread-accounts.cjs');
  const of = entry => { const asked = []; const accounts = new UnreadAccounts({ parent: { private: { accounts_unread: entry } }, writers: { first: logins => asked.push(...logins) }, tasksOf: n => [n] }); return [accounts.first(), asked]; };
  assert.deepEqual(of({ logins: ['a', 'a', '../x', 7, null], tasks: [30, '31', -1, 30] }), [[30], ['a']]);
  for (const entry of [null, 'a', [], { logins: 'a' }, { tasks: {} }]) assert.deepEqual(of(entry), [[], []]);
  // A copy that does not know the key: the document is valid with any key there, and a write of its own keeps it.
  const fx = fixture();
  fx.store.mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, private: { ...doc.private, accounts_unread: { logins: ['a'], tasks: [30] }, some_later_key: { any: 'shape' } } }) });
  fx.store.mutate('parent', 421, { writer: controller, change: doc => state.applyPatch('parent', doc, { private: { graph_issue_watermark: null } }) });
  assert.deepEqual([fx.parent().private.accounts_unread, fx.parent().private.some_later_key], [{ logins: ['a'], tasks: [30] }, { any: 'shape' }]);
});

// ---- row 342: a decision by an account that cannot write here now ----

const NOTE = (id, tag = 'OWNER-DECISION') => `${tag}\n---\nINT-TK421-${id} ${tag}: number ${id}`;
function decided(says, issue = TASK) {
  const fx = fixture();
  permit(fx.github);
  const ids = says.map(([name, body]) => say(fx, name, body, issue));
  fx.later(MINUTE); fx.pass();
  const file = /## RECENT DECISIONS\n\n([\s\S]*?)\n- Full list/.exec(fx.prints(`handover --issue ${issue}`))[1];
  return { ids, file, line: /^(?:Handover|Decisions): .*$/m.exec(fx.github.issues.get(TASK).body)[0] };
}

for (const [who, name] of [['someone who has left', 'left'], ['a login GitHub does not know', 'gone'], ['a deleted account', 'ghost']]) {
  test(`row 342, red-first: a decision by ${who} is said as left out, on the page and in the handover file`, () => {
    const alone = decided([[name, NOTE(9)]]);
    assert.match(alone.line, /Left out: 1 decision by an account that cannot write here now \(left, gone, or never could\) · Newest: none by an account that can\.$/);
    assert.match(alone.file, new RegExp(`^- Left out: 1 decision by an account that cannot write here now \\(left, gone, or never could\\): \\[left-out record\\]\\(\\S+issuecomment-${alone.ids[0]}\\)`));
    assert.doesNotMatch(alone.file, /None recorded yet/);
    const newer = decided([['owner', NOTE(9)], [name, NOTE(10)]]);
    assert.match(newer.line, new RegExp(`Left out: 1 decision by .* · Newest: \\[${newer.ids[0]}\\]`));
    assert.match(newer.file, /INT-TK421-9 [\s\S]*- Left out: 1 decision/);
    const parent = decided([[name, NOTE(9)]], 421);
    assert.match(parent.file, /- Left out: 1 decision/, 'the programme\'s own file');
  });
}

test('row 342: nothing is said where nothing was left out: a bot, an older one a counted decision replaced, no decision at all', () => {
  for (const says of [[], [['bot', NOTE(9)]], [['left', NOTE(9)], ['owner', NOTE(10)]], [['left', 'Thanks, looks good']]]) {
    const { line, file } = decided(says);
    assert.doesNotMatch(line + file, /Left out|left-out/, JSON.stringify(says));
  }
  assert.match(decided([]).line, / · None yet\.$/);
  const many = decided(Array.from({ length: 8 }, (_, n) => ['left', NOTE(10 + n, `TAG-${n}`)]));
  assert.match(many.line, /Left out: 8 decisions by accounts that cannot write here now/);
  assert.match(many.file, /Left out: 8 decisions by accounts .* and 3 more\./);
});

test('row 342: with the newest one\'s author unread the page keeps its line, what it left out included', () => {
  const fx = fixture();
  permit(fx.github);
  say(fx, 'owner', NOTE(9)); say(fx, 'left', NOTE(10)); fx.later(MINUTE); fx.pass();
  const line = () => /Decisions: .*$/m.exec(fx.github.issues.get(TASK).body)[0];
  const before = line();
  assert.match(before, /Left out: 1 .* · Newest: \[/);
  say(fx, 'failed', NOTE(11)); fx.later(MINUTE); fx.pass();
  assert.equal(line(), before);
});

test('row 342: a frozen page says how many decisions it leaves out', () => {
  const frozen = record => load('programme-freeze.cjs').renderFrozen({ task: TASK, chain: [421, TASK], page: PAGE, record: { prs: [], planInShort: null, decisions: [], uat: null, story: 'Done.', ...record } }).body;
  assert.match(frozen({}), /## DECISIONS\n\nNo decision records\./);
  const one = frozen({ leftOut: 2 });
  assert.match(one, /## DECISIONS\n\nLeft out: 2 decisions by accounts that cannot write here now \(left, gone, or never could\)\. They stand as comments on this task\./);
  assert.doesNotMatch(one, /No decision records/);
});

// ---- the break list: every place in rows 340 to 342 that says close or none, keeps a cell, passes an account over or leaves a
// decision out, each with inputs that meet its condition as coded and must still be owed, asked or said. `expected` was
// written before the run. ----

const text = run => { try { return run(); } catch (error) { return error.code || `${error.name}: ${error.message}`; } };
const settledPage = act => { act.open(60); act.merge(60); act.result('owner', 'PASSED'); act.pass(); };
// The page's own words on decisions, and the handover file's, as `page | file`: the count each leaves out.
const outs = (says, issue) => { const { line, file } = decided(says, issue); const n = words => /Left out: (\d+) decision/.exec(words)?.[1] ?? 'none'; return `${n(line)} | ${n(file)}`; };
const queue = (logins, room, tasks = [30]) => {
  const { UnreadAccounts } = load('programme-unread-accounts.cjs');
  const { WriterStanding, standing } = load('writer-standing.cjs');
  let left = room;
  const writers = WriterStanding.through({ takeExtra: () => left > 0 && Boolean(left--), request: (method, endpoint) => ({ status: endpoint.includes('/failed/') ? 502 : 200, json: { permission: 'read', user: { login: endpoint.split('/')[4] } } }) }, 'acme/app');
  const parent = { private: {} }, accounts = new UnreadAccounts({ parent, writers, tasksOf: number => [number] });
  accounts.first();
  for (const login of logins) { const comment = { user: { login, type: 'User' }, author_association: 'NONE' }; writers.bind([comment], 30); standing(comment); }
  accounts.came(tasks, true);
  accounts.put(parent);
  return `${parent.private.accounts_unread?.logins.join(',') ?? 'nothing'} | ${accounts.words(true) ?? 'nothing'}`;
};
// The pull request OwedTests names for a task, or null when it cannot tell: from what a pass read of it (`seen`), or from its document (`doc`).
const owedOf = (seen, doc = { prs: [] }) => {
  const { OwedTests } = load('programme-owed-tests.cjs');
  const tests = new OwedTests({ settled: [], links: () => new Map(), uatState: body => (/OWNER_TEST_NEEDED/.test(body) ? 'OWNER_TEST_NEEDED' : 'NOT_REQUIRED'), prBody: pr => pr.body ?? null, comments: () => [], extra: read => read(), stored: () => null, page: { findStateBlock: () => ({}) } });
  return tests.of([[TASK, doc]], { comments: new Map([[TASK, []]]), prGraph: { discovery: new Map(seen ? [[TASK, seen]] : []) } }, '').get(TASK);
};
const BREAKS = {
  'the page says close': [
    ['a passer-by says it passed', () => pageSays(act => { fresh(act); act.result('passer', 'PASSED'); act.task(); act.pass(); }), '60 60'],
    ['the pass is for another pull request', () => pageSays(act => { fresh(act); act.result('owner', 'PASSED', 61); act.task(); act.pass(); }), '60 60'],
    ['a passed test, then a newer FAILED', () => pageSays(act => { settledPage(act); act.result('owner', 'FAILED'); act.task(); }), 'close 60'],
    ['a passed test, then a newer result nobody could read', () => pageSays(act => { settledPage(act); act.result('failed', 'FAILED'); act.task(); act.other(); }), 'close 60 60'],
    ['a test that was not needed, then talk of another pull request', () => pageSays(act => { act.open(60, FREE); act.merge(60); act.pass(); act.result('owner', 'FAILED', 61); act.task(); }), 'close close'],
    ['a second pull request that owes a test merged behind it', () => pageSays(act => { settledPage(act); act.open(61); act.merge(61); act.pass(); }), 'close 61'],
  ],
  'the page keeps what it says of a task not read': [
    ['its pull request was merged since, and another task is drawn', () => pageSays(act => { fresh(act); act.other(); act.task(); }), 'none 60'],
    ['a newer FAILED no pass has read, its document changed, and another task is drawn', () => pageSays(act => { settledPage(act); act.result('owner', 'FAILED'); act.fx.patch(doc => { doc.next_action = 'Wait'; }); act.other(); }), 'close 60'],
    ['the same with its document as it was, then a full pass', () => pageSays(act => { settledPage(act); act.result('owner', 'FAILED'); act.other(); act.pass(); }), 'close 60 60'],
    ['it owes a test, and another task is drawn', () => pageSays(act => { fresh(act); act.pass(); act.other(); act.other(); }), '60 60 60'],
  ],
  'the page says close, its list of merged pull requests not read': [
    ['the task\'s own links could not be read', () => pageSays(act => { settledPage(act); act.open(61); act.merge(61); act.down((endpoint, body) => /graphql/.test(endpoint) && /closedByPullRequestsReferences/.test(body)); act.pass(); act.down(); act.pass(); }), 'close unread 61'],
    ['the list of open ones could not', () => pageSays(act => { settledPage(act); act.down(endpoint => /\/pulls\?state=open/.test(endpoint)); act.pass(); act.down(); act.pass(); }), 'close unread close'],
    ['it owes a test already', () => pageSays(act => { fresh(act); act.pass(); act.down(CLOSED); act.pass(); }), '60 60'],
    ['the test it owed has passed since', () => pageSays(act => { fresh(act); act.pass(); act.result('owner', 'PASSED'); act.down(CLOSED); act.pass(); act.down(); act.pass(); }), '60 unread close'],
    ['another task is drawn after it', () => pageSays(act => { settledPage(act); act.down(CLOSED); act.pass(); act.down(); act.other(); act.other(); act.pass(); }), 'close unread unread unread close'],
    ['the task itself is drawn after it', () => pageSays(act => { settledPage(act); act.down(CLOSED); act.pass(); act.down(); act.task(); act.whole(); act.pass(); }), 'close unread unread unread close'],
    ['a command on the task follows it', () => pageSays(act => { settledPage(act); act.down(CLOSED); act.pass(); act.down(); act.touch(); act.other(); act.pass(); }), 'close unread unread unread close'],
    ['nobody worked on it for hours, and another task is drawn', () => pageSays(act => { settledPage(act); act.down(CLOSED); act.pass(); act.down(); act.fx.later(9 * 60 * MINUTE); act.other(); act.other(); act.pass(); }), 'close unread unread unread close'],
    ['no pull request is known, and a reconcile draws it before any refresh', () => pageSays(act => { act.open(60); act.merge(60); act.task(); act.other(); act.pass(); }), '60 60 60'],
  ],
  'a task that owes nothing still says close': [
    ['it never had a pull request', () => pageSays(act => { act.pass(); act.other(); act.touch(); act.other(); }), 'close close close close'],
    ['a command on the task', () => pageSays(act => { settledPage(act); act.touch(); act.other(); act.task(); act.pass(); }), 'close close close close close'],
    ['nobody worked on it for hours', () => pageSays(act => { settledPage(act); act.fx.later(9 * 60 * MINUTE); act.other(); act.pass(); }), 'close close close'],
  ],
  'a command that draws the cell': [
    ['status, with a test owed', () => pageSays(act => { fresh(act); act.pass(); act.asked('status --issue 30'); }), '60 60'],
    ['show --queue, with a test owed', () => pageSays(act => { fresh(act); act.pass(); act.asked('show --queue'); }), '60 60'],
  ],
  'every merged pull request is judged by what was read': [
    ['its words could not be read, and an older one owes nothing', () => owedOf({ complete: true, landed: [{ number: 59, state: 'MERGED', merged_at: '2026-12-01T00:00:00Z', body: FREE }, { number: 60, state: 'MERGED', merged_at: '2026-12-02T00:00:00Z', body: null }] }), null],
    ['two are owed, a lower number merged later', () => owedOf({ complete: true, landed: [{ number: 60, state: 'MERGED', merged_at: '2026-12-01T00:00:00Z', body: OWES }, { number: 59, state: 'MERGED', merged_at: '2026-12-02T00:00:00Z', body: OWES }] }), 59],
    ['the task\'s own merged after the list was kept', () => owedOf(undefined, { pr: { number: 58, state: 'MERGED' }, prs: [{ number: 60, state: 'MERGED' }, { number: 58, state: 'OPEN' }] }), null],
    ['the task\'s own is on the list, behind a newer one', () => owedOf(undefined, { pr: { number: 60, state: 'MERGED' }, prs: [{ number: 59, state: 'MERGED' }, { number: 60, state: 'MERGED' }] }), null],
  ],
  'an account is left for the next pass': [
    ['its read failed, with a request to spare', () => queue(['failed'], 9), 'nothing | nothing'],
    ['one request for two accounts', () => queue(['a', 'b'], 1), /^b \| the next refresh asks/],
    ['no request at all', () => queue(['a', 'b'], 0), /^a,b \| the next refresh asks/],
    ['more accounts than the list keeps', () => queue(Array.from({ length: 201 }, (_, n) => `u${n}`), 0), /u199 \| not all of them could be kept/],
  ],
  'a decision is left out': [
    ['a second one behind it', () => outs([['left', NOTE(9)], ['left', NOTE(10, 'OTHER-TAG')]]), '2 | 2'],
    ['one tag by both, the newer by the one who left', () => outs([['owner', NOTE(9)], ['left', NOTE(10)]]), '1 | 1'],
    ['a reader who never could', () => outs([['passer', NOTE(9)]]), '1 | 1'],
    ['its account could not be read', () => { const { line, file } = decided([['failed', NOTE(9)]]); return /not read yet/.test(line) && /Not known when this was written/.test(file); }, true],
    ['an older tag by the one who left, a newer other tag by the owner', () => outs([['left', NOTE(9, 'OTHER-TAG')], ['owner', NOTE(10)]]), 'none | 1'],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, run, expected] of inputs) test(`BREAKS ${place}: ${what}`, () => {
  const got = text(run);
  if (expected instanceof RegExp) assert.match(String(got), expected); else assert.equal(got, expected);
});
