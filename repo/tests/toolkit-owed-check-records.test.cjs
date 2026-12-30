'use strict';

// Rows that wait on a person, a reply or a live step, at a controller's turn end (#1808 row 392): once an owner record or
// the result of the owner's test is posted on their task, the turn that posted it names them. Before, they came back a day
// after their last check, though the word they waited for was there.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { NOW, HOUR, iso, finding, fixture, GREEN_RUN, sectionOf } = require('./support/owed-check-fixture.cjs');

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
// The same task with its rows set by the `rows` command: its page draws them as a table, one box added under it by hand.
const path = require('node:path');
const RECONCILER = path.resolve(__dirname, '../../skills/github-program-reconciler/scripts');
function set(texts, waits = []) {
  const { rowsTableBody } = require(path.join(RECONCILER, 'programme-rows.cjs')), { renderBlock } = require(path.join(RECONCILER, 'programme-state.cjs'));
  const items = texts.map((text, i) => ({ id: i + 1, slice: i % 2 ? 'S1 api' : 'You', text, waits: waits[i] || [] }));
  return { rows: { record: '1', set_at: iso(NOW - 90 * HOUR), taken: null, items }, body: rows => `# TASK\n\n${renderBlock(rowsTableBody(rows, { repository: 'a/b', task: 30 }), '9.9.9', 'ROWS')}\n\n## DONE WHEN\n\n- [ ] A box added by hand.\n` };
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

test('red-first (row 406): a record with a blank line between its topic and the --- names the rows too', t => {
  assert.match(said(world(t, { post: DECIDED.replace('\n---', '\n\n---') }).run()), LISTED);
});

// Beside this one, since a check that is stuck cannot be stopped from within; the two minutes are for a computer at full load.
test('red-first: a refresh and a turn end get past a stranger\'s comment that repeats itself', () => {
  const RUN = `
    const done = [], path = require('node:path'), support = name => require(path.join(process.argv[1], name));
    const BODIES = [' SUPERSEDES=a_', '_'].map((unit, i) => 'INT-TK421-77 OWNER-DECISION' + (i ? ' SUPERSEDES=' : '') + unit.repeat(65000 / unit.length) + '!').concat('INT-TK421-77 OWNER-DECISION: a?' + '\u201c'.repeat(65000));
    const { MINUTE, TASK, world } = support('row-checks-fixture.cjs'), { NOW, HOUR, iso, fixture } = support('owed-check-fixture.cjs');
    const fx = world(), passer = { association: 'NONE', login: 'passer' }; fx.look(); fx.confirm('1-3', 'person'); fx.look();
    for (const body of BODIES) { fx.later(MINUTE); fx.github.addComment(TASK, { body, createdAt: fx.now(), ...passer }); }
    console.log('refresh: ' + (fx.look() ?? 'left alone'));
    try {
      const turn = fixture({ after: run => done.push(run) }).controller().writeTranscript().desktop();
      turn.github.addIssue(30, { body: '# TASK\\n\\n## DONE WHEN\\n\\n- [ ] **1.** One.\\n' });
      for (const body of BODIES) turn.github.addComment(30, { body: body.replace('INT-TK421-', 'INT-FX'), createdAt: iso(NOW - HOUR), ...passer });
      turn.rowWaits = { 30: [{ at: iso(NOW - 5 * HOUR), waits: 'person', rows: [[1, '${digest('One.')}']] }] };
      const said = turn.net([]).run(), text = said.output?.reason || said.output?.systemMessage || '';
      console.log('turn end: ' + (/a record was posted/.test(text) ? 'listed' : 'left alone'));
    } finally { for (const run of done.reverse()) run(); }`;
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const { stdout, stderr } = require('node:child_process').spawnSync(process.execPath, ['-e', RUN, path.join(__dirname, 'support')], { encoding: 'utf8', timeout: 120000, env });
  assert.match(stdout, /^refresh: left alone\nturn end: left alone\n/, stderr);
});

test('(row 408) a finding shown before and answered since is not listed again beside a record that comes later', t => {
  const idle = { code: 'TASK_IDLE', issue: 7, state: 'new', changed_at: iso(NOW - 5 * HOUR) }, fx = world(t, { post: null });
  const { source, head, first_seen, ...cached } = finding(idle);
  fx.net([cached]).parent([idle]);
  assert.match(said(fx.run()), /TASK_IDLE on #7/, 'shown once');
  fx.parent([{ ...idle, state: 'disposed' }]);
  fx.github.addComment(30, { body: DECIDED, createdAt: iso(NOW - HOUR) });
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  assert.match(said(result), LISTED);
  assert.doesNotMatch(said(result), /TASK_IDLE/);
});

test('red-first (M4): a record behind one that was acknowledged names the rows again', t => {
  const fx = world(t, { at: NOW - HOUR });
  const heard = news => { for (const group of fx.rowWaits[30]) if (group.waits !== 'build') group.news = iso(news); return fx.net([]).run(); };
  assert.doesNotMatch(JSON.stringify(heard(NOW - HOUR)), /answer may be there/, 'the record that brought them back is known');
  assert.match(said(heard(NOW - 2 * HOUR)), LISTED, 'a newer one is not');
});

test('red-first (M5): rows drawn as a table are read as the refresh keeps them, with the box under them', t => {
  const { openRows, TaskChecks } = require(path.join(RECONCILER, 'programme-row-checks.cjs')), pageRows = require(path.join(RECONCILER, 'programme-rows.cjs'));
  const { rows, body } = set(['The owner confirms the price', 'The page a|b shows C:\\new, waits for nobody', 'The site is live'], [['#31', 'S1 api'], [], ['#31']]);
  const page = body(rows), fx = world(t, { body: page });
  const kept = openRows({ body: page, doc: { private: { rows } }, pageRows });
  assert.deepEqual(openRows({ body: page, doc: null, pageRows }).rows, kept.rows, 'the page alone gives the words the document holds');
  const checks = new TaskChecks({ rows: kept.rows, stored: [], created: iso(NOW - 90 * HOUR), now: iso(NOW - 5 * HOUR) });
  checks.confirm(checks.rows, { waits: 'person', note: 'the owner knows' });
  fx.rowWaits = { 30: checks.stored().map(({ at, waits, rows: list }) => ({ at, waits, rows: list })) };
  const result = fx.net([]).run();
  assert.match(said(result), /- #30: rows 1, 2, 3 and 1 open row with no number \(a record was posted at /, JSON.stringify(result));
  const other = world(t, { body: page.replace('confirms the price', 'confirms the date') });
  other.rowWaits = fx.rowWaits;
  assert.match(JSON.stringify(other.net([]).run()), /Not checked live: whether a record was posted for the rows that wait on somebody \(#30\)/, 'other words than the check was about are said, not guessed');
});

test('red-first (L2): the record read comes after the check whether a listed finding was answered since, and asks only for what is new', t => {
  const fx = world(t), asked = [], real = fx.github;
  for (let i = 0; i < 70; i += 1) real.addComment(30, { body: `Old note ${i}`, createdAt: iso(NOW - 9 * HOUR + i * 1000) });
  fx.net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  fx.deps.landingTransport = { request: (method, route, body, ...rest) => {
    asked.push(/rowRecords/.test(body?.query || '') ? 'records' : /parent-/.test(`${route}${body?.query || ''}`) ? 'parent' : 'other');
    const answer = real.request(method, route, body, ...rest);
    if (asked.at(-1) === 'records') fx.brought = Object.values(answer.json.data.repository)[0].timelineItems.nodes.length;
    return answer;
  } };
  assert.match(said(fx.run()), LISTED);
  assert.ok(asked.includes('parent'), asked.join());
  assert.equal(asked.at(-1), 'records', asked.join());
  assert.equal(fx.brought, 1, 'only the comment since the check');
});

test('free lanes are offered in the order lanes are taken beside such a record, also when the record read fails', t => {
  for (const fails of [false, true]) {
    const fx = world(t), asked = [], real = fx.github;
    fx.lanes = { in_use: 1, chores: { items: [], count: 0 }, held: [], builds: [], picks: [{ issue: 9, pr: 90, group: 0 }, { issue: 11, pr: null, group: 1 }, { issue: 6, pr: null, group: 2 }] };
    fx.deps.liveLanes = () => 3;
    real.mainContexts = GREEN_RUN;
    fx.net([]).deps.landingTransport = { request: (method, route, body, ...rest) => {
      asked.push(/rowRecords/.test(body?.query || '') ? 'records' : 'other');
      return fails && asked.at(-1) === 'records' ? { status: 502, json: null, headers: {} } : real.request(method, route, body, ...rest);
    } };
    const result = fx.run();
    assert.match(sectionOf(result, 'Free lanes to fill (read live from GitHub)'), /1 lane free \(1 in use, cap 3, and PR #90 of #9 lands first\): fill in the order lanes are taken: #11 \(/, JSON.stringify(result));
    assert.equal(asked.at(-1), 'records', asked.join());
    assert.match(said(result), fails ? /Not checked live: whether a record was posted/ : LISTED);
  }
});

test('what no such record is, or what it no longer concerns, names nothing', t => {
  for (const [what, options] of Object.entries({
    'no comment': { post: null },
    'an ordinary comment': { post: 'The owner decision is still open.' },
    'the controller\'s request for a decision': { post: 'Question: the price\n---\nStill waiting for the OWNER-DECISION on this (INT-FX77 left it open).' },
    'a quoted decision': { post: 'Note: so far\n---\n> INT-FX77 (OWNER-DECISION)\n>\n> The price is decided later.' },
    'a review that names one': { post: 'Review: PR 61\n---\nPASS, read against OWNER-DECISION INT-FX77.' },
    'a decision taken back': { post: 'Correction: the price\n---\nNot an OWNER-DECISION after all: INT-FX77 is withdrawn.' },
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
  const gate = fixture(t).brief('Fix the typo.').writeTranscript().desktop();
  gate.github.addIssue(30, { body: page(row(1, TEXTS[0])) });
  gate.rowWaits = { 30: [{ at: iso(NOW - 5 * HOUR), waits: 'person', rows: [[1, digest(TEXTS[0])]] }] };
  gate.net([]);
  assert.equal(asked(gate), 0);
});
