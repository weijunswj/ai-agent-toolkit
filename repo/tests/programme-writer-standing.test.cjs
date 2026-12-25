'use strict';

// "Can this account write here" has one answer per account, whoever reads the comment (#1808 row 325). GitHub gives a
// private member's comment the association MEMBER for a login that sees the membership and CONTRIBUTOR for the cloud
// sweep's App, so the sweep refused to count records the repository's own admins wrote.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { MINUTE, ROOT, SCRIPTS, TASK, fixture, sha, state } = require('./support/stale-findings-fixture.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const load = name => require(path.join(SCRIPTS, name));

const REPOSITORY = 'acme/app';
const HEAD = sha(60);
const MERGED = '2026-12-01T00:00:00Z';
const LATER = '2026-12-02T00:00:00Z';
const asks = github => github.calls.filter(call => /\/collaborators\//.test(call.path)).map(call => call.path.split('/')[4]);
const unread = { code: 'WRITER_UNREAD' };

// Who wrote it: [association as the App reads it, permission, type]. The same comment as a member's login reads it is MEMBER.
const MEMBER = { login: 'quiet-member', association: 'CONTRIBUTOR', permission: 'write' };
const OUTSIDER = { login: 'passer-by', association: 'CONTRIBUTOR', permission: 'read' };
const FAILED = { login: 'quiet-member', association: 'CONTRIBUTOR', permission: 502 };
const says = ({ permission, ...who }) => who;

// A pull request comment or task comment by `who`, on a fresh fake, read back through the programme's own reader.
function said(who, body, { number = 60, createdAt = LATER } = {}) {
  const github = new FakeGitHub({ repository: REPOSITORY });
  if (who.permission !== undefined) github.permissions.set(who.login, who.permission);
  github.addIssue(TASK, { body: '# TASK\n' });
  github.addPr(60, { head: HEAD, branch: 'task/60', body: `Refs #${TASK}` });
  github.addComment(number, { body, createdAt, ...says(who) });
  const reader = new state.ProgrammeGraphReader({ transport: github, repository: REPOSITORY });
  return { github, reader };
}

// ---- a rows record, through real refresh passes ----

const record = (text, id = 7) => `Task ${TASK} rows\n---\nINT-TK421-${id}: ${text}`;
const ROWS = record('PR #60 built no row\n\nRows: none');
function sweep(who, body = ROWS) {
  const fx = fixture();
  if (who.permission !== undefined) fx.github.permissions.set(who.login, who.permission);
  fx.openPr(60);
  fx.say = (from, text) => { fx.later(MINUTE); return fx.github.addComment(TASK, { body: text, createdAt: fx.now(), ...says(from) }); };
  fx.merge(60);
  fx.say(who, body);
  fx.finding = () => fx.raised('ROWS_UNTICKED');
  return fx;
}

test('row 325, red-first: a rows record by a private member with write access counts for the sweep, as for a login that sees the membership', () => {
  const app = sweep(MEMBER);
  assert.equal(app.finding(), null, 'read by the App: CONTRIBUTOR, and the repository says write');
  assert.deepEqual(asks(app.github), [MEMBER.login]);
  const person = sweep({ ...MEMBER, association: 'MEMBER', permission: 502 });
  assert.equal(person.finding(), null, 'read by a member: MEMBER');
  assert.deepEqual(asks(person.github), [], 'with no read');
});

test('row 325: a contributor without write access is named as one that cannot write here', () => {
  const fx = sweep(OUTSIDER);
  assert.deepEqual(fx.finding().diagnostics.notes.map(note => note.why), ['author']);
  assert.match(fx.prints('attention'), /its author is a bot or an account that cannot write here/);
});

test('row 325, red-first: a permission that could not be read is said as unread with what to do, and clears and ticks nothing', () => {
  const fx = sweep(FAILED);
  const rows = () => fx.github.issues.get(TASK).body.match(/^- \[.\] .*$/gm);
  const before = rows();
  assert.deepEqual(fx.finding().diagnostics, { list: [{ pr: 60, why: 'unlined' }], comments: 'unread' });
  const shown = fx.prints('attention');
  assert.doesNotMatch(shown, /cannot write here/);
  assert.match(shown, /whether the author of one can write here, could not be read last time.*check that the login used can push here, or that the GitHub App used may read the repository's metadata/);
  assert.deepEqual(rows(), before, 'the page keeps its rows');
  fx.later(MINUTE);
  assert.match(fx.pass().summary, /whether 1 account\(s\) can write here could not be read \(GitHub answered 502\)/);
  // The read works again: the record counts, and the finding goes by itself.
  fx.github.permissions.set(FAILED.login, 'admin');
  assert.equal(fx.finding(), null);
});

test('row 325: an account is asked once in a pass, and only when it left a record that would count', () => {
  const fx = sweep(MEMBER);
  fx.say(MEMBER, record('PR #60 built no row, again\n\nRows: none', 8));
  fx.say(OUTSIDER, 'Thanks, PR #60 looks good');
  fx.say(OUTSIDER, 'PR #61 has rows\n\nRows: 1');
  fx.github.calls.length = 0;
  fx.later(MINUTE); fx.pass();
  assert.deepEqual(asks(fx.github), [MEMBER.login]);
});

// ---- a G2 verdict ----

const VERDICT = `Toolkit-G2: PASS ${HEAD} tier=NORMAL\nRoute: host-verified`;
// Every reader of a verdict, each as one plain answer.
function verdictReaders(comments) {
  const g2 = load('g2-verdict.cjs'), cap = load('review-cap.cjs'), rows = load('programme-rows.cjs');
  const train = require(path.join(ROOT, 'repo/scripts/toolkit-train-owner.cjs'));
  const tiers = require(path.join(ROOT, 'repo/scripts/toolkit-risk-tier.cjs')).DEFAULT_CONFIG;
  return {
    verdictFor: () => g2.verdictFor(comments, HEAD)?.verdict ?? null,
    verdictHeads: () => g2.verdictHeads(comments)[0] ?? null,
    postedVerdicts: () => g2.postedVerdicts(comments)[0]?.verdict ?? null,
    newestVerdict: () => g2.newestVerdict(comments)?.verdict ?? null,
    rowsVerdict: () => rows.newestVerdict(comments)?.verdict ?? null,
    roundOf: () => (cap.roundOf(comments, '') > 1 ? 'counted' : null),
    memberTier: () => train.memberTier({ files: [], comments, head: HEAD, lists: [tiers] }),
  };
}

for (const [read, of] of [['the open pull requests', reader => reader.boardingFacts([60], { whole: false }).pulls.get(60).comments], ['a merged pull request', reader => reader.prComments([60]).get(60)]]) {
  test(`row 325, red-first: a G2 verdict on ${read} counts by its author's permission, whoever reads it`, () => {
    for (const [name] of Object.entries(verdictReaders([]))) {
      const by = who => { const { reader } = said(who, VERDICT); return verdictReaders(of(reader))[name]; };
      assert.ok(by(MEMBER)(), `${name}: a private member, read by the App`);
      assert.equal(by({ ...MEMBER, association: 'MEMBER' })(), by(MEMBER)(), `${name}: the same, read by a member`);
      assert.equal(by(OUTSIDER)(), null, `${name}: a contributor`);
      assert.throws(by(FAILED), unread, `${name}: a failed read is neither`);
    }
  });
}

test('row 325: a newer verdict of an author who could not be read never lets an older one decide', () => {
  const { github, reader } = said({ login: 'owner', association: 'OWNER' }, VERDICT);
  github.permissions.set(FAILED.login, 502);
  github.addComment(60, { body: VERDICT.replace('PASS', 'FAIL'), createdAt: '2026-12-03T00:00:00Z', ...says(FAILED) });
  const comments = reader.prComments([60]).get(60);
  assert.throws(() => load('g2-verdict.cjs').verdictFor(comments, HEAD), unread);
  // The other way round the newest counts by itself, and nobody asks about the older one.
  const older = said({ login: 'owner', association: 'OWNER' }, VERDICT);
  older.github.permissions.set(FAILED.login, 502);
  older.github.addComment(60, { body: VERDICT.replace('PASS', 'FAIL'), createdAt: MERGED, ...says(FAILED) });
  assert.equal(load('g2-verdict.cjs').newestVerdict(older.reader.prComments([60]).get(60).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))).verdict, 'PASS');
  assert.deepEqual(asks(older.github), []);
});

