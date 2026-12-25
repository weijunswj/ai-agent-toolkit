'use strict';

// The break list of #1808 row 325: every place in the change that lets a record count, passes one over, takes two
// accounts or two answers as one, or skips something, each with inputs that meet its condition as coded and must still be
// refused, asked or said. `expected` was written before the run. Run against an older source with A2A_SOURCE_ROOT.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { MINUTE, ROOT, SCRIPTS, TASK, fixture, landed, sha, state } = require('./support/stale-findings-fixture.cjs');
const { fixture: trainFixture } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');
const G2_STAMP = 'Route: host-verified opus-5.6/xhigh pin=owner-claude/opus';
const G1_STAMP = 'Route: host-verified opus-5.6/high pin=owner-claude/BUILDER';
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const load = name => require(path.join(SCRIPTS, name));
const tool = name => require(path.join(ROOT, 'repo/scripts', name));

const REPOSITORY = 'acme/app';
const HOUR = 60 * MINUTE;
const HEAD = sha(60);
const at = n => new Date(Date.parse('2026-12-02T00:00:00Z') + n * MINUTE).toISOString();
// A stopped read as one word, whatever it is stopped by.
const said = run => { try { return run(); } catch (error) { return error.code === 'WRITER_UNREAD' || /collaborators\/\S+ failed/.test(error.message) ? 'unread' : `${error.code || error.name}: ${error.message}`; } };

