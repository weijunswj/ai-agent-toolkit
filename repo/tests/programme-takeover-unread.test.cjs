'use strict';

// What a takeover says of a read that failed, came back cut off, or came back whole and of no use, through the real command:
// it names it and what it did instead, and never takes it for "there is none". Red on the parent of the change, each for its
// own reason: an unread record of the last holder counted as "no account" and the takeover claimed.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { fixture, state, wroteNothing, REPO, STORE_REPO, NEW } = require('./programme-takeover-fixture.cjs');

const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const temporary = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takeover-unread-')); temps.push(dir); return dir; };

// One answer in place of the whole one.
const LATE = Object.assign(() => { throw new state.ProgrammeError('GH_FAILED', 'gh ran out of time', { timed_out: true }); }, { late: true });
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
      assert.match(run.error.message, /^Nothing says which account the old controller writes as: its takeover record \(comment \d+\) (?:was not read \((?:HTTP 502|an incomplete answer)\)|is gone|names no account), and (?:the state commits read do not name it|the state commits were not read \(HTTP 502\))\. /);
      assert.match(run.error.message, /Nothing was claimed\. Run the same command again first: .* sign in with the account it wrote as; .* ask the owner .* --owner-stop and --owner-account\.$/);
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
  assert.match(ask.options[1].then, /run this dry run again.* or sign in with the account it wrote as/);
  const run = fx.takeover(MAY, { session: NEW });
  assert.equal(run.error, null, run.error?.message);
  assert.match(fx.records().at(-1).body, /; old writer stopped: the owner said "it stopped"; its account was not read, and the owner said "yes, the new account may take over"; its last own write is /);
  // An account that was read is never said to be unread, whatever the line holds.
  const read = second({ login: null });
  assert.equal(read.takeover(MAY, { session: NEW }).error, null);
  assert.doesNotMatch(read.records().at(-1).body, /its account was not read|new account may/);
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

module.exports = { LATE, temporary };
