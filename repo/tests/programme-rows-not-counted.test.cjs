'use strict';

// A comment with a rows line that the rows check found and did not count (#1808 row 286), through real refresh passes.
// Red on 3.344.0: the finding said only that the rows were open, so the same comment was written again.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Ajv2020 = require('ajv/dist/2020');
const { HOUR, MINUTE, ROOT, SCRIPTS, TASK, fixture, state } = require('./support/stale-findings-fixture.cjs');
const facts = require(path.join(SCRIPTS, 'programme-finding-facts.cjs'));
const rows = require(path.join(SCRIPTS, 'programme-rows.cjs'));
const { rowsUnticked } = require(path.join(SCRIPTS, 'programme-row-records.cjs'));

const FACTS_ONLY = '3.344.0';
const SECRET_WORDS = 'the words of this comment';
const link = id => `https://github.com/acme/app/issues/${TASK}#issuecomment-${id}`;
const record = (text, id = 'INT-TK421-7') => `Task 30 rows\n---\n${id}: ${text}`;
// Pull request #60 merged with no rows line; `say` posts a comment on the task a minute later.
function merged({ before = null, ...options } = {}) {
  const fx = fixture(options);
  fx.openPr(60);
  fx.say = (body, extra = {}) => { fx.later(MINUTE); return fx.github.addComment(TASK, { body, createdAt: fx.now(), ...extra }); };
  if (before) fx.early = fx.say(before);
  fx.merge(60);
  fx.finding = () => fx.raised('ROWS_UNTICKED');
  fx.notes = () => (fx.finding()?.diagnostics.notes || []).map(note => `${note.pr} ${note.why} ${note.url}`);
  return fx;
}