// ---- a decision ----

const DECISION = 'OWNER-DECISION\n---\nINT-TK421-9 OWNER-DECISION: keep #30 open';
function ownerSince(who) {
  const { github, reader } = said(who, DECISION, { number: TASK });
  const facts = new (load('programme-blockers.cjs').BlockerFacts)({ request: (...args) => github.request(...args), repository: REPOSITORY, prefix: 'INT-TK421-',
    history: load('decision-history.cjs'), readComments: n => reader.comments(n), stops: state.STOPS_PASS, pageRows: load('programme-rows.cjs').pageRows });
  return facts.ownerSince(TASK, '2026-12-01');
}

test('row 325, red-first: a decision counts by its author\'s permission, and one that could not be read is not known', () => {
  assert.equal(ownerSince(MEMBER), true);
  assert.equal(ownerSince({ ...MEMBER, association: 'MEMBER' }), true);
  assert.equal(ownerSince(OUTSIDER), false);
  assert.equal(ownerSince(FAILED), undefined, 'not read, which no caller takes as no');
});

// ---- a closing line: the owner's test result that lets a task close ----

const PASSED = 'OWNER-UAT-RESULT: PR #60 PASSED\n---\nAll good.';
function released(who, body = PASSED) {
  const { github } = said(who, body, { number: TASK });
  const guard = new (load('issue-closure.cjs').IssueClosureGuard)({ transport: github, repository: REPOSITORY });
  return { github, passes: () => [...guard.recordedPasses(REPOSITORY, TASK, [[60, MERGED]], guard.budget())] };
}