// People by name: [association the App reads, permission here].
const PEOPLE = { quiet: ['CONTRIBUTOR', 'write'], second: ['NONE', 'admin'], passer: ['CONTRIBUTOR', 'read'], other: ['NONE', 'none'], failed: ['CONTRIBUTOR', 502], down: ['NONE', 503], owner: ['OWNER', 502] };
const by = name => ({ login: name, association: PEOPLE[name][0] });
const permit = (github, more = {}) => { for (const [login, [, permission]] of Object.entries(PEOPLE)) github.permissions.set(login, permission); for (const [login, permission] of Object.entries(more)) github.permissions.set(login, permission); return github; };
const asked = github => github.calls.filter(call => /\/collaborators\//.test(call.path)).length;

// ---- verdicts, read back through the programme's reader ----

const line = (word, tier = 'NORMAL') => `Toolkit-G2: ${word} ${HEAD} tier=${tier}\nRoute: host-verified`;
function reviewed(comments, permissions) {
  const github = permit(new FakeGitHub({ repository: REPOSITORY }), permissions);
  github.addPr(60, { head: HEAD, branch: 'task/60', body: `Refs #${TASK}` });
  comments.forEach(([word, who, edited = null], index) => {
    const id = github.addComment(60, { body: line(word), createdAt: at(index), ...(typeof who === 'string' ? by(who) : who) });
    if (edited) github.comments.get(id).updated_at = edited;
  });
  const reader = new state.ProgrammeGraphReader({ transport: github, repository: REPOSITORY });
  return { github, reader, read: () => said(() => load('g2-verdict.cjs').newestVerdict(reader.prComments([60]).get(60))?.verdict ?? 'none') };
}
const verdict = (comments, permissions) => reviewed(comments, permissions).read();
// One comment as given, straight to the verdict reader.
const direct = comment => said(() => load('g2-verdict.cjs').newestVerdict([{ body: line('PASS'), created_at: at(1), ...comment }])?.verdict ?? 'none');

// ---- refresh passes ----

const rowsRecord = (rows, id = 7) => `Task ${TASK} rows\n---\nINT-TK421-${id}: PR #60 is in\n\nRows: ${rows}`;
function merged(numbers = [60], body = `Refs #${TASK}`) {
  const fx = fixture();
  permit(fx.github);
  for (const number of numbers) fx.openPr(number, body);
  for (const number of numbers) fx.merge(number);
  fx.say = (name, text, issue = TASK) => { fx.later(MINUTE); return fx.github.addComment(issue, { body: text, createdAt: fx.now(), ...by(name) }); };
  return fx;
}
const finding = fx => { const entry = fx.raised('ROWS_UNTICKED'); return entry ? `${entry.diagnostics.list.map(fact => fact.pr).sort().join(',')}${entry.diagnostics.notes ? ` ${entry.diagnostics.notes.map(note => note.why).join(',')}` : ''}${entry.diagnostics.comments ? ' unread' : ''}` : 'clear'; };
const records = (says, numbers) => { const fx = merged(numbers); for (const [name, text] of says) fx.say(name, text); return finding(fx); };

// Task #30 closed as completed with every row open on its page, its pull request merged; what a record then does.
function closed(says) {
  const fx = merged();
  fx.pass();
  for (const [name, text] of says) fx.say(name, text);
  Object.assign(fx.github.issues.get(TASK), { state: 'closed', state_reason: 'completed', closed_at: fx.now() });
  fx.later(MINUTE); fx.pass(); fx.later(MINUTE); fx.pass();
  return fx.github.issues.get(TASK).state;
}

// Task #30 done, closed with its story and a day old: whether its page was frozen.
function frozen(says, { verdictBy = null } = {}) {
  const fx = fixture({ page: '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [x] 1. One\n\nNearest child: none, a new area.\n' });
  permit(fx.github);
  fx.openPr(60, `Refs #${TASK}\n\nRows #${TASK}: 1`);
  fx.pass(); fx.merge(60); fx.later(MINUTE); fx.pass();
  if (verdictBy) { fx.later(MINUTE); fx.github.addComment(60, { body: line('PASS'), createdAt: fx.now(), ...by(verdictBy) }); }
  fx.patch(doc => { doc.lifecycle = 'DONE'; doc.completed_at = fx.now(); });
  Object.assign(fx.github.issues.get(TASK), { state: 'closed', state_reason: 'completed', closed_at: fx.now() });
  for (const [name, text] of says) { fx.later(MINUTE); fx.github.addComment(TASK, { body: text, createdAt: fx.now(), ...by(name) }); }
  for (const hours of [1, 25, 1, 1]) { fx.later(hours * HOUR); fx.pass(); }
  return load('programme-freeze.cjs').markOf(fx.github.issues.get(TASK).body) ? 'frozen' : 'left';
}
const STORY = '<!-- toolkit-closing kind=story -->\nPlan in short: one page.\n\nIt shipped.';

// Our own account's verdict on the merged pull request of a gate, as the App reads its comment.
const gate = (word, permission, extra = {}) => {
  const fx = landed({ word: null });
  fx.github.permissions.set('owner', permission);
  fx.github.addComment(60, { body: line(word), createdAt: '2026-12-20T00:30:00Z', association: 'CONTRIBUTOR', ...extra });
  return fx.left();
};

// ---- the owner's test result ----

const RESULT = (word, pr = 60) => `OWNER-UAT-RESULT: PR #${pr} ${word}\n---\nDone.`;
function release(says) {
  const github = permit(new FakeGitHub({ repository: REPOSITORY }));
  github.addIssue(TASK);
  says.forEach(([name, body], index) => github.addComment(TASK, { body, createdAt: at(index), ...by(name) }));
  const guard = new (load('issue-closure.cjs').IssueClosureGuard)({ transport: github, repository: REPOSITORY });
  return said(() => [...guard.recordedPasses(REPOSITORY, TASK, [[60, at(-9)], [61, at(-9)]], guard.budget())].join(',') || 'none');
}

// ---- decisions ----

const DECISION = (id = 9) => `OWNER-DECISION\n---\nINT-TK421-${id} OWNER-DECISION: keep it open`;
function decided(says) {
  const github = permit(new FakeGitHub({ repository: REPOSITORY }));
  github.addIssue(TASK);
  says.forEach(([name, body], index) => github.addComment(TASK, { body, createdAt: at(index), ...by(name) }));
  const reader = new state.ProgrammeGraphReader({ transport: github, repository: REPOSITORY });
  const facts = new (load('programme-blockers.cjs').BlockerFacts)({ request: (...args) => github.request(...args), repository: REPOSITORY, prefix: 'INT-TK421-',
    history: load('decision-history.cjs'), readComments: n => reader.comments(n), stops: state.STOPS_PASS, pageRows: load('programme-rows.cjs').pageRows });
  return { true: 'yes', false: 'no', undefined: 'unread' }[String(facts.ownerSince(TASK, '2026-12-01'))];
}
// What `status` says of the task's newest owner record.
function status(says) {
  const fx = fixture();
  permit(fx.github);
  for (const [name, body, issue = TASK] of says) { fx.later(MINUTE); fx.github.addComment(issue, { body, createdAt: fx.now(), ...by(name) }); }
  const shown = /^- Owner record: (.*)$/m.exec(fx.prints(`status --issue ${TASK}`))[1];
  return /^not read\. Whether the author of (?:https:\S+|comment \d+) can write/.test(shown) ? 'unread' : /^INT-TK421-\d+/.exec(shown)?.[0] ?? shown;
}

// ---- issues outside the programme ----

function outside(says, { after = 0 } = {}) {
  const github = permit(new FakeGitHub({ repository: REPOSITORY }));
  github.addIssue(80);
  for (let n = 0; n < after; n += 1) github.addComment(80, { body: 'Chat', createdAt: at(n), ...by('passer') });
  says.forEach(([name, body], index) => github.addComment(80, { body, createdAt: at(after + index), ...by(name) }));
  return said(() => new state.ProgrammeInventory({ transport: github, repository: REPOSITORY, parents: [] }).outsideComment(80) ?? 'none');
}

// ---- moved rows ----

const BLOCK = { number: 1, text: '- [x] **1.** Row 1 is done' };
function copies(says) {
  const { RowCopies, copyText } = load('programme-moved-rows.cjs');
  const github = permit(new FakeGitHub({ repository: REPOSITORY }));
  github.addIssue(TASK);
  for (const [who, edit = text => text] of says) github.addComment(TASK, { body: edit(copyText([BLOCK])), ...(typeof who === 'string' ? by(who) : who) });
  return said(() => { const held = new RowCopies({ transport: github, repository: REPOSITORY, issue: TASK }); return `${held.list().length} held, ${held.altered.size} changed, ${asked(github)} asked`; });
}

// ---- the merge train ----

const ME = 'example-builder';
// `find` over the `ready` ones and #2 with `comments`; `permission`: what the facts file says of our account. Where only one is ready,
// landing it alone asks whether #2 is ready too, so a #2 nobody could judge holds it.
function train(t, comments, permission, ready = [1]) {
  const f = trainFixture(t);
  const pull = n => ({ number: n, draft: false, user: { login: ME }, base: { ref: 'main' }, head: { sha: sha(n) }, body: `Change ${n}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${n + 100}` });
  const comment = (n, word, association, minute, who = ME) => ({ body: `Toolkit-G2: ${word} ${sha(n)} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0\n---\nReport`, user: { login: who }, author_association: association, created_at: at(minute), html_url: `https://example.test/${n}-${minute}` });
  const live = path.join(f.root, 'facts.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', viewer: ME, ...(permission ? { permissions: { [ME]: permission } } : {}), pulls: [...ready, 2].map(pull),
    comments: { ...Object.fromEntries(ready.map(n => [n, [comment(n, 'PASS', 'OWNER', 1)]])), 2: comments.map(([word, association, who], index) => comment(2, word, association, index + 1, who)) },
    ...checkFacts.liveAll([...ready, 2].map(n => [sha(n), [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }]])), files: Object.fromEntries([...ready, 2].map(n => [n, [`${n}.txt`]])) }));
  let result;
  try { result = tool('toolkit-merge-train.cjs').run(['find', '--out', path.join(f.root, 'found.json'), '--live', live], f.repo, f.opts); }
  catch (error) { if (/whether #2 is ready too is not known: Whether the author of/.test(error.message)) return 'held, #2 unread'; throw error; }
  const skipped = (result.skipped || []).find(entry => entry.startsWith('#2')) || '';
  return `${result.ready.join(' ')}${skipped ? `, #2 ${/could not be read/.test(skipped) ? 'unread' : /FAIL/.test(skipped) ? 'failed' : 'not reviewed'}` : ''}`;
}
// The tier the merge hold gives a train member.
function tier(comments) {
  const { reader } = reviewed([]);
  const { reader: own, github } = { reader, github: reader.transport };
  comments.forEach(([word, level, name], index) => github.addComment(60, { body: line(word, level), createdAt: at(index), ...by(name) }));
  return said(() => tool('toolkit-train-owner.cjs').memberTier({ files: [], comments: own.prComments([60]).get(60), head: HEAD, lists: [tool('toolkit-risk-tier.cjs').DEFAULT_CONFIG] }) ?? 'none');
}

// ---- the takeover's record number ----

function next(says) {
  const { TakeoverRun } = load('programme-takeover.cjs');
  const github = permit(new FakeGitHub({ repository: REPOSITORY }));
  const run = Object.create(TakeoverRun.prototype);
  Object.assign(run, { prefix: 'INT-TK421-', repository: REPOSITORY });
  const rows = says.map(([name, body], index) => ({ id: index + 1, body, user: { login: name, type: 'User' }, author_association: PEOPLE[name][0], html_url: `https://example.test/${index}` }));
  if (fs.existsSync(path.join(SCRIPTS, 'writer-standing.cjs'))) load('writer-standing.cjs').WriterStanding.through(github, REPOSITORY).bind(rows);
  return said(() => String(run.nextNumber(rows)));
}

const answer = (status, json) => ({ status, json });
const NAMED = login => ({ login, type: 'User' });

const PLACES = {
  'an association counts with no read': [
    ['a bot GitHub calls a member', () => verdict([['PASS', { login: 'helper[bot]', type: 'Bot', association: 'MEMBER' }]]), 'none'],
    ['a deleted account called a collaborator', () => verdict([['PASS', { login: 'ghost', association: 'COLLABORATOR' }]]), 'none'],
    ['the word in small letters', () => verdict([['PASS', { login: 'passer', association: 'member' }]]), 'none'],
    ['a second, newer one by an app beside a member\'s', () => verdict([['PASS', 'owner'], ['FAIL', { login: 'helper[bot]', type: 'Bot', association: 'COLLABORATOR' }]]), 'PASS'],
  ],
  'an account is passed over with no read': [
    ['a person whose login ends in bot', () => verdict([['PASS', { login: 'robot', association: 'NONE' }]], { robot: 'write' }), 'PASS'],
    ['a person whose login starts with ghost', () => verdict([['PASS', { login: 'ghost-writer', association: 'NONE' }]], { 'ghost-writer': 'admin' }), 'PASS'],
    ['an answer that left the author out', () => direct({ author_association: 'NONE' }), 'unread'],
    ['a member\'s, with a deleted account\'s newer one', () => verdict([['PASS', 'quiet'], ['FAIL', { login: 'ghost', association: 'NONE' }]]), 'PASS'],
  ],
  'a login GitHub does not know writes nothing': [
    ['a repository it does not show', () => verdict([['PASS', 'quiet']], { quiet: answer(404, { message: 'Not Found' }) }), 'unread'],
    ['a 404 with no words', () => verdict([['PASS', 'quiet']], { quiet: answer(404, null) }), 'unread'],
    ['the same words on another status', () => verdict([['PASS', 'quiet']], { quiet: answer(403, { message: 'quiet is not a user' }) }), 'unread'],
    ['one unknown beside a writer\'s older one', () => verdict([['PASS', 'quiet'], ['FAIL', 'other']], { other: null }), 'PASS'],
  ],
  'a permission settles it': [
    ['an answer that names nobody', () => verdict([['PASS', 'quiet']], { quiet: answer(200, { permission: 'write' }) }), 'unread'],
    ['a word GitHub does not document', () => verdict([['PASS', 'quiet']], { quiet: answer(200, { permission: 'constructor', user: NAMED('quiet') }) }), 'unread'],
    ['an answer about someone else', () => verdict([['PASS', 'quiet']], { quiet: answer(200, { permission: 'admin', user: NAMED('someone') }) }), 'unread'],
    ['an answer cut off', () => verdict([['PASS', 'quiet']], { quiet: answer(200, null) }), 'unread'],
  ],
  'one answer per account': [
    ['two accounts, one that writes', () => { const fx = reviewed([['FAIL', 'passer'], ['PASS', 'quiet'], ['FAIL', 'other']]); return `${fx.read()} ${asked(fx.github)}`; }, 'PASS 2'],
    ['the same login in two spellings', () => { const fx = reviewed([['PASS', { login: 'Passer', association: 'NONE' }], ['FAIL', 'passer']], { Passer: 'read' }); return `${fx.read()} ${asked(fx.github)}`; }, 'none 1'],
    ['a permission taken away before the next pass', () => { const fx = reviewed([['PASS', 'quiet']]); fx.read(); fx.github.permissions.set('quiet', 'read'); return said(() => load('g2-verdict.cjs').newestVerdict(new state.ProgrammeGraphReader({ transport: fx.github, repository: REPOSITORY }).prComments([60]).get(60))?.verdict ?? 'none'); }, 'none'],
    ['a read that failed, then worked in the next pass', () => { const fx = reviewed([['PASS', 'failed']]); const first = fx.read(); fx.github.permissions.set('failed', 'write'); return `${first} ${said(() => load('g2-verdict.cjs').newestVerdict(new state.ProgrammeGraphReader({ transport: fx.github, repository: REPOSITORY }).prComments([60]).get(60))?.verdict ?? 'none')}`; }, 'unread PASS'],
  ],
  'the newest that counts ends the search': [
    ['a newer one by a passer-by', () => verdict([['PASS', 'quiet'], ['FAIL', 'passer']]), 'PASS'],
    ['a newer one that could not be read', () => verdict([['PASS', 'quiet'], ['FAIL', 'failed']]), 'unread'],
    ['one unread behind a newer passer-by\'s', () => verdict([['PASS', 'quiet'], ['FAIL', 'failed'], ['FAIL', 'passer']]), 'unread'],
    ['an older one by a second writer, edited since', () => verdict([['FAIL', 'second', at(9)], ['PASS', 'quiet']]), 'FAIL'],
  ],
  'a rows finding is cleared, or says why not': [
    ['a passer-by\'s record', () => records([['passer', rowsRecord('none')]]), '60 author'],
    ['a writer\'s older record under one that could not be read', () => records([['quiet', rowsRecord('none')], ['failed', rowsRecord('1', 8)]]), '60 unread'],
    ['a record for one pull request, with a second merged and unlined', () => records([['quiet', rowsRecord('none')]], [60, 61]), '61'],
    ['one unread, with a second pull request unlined', () => records([['failed', rowsRecord('none')]], [60, 61]), '60,61 unread'],
    ['a writer\'s record that names a row still open', () => records([['quiet', rowsRecord('1')]]), '60'],
  ],
  'a closed task is opened again, or left': [
    ['no record at all', () => closed([]), 'open'],
    ['a passer-by says every row is done', () => closed([['passer', rowsRecord('1, 2, 3')]]), 'open'],
    ['a private member says every row is done', () => closed([['quiet', rowsRecord('1, 2, 3')]]), 'closed'],
    ['one unread says every row is done', () => closed([['failed', rowsRecord('1, 2, 3')]]), 'closed'],
    ['a private member says one of three is done', () => closed([['quiet', rowsRecord('1')]]), 'open'],
  ],
  'a closed task\'s page is frozen, or left': [
    ['a private member\'s story', () => frozen([['quiet', STORY]]), 'frozen'],
    ['a passer-by\'s story', () => frozen([['passer', STORY]]), 'left'],
    ['a story that could not be read', () => frozen([['failed', STORY]]), 'left'],
    ['a story, and a decision that could not be read', () => frozen([['owner', STORY], ['failed', DECISION()]]), 'left'],
    ['a story, and a verdict that could not be read', () => frozen([['owner', STORY]], { verdictBy: 'failed' }), 'left'],
  ],
  'a merged gate is retired, or left': [
    ['our own PASS, as the App reads it', () => gate('PASS', 'admin'), 'RETIRED -'],
    ['our own PASS, not read', () => gate('PASS', 502), 'ASSIGNED unread'],
    ['our own FAIL', () => gate('FAIL', 'admin'), 'ASSIGNED failed'],
    ['another writer\'s PASS', () => gate('PASS', 'admin', { login: 'quiet' }), 'ASSIGNED no_verdict'],
  ],
  'the owner\'s test result releases a task': [
    ['a passer-by\'s FAILED after a pass', () => release([['quiet', RESULT('PASSED')], ['passer', RESULT('FAILED')]]), '60'],
    ['a FAILED that could not be read, after a pass', () => release([['quiet', RESULT('PASSED')], ['failed', RESULT('FAILED')]]), 'unread'],
    ['a second writer\'s FAILED after a pass', () => release([['quiet', RESULT('PASSED')], ['second', RESULT('FAILED')]]), 'none'],
    ['a pass for one of two pull requests', () => release([['quiet', RESULT('PASSED', 61)], ['other', RESULT('PASSED')]]), '61'],
  ],
  'a decision is found, or none is': [
    ['a passer-by\'s', () => decided([['passer', DECISION()]]), 'no'],
    ['a passer-by\'s and a private member\'s', () => decided([['passer', DECISION()], ['second', DECISION(10)]]), 'yes'],
    ['one unread beside a member\'s', () => decided([['quiet', DECISION()], ['down', DECISION(10)]]), 'unread'],
    ['words with no record number, by one that could not be read', () => decided([['failed', 'OWNER-DECISION: keep it open']]), 'no'],
  ],
  'status names the owner record, or none': [
    ['a private member\'s', () => status([['quiet', DECISION()]]), 'INT-TK421-9'],
    ['a passer-by\'s newer one', () => status([['quiet', DECISION()], ['passer', DECISION(10)]]), 'INT-TK421-9'],
    ['one that could not be read', () => status([['failed', DECISION()]]), 'unread'],
    ['one on the parent that could not be read', () => status([['failed', `${DECISION()} for #${TASK}`, 421]]), 'unread'],
  ],
  'an issue is outside the programme': [
    ['a passer-by says so', () => outside([['passer', 'OUTSIDE-PROGRAMME\nMine']]), 'none'],
    ['one unread says so', () => outside([['failed', 'OUTSIDE-PROGRAMME\nMine']]), 'unread'],
    ['one unread, then a private member', () => outside([['failed', 'OUTSIDE-PROGRAMME\nMine'], ['quiet', 'OUTSIDE-PROGRAMME\nOurs']]), 'Ours'],
    ['one unread on the second page', () => outside([['failed', 'OUTSIDE-PROGRAMME\nMine']], { after: 100 }), 'unread'],
  ],
  'a comment is a copy of moved rows': [
    ['a passer-by\'s copy', () => copies([['passer']]), '0 held, 0 changed, 1 asked'],
    ['one that could not be read', () => copies([['failed']]), 'unread'],
    ['an app\'s, and a private member\'s changed one', () => copies([[{ login: 'sweep[bot]', type: 'Bot', association: 'NONE' }], ['quiet', text => text.replace('is done', 'is gone')]]), '1 held, 1 changed, 1 asked'],
    ['plain talk by one that could not be read', () => copies([['failed', () => 'Row 1 is done']]), '0 held, 0 changed, 0 asked'],
  ],
  'one pull request is skipped, the others judged': [
    ['our verdict, our permission not read', t => train(t, [['PASS', 'CONTRIBUTOR']]), 'held, #2 unread'],
    ['the same, with two others ready', t => train(t, [['PASS', 'CONTRIBUTOR']], null, [1, 3]), '#1 #3, #2 unread'],
    ['our verdict, and we can write', t => train(t, [['PASS', 'CONTRIBUTOR']], 'write'), '#1 #2'],
    ['our verdict, and we can only read', t => train(t, [['PASS', 'CONTRIBUTOR']], 'read'), '#1, #2 not reviewed'],
    ['a newer FAIL whose author could not be read', t => train(t, [['PASS', 'OWNER'], ['FAIL', 'NONE']]), 'held, #2 unread'],
    ['a stranger\'s verdict nobody can read', t => train(t, [['PASS', 'OWNER'], ['FAIL', 'NONE', 'passer']]), '#1 #2'],
  ],
  'a train member\'s tier': [
    ['a private member says RISKY', () => tier([['PASS', 'RISKY', 'quiet']]), 'RISKY'],
    ['a passer-by says RISKY', () => tier([['PASS', 'NORMAL', 'quiet'], ['PASS', 'RISKY', 'passer']]), 'NORMAL'],
    ['one unread says RISKY', () => tier([['PASS', 'NORMAL', 'quiet'], ['PASS', 'RISKY', 'failed']]), 'unread'],
    ['a passer-by alone', () => tier([['PASS', 'NORMAL', 'passer']]), 'none'],
  ],
  'the next record number': [
    ['a passer-by names a high one', () => next([['quiet', 'INT-TK421-9: x'], ['passer', 'INT-TK421-900: x']]), '10'],
    ['a private member names the highest', () => next([['owner', 'INT-TK421-9: x'], ['quiet', 'INT-TK421-12: x']]), '13'],
    ['one that could not be read names one', () => next([['owner', 'INT-TK421-9: x'], ['failed', 'INT-TK421-12: x']]), 'unread'],
    ['one that could not be read names none', () => next([['owner', 'INT-TK421-9: x'], ['failed', 'Thanks']]), '10'],
  ],
};

for (const [place, inputs] of Object.entries(PLACES)) for (const [what, run, expected] of inputs) test(`BREAKS ${place}: ${what}`, t => { assert.equal(said(() => run(t)), expected); });
