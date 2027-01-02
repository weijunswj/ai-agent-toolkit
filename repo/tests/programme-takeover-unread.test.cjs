'use strict';

// What a takeover says of a read that failed, came back cut off, or came back whole and of no use, through the real command:
// it names it and what it did instead, and never takes it for "there is none". Red on the parent of the change, each for its
// own reason: an unread record of the last holder counted as "no account" and the takeover claimed.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { fixture, state, wroteNothing, REPO, STORE_REPO, NEW, WORDS, POSTS } = require('./programme-takeover-fixture.cjs');
const { isBlank } = require('../scripts/toolkit-own-words.cjs');

const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const temporary = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takeover-unread-')); temps.push(dir); return dir; };

// One answer in place of the whole one.
const BAD = {
  refused: () => ({ status: 502, json: { message: 'Server Error' } }),
  'cut off': () => ({ status: 200, json: null }),
  empty: () => ({ status: 200, json: {} }),
};
const GONE = () => ({ status: 404, json: { message: 'Not Found' } });
const holdsOf = run => run.result.holds.map(hold => hold.code);

// ---- the last holder's account ---------------------------------------------------------------

const HOLDER = 'desk-controller-5';
const OTHER = 'other-account';
const STOPPED = ['--owner-stop', 'it stopped'];
const MAY = [...STOPPED, '--owner-account', 'yes, the new account may take over'];
// The newest state commits as GitHub names their accounts: all of them, none, only the last holder's not, or no answer at all.
const COMMITS = {
  named: null,
  'name none': rows => rows.map(row => ({ ...row, author: null })),
  'name only an older one': rows => rows.map((row, index) => (index ? { ...row, author: { login: OTHER } } : { ...row, author: null })),
  refused: () => null,
};

// A programme that HOLDER took over as the signed-in account, quiet for an hour. The next takeover runs as `login`, and its
// reads of HOLDER's record and of the state commits answer as `record` and `commits` say.
function second({ record = null, commits = 'named', login = OTHER } = {}) {
  const fx = fixture();
  const first = fx.takeover([], { session: HOLDER });
  assert.equal(first.error, null, first.error?.message);
  fx.owner = fx.github.login;
  fx.github.login = login ?? fx.owner;
  fx.wait(61);
  fx.recordOf = fx.records().at(-1).id;
  fx.github.intercept(call => {
    if (call.method !== 'GET') return undefined;
    if (record && call.path === `repos/${REPO}/issues/comments/${fx.recordOf}`) return record();
    if (COMMITS[commits] && call.path.startsWith(`repos/${STORE_REPO}/commits?`)) {
      const answer = fx.github.route(call.method, call.path, call.body);
      const json = COMMITS[commits](answer.json);
      return json ? { ...answer, json } : BAD.refused();
    }
    return undefined;
  });
  return fx;
}

// [what is asked, the world, the words on the line, the hold (null: it claims)].
const ACCOUNTS = [
  ...Object.entries({ ...BAD, gone: GONE }).flatMap(([shape, record]) => [
    [`its record ${shape}, the commits name none`, { record, commits: 'name none' }, [], 'ACCOUNT_UNREAD'],
    [`its record ${shape}, the commits refused, the owner says only that it stopped`, { record, commits: 'refused' }, STOPPED, 'ACCOUNT_UNREAD'],
  ]),
  ['its record refused, an older commit alone names one', { record: BAD.refused, commits: 'name only an older one', login: OTHER }, [], 'ACCOUNT_UNREAD'],
  ['its record names no account any more, the commits name none', { record: () => ({ status: 200, json: { id: 7, body: 'x', user: null } }), commits: 'name none' }, [], 'ACCOUNT_UNREAD'],
  ['its record refused, an older commit alone names another than this one', { record: BAD.refused, commits: 'name only an older one', login: null }, [], 'ACCOUNT_MISMATCH'],
  ['its record refused, an older commit alone names another than this one, the owner\'s words', { record: BAD.refused, commits: 'name only an older one', login: null }, MAY, 'ACCOUNT_MISMATCH'],
  ['its record names this account, an older commit alone names another', { commits: 'name only an older one', login: null }, [], null],
  ['its record names the other account, an older commit alone names this one', { commits: 'name only an older one' }, [], 'ACCOUNT_MISMATCH'],
  // As before the change: one of the two names it.
  ['its record refused, the commits name the other account', { record: BAD.refused }, [], 'ACCOUNT_MISMATCH'],
  ['its record refused, the commits name this account', { record: BAD.refused, login: null }, [], null],
  ['its record names this account, the commits name none', { commits: 'name none', login: null }, [], null],
  ['its record names the other account, the commits name none', { commits: 'name none' }, [], 'ACCOUNT_MISMATCH'],
  ['both read', { login: null }, [], null],
  // The owner's words open only what nothing could name.
  ['its record refused, the commits name the other account, the owner\'s words', { record: BAD.refused }, MAY, 'ACCOUNT_MISMATCH'],
  ['its record refused, the commits name none, the owner\'s words', { record: BAD.refused, commits: 'name none' }, MAY, null],
  ['its record gone, the commits refused, the owner\'s words', { record: GONE, commits: 'refused' }, MAY, null],
];

for (const [label, options, words, code] of ACCOUNTS) {
  test(`the last holder's account: ${label}: ${code || 'claims'}`, () => {
    const fx = second(options);
    const dry = fx.dry(words, { session: NEW });
    assert.equal(dry.error, null, dry.error?.message);
    wroteNothing(fx, dry, 'the dry run');
    assert.deepEqual([holdsOf(dry), dry.result.stop.proven], [code ? [code] : [], !code || (code === 'ACCOUNT_MISMATCH')], JSON.stringify(dry.result.holds));
    const run = fx.takeover(words, { session: NEW });
    assert.equal(run.error?.code ?? null, code, run.error?.message);
    assert.equal(fx.fence().epoch, code ? 2 : 3);
    if (!code) return;
    wroteNothing(fx, run, 'a held takeover');
    assert.equal(run.error.message, dry.result.holds[0].detail, 'the dry run says what the real one does');
    if (code === 'ACCOUNT_UNREAD') {
      assert.match(run.error.message, /^Nothing says which account the old controller writes as: its takeover record \(comment \d+\) (?:was not read \((?:HTTP 502|an incomplete answer|it is gone)\)|names no account), and (?:the state commits read do not name it|the state commits were not read \(HTTP 502\))\. /);
      // A second run is the way only where a read failed; where none did, the owner's words alone lift it. The question says the same.
      const failed = /HTTP 502|an incomplete answer/.test(run.error.message), owner = 'sk the owner whether it stopped and \\S+ may take over, and pass their own words with --owner-stop and --owner-account\\.$';
      assert.match(run.error.message, new RegExp(failed ? `Nothing was claimed\\. Run the same command again first: a read that failed often works then\\. If it stays so, a${owner}` : `Nothing was claimed\\. A second run finds no more: a${owner}`));
      const text = printed(fx, words);
      assert.equal(text.includes('\nRun this dry run again first, as a read failed. If it stays so, ask the owner, one card, before any wait:\n'), failed, text);
      assert.equal(text.includes('\nAsk the owner now, one card, before any wait:\n'), !failed, text);
      assert.match(text, failed ? /\n {3}B\. No, or not sure: change nothing -> only their own words, or a run that reads the account, lift this hold\n/ : /\n {3}B\. No, or not sure: change nothing -> only their own words lift this hold\n/);
      assert.doesNotMatch(text, /sign in with the account/);
    }
  });
}

test('the owner is asked once whether it stopped and this account may take over; the printed line with their words claims, and the record holds them', () => {
  const fx = second({ record: BAD.refused, commits: 'name none' });
  const dry = fx.dry([], { session: NEW });
  const [ask, ...more] = dry.result.asks.filter(entry => entry.id === 'old-controller-stopped');
  assert.deepEqual(more, []);
  assert.match(ask.question, /^Nothing says which account the old controller \(last write .*\) writes as\. Has it stopped, and may other-account take over\?$/);
  assert.match(ask.options[0].then, /--owner-stop "<the owner's answer, in their words>" --owner-account "<what they said about this account, in their words>" --apply/);
  const run = fx.takeover(MAY, { session: NEW });
  assert.equal(run.error, null, run.error?.message);
  assert.match(fx.records().at(-1).body, /; old writer stopped: the owner said "it stopped"; its account was not read, and the owner said "yes, the new account may take over"; its last own write is /);
  // An account that was read is never said to be unread, whatever the line holds.
  const read = second({ login: null });
  assert.equal(read.takeover(MAY, { session: NEW }).error, null);
  assert.doesNotMatch(read.records().at(-1).body, /its account was not read|new account may/);
});