test('row 325, red-first: a closing line counts by its author\'s permission, and one that could not be read never releases', () => {
  assert.deepEqual(released(MEMBER).passes(), [60]);
  assert.deepEqual(released({ ...MEMBER, association: 'MEMBER' }).passes(), [60]);
  assert.deepEqual(released(OUTSIDER).passes(), []);
  assert.throws(released(FAILED).passes, /collaborators\/quiet-member\/permission failed: HTTP 502/);
  const plain = released(OUTSIDER, 'All good.');
  assert.deepEqual([plain.passes(), asks(plain.github)], [[], []]);
});

// ---- the rule itself ----

const comment = (user, association = 'CONTRIBUTOR') => ({ body: 'x', author_association: association, ...(user === undefined ? {} : { user }) });
const user = (login, extra = {}) => ({ login, type: 'User', ...extra });
const answer = (permission, login = 'someone', extra = {}) => ({ status: 200, json: { permission, user: user(login, extra) } });
function standingOf(value, reply = answer('write')) {
  const { WriterStanding, standing } = load('writer-standing.cjs');
  const asked = [];
  const writers = new WriterStanding({ ask: login => { asked.push(login); return typeof reply === 'function' ? reply() : reply; }, stops: error => error.code === 'PASS_STOPPED' });
  writers.bind([value]);
  return `${standing(value)}${asked.length ? ' asked' : ''}`;
}