test('row 286, red-first: each reason a comment was not counted is said with its link, and none of its words', () => {
  for (const [why, body, extra, said] of [
    ['author', record(`${SECRET_WORDS}, PR #60\n\nRows: 1`), { association: 'NONE' }, /its author is a bot or an account that cannot write here/],
    ['author', record(`${SECRET_WORDS}, PR #60\n\nRows: 1`), { type: 'Bot', login: 'helper[bot]' }, /its author is a bot/],
    ['untagged', `${SECRET_WORDS}, PR #60\n\nRows #${TASK}: 1`, {}, /it has no record ID of the series that counts here, `INT-TK421-<number>` \(a tag on its first line/],
    ['untagged', `Task 30 rows\n---\n${SECRET_WORDS}, PR #60\n\nRows: none`, {}, /it has no record ID/],
    ['several', record(`${SECRET_WORDS}, PR #60 and PR #61\n\nRows: 1`), {}, /it names more than one pull request/],
    ['unnamed', record(`${SECRET_WORDS}, https://github.com/acme/app/pull/60\n\nRows: 1`), {}, /it does not name the pull request as `PR #60`/],
    ['unreadable', record(`${SECRET_WORDS}, PR #60\n\nRows #${TASK}: 1 and 2`), {}, /its rows line for PR #60 does not read as one/],
  ]) {
    const fx = merged();
    const id = fx.say(body, extra);
    assert.deepEqual(fx.notes(), [`60 ${why} ${link(id)}`], body);
    const shown = fx.prints('attention');
    assert.match(shown, said);
    assert.ok(shown.includes(link(id)));
    for (const text of [shown, JSON.stringify(fx.parent().attention)]) assert.ok(!text.includes(SECRET_WORDS), 'none of its words');
  }
  const fx = merged({ before: record(`${SECRET_WORDS}, PR #60\n\nRows: 1`) });
  assert.deepEqual(fx.notes(), [`60 early ${link(fx.early)}`]);
  assert.match(state.findingText(fx.open('ROWS_UNTICKED')), /it was made before the merge/);
});

test('row 286: a page with no such comment says nothing of one', () => {
  const fx = merged({ before: 'PR #60 is on its way' });
  fx.say('Thanks, PR #60 looks good');
  fx.say(`Rows are ticked by hand for PR #60 here`);
  fx.say(record(`PR #60: rows, see below. A row: one. ${TASK}: 1`));
  // Hidden, for another task or another pull request, or an index of decisions.
  for (const body of [`<!-- Rows #${TASK}: none -->`, `<!--\n**Rows #${TASK}:** none\n-->`, '- **Rows #31:** none', `<!-- decision-trace-index -->\n**Rows #${TASK}:** 1`]) fx.say(record(`PR #60\n\n${body}`));
  fx.say(record(`PR #61\n\n**Rows #${TASK}:** 1`));
  assert.deepEqual(fx.finding().diagnostics, { list: [{ pr: 60, why: 'unlined' }] });
});

// A record comment whose rows line stands where GitHub may draw the page in another way settles nothing: the finding stays and names the comment, until a
// plain record comes. So it is for one that stands in for a description, and for a description alone.
test('a rows line the page does not surely show settles nothing and is named, and a plain one after it settles', () => {
  const unsure = line => `<video>\n\n${line}`, told = [{ pr: 60, why: 'unlined' }];
  for (const line of ['Rows: 1', `Rows #${TASK}: none`, 'Rows: 1 (part)', 'Rows: 1 (dropped)']) {
    const fx = merged(), id = fx.say(record(`PR #60\n\n${unsure(line)}`));
    assert.deepEqual(fx.finding().diagnostics, { list: told, notes: [{ pr: 60, why: 'unreadable', url: link(id) }] }, line);
    fx.say(record('PR #60\n\nRows: none', 'INT-TK421-8'));
    assert.equal(fx.finding(), null, line);
  }
  for (const [body, comment] of [[unsure(`Rows #${TASK}: 1`), null], [`Rows #${TASK}: 1`, unsure(`Rows #${TASK}: none`)]]) {
    const fx = fixture();
    fx.openPr(60, `Refs #${TASK}\n\n${body}`);
    fx.merge(60);
    if (comment) { fx.later(MINUTE); fx.github.addComment(TASK, { body: record(`PR #60\n\n${comment}`), createdAt: fx.now() }); }
    assert.deepEqual(fx.raised('ROWS_UNTICKED').diagnostics.list, told, body);
  }
});

// Each way to take back what an earlier line settled, plain and behind a place where the reader is not certain. It always takes back what it does when
// plain; only what it adds differs. `alone`: a description with that line, and whether the finding stays. `after`: what two merges settle when the second has it.
// `state`: rows 1 and 2 by a record that settled both and then this one. `told`: the finding with that later record, and with the two the other way round.
const DOUBT = '<video>\n\n', BOTH = 'Rows: 1, 2', day = n => `2027-01-0${n}T00:00:00Z`;
const comment = (id, text, extra = {}) => ({ id, body: `Rows\n---\nINT-TK421-${id}: PR #60\n\n${text}`, created_at: day(id), updated_at: day(id), user: { login: 'example-owner', type: 'User' }, author_association: 'OWNER', ...extra });
const finding = (line, comments) => rowsUnticked({ issue: TASK, seen: { complete: true, merged: [{ number: 60, merged_at: day(1) }] }, comments, page: null, open: null, since: 0,
  prBody: () => `Refs #${TASK}\n\n${line}`, binding: { parent_issue: 421, repository: 'acme/app', record_prefix: 'INT-TK421-' }, rows })[0]?.diagnostics ?? null;
const stays = { list: [{ pr: 60, why: 'unlined' }] }, noted = id => ({ ...stays, notes: [{ pr: 60, why: 'unreadable', url: link(id) }] });
const said = claim => claim && { items: claim.none ? 'none' : claim.items.map(({ id, kind }) => `${id} ${kind}`).join(', '), unsure: Boolean(claim.unsure) };
const claimOf = line => rows.prClaims(`Refs #${TASK}\n\n${line}`).claims.get(TASK) ?? null;
for (const [way, line, plain, doubted, after, state] of [
  ['an undo', 'Rows: 1 (undo)', '1 undo', '1 undo', '2', ['not started', 'done']], ['a part', 'Rows: 1 (part)', '1 part', '1 part', '1 2', ['done', 'done']],
  ['none', 'Rows: none', 'none', 'none', '1 2', ['done', 'done']], ['a shorter list', 'Rows: 2', '2 done', '2 part', '1 2', ['done', 'done']],
  ['a second line', 'Rows: 2\nRows: 1, 2', null, null, '1 2', ['done', 'done']],
]) for (const [where, body, items] of [['plain', line, plain], ['in doubt', DOUBT + line, doubted]]) test(`${way}, ${where}, takes back the same in a description and in a record comment`, () => {
  const unsure = where !== 'plain', first = items ?? (unsure ? '2 part' : '2 done');
  assert.deepEqual(said(claimOf(body)), items && { items, unsure }, 'a description');
  assert.equal([...rows.mergedSettled([BOTH, body].map((text, at) => ({ merged_at: day(at + 1), claim: claimOf(text) })))].join(' '), after, 'the description of a later merge');
  assert.deepEqual(said(rows.recordClaim(`PR #60\n\n${body}`, { task: TASK, pr: 60 })), { items: first, unsure }, 'a record that stands in for a description');
  const records = rows.rowRecords([BOTH, body].map((text, at) => ({ record: `INT-TK421-${at}`, text, created_at: day(at + 1) })), TASK);
  assert.deepEqual([1, 2].map(id => rows.rowState(id, { records: records.get(id) ?? [] }).state), state, 'a record after one that settled both');
  assert.deepEqual(finding(BOTH, []), null);
  assert.deepEqual(finding(body, []), !items || unsure ? stays : null, 'the finding, by the description alone');
  assert.deepEqual(finding('', [comment(2, body)]), unsure ? noted(2) : null, 'by the record alone');
  assert.deepEqual(finding('', [comment(2, body), comment(3, BOTH)]), null, 'a newer sure record settles');
  assert.deepEqual(finding('', [comment(2, BOTH), comment(3, body)]), unsure ? noted(3) : null, 'a newer one in doubt does not');
});

test('a record whose author could not be read settles nothing and is never named, in doubt or plain', () => {
  const author = { user: { login: 'example-helper', type: 'User' }, author_association: 'CONTRIBUTOR' };
  for (const body of ['Rows: 1', `${DOUBT}Rows: 1`]) for (const before of [[], [comment(2, BOTH)]]) assert.deepEqual(finding('', [...before, comment(3, body, author)]), { ...stays, comments: 'unread' }, body);
});

// Red on 3.347.0: a rows line with marks around it was passed over with no word.
test('row 303, red-first: a rows line a person sees behind marks is named as one that does not read, and ticks nothing', () => {
  for (const line of [`**Rows #${TASK}:** none`, `*Rows #${TASK}: none*`, `- Rows #${TASK}: none`, `1. Rows #${TASK}: none`, `- [x] Rows #${TASK}: none`, `  Rows #${TASK}: none`, `    Rows #${TASK}: none`,
    `\`Rows #${TASK}: none\``, `> Rows #${TASK}: none`, `\`\`\`\nRows #${TASK}: none\n\`\`\``, `Rows **#${TASK}**: none`, `## Rows #${TASK}: none`, `Rows [#${TASK}](https://github.com/acme/app/issues/${TASK}): none`,
    `<b>Rows #${TASK}</b>: none`, `Done.<br>Rows #${TASK}: none`, `| Settled | Rows #${TASK}: none |\n|---|---|`, `<details><summary>Rows</summary>\n\nRows #${TASK}: none\n\n</details>`, '**Rows:** 1', `Rows #31: none\n\n- Rows #${TASK}: none`]) {
    const fx = merged();
    const id = fx.say(record(`PR #60\n\n${line}`));
    assert.deepEqual(fx.finding().diagnostics, { list: [{ pr: 60, why: 'unlined' }], notes: [{ pr: 60, why: 'unreadable', url: link(id) }] }, line);
  }
});

test('row 303, red-first: such a line is given the reason a plain one is, and never pushes out the reason of a plain one', () => {
  const marked = `PR #60\n\n**Rows #${TASK}:** none`;
  for (const [why, body, extra] of [['untagged', marked, {}], ['author', record(marked), { association: 'NONE' }], ['several', record(`${marked}\n\nPR #61`), {}]]) {
    const fx = merged(), id = fx.say(body, extra);
    assert.deepEqual(fx.notes(), [`60 ${why} ${link(id)}`]);
  }
  for (const order of [['plain', 'marked'], ['marked', 'plain']]) {
    const fx = merged(), ids = Object.fromEntries(order.map(kind => [kind, fx.say(kind === 'plain' ? `PR #60\n\nRows #${TASK}: 1` : record(marked))]));
    assert.deepEqual(fx.notes(), [`60 untagged ${link(ids.plain)}`], order.join(', then '));
  }
  const fx = merged();
  fx.say(record(marked)); fx.say(record('PR #60 built no row\n\nRows: none', 'INT-TK421-8'));
  assert.equal(fx.finding(), null, 'a counted record after it hides it');
});

test('row 286, red-first: a counted record later on hides the note; one that is not counted after it shows again', () => {
  const fx = merged();
  fx.say(`PR #60\n\nRows #${TASK}: 1`);
  assert.equal(fx.notes().length, 1);
  fx.say(record('PR #60 built row 1\n\nRows: 1'));
  assert.deepEqual(fx.finding().diagnostics, { list: [{ pr: 60, why: 'unticked', rows: [1] }] });
  const id = fx.say(`Correction, PR #60\n\nRows #${TASK}: none`);
  assert.deepEqual(fx.notes(), [`60 untagged ${link(id)}`]);
  fx.say(record('PR #60 built no row\n\nRows: none', 'INT-TK421-8'));
  assert.equal(fx.finding(), null);
});

test('row 286: a comment by an account that cannot write never hides one by an account that can', () => {
  const fx = merged();
  const own = fx.say(`PR #60\n\nRows #${TASK}: 1`);
  fx.say(record('PR #60\n\nRows: none'), { association: 'NONE' });
  assert.deepEqual(fx.notes(), [`60 untagged ${link(own)}`]);
});

test('row 286, red-first: comments that could not be read are said as unread on the stored finding, until they are read again', () => {
  const fx = merged();
  fx.patch(doc => { doc.lifecycle = 'PLANNED'; });
  assert.ok(fx.finding());
  fx.prints('refresh --json');
  const id = fx.say(`PR #60\n\nRows #${TASK}: 1`);
  fx.fails = (method, endpoint, body) => new RegExp(`issues/${TASK}/comments`).test(endpoint) || /taskFacts/.test(body?.query || '');
  fx.later(3 * HOUR);
  fx.prints('refresh --json');
  const entry = fx.open('ROWS_UNTICKED');
  assert.deepEqual(entry.diagnostics, { comments: 'unread', list: [{ pr: 60, why: 'unlined' }] });
  assert.match(fx.prints('attention'), /the task's comments, or whether the author of one can write here, could not be read last time, so whether one records its rows is not known/);
  fx.fails = () => false;
  fx.later(3 * HOUR);
  fx.prints('refresh --json');
  assert.deepEqual(fx.open('ROWS_UNTICKED').diagnostics.notes, [{ pr: 60, why: 'untagged', url: link(id), series: 'INT-TK421-' }]);
});

test('row 286: a pass that read no comments of the task carries its finding and says so, and raises none on a guess', () => {
  const { rowsUnticked } = require(path.join(SCRIPTS, 'programme-row-records.cjs'));
  const open = { code: 'ROWS_UNTICKED', issue: TASK, diagnostics: { list: [{ pr: 60, why: 'unlined' }] } };
  const run = over => rowsUnticked({ issue: TASK, seen: { complete: true, merged: [{ number: 60, merged_at: '2026-12-20T00:00:00Z', body: `Refs #${TASK}` }] }, comments: undefined, page: '', open, since: 0,
    prBody: pr => pr.body, binding: { repository: 'acme/app', record_prefix: 'INT-TK421-', parent_issue: 421 }, rows: require(path.join(SCRIPTS, 'programme-rows.cjs')), ...over });
  assert.deepEqual(run().map(entry => entry.diagnostics), [{ ...open.diagnostics, comments: 'unread' }]);
  assert.match(run({ open: { ...open, diagnostics: undefined } })[0].detail, /could not be read/, 'one from before the facts were kept');
  assert.deepEqual(run({ open: null }), []);
  assert.deepEqual(run({ comments: [], seen: { complete: false } }).map(entry => entry.diagnostics), [undefined], 'its pull requests unread: as it stands');
});

test('row 286: below the release whose readers know it the note is not stored, and a lowered binding takes it out', () => {
  const fx = merged({ minToolkit: FACTS_ONLY });
  fx.say(`PR #60\n\nRows #${TASK}: 1`);
  const entry = fx.finding();
  assert.deepEqual(entry.diagnostics, { list: [{ pr: 60, why: 'unlined' }] });
  const noted = { ...entry, state: 'resolved', diagnostics: { ...entry.diagnostics, comments: 'unread', notes: [{ pr: 60, why: 'early', url: link(1) }] } };
  const fold = extra => state.foldList([noted], { source: 'reconcile', seen: [], complete: false, now: fx.now(), facts: true, ...extra })[0].diagnostics;
  assert.deepEqual([fold({}), fold({ notes: true })], [entry.diagnostics, noted.diagnostics]);
});

test('row 286: the note holds a pull request number, a fixed reason and a comment link of GitHub only, in the code and in the schema', () => {
  const note = { pr: 60, why: 'early', url: link(7000000001) };
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/programme-state/parent-state-v1.schema.json'), 'utf8'));
  const valid = new Ajv2020({ strict: false }).compile({ ...schema.$defs.rowsFacts, $defs: schema.$defs });
  for (const [expected, over] of [[true, { notes: [note] }], [true, { comments: 'unread' }], [false, { comments: 'none' }], [false, { notes: [] }], [false, { notes: [{ ...note, text: 'words' }] }],
    [false, { notes: [{ ...note, why: 'other' }] }], [false, { notes: [{ ...note, url: 'https://example.com/issues/1#issuecomment-1' }] }], [false, { notes: [{ ...note, url: `${note.url} words` }] }]]) {
    const value = { list: [{ pr: 60, why: 'unlined' }], ...over };
    assert.deepEqual([facts.factsValid('ROWS_UNTICKED', value), valid(value)], [expected, expected], JSON.stringify(over));
  }
});