// A takeover as a person reads it: the printed dry run, and the printed answer of the claim.
const printed = (fx, words, apply = false) => fx.run(['takeover', '--session', NEW, ...WORDS, ...words, ...(apply ? ['--apply', '--controller'] : [])]).result;
test('a last holder\'s record that was not read is said in the dry run, the answer and the new record, where the state commits alone named the account; only a whole read says that no record names it', () => {
  const shapes = { refused: [BAD.refused, 'HTTP 502'], 'cut off': [BAD['cut off'], 'an incomplete answer'], gone: [GONE, 'it is gone'] };
  for (const [shape, [record, why]] of Object.entries(shapes)) {
    const fx = second({ record, login: null });
    const said = `its takeover record (comment ${fx.recordOf}) was not read (${why})`;
    const dry = printed(fx, []);
    assert.ok(dry.includes(`: epoch 2, held by a INT-TK421- controller; ${said}; a takeover makes it epoch 3\n`), `${shape}: ${dry}`);
    assert.equal(fx.dry([], { session: NEW }).result.parent.holder_unread, said, shape);
    const done = printed(fx, [], true);
    assert.ok(done.startsWith(`Takeover claimed, not done yet: ${NEW} holds #421 at epoch 3 (was 2; ${said}); `), `${shape}: ${done.slice(0, 400)}`);
    assert.match(fx.records().at(-1).body, /; old writer stopped: its last own write is /, shape);
    assert.ok(fx.records().at(-1).body.includes(`; ${said}; next: `), `${shape}: ${fx.records().at(-1).body}`);
    for (const text of [dry, done, fx.records().at(-1).body]) assert.doesNotMatch(text, /no earlier record/, shape);
  }
  // Both read: the holder by name, and nothing said of an unread record. None was ever left: no record names it.
  const whole = second({ login: null });
  assert.match(printed(whole, []), /held by desk-controller-5; a takeover/);
  assert.doesNotMatch(printed(whole, [], true) + whole.records().at(-1).body, /its takeover record/);
  assert.match(printed(fixture(), []), /held by a INT-TK421- controller no earlier record names; a takeover/);
  // A dry run held before that read was made says that, in place of what the record would have said.
  assert.match(printed(answered(second({ login: null }), call => call.path === 'user', BAD.refused), []), /held by a INT-TK421- controller; its takeover record was not looked up; a takeover/);
});