test('row 325: who counts, who never does, and who is asked about', () => {
  for (const [what, value, reply, expected] of [
    ['an owner', comment(user('someone'), 'OWNER'), undefined, 'writer'],
    ['a member', comment(user('someone'), 'MEMBER'), undefined, 'writer'],
    ['a collaborator', comment(user('someone'), 'COLLABORATOR'), undefined, 'writer'],
    ['an admin GitHub calls a contributor', comment(user('someone')), answer('admin'), 'writer asked'],
    ['a writer GitHub calls nothing', comment(user('someone'), 'NONE'), answer('write'), 'writer asked'],
    ['a reader', comment(user('someone')), answer('read'), 'other asked'],
    ['an outsider', comment(user('someone')), answer('none'), 'other asked'],
    ['a login GitHub does not know', comment(user('someone')), { status: 404, json: { message: 'someone is not a user' } }, 'other asked'],
    ['a bot', comment({ login: 'helper[bot]', type: 'Bot' }), undefined, 'other'],
    ['a bot by its login alone', comment({ login: 'helper[bot]' }), undefined, 'other'],
    ['a bot GitHub calls a member', comment({ login: 'helper[bot]', type: 'Bot' }, 'MEMBER'), undefined, 'other'],
    ['a deleted account', comment(null), undefined, 'other'],
    ['a deleted account as GitHub lists it', comment(user('ghost')), undefined, 'other'],
    ['an imported placeholder', comment({ login: 'someone', type: 'Mannequin' }), undefined, 'other'],
    ['an author the answer left out', comment(undefined), undefined, 'unread'],
    ['a repository GitHub does not show', comment(user('someone')), { status: 404, json: { message: 'Not Found' } }, 'unread asked'],
    ['no right to ask', comment(user('someone')), { status: 403, json: { message: 'Must have push access to view collaborator permission.' } }, 'unread asked'],
    ['a server that failed', comment(user('someone')), { status: 502, json: null }, 'unread asked'],
    ['no answer', comment(user('someone')), () => { throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }); }, 'unread asked'],
    ['a permission nobody knows', comment(user('someone')), answer('owner-of-all'), 'unread asked'],
    ['an answer about another account', comment(user('someone')), answer('write', 'someone-else'), 'unread asked'],
    ['a login that changed hands', comment(user('someone', { id: 1 })), answer('write', 'someone', { id: 2 }), 'unread asked'],
    ['an account that changed its login', comment(user('someone', { id: 1 })), answer('write', 'renamed', { id: 1 }), 'writer asked'],
    ['a login in another case', comment(user('Someone')), answer('write'), 'writer asked'],
    ['a login that is no login', comment(user('some/one')), answer('write'), 'unread'],
  ]) assert.equal(standingOf(value, reply), expected, what);
  assert.throws(() => standingOf(comment(user('someone')), () => { throw Object.assign(new Error('stop'), { code: 'PASS_STOPPED' }); }), { code: 'PASS_STOPPED' }, 'what ends the pass still ends it');
});

test('row 325: a comment nobody bound to a reader is unread, never refused, and a copy of one keeps its reader', () => {
  const { WriterStanding, writes } = load('writer-standing.cjs');
  assert.throws(() => writes(comment(user('someone'))), unread);
  const bound = comment(user('someone'));
  new WriterStanding({ ask: () => answer('write') }).bind([bound]);
  assert.equal(writes({ ...bound }), true);
  assert.equal(JSON.stringify(bound), JSON.stringify(comment(user('someone'))), 'nothing is added to what a cache would keep');
});

// Every shipped script that judges an association itself, with why it does not go through the shared reader. A new one is
// added here only with a reason; the failure it prevents: one more reader that gives the cloud sweep its own answer.
const OWN_JUDGES = {
  'skills/github-program-reconciler/scripts/writer-standing.cjs': 'the shared reader',
  'skills/github-program-reconciler/scripts/programme-child-rows.cjs': 'an accepted known limit asks for the owner in person',
  'repo/scripts/toolkit-lookup-records.cjs': 'the record search, with the person\'s own login: it shows text and decides nothing',
  'repo/scripts/toolkit-lookup-sources.cjs': 'the same search\'s reads',
};
test('row 325: every reader of records asks the shared one who can write here', () => {
  const folders = ['repo/scripts', ...fs.readdirSync(path.join(ROOT, 'skills')).map(name => `skills/${name}/scripts`)].filter(folder => fs.existsSync(path.join(ROOT, folder)));
  const judges = folders.flatMap(folder => fs.readdirSync(path.join(ROOT, folder)).filter(name => name.endsWith('.cjs')).map(name => `${folder}/${name}`))
    .filter(file => /\bWRITERS\.includes\(|ssociation\)?\s*[!=]==?\s*'[A-Z]|'OWNER', 'MEMBER'/.test(fs.readFileSync(path.join(ROOT, file), 'utf8')));
  assert.deepEqual(judges.sort(), Object.keys(OWN_JUDGES).sort());
});
