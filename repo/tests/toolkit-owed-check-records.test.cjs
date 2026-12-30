'use strict';

// Rows that wait on a person, a reply or a live step, at a controller's turn end (#1808 row 392): once an owner record or
// the result of the owner's test is posted on their task, the turn that posted it names them. Before, they came back a day
// after their last check, though the word they waited for was there.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { NOW, HOUR, iso, fixture } = require('./support/owed-check-fixture.cjs');

const DECIDED = 'Order of work\n---\nINT-FX77 (OWNER-DECISION)\n\nThe price stays.';
const row = (n, text, box = ' ') => `- [${box}] **${n}.** ${text}`;
const TEXTS = ['The owner confirms the price.', 'Build the page.', 'The live site shows it.'];
const digest = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
const page = (...rows) => `# TASK\n\n## DONE WHEN\n\n${rows.join('\n')}\n`;

// Task #30 with rows 1 (a person), 2 (to be built) and 3 (a live step), checked five hours ago.
function world(t, { body = page(...TEXTS.map((text, i) => row(i + 1, text))), checked = NOW - 5 * HOUR, post = DECIDED, at = NOW - HOUR, extra = {} } = {}) {
  const fx = fixture(t).controller().writeTranscript().desktop();
  fx.github.addIssue(30, { body });
  if (post) fx.github.addComment(30, { body: post, createdAt: iso(at), ...extra });
  const group = (waits, n) => ({ at: iso(checked), waits, rows: [[n, digest(TEXTS[n - 1])]] });
  fx.rowWaits = { 30: [group('person', 1), group('build', 2), group('live', 3)] };
  return fx.net([]);
}
const said = result => result.output?.reason || result.output?.systemMessage || '';
const LISTED = /Rows whose answer may be there: a record was posted on their task \(read live from GitHub\) \(1\):\n- #30: rows 1, 3 \(a record was posted at /;

test('red-first: a record posted this turn names the rows that wait on somebody, once as a stop', t => {
  const fx = world(t), first = fx.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(said(first), LISTED);
  assert.match(said(first), /row-write --issue <n> --confirm <rows> --waits <person\|reply\|live>/);
  assert.equal(fx.run().outcome, 'SHOWN', 'the same record again stops nothing');
  assert.match(said(world(t, { post: 'OWNER-UAT-RESULT: PR #60 PASSED\n---\nIt works.' }).run()), LISTED, 'the result of the owner\'s test');
});

test('what no such record is, or what it no longer concerns, names nothing', t => {
  for (const [what, options] of Object.entries({
    'no comment': { post: null },
    'an ordinary comment': { post: 'The owner decision is still open.' },
    'an account that cannot write here': { extra: { association: 'NONE', login: 'ghost' } },
    'a record from before the check': { at: NOW - 6 * HOUR },
    'both rows ticked since': { body: page(row(1, TEXTS[0], 'x'), row(2, TEXTS[1]), row(3, TEXTS[2], 'x')) },
  })) assert.doesNotMatch(JSON.stringify(world(t, options).run()), /answer may be there/, what);
  const closed = world(t);
  closed.github.issues.get(30).state = 'closed';
  assert.doesNotMatch(JSON.stringify(closed.run()), /answer may be there/, 'a closed task');
});

test('a read that fails, a page that cannot be read and an older cache are said, never taken as no record', t => {
  const NOTE = /whether a record was posted for the rows that wait on somebody/;
  const refused = world(t);
  refused.github.rowRecordsRefused = true;
  assert.match(said(refused.run()), NOTE);
  const gone = world(t);
  gone.github.issues.delete(30);
  assert.match(said(gone.run()), NOTE);
  const unread = world(t, { extra: { association: 'NONE', login: 'someone' } });
  assert.match(said(unread.run()), NOTE, 'who wrote it could not be told');
  const many = world(t);
  for (let i = 0; i < 60; i += 1) many.github.addComment(30, { body: `Note ${i}`, createdAt: iso(NOW - HOUR / 2 + i * 1000) });
  assert.match(said(many.run()), NOTE, 'more comments since the check than one read brings');
  const older = world(t), { cacheFile } = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const file = cacheFile(older.repository, { home: older.home }), fs = require('node:fs');
  const drop = () => { const { row_waits: _gone, ...value } = JSON.parse(fs.readFileSync(file, 'utf8')); fs.writeFileSync(file, JSON.stringify(value)); };
  drop();
  const quiet = older.run();
  assert.notEqual(quiet.outcome, 'BLOCK', 'the next refresh reads it, so it stops no turn alone');
  older.net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  drop();
  assert.match(said(older.run()), /rows waiting on somebody were not checked for a new record/, 'said in a stop something else makes');
});

test('a chat that is not the controller\'s, and a controller with no such row, read nothing', t => {
  const asked = fx => { let count = 0; const real = fx.github; fx.deps.landingTransport = { request: (method, route, body, ...rest) => { if (/rowRecords/.test(body?.query || '')) count += 1; return real.request(method, route, body, ...rest); } }; fx.run(); return count; };
  assert.equal(asked(world(t)), 1);
  const none = world(t); none.rowWaits = {}; none.net([]);
  assert.equal(asked(none), 0);
  const gate = fixture(t).brief('Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\nTask 12').writeTranscript().desktop();
  gate.github.addIssue(30, { body: page(row(1, TEXTS[0])) });
  gate.rowWaits = { 30: [{ at: iso(NOW - 5 * HOUR), waits: 'person', rows: [[1, digest(TEXTS[0])]] }] };
  gate.net([]);
  assert.equal(asked(gate), 0);
});