test('a source of the last writes that was not read is said in the dry run and the answer too, where the owner\'s words carry it', () => {
  const unread = () => { const fx = fixture(); fx.github.intercept(call => (call.method === 'GET' && call.path.includes('/activity?') ? BAD.refused() : undefined)); return fx; };
  assert.match(printed(unread(), STOPPED), /\nStop: proven \(the owner's words\); not read: merges \(HTTP 502\)\n/);
  assert.match(printed(unread(), STOPPED, true), /^Takeover claimed, not done yet: \S+ holds #421 at epoch 2 \(was 1; not read: merges\); /);
  assert.doesNotMatch(printed(fixture(), STOPPED), /not read: /);
});

test('where the open gate chats were not read, the questions come after a second run, as the line of the gate chats says', () => {
  const dry = failing => { const fx = withCopy(null); fx.github.intercept(call => (failing && ((call.path === 'graphql' && /stateSnapshot/.test(call.body?.query)) || /contents\/state\/acme\/app(?:\?|$)|git\/(?:trees|blobs)/.test(call.path)) ? BAD.refused() : undefined)); return fx.plain([]).result; };
  assert.match(dry(true), /\nOpen gate chats: not read \(\S+\): run this dry run again before you ask the owner or apply\n[^]*\nRun this dry run again first, as a read failed\. If it stays so, ask the owner, one card, before any wait:\n1\. How many lanes/);
  assert.match(dry(false), /\nAsk the owner now, one card, before any wait:\n1\. How many lanes/);
});

test('the words about the account never stand alone, as a printed blank, or with private text', () => {
  const fx = second({ record: BAD.refused, commits: 'name none' });
  for (const [words, said] of [[MAY.slice(2), /--owner-account goes with --owner-stop/], [[...STOPPED, '--owner-account', '<what they said about this account, in their words>'], /Nothing was read or written/],
    [[...STOPPED, '--owner-account', 'yes on desk.example.com'], /--owner-account goes into a public record/]]) {
    const run = fx.takeover(words, { session: NEW });
    assert.match(run.error?.message ?? 'it claimed', said);
    assert.deepEqual(run.calls, []);
  }
});

// The printed line as a person runs it with each blank's brackets taken off, which is all a shell or a hasty hand leaves of them.
test('red-first (rows 207, 209): each blank of the printed line, or what is left of it, is refused as the owner\'s words once its brackets are off', () => {
  const fx = second({ record: BAD.refused, commits: 'name none' });
  const line = fx.dry([], { session: NEW }).result.asks[0].options[0].then;
  const blank = flag => new RegExp(`${flag} "<([^>]+)>"`).exec(line)[1];
  const [stop, account] = [blank('--owner-stop'), blank('--owner-account')];
  for (const text of [account, `(${account})`, account.toUpperCase(), `${account}.`, account.replace(/,.*$/, ''), stop]) {
    const run = fx.takeover([...STOPPED, '--owner-account', text], { session: NEW });
    assert.equal(run.error?.code, 'USAGE', text);
    assert.match(run.error.message, /^(?:USAGE: )?--owner-account holds the words Toolkit printed as a blank, not the owner's: /, text);
    assert.deepEqual(run.calls, [], text);
  }
  // Row 207: what a cut or a keyboard leaves of a printed blank is that blank still, in each place a cut may fall.
  const cuts = text => Array.from({ length: text.length - text.indexOf(',') }, (_, at) => text.slice(0, text.indexOf(',') + at));
  const left = [stop, stop.replace(/\W(?=s )/, ''), stop.replace(/\W(?=s )/, '\u00b4'), ...cuts(stop)];
  for (const text of left) {
    const run = fx.takeover(['--owner-stop', text], { session: NEW });
    assert.match(run.error?.message ?? 'claimed', /^(?:USAGE: )?--owner-stop holds the words Toolkit printed as a blank/, text);
    assert.deepEqual(run.calls, [], text);
  }
  // Row 209: the other printed blank, cut in the same places.
  for (const text of cuts(account)) {
    const run = fx.takeover([...STOPPED, '--owner-account', text], { session: NEW });
    assert.match(run.error?.message ?? 'claimed', /^(?:USAGE: )?--owner-account holds the words Toolkit printed as a blank/, text);
    assert.deepEqual(run.calls, [], text);
  }
  // What an owner may well say of it is theirs.
  for (const text of ['the owner\'s answer is that it stopped', 'the owner\'s answer in time was yes', 'yes, in their words', 'their answer, in the end: it stopped', 'the owners answer was yes', 'what they said in the end was yes', 'what they said, in time: go on', 'what the owner said in thirty words: yes']) assert.equal(isBlank(text), false, text);
  for (const text of ['what they said about this account is right: it may take over', 'this account, yes']) {
    assert.equal(second({ record: BAD.refused, commits: 'name none' }).takeover([...STOPPED, '--owner-account', text], { session: NEW }).error, null, text);
  }
});

test('a record left by a run held after it is used again only with the same words about the account', () => {
  const fx = second({ record: BAD.refused, commits: 'name none' });
  let claims = 0;
  fx.github.intercept(call => (call.method === 'PUT' && call.path.endsWith('/parent-421.json') && (claims += 1) <= 20 ? { status: 502, json: {} } : undefined));
  const before = fx.records().length;
  assert.ok(fx.takeover(MAY, { session: NEW }).error, 'the claim could not be written');
  claims = 99;
  const again = fx.takeover([...STOPPED, '--owner-account', 'other words'], { session: NEW });
  assert.equal(again.error, null, again.error?.message);
  assert.deepEqual([again.result.record.resumed, fx.records().length], [false, before + 2]);
  assert.match(fx.records().at(-1).body, /"other words"/);
});

// ---- the repository, its store and the rights --------------------------------------------------

// The nth read of one path answers as `bad`, in the takeover the real command makes.
function reading(path, nth, bad, options = {}) {
  const fx = fixture(options);
  let seen = 0;
  fx.github.intercept(call => (call.method === 'GET' && call.path === path && (seen += 1) === nth ? bad() : undefined));
  return fx;
}
const OTHER_SHAPE = () => ({ status: 200, json: [{ full_name: REPO }] });
const READS = [
  ['the repository\'s identity', `repos/${REPO}`, 1, 'GH_FAILED', { 'cut off': /^Reading acme\/app failed: GitHub's answer came back incomplete\. That says nothing of the repository itself: run the same command again\.$/, refused: /^Reading acme\/app failed \(502\)/ }],
  ['the evidence store', `repos/${STORE_REPO}`, 1, 'STORE_UNREACHABLE', { 'cut off': /was not used because reading it failed \(an incomplete answer\)\. That says nothing of the store itself: run the same command again\.$/, refused: /reading it failed \(HTTP 502\)\. .*run the same command again\.$/ }],
  ['the rights', `repos/${REPO}`, 2, 'RIGHTS_UNREAD', { 'cut off': /^Whether the signed-in account can write to acme\/app was not read \(an incomplete answer\)\. That says nothing of its rights: run the same command again\.$/, refused: /was not read \(HTTP 502\)/ }],
  ['the signed-in account', 'user', 1, 'ACCOUNT_MISMATCH', { 'cut off': /^The signed-in GitHub account could not be read \(an incomplete answer\)\. Run the same command again; if it stays so, look at gh auth status\.$/, refused: /could not be read \(HTTP 502\)/ }],
];
for (const [what, where, nth, code, words] of READS) {
  test(`${what}: a failed, cut off, empty or misshapen answer is a failed read with a second run as the way, never a crash or another repository's or account's fault`, () => {
    for (const [shape, bad] of Object.entries({ ...BAD, 'another shape': OTHER_SHAPE })) {
      const fx = reading(where, nth, bad);
      const run = fx.takeover();
      assert.equal(run.error?.code, code, `${shape}: ${run.error?.message}`);
      assert.match(run.error.message, words[shape] || words['cut off'], shape);
      assert.doesNotMatch(run.error.message, /Sign in|Choose a private repository|Cannot read/, shape);
      wroteNothing(fx, run, shape);
      // Once read, the same command claims.
      assert.equal(fx.takeover().error, null, `${shape}: the second run`);
      const dry = reading(where, nth, bad).dry();
      assert.equal(dry.error ? dry.error.message : dry.result.holds[0].detail, run.error.message, `${shape}: the dry run says the same`);
      if (code === 'RIGHTS_UNREAD') assert.equal(dry.result.account.permission, 'not read');
    }
  });
}

test('a read of the old controller\'s last writes, or of the record list, that came back cut off is told as that, and one that ran out of time too', () => {
  const late = () => { throw new state.ProgrammeError('GH_FAILED', 'late', { timed_out: true }); };
  for (const [bad, why] of [[BAD['cut off'], 'an incomplete answer'], [BAD.refused, 'HTTP 502'], [late, 'it ran out of time']]) {
    const fx = second({ login: null });
    fx.github.intercept(call => (call.method === 'GET' && /\/activity\?|\/issues\/comments\?|\/commits\?/.test(call.path) ? bad() : undefined));
    const run = fx.takeover([], { session: NEW });
    assert.equal(run.error?.code, 'STOP_UNREADABLE', run.error?.message);
    assert.ok(run.error.message.includes(`could not be read from: state commits (${why}), parent comments (${why}), merges (${why}). `), run.error.message);
    assert.match(run.error.message, /Run takeover again first; if it stays so, pass the owner's own words that it stopped with --owner-stop\.$/);
    assert.match(printed(fx, []), /\nRun this dry run again first, as a read failed\. If it stays so, ask the owner, one card, before any wait:\n1\. Has the old controller/);
  }
  let reads = 0;
  const fx = fixture();
  fx.github.intercept(call => (call.method === 'GET' && call.path.includes('/issues/comments?') && (reads += 1) === 2 ? BAD['cut off']() : undefined));
  assert.match(fx.takeover().error.message, /^Reading \S+\/issues\/comments failed \(an incomplete answer\)\. Run the same command again\./);
});

test('GitHub\'s limit on requests at the store\'s first read is told as that, with a later run as the way, never as a wrong repository', () => {
  const limited = (message, headers = {}, status = 403) => () => Object.defineProperty({ status, json: { message } }, 'headers', { value: headers, enumerable: false });
  const LIMITS = [limited('API rate limit exceeded for user ID 1.'), limited('You have exceeded a secondary rate limit.'), limited('Forbidden', { 'x-ratelimit-remaining': '0' }), limited('Forbidden', { 'retry-after': '60' }), limited('Too many requests', {}, 429)];
  const CLOUD = { deps: { environment: { CLAUDE_CODE_REMOTE: 'true' } } };
  for (const bad of LIMITS) for (const where of [{}, CLOUD]) {
    const status = bad().status;
    const fx = reading(`repos/${STORE_REPO}`, 1, bad);
    const run = fx.takeover([], where);
    assert.equal(run.error?.code, 'STORE_UNREACHABLE', run.error?.message);
    assert.equal(run.error.message, `The state store ${STORE_REPO} was not used because reading it failed (GitHub's limit on requests, HTTP ${status}). That says nothing of the store itself: run the same command again once the limit lifts.`);
    wroteNothing(fx, run, bad().json.message);
    assert.equal(fx.takeover().error, null, 'the second run');
  }
  // A 403 that is no limit keeps its own advice, here and in a cloud session.
  const no = limited('Resource not accessible by integration', { 'x-ratelimit-remaining': '4000' });
  assert.match(reading(`repos/${STORE_REPO}`, 1, no).takeover().error.message, /could not be read \(403\)\. Choose a private repository/);
  assert.match(reading(`repos/${STORE_REPO}`, 1, no).takeover([], CLOUD).error.message, /is not reachable from this cloud session \(403\)/);
});

test('the private store asked again before the public state is written: an answer that is not whole is a failed read, and the next run claims with the same record', () => {
  for (const [shape, bad] of Object.entries({ ...BAD, 'another shape': () => ({ status: 200, json: [] }), 'private as a word': () => ({ status: 200, json: { private: 'true' } }) })) {
    const fx = fixture({ backend: 'branch' });
    let posted = false, failing = true;
    fx.github.intercept(call => { if (POSTS(call)) posted = true; return posted && failing && call.method === 'GET' && call.path === `repos/${STORE_REPO}` ? bad() : undefined; });
    const run = fx.takeover();
    assert.equal(run.error?.code, 'STORE_UNREACHABLE', `${shape}: ${run.error?.message}`);
    assert.ok(run.error.message.includes(`The private store ${STORE_REPO} could not be read (${shape === 'refused' ? '502' : 'an incomplete answer'}); no public state was written. Controller: run takeover --apply again; it uses this same record`), `${shape}: ${run.error.message}`);
    assert.doesNotMatch(run.error.message, /no longer private|make it private/, shape);
    assert.match(run.error.message, /No claim was made\.$/, shape);
    assert.deepEqual([fx.fence().epoch, fx.records().length, fx.records()[0].body.startsWith('NOT USED')], [1, 1, false], shape);
    failing = false;
    const again = fx.takeover();
    assert.equal(again.error, null, `${shape}: ${again.error?.message}`);
    assert.deepEqual([again.result.record.resumed, fx.records().length], [true, 1], shape);
  }
});

test('a page copy: a store whose answer is not whole was not read, and one that says it is public is told as public', () => {
  const asked = json => ({ request: (method, path) => { assert.deepEqual([method, path], ['GET', `repos/${STORE_REPO}`], 'nothing is asked or written after it'); return { status: 200, json }; } });
  const kept = json => new state.StateStore({ transport: asked(json), store: { kind: 'github', repository: STORE_REPO, branch: 'main', path: 'state/' }, toolkitVersion: '3.9.0' }).savePageCopy(7, '# Page\n');
  for (const json of [null, {}, [], { private: null }]) assert.throws(() => kept(json), { code: 'GH_FAILED', message: /answer came back incomplete\. That says nothing of the store itself: run the same command again\.$/ });
  assert.throws(() => kept({ private: false }), { code: 'STORE_NOT_PRIVATE' });
});

test('an answer that really refuses keeps its own advice: no right to write, a store that is public, hidden or read-only', () => {
  const answer = (repository, change) => { const fx = fixture(); change(fx.github.repos.get(repository)); return fx.takeover().error; };
  assert.match(answer(REPO, repo => { repo.permissions.push = false; }).message, /^The signed-in account \S+ cannot write to acme\/app, .* Sign in with the repository's own account\.$/);
  assert.match(answer(STORE_REPO, repo => { repo.private = false; }).message, /it is not private\. Choose a private repository/);
  assert.match(answer(STORE_REPO, repo => { repo.permissions.push = false; }).message, /cannot write to it\. Choose a private repository/);
  assert.match(reading(`repos/${STORE_REPO}`, 1, GONE).takeover().error.message, /could not be read \(404\)\. Choose a private repository/);
});

test('a repository answer that leaves out its default branch is a failed read: it holds, nothing is asked on a branch it did not name, and no branch is printed', () => {
  const whole = { full_name: REPO, default_branch: 'main', private: false, permissions: { push: true } };
  for (const branch of [undefined, null, '', 7]) {
    const bad = () => ({ status: 200, json: { ...whole, default_branch: branch } });
    for (const backend of ['store', 'branch']) {
      const fx = reading(`repos/${REPO}`, 2, bad, { backend });
      const run = fx.takeover();
      assert.equal(run.error?.code, 'RIGHTS_UNREAD', `${branch}: ${run.error?.message}`);
      assert.match(run.error.message, /was not read \(an incomplete answer\)\. That says nothing of its rights: run the same command again\.$/);
      wroteNothing(fx, run, String(branch));
      assert.deepEqual(run.calls.map(call => call.path).filter(path => /[?&](?:branch|ref)=main\b|refs%2Fheads%2Fmain/.test(path) && path.startsWith(`repos/${REPO}/`)), [], 'nothing is asked of a branch no read named');
      assert.equal(fx.takeover().error, null, 'the second run');
    }
    const dry = printed(reading(`repos/${REPO}`, 2, bad), []);
    assert.match(dry, /^Takeover dry run of acme\/app \(default branch not read\): not ready\./);
    assert.match(dry, /\nLatest sweep run: not read \(no default branch was read\)\n/);
    assert.match(dry, /, sweep not read \(no default branch was read\); /);
  }
});

// What the real transport throws for a gh call that ran out of time, its path with a space as on Windows.
const LATE = (method = 'GET') => new state.GitHubTransport({ ghPath: 'gh', run: () => ({ error: Object.assign(new Error('spawnSync C:\\Program Files\\gh.exe ETIMEDOUT'), { code: 'ETIMEDOUT' }) }) }).request(method, 'user');
test('a gh call of a takeover that runs out of time is told as that, with a second run as the way, and never blames GitHub', () => {
  const plain = 'gh ran out of time before an answer came (a busy computer or a slow network)';
  for (const [what, match, nth] of [['the repository', `repos/${REPO}`, 1], ['the store', `repos/${STORE_REPO}`, 1], ['the account', 'user', 1], ['the settings copy', `/contents/${COPY}?`, 1], ['the record list', '/issues/comments?', 2]]) {
    const late = () => { const fx = withCopy(null); let seen = 0; fx.github.intercept(call => (call.method === 'GET' && (call.path === match || (match.endsWith('?') && call.path.includes(match))) && (seen += 1) === nth ? LATE() : undefined)); return fx; };
    const fx = late(), run = fx.go(LANES, true), dry = late().go(LANES, false);
    for (const words of [run.error?.message, ...(what === 'the record list' ? [] : [dry.error ? dry.error.message : JSON.stringify(dry.result)])]) {
      assert.ok(words?.includes(plain), `${what}: ${words}`);
      assert.match(words, /again/, what);
      assert.doesNotMatch(words, /ETIMEDOUT|could not run/, what);
    }
    wroteNothing(fx, run, what);
  }
  const fx = fixture();
  fx.github.intercept(call => (call.method === 'PUT' && call.path.endsWith('/parent-421.json') ? LATE('PUT') : undefined));
  const claim = fx.takeover().error.message;
  assert.ok(claim.includes(plain) && /again/.test(claim) && !/ETIMEDOUT/.test(claim), claim);
});

// The hooks that close, edit or land read through the same transport, and tell a time-out by its words.
test('the shared transport keeps its own words for a call that ran out of time', () => {
  assert.throws(() => LATE(), { code: 'GH_FAILED', message: 'gh could not run: spawnSync C:\\Program Files\\gh.exe ETIMEDOUT' });
});

// ---- the settings copy an older Toolkit kept ----------------------------------------------------

const COPY = `state/${REPO}/controller-settings.json`;
const AT = '2026-11-20T08:00:00.000Z';
const copyOf = (change = value => value, repository = REPO) => `${JSON.stringify(change({ schema: 'toolkit.controller-settings.v1', repository, live_lanes: 3,
  said: { live_lanes: { at: AT, owner_said: 'three lanes' } }, changes: [{ at: AT, keys: ['repository', 'live_lanes'], owner_said: 'set up' }] }), null, 2)}\n`;
const LANES = ['--live-lanes', '4', '--lanes-said', 'four lanes here'];
// [the copy as it lies there, why it is of no use].
const USELESS = {
  empty: ['', 'it is empty'],
  'not JSON': ['# Notes\n', 'it is not JSON'],
  'cut short when it was written': [copyOf().slice(0, 90), 'it is not JSON'],
  'without the settings': ['{}\n', 'it has another schema'],
  'a newer format': [copyOf(value => ({ ...value, schema: 'toolkit.controller-settings.v2' })), 'it has another schema'],
  'a newer key': [copyOf(value => ({ ...value, colour: 'blue' })), 'it has a key Toolkit does not know'],
  'another repository\'s': [copyOf(undefined, 'acme/other'), 'it is for acme/other, not this repository'],
  'over 1 MB': ['x'.repeat(1024 * 1024 + 1), 'it is over 1 MB, so GitHub gave no text of it'],
};
// A programme whose evidence store holds `text` as the copy (null: none), and a computer with no settings file yet.
function withCopy(text) {
  const fx = fixture();
  if (text !== null) fx.github.files.set(COPY, { text, sha: 'e'.repeat(40) });
  // The fake's own answer carries no size, as GitHub's does, nor leaves out the text of a large file.
  fx.github.intercept(call => {
    const file = call.method === 'GET' && call.path.startsWith(`repos/${STORE_REPO}/contents/${COPY}?`) && fx.github.files.get(COPY);
    if (!file) return undefined;
    const bytes = Buffer.from(file.text);
    const large = bytes.length > 1024 * 1024;
    return { status: 200, json: { sha: file.sha, size: bytes.length, encoding: large ? 'none' : 'base64', content: large ? '' : bytes.toString('base64') } };
  });
  const settingsHome = { repositoryId: 'repo-id-acme-app', registryOptions: { testOnly: true, stateDirectory: temporary() }, app: 'claude-code' };
  fx.go = (argv, apply) => fx.takeover(argv, { apply, deps: { settingsHome } });
  fx.plain = argv => fx.run(['takeover', '--session', NEW, '--surface', 'test harness', '--next', 'read the map', ...argv], { settingsHome });
  return fx;
}

for (const [label, [text, why]] of Object.entries(USELESS)) {
  test(`a stored settings copy that is ${label} is named as not used, with the default taken, and is left as it is`, () => {
    const unused = `the evidence store holds a copy of them at ${COPY} that was not used: ${why}; it was left as it is`;
    const fx = withCopy(text);
    const dry = fx.go([], false);
    assert.equal(dry.error, null, dry.error?.message);
    assert.match(dry.result.settings.text, /^none on this computer yet; the takeover makes them from Toolkit's default \(/);
    assert.ok(dry.result.settings.text.endsWith(`; ${unused}`), dry.result.settings.text);
    assert.ok(fx.plain([]).result.includes(`; ${unused}\n`), 'the printed dry run');
    // The owner is still asked for the number: the copy may have held theirs.
    assert.equal(fx.go([], true).error?.code, 'LANES_UNSAID');
    const run = fx.go(LANES, true);
    assert.equal(run.error, null, run.error?.message);
    assert.match(run.result.settings.text, /^4 live lanes \(the owner\), .*\(this computer, made from Toolkit's default\)/);
    assert.ok(run.result.settings.text.endsWith(`; ${unused}`), run.result.settings.text);
    assert.doesNotMatch(run.result.done_line, /acme\/other|not used/, 'the line that may be posted');
    assert.equal(fx.github.files.get(COPY).text, text, 'the copy is as it was');
    const printed = withCopy(text).plain([...LANES, '--apply', '--controller']);
    assert.ok(printed.result.includes(`\nController settings: made from Toolkit's default; ${unused}.\n`), printed.result.slice(0, 1500));
  });
}

test('a copy that is not there is said as before, and one that can be used is moved as before', () => {
  const none = withCopy(null);
  assert.match(none.go([], false).result.settings.text, /^none on this computer yet; the takeover makes them from Toolkit's default \([^]*\)$/);
  const made = none.go(LANES, true).result.settings;
  assert.match(made.text, /\(this computer, made from Toolkit's default\)$/);
  assert.ok(!Object.hasOwn(made, 'unused'));
  assert.doesNotMatch(withCopy(null).plain([...LANES, '--apply', '--controller']).result, /Controller settings: made/);
  const good = withCopy(copyOf());
  assert.match(good.go([], false).result.settings.text, /the takeover moves the evidence store's copy here \(3 live lanes \(the owner\)/);
  assert.match(good.go(LANES, true).result.settings.text, /\(this computer, moved from the evidence store, whose copy was removed\)$/);
  assert.equal(good.github.files.has(COPY), false);
});

// ---- reads after the claim ----------------------------------------------------------------------

test('free lanes picked while the signed-in account was not read say that one of them may have a pull request already', () => {
  const own = bad => {
    const fx = fixture();
    let seen = 0;
    fx.github.intercept(call => (call.method === 'GET' && call.path === 'user' && (seen += 1) > 1 && bad ? bad() : undefined));
    return fx.takeover().result;
  };
  for (const bad of [BAD['cut off'], BAD.empty]) assert.match(own(bad).done_line, /free lanes: [^;]*#423 can start [^;]*; the signed-in account was not read, so one of them may have an open pull request already: run show --queue before you start it;/);
  assert.doesNotMatch(own(null).done_line, /account was not read/);
});

test('a moved settings copy whose removal no read confirmed is not said to be there, nor gone', () => {
  for (const bad of [BAD['cut off'], BAD.refused]) {
    const fx = withCopy(copyOf());
    let gone = false;
    fx.github.intercept(call => { if (call.method === 'DELETE') gone = true; return gone && call.method === 'GET' && call.path.includes(`/contents/${COPY}?`) ? bad() : undefined; });
    assert.match(fx.go(LANES, true).result.settings.text, /\(this computer, moved from the evidence store; nothing shows that its copy at state\/acme\/app\/controller-settings\.json is gone: if it is still there, remove it with toolkit-store\.cjs\)$/);
  }
});

// ---- each read in turn --------------------------------------------------------------------------

const QUERY = call => call.method === 'GET' || (call.path === 'graphql' && /^query\b/.test(String(call.body?.query)));
const NO_NETWORK = () => { throw new state.ProgrammeError('GH_FAILED', 'gh returned no HTTP status: error connecting to api.github.com'); };
// Every place that prints what one failed read left unknown, in words of its own.
const UNREAD = /not read|could not be read|was not used|not compared|nothing shows/;
for (const backend of ['store', 'branch']) {
  for (const [shape, bad] of Object.entries({ refused: BAD.refused, 'cut off': BAD['cut off'], 'without a network': NO_NETWORK })) {
    test(`each read of a takeover fails in turn, ${shape}, the state in the ${backend === 'store' ? 'private store' : 'public branch'}: a held one says to run it again, and one that claims says what was not read`, () => {
      const at = nth => {
        const fx = fixture({ backend });
        const first = fx.takeover([], { session: HOLDER });
        assert.equal(first.error, null, first.error?.message);
        fx.wait(61);
        let seen = 0;
        fx.github.intercept(call => { if (!QUERY(call) || (seen += 1) !== nth) return undefined; fx.failed = `${call.method} ${call.path.replace(/\?.*$/, '')}`; return bad(); });
        const run = fx.run(['takeover', '--session', NEW, ...WORDS, '--apply', '--controller']);
        return { fx, run, reads: seen };
      };
      const whole = at(0), reads = whole.reads, wrong = [];
      assert.ok(!whole.run.error && reads > 30, `${reads} reads`);
      for (let nth = 1; nth <= reads; nth += 1) {
        const { fx, run } = at(nth);
        const said = run.error ? run.error.message : `${run.result}\n${fx.records().at(-1).body}`;
        // A read made again within the run, or in another way, left nothing unknown.
        const healed = !run.error && run.calls.length > whole.run.calls.length;
        if (!healed && !(run.error ? /\bagain\b/ : UNREAD).test(said)) wrong.push(`${nth} ${fx.failed}: ${said.slice(0, 200)}`);
      }
      assert.deepEqual(wrong, []);
    });
  }
}

// ---- the break list -----------------------------------------------------------------------------
// For each place that lets a takeover through or says what is so: inputs that meet its condition as coded, or come close, and
// must still be stopped, asked or shown. [the place, the input, the right answer, run]; `run` uses nothing the change added but
// the flag, so the same rows run on the code before it.
const said = run => (run.error ? `${run.error.code}: ${run.error.message}` : 'claimed');
const answered = (fx, match, bad) => { fx.github.intercept(call => (call.method === 'GET' && match(call) ? bad(call) : undefined)); return fx; };
const isRecord = fx => call => call.path === `repos/${REPO}/issues/comments/${fx.recordOf}`;
const isCommits = call => call.path.startsWith(`repos/${STORE_REPO}/commits?`);
const claim = (fx, words = []) => said(fx.takeover(words, { session: NEW }));
const json = value => () => ({ status: 200, json: value });
const rights = value => { const fx = reading(`repos/${REPO}`, 2, json({ full_name: REPO, default_branch: 'main', private: false, permissions: value })); return said(fx.takeover()); };
const store = change => { const fx = fixture(); fx.github.repos.set(STORE_REPO, { ...fx.github.repos.get(STORE_REPO), ...change }); return said(fx.takeover()); };
const copied = text => { const run = withCopy(text).go(LANES, true); return run.error ? said(run) : run.result.settings.text; };
const ghost = { user: null, body: 'gone' };
const BREAKS = [
  ['the account counts as named', 'its record by a deleted account, and the newest commit by a bot', /^ACCOUNT_(UNREAD|MISMATCH): /, () => { const fx = second({ commits: 'name none' }); return claim(answered(fx, isRecord(fx), json({ id: 7, ...ghost }))); }],
  ['the account counts as named', 'the commits come back as no list, its record is gone', /^(ACCOUNT_UNREAD|STOP_UNREADABLE): /, () => { const fx = second({ record: GONE }); return claim(answered(fx, isCommits, json({ message: 'x' }))); }],
  ['the account counts as named', 'the commits come back empty, its record is refused', /^(ACCOUNT_UNREAD|STOP_UNREADABLE): /, () => { const fx = second({ record: BAD.refused }); return claim(answered(fx, isCommits, json([]))); }],
  ['the account counts as named', 'its record cut off once the dry run had read it', /^ACCOUNT_UNREAD: /, () => { const fx = second({ commits: 'name none', login: null }); assert.deepEqual(holdsOf(fx.dry([], { session: NEW })), []); return claim(answered(fx, isRecord(fx), json(null))); }],
  ['the owner\'s words about the account', 'the state commits were not read at all', /^claimed$/, () => claim(second({ record: GONE, commits: 'refused' }), MAY)],
  ['the owner\'s words about the account', 'the signed-in account was not read', /^ACCOUNT_MISMATCH: The signed-in GitHub account could not be read/, () => claim(answered(second({ record: GONE, commits: 'name none' }), call => call.path === 'user', BAD['cut off']), MAY)],
  ['the owner\'s words about the account', 'only spaces', /^USAGE: /, () => claim(second({ record: GONE, commits: 'refused' }), [...STOPPED, '--owner-account', '   '])],
  ['the owner\'s words about the account', 'the rights were not read either', /^RIGHTS_UNREAD: /, () => { const fx = second({ record: GONE, commits: 'name none' }); let seen = 0; return claim(answered(fx, call => call.path === `repos/${REPO}` && (seen += 1) === 2, BAD.empty), MAY); }],
  ['the rights count as read', 'an empty list of rights', /^RIGHTS_UNREAD: .*was not read/, () => rights({})],
  ['the rights count as read', 'push neither yes nor no', /^RIGHTS_UNREAD: .*was not read/, () => rights({ push: null })],
  ['the rights count as read', 'read alone', /^RIGHTS_UNREAD: .*was not read/, () => rights({ pull: true })],
  ['the rights count as read', 'push refused, triage given', /^ACCOUNT_MISMATCH: .*cannot write to/, () => rights({ push: false, triage: true, pull: true })],
  ['the repository counts as read', 'a name that is no text', /^GH_FAILED: .*incomplete/, () => said(reading(`repos/${REPO}`, 1, json({ full_name: 7 })).takeover())],
  ['the repository counts as read', 'a text in place of the answer', /^GH_FAILED: .*incomplete/, () => said(reading(`repos/${REPO}`, 1, json('acme/app')).takeover())],
  ['the repository counts as read', 'another repository\'s whole answer', /^(?!GH_FAILED)[A-Z_]+: /, () => said(reading(`repos/${REPO}`, 1, json({ full_name: 'acme/other', default_branch: 'main' })).takeover())],
  ['the repository counts as read', 'an error\'s words with status 200', /^GH_FAILED: .*incomplete/, () => said(reading(`repos/${REPO}`, 1, json({ message: 'x' })).takeover())],
  ['the store counts as read', 'private left out', /^STORE_UNREACHABLE: .*reading it failed/, () => store({ private: undefined })],
  ['the store counts as read', 'the rights left out', /^STORE_UNREACHABLE: .*reading it failed/, () => store({ permissions: undefined })],
  ['the store counts as read', 'too many calls for now', /^STORE_UNREACHABLE: .*reading it failed/, () => said(reading(`repos/${STORE_REPO}`, 1, () => ({ status: 429, json: { message: 'x' } })).takeover())],
  ['the store counts as read', 'public, and its rights left out', /^STORE_UNREACHABLE: /, () => store({ private: false, permissions: undefined })],
  ['the copy is none or used', 'only blank lines', /that was not used: it is not JSON; it was left as it is$/, () => copied('\n\n')],
  ['the copy is none or used', 'a list', /that was not used: .*; it was left as it is$/, () => copied('[]\n')],
  ['the copy is none or used', 'null', /that was not used: .*; it was left as it is$/, () => copied('null\n')],
  ['the copy is none or used', 'a lane number that is a word', /that was not used: .*; it was left as it is$/, () => copied(copyOf(value => ({ ...value, live_lanes: 'four' })))],
  ['the copy is gone', 'its removal refused', /; nothing shows that its copy at \S+ is gone: if it is still there, remove it/, () => { const fx = withCopy(copyOf()); fx.github.intercept(call => (call.method === 'DELETE' ? { status: 409, json: {} } : undefined)); return fx.go(LANES, true).result.settings.text; }],
  ['the copy is gone', 'its removal gave no answer and it is still there', /; nothing shows that its copy at \S+ is gone/, () => { const fx = withCopy(copyOf()); fx.github.intercept(call => (call.method === 'DELETE' ? { status: 0, json: null } : undefined)); return fx.go(LANES, true).result.settings.text; }],
];
const freeLanes = (bad, from = 2) => { const fx = fixture(); let seen = 0; answered(fx, call => call.path === 'user' && (seen += 1) >= from, bad); return fx.takeover().result.done_line; };
const MAYBE = /; the signed-in account was not read, so one of them may have an open pull request already: /;
const moved = bad => { const fx = withCopy(copyOf()); let gone = false; fx.github.intercept(call => { if (call.method === 'DELETE') gone = true; return gone && call.method === 'GET' && call.path.includes(`/contents/${COPY}?`) ? bad() : undefined; }); return fx.go(LANES, true).result.settings.text; };
BREAKS.push(
  ['the copy is gone', 'the read after it came back empty', /; nothing shows that its copy at \S+ is gone/, () => moved(BAD.empty)],
  ['the copy is gone', 'the read after it still gives the copy', /; nothing shows that its copy at \S+ is gone/, () => moved(json({ sha: 'e'.repeat(40), size: 3, encoding: 'base64', content: Buffer.from('{}\n').toString('base64') }))],
  ['a free lane\'s task has no pull request', 'the account answered as an app', MAYBE, () => freeLanes(json({ login: 'toolkit-app[bot]' }))],
  ['a free lane\'s task has no pull request', 'the account answered with no name', MAYBE, () => freeLanes(json({ id: 7 }))],
  ['a free lane\'s task has no pull request', 'the account refused', MAYBE, () => freeLanes(BAD.refused)],
  ['a free lane\'s task has no pull request', 'the account answered with a name that is no text', MAYBE, () => freeLanes(json({ login: 7 }))],
);
// The places of the second round. The right answer was written first; `text` is what a person reads: the hold or the answer, and the record a claim left.
const text = (fx, words = []) => { const run = fx.run(['takeover', '--session', NEW, ...WORDS, ...words, '--apply', '--controller']); return run.error ? `${run.error.code}: ${run.error.message}` : `claimed: ${run.result}\n${fx.records().at(-1).body}`; };
const commits = (fx, change) => { fx.github.intercept(call => { if (call.method !== 'GET' || !isCommits(call)) return undefined; const a = fx.github.route(call.method, call.path, call.body); return { ...a, json: change(a.json) }; }); return fx; };
const by = (...logins) => rows => { let at = 0; return rows.map(row => (/^programme[ -]state: /.test(row.commit.message) ? { ...row, author: at < logins.length ? logins[at++] && { login: logins[at - 1] } : row.author } : row)); };
const branchOf = value => () => ({ status: 200, json: { full_name: REPO, private: false, permissions: { admin: true, push: true }, default_branch: value } });
const storeSays = (status, message, headers = {}) => text(reading(`repos/${STORE_REPO}`, 1, () => Object.defineProperty({ status, json: { message } }, 'headers', { value: headers, enumerable: false })));
const askedAgain = json => { const fx = fixture({ backend: 'branch' }); let posted = false; fx.github.intercept(call => { if (POSTS(call)) posted = true; return posted && call.method === 'GET' && call.path === `repos/${STORE_REPO}` ? { status: 200, json } : undefined; }); return text(fx); };
const first = (status, message) => text(reading(`repos/${REPO}`, 1, () => ({ status, json: { message } })));
const DUE = /a second run finds no more: ask the owner/i, AGAIN = /Run the same command again first: /;
const UNSAID = /its takeover record \(comment \d+\) was not read \([^)]+\)/;
const spoken = words => text(second({ record: BAD.refused, commits: 'name none' }), [...STOPPED, '--owner-account', words]);
const order = (fx, words = []) => /\n(.*before any wait:)\n/.exec(printed(fx, words))?.[1] ?? 'no question';
const FIRST = /^Run this dry run again first, as a read failed\. If it stays so, ask the owner, /, NOW = /^Ask the owner now, /;
BREAKS.push(
  ['the owner is asked at once', 'the merges were not read, and no lane number was ever said', FIRST, () => { const fx = withCopy(null); answered(fx, call => call.path.includes('/activity?'), BAD.refused); return /\n(.*before any wait:)\n/.exec(fx.plain([]).result)[1]; }],
  ['the owner is asked at once', 'its record names no account, and the commits were refused', FIRST, () => { const fx = second({ commits: 'refused' }); return order(answered(fx, isRecord(fx), json({ id: 7, ...ghost }))); }],
  ['the owner is asked at once', 'the old controller wrote a minute ago, every read made', NOW, () => { const fx = fixture(); fx.oldWrites(); fx.wait(1); return order(fx); }],
  ['the owner is asked at once', 'the rights were not read', /^no question$/, () => order(reading(`repos/${REPO}`, 2, BAD.refused))],
  ['no second run is offered', 'its record gone, the commits cut off', AGAIN, () => text(answered(second({ record: GONE }), isCommits, BAD['cut off']))],
  ['no second run is offered', 'its record gone, the commits name none, and the comments refused as well', DUE, () => text(answered(second({ record: GONE, commits: 'name none' }), call => call.path.includes('/issues/comments?'), BAD.refused))],
  ['no second run is offered', 'its record refused at GitHub\'s limit', AGAIN, () => text(second({ record: () => ({ status: 403, json: { message: 'API rate limit exceeded' } }), commits: 'name none' }))],
  ['no second run is offered', 'its record without an account, the commits refused', AGAIN, () => { const fx = second({ commits: 'refused' }); return text(answered(fx, isRecord(fx), json({ id: 7, ...ghost }))); }],
  ['no record names the last holder', 'its record as a list', UNSAID, () => text(second({ record: json([]), login: null }))],
  ['no record names the last holder', 'its record as a web page', UNSAID, () => text(second({ record: json('<html>'), login: null }))],
  ['no record names the last holder', 'its record refused, with the owner\'s words that it stopped', UNSAID, () => text(second({ record: () => ({ status: 401, json: null }), login: null }), STOPPED)],
  ['no record names the last holder', 'its record refused, and the merges too', /was not read \(HTTP 502\); not read: merges\)/, () => text(answered(second({ record: BAD.refused, login: null }), call => call.path.includes('/activity?'), BAD.refused), STOPPED)],
  ['only the newest commit names the last holder', 'it names another account than the record', /^ACCOUNT_MISMATCH: /, () => text(commits(second({ login: null }), by(OTHER)))],
  ['only the newest commit names the last holder', 'the two newest name none, an older one this account, its record refused', /^ACCOUNT_UNREAD: /, () => text(commits(second({ record: BAD.refused, login: null }), by(null, null)))],
  ['only the newest commit names the last holder', 'the newest a bot\'s, the one before another account\'s, its record gone', /^ACCOUNT_MISMATCH: /, () => text(commits(second({ record: GONE, login: null }), rows => [{ ...rows[0], sha: 'f'.repeat(40), author: { login: 'x[bot]', type: 'Bot' } }, ...by(OTHER)(rows)]))],
  ['only the newest commit names the last holder', 'an older one another account\'s, its record refused, the owner says only that it stopped', /^ACCOUNT_MISMATCH: /, () => text(second({ record: BAD.refused, commits: 'name only an older one', login: null }), STOPPED)],
  ['words that are the owner\'s', 'the blank without its comma', /^USAGE: .*printed as a blank/, () => spoken('what they said about this account in their words')],
  ['words that are the owner\'s', 'the blank in quotes', /^USAGE: .*printed as a blank/, () => spoken('"what they said about this account, in their words"')],
  ['words that are the owner\'s', 'the owner named in the blank', /^USAGE: .*printed as a blank/, () => spoken('What the owner said about that account, in their words')],
  ['words that are the owner\'s', 'the other blank with the account named in it', /^USAGE: .*printed as a blank/, () => spoken('their words about this account')],
  ['the store asked again is private', 'private as a number', /^STORE_UNREACHABLE: .*an incomplete answer/, () => askedAgain({ private: 1 })],
  ['the store asked again is private', 'only the visibility is given', /^STORE_UNREACHABLE: .*an incomplete answer/, () => askedAgain({ visibility: 'private' })],
  ['the store asked again is private', 'an error\'s words with status 200', /^STORE_UNREACHABLE: .*an incomplete answer/, () => askedAgain({ message: 'Server Error' })],
  ['the store asked again is private', 'it says public', /^STORE_UNREACHABLE: .*no longer private/, () => askedAgain({ private: false, visibility: 'public' })],
  ['the store met GitHub\'s limit', 'a hidden store, whose words speak of a limit', /could not be read \(404\)\. Choose a private repository/, () => storeSays(404, 'rate limit')],
  ['the store met GitHub\'s limit', 'no right to read it, with requests left', /could not be read \(403\)\. Choose a private repository you can write to in \S+\.json\.(?!.*again)/, () => storeSays(403, 'Must have admin rights', { 'x-ratelimit-remaining': '12' })],
  ['the store met GitHub\'s limit', 'not signed in, with a time to come back', /could not be read \(401\)\. Choose a private repository/, () => storeSays(401, 'Bad credentials', { 'retry-after': '5' })],
  ['the store met GitHub\'s limit', 'its second limit, in capitals', /limit on requests, HTTP 403\)/, () => storeSays(403, 'Secondary Rate Limit')],
  ['a default branch was read', 'an object in its place', /^RIGHTS_UNREAD: /, () => text(reading(`repos/${REPO}`, 2, branchOf({ name: 'main' })))],
  ['a default branch was read', 'a text of blanks', /^RIGHTS_UNREAD: /, () => text(reading(`repos/${REPO}`, 2, branchOf('  ')))],
  ['a default branch was read', 'left out, with the owner\'s words that it stopped', /^RIGHTS_UNREAD: /, () => text(reading(`repos/${REPO}`, 2, branchOf(undefined)), STOPPED)],
  ['a default branch was read', 'left out, and the sweep refused too', /^RIGHTS_UNREAD: /, () => text(answered(reading(`repos/${REPO}`, 2, branchOf(undefined)), call => call.path.includes('/actions/'), BAD.refused))],
  ['a default branch was read', 'another name than main', /^claimed: /, () => text(reading(`repos/${REPO}`, 2, branchOf('trunk')))],
  ['a failed read is left without "again"', 'GitHub\'s own words name a 404', /failed \(502\): upstream \(404\)\. Run the same command again\.$/, () => first(502, 'upstream (404)')],
  ['a failed read is left without "again"', 'GitHub\'s limit at the first read', /rate limit exceeded\. Run the same command again\.$/, () => first(403, 'API rate limit exceeded')],
  ['a failed read is left without "again"', 'GitHub\'s limit at the store\'s branch', /could not be read \(403\)\. Run the same command again\.$/, () => text(reading(`repos/${STORE_REPO}/branches/main`, 1, () => ({ status: 403, json: { message: 'API rate limit exceeded' } })))],
  ['a failed read is left without "again"', 'GitHub\'s limit as the new record is read back', /could not be read \(HTTP 403\)\. No claim was made\. Run the same command again\.$/, () => { const fx = fixture(); let posted = false; fx.github.intercept(call => { if (POSTS(call)) posted = true; return posted && call.method === 'GET' && /issues\/comments\/\d+$/.test(call.path) ? { status: 403, json: { message: 'API rate limit exceeded' } } : undefined; }); return text(fx); }],
  ['a failed read is left without "again"', 'a repository GitHub says this account may not read', /failed \(403\): Resource not accessible$/, () => first(403, 'Resource not accessible')],
  ['a failed read is left without "again"', 'a repository this account cannot see', /failed \(404\): Not Found$/, () => first(404, 'Not Found')],
  ['a failed read is left without "again"', 'a store branch that is not there', /could not be read \(404\)\.$/, () => text(reading(`repos/${STORE_REPO}/branches/main`, 1, GONE))],
);
// A last holder that took over as `owner`, then wrote the state once for each of `after`: the account GitHub names, or null for none.
// The commits before its record are `before`'s, its claim's own is `claim`'s; `change` alters a commit as GitHub lists it, `record` its record.
const THIRD = 'third-account';
function wrote(backend, after, { before = 'owner', claim: claimed = 'owner', change = row => row, record = null } = {}) {
  const fx = fixture({ backend });
  const first = fx.takeover([], { session: HOLDER });
  assert.equal(first.error, null, first.error?.message);
  fx.recordOf = fx.records().at(-1).id;
  const made = Date.parse(fx.github.route('GET', `repos/${REPO}/issues/comments/${fx.recordOf}`).json.created_at);
  fx.wait(1);
  const claimedAt = fx.github.clock;
  const writes = after.map(login => {
    fx.wait(1);
    fx.aside(() => fx.other().mutate('parent', 421, { writer: { session: HOLDER, prefix: 'INT-TK421-' }, change: doc => { doc.private.note = `at ${fx.github.clock}`; return doc; } }));
    return { at: fx.github.clock, login };
  });
  fx.wait(12);
  fx.github.intercept(call => {
    if (call.method !== 'GET') return undefined;
    if (record && isRecord(fx)(call)) return record(fx.github.route(call.method, call.path, call.body));
    if (!/\/commits\?/.test(call.path)) return undefined;
    const answer = fx.github.route(call.method, call.path, call.body);
    return { ...answer, json: answer.json.map(row => {
      const at = Date.parse(row.commit.committer.date);
      const login = at > claimedAt ? writes.find(write => write.at >= at).login : at >= made ? claimed : before;
      return change({ ...row, author: login && { login } }, at < made, made);
    }) };
  });
  return fx;
}
const dated = date => (row, older) => (older ? { ...row, commit: { ...row.commit, committer: { ...row.commit.committer, date } } } : row);
const sinceRecord = (after, options) => ['store', 'branch'].map(backend => {
  const fx = wrote(backend, after, options), dry = fx.dry([], { session: NEW }), run = fx.takeover([], { session: NEW });
  assert.deepEqual(holdsOf(dry), run.error ? [run.error.code] : [], 'the dry run says what the real one does');
  return run.error ? `${run.error.code}: ${run.error.message}` : 'claimed';
}).join('\n');
const HELD = /^ACCOUNT_MISMATCH: [^\n]* writes as third-account, [^\n]*\nACCOUNT_MISMATCH: [^\n]* writes as third-account, [^\n]*$/;
const EARLIER = { before: THIRD, claim: null };
BREAKS.push(
  ['the newest account that wrote since the record counts', 'plain', HELD, () => sinceRecord([THIRD, null])],
  ['the newest account that wrote since the record counts', 'a second account beside it', HELD, () => sinceRecord(['owner', THIRD, null])],
  ['the newest account that wrote since the record counts', 'a second commit', HELD, () => sinceRecord([THIRD, THIRD, null, null])],
  ['the newest account that wrote since the record counts', 'the record\'s read failed', HELD, () => sinceRecord([THIRD, null], { before: null, claim: null, record: BAD.refused })],
  ['an older commit counts for the controller before', 'the record refused, so nothing says which is older', HELD, () => sinceRecord([], { ...EARLIER, record: BAD.refused })],
  ['an older commit counts for the controller before', 'the record names no time', HELD, () => sinceRecord([], { ...EARLIER, record: answer => ({ ...answer, json: { ...answer.json, created_at: null } }) })],
  ['an older commit counts for the controller before', 'the commit names no time', HELD, () => sinceRecord([null], { ...EARLIER, change: dated(null) })],
  ['an older commit counts for the controller before', 'both of the same second', HELD, () => sinceRecord([], { ...EARLIER, change: (row, older, made) => dated(new Date(made).toISOString())(row, older) })],
);
for (const [place, input, right, run] of BREAKS) test(`break list: ${place}: ${input}`, () => { assert.match(run(), right); });

test('an account that only commits older than the last holder\'s record name is of the controller before it, and holds nothing', () => {
  for (const after of [[], [null, null], ['owner']]) assert.equal(sinceRecord(after, EARLIER), 'claimed\nclaimed', JSON.stringify(after));
  // The newest account named since the record is the last holder's, also where the record itself names none.
  assert.equal(sinceRecord([THIRD, 'owner', null]), 'claimed\nclaimed');
  const nobody = answer => ({ ...answer, json: { ...answer.json, user: null } });
  assert.equal(sinceRecord(['owner', null], { ...EARLIER, record: nobody }), 'claimed\nclaimed');
  assert.match(sinceRecord([null], { before: 'owner', claim: null, record: nobody }), /^ACCOUNT_UNREAD: [^\n]*\nACCOUNT_UNREAD: /, 'one before the record names nobody');
  assert.match(sinceRecord(['owner', THIRD]), HELD);
});

// What a rule that counts every account since would hold for good: the newest commit names this one, only an older one another.
test('the account the newest state commit names may take over, also where the last holder\'s record was not read, is gone or was never left', () => {
  const shapes = { ...BAD, gone: GONE, 'refused with 403': () => ({ status: 403, json: { message: 'x' } }), 'a list': json([]), 'a web page': json('<html>') };
  for (const backend of ['store', 'branch']) for (const words of [[], STOPPED, MAY]) {
    for (const [shape, record] of Object.entries(shapes)) {
      assert.equal(said(wrote(backend, [], { before: THIRD, record }).takeover(words, { session: NEW })), 'claimed', `${backend}, ${shape}, ${words.length} words`);
    }
    // None was ever left: the last holder holds the parent from before the takeover records.
    const fx = fixture({ backend });
    fx.wait(61);
    let first = true;
    fx.github.intercept(call => {
      if (call.method !== 'GET' || !/\/commits\?/.test(call.path)) return undefined;
      const answer = fx.github.route(call.method, call.path, call.body);
      first = true;
      return { ...answer, json: answer.json.map(row => { const login = first ? 'owner' : THIRD; first = first && !/^programme[ -]state: /.test(row.commit.message); return { ...row, author: { login } }; }) };
    });
    assert.equal(said(fx.takeover(words, { session: NEW })), 'claimed', `${backend}, none was ever left, ${words.length} words`);
  }
});

test('where no time shows that an account is of the controller before, the hold says so and what to do', () => {
  const held = record => sinceRecord([], { ...EARLIER, record }).split('\n')[0];
  assert.match(held(BAD.refused), / Sign in as third-account\. But its takeover record \(comment \d+\) was not read \(HTTP 502\), so third-account may be of the controller before it: run the same command again first\.$/);
  assert.match(held(GONE), / But its takeover record \(comment \d+\) was not read \(it is gone\), so third-account may be of the controller before it\.$/);
  assert.doesNotMatch(sinceRecord([THIRD, null]), / But /);
});

// ---- the siblings --------------------------------------------------------------------------------
// The same mistake where the same kind of thing is read elsewhere: an answer that is not whole, and a copy that was not used.
// The evidence store's own check is in toolkit-store.test.cjs.
test('an archive comment whose answer was cut off or empty is a failed read, never a comment that is gone', () => {
  const read = answer => { try { return new state.ProgrammeGraphReader({ transport: { request: () => answer }, repository: REPO }).archiveComment(7); } catch (error) { return error.message; } };
  for (const bad of [BAD['cut off'], BAD.empty, json('x')]) assert.match(read(bad()), /^Reading an archive comment failed: GitHub's answer came back incomplete\. .*run the same command again\.$/);
  assert.equal(read(GONE()), null);
  assert.deepEqual(read({ status: 200, json: { id: 7 } }), { id: 7 });
});

test('the owner\'s change in the governance table names a stored copy that was not used, and says nothing of one where there is none', () => {
  const { LiveLanes } = require('../scripts/toolkit-governance-lanes.cjs');
  const { ownerSettings } = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs');
  const line = text => {
    const fx = withCopy(text), home = { repositoryId: 'repo-id-acme-app', registryOptions: { testOnly: true, stateDirectory: temporary() }, app: 'claude-code' };
    return new LiveLanes({ registryOptions: home.registryOptions, environment: {}, settingsMaker: () => ownerSettings({ transport: fx.github, binding: fx.binding, settingsHome: home }) })
      .set({ repository_id: home.repositoryId, repository: REPO, root: '.' }, { liveLanes: 4, said: 'four here' }).line;
  };
  for (const text of ['', '# Notes\n', copyOf(undefined, 'acme/other')]) assert.match(line(text), /nothing running is stopped\. Beside that, the evidence store holds a copy of them at \S+ that was not used: .*; it was left as it is\.$/);
  for (const text of [null, copyOf()]) assert.match(line(text), /nothing running is stopped\.$/);
});

const ACCOUNT_BLANK = 'what they said about this account, in their words', STOP_BLANK = 'the owner\'s answer, in their words';
test('what is left of a printed blank is never taken as the owner\'s words', () => {
  for (const words of [ACCOUNT_BLANK.slice(0, -2), ACCOUNT_BLANK.slice(0, -6), 'what they said about this', 'in their words', STOP_BLANK.replaceAll('\'', '\u02bc'), `${ACCOUNT_BLANK} ${ACCOUNT_BLANK}`, `${STOP_BLANK}, ${ACCOUNT_BLANK}`]) {
    assert.match(spoken(words), /^USAGE: --owner-account holds the words Toolkit printed as a blank/, words);
  }
});

test('a long text of blank upon blank with a word behind it is judged at once', () => {
  const { isBlank } = require('../scripts/toolkit-own-words.cjs');
  for (const [first, again] of [['your words', ' in their words your reply'], ['your words about ', 'th0 words your reply about '], ['what they said', ' in their words what they said'], ['what they said in their', ' words what they said in their']]) {
    const started = Date.now();
    assert.equal(isBlank(`${first}${again.repeat(28)} yes: go on`), false);
    isBlank(`${first}${again.repeat(5000)}`);
    assert.ok(Date.now() - started < 5000, `${first}: ${Date.now() - started} ms`);
  }
  assert.equal(isBlank('in their words '.repeat(5000)), true);
  assert.deepEqual(['', ' ', '!', 'yes'].map(isBlank), [false, false, false, false]);
});

test('the owner\'s own words that are close to the printed blank are taken as theirs', () => {
  for (const words of ['they said yes about this account', 'what they said about this account: it may take over', 'the owner said this account may take over', 'in their words: go ahead with this one',
    'what they said about this account is right: it may take over', 'this account, yes', 'yes, this account may take over', 'what they said about this account, in their words, was yes', 'the words of the owner: yes', 'yes to what they said about this account',
    'my answer about this account is yes', 'what I said about this account yesterday stands', 'their answer was yes', 'what the owner said about the old chat: it stopped', 'reply: go on']) {
    assert.match(spoken(words), /^claimed/, words);
  }
});
