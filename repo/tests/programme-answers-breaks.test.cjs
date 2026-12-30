'use strict';

// The break list of the answers that come back (#1808 rows 392, 393 and 406 to 409): every place that takes an answer, keeps a finding
// answered, takes two things as one or leaves a waiting row alone, each with inputs that meet its condition as coded and must
// still be refused, come back or be listed. `expected` was written before the run. A2A_SOURCE_ROOT runs an older source.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { SCRIPTS, state } = require('./support/stale-findings-fixture.cjs');
const { DAY, HOUR, MINUTE, TASK, controller, page, row, world } = require('./support/row-checks-fixture.cjs');

const OTHER = 31, WHOLE = 'BLOCKER_WHOLE_TASK';
const said = run => { try { return run(); } catch (error) { return { FINDING_REASON_UNCHECKED: 'refused', FINDING_NEEDS_ACTION: 'refused' }[error.code] || error.code || `${error.name}: ${error.message}`; } };
const now = (fx, code, issue = TASK) => (fx.open(code, issue) ? 'back' : 'answered');
const say = (fx, body, issue = TASK, extra = {}) => { fx.later(MINUTE); return fx.github.addComment(issue, { body, createdAt: fx.now(), ...extra }); };
const record = (text, id = 77) => `Order of work\n---\nINT-TK421-${id} (OWNER-DECISION)\n\n${text}`;
const FIRST = `#${OTHER} closes whole before this one.`;
const take = (fx, code, reason, issue = TASK) => { fx.ok(`dispose --finding ${fx.open(code, issue).id}`, '--reason', reason); return 'taken'; };
const GAINING = page(row(1), row(2, '**PR 60 G2 L1 (wording, row):** three texts are out of date.'));
// A pass that a failed read stops writes nothing.
const stopped = fx => { fx.later(MINUTE); try { fx.pass(); } catch (error) { assert.equal(error.code, 'GH_FAILED'); } };
const noComments = issue => (method, endpoint) => method === 'GET' && endpoint.includes(`issues/${issue}/comments`);

// Task #30 waiting on the whole of #31, and with `more` on other tasks too.
function whole(...more) {
  const fx = world();
  fx.github.issues.get(OTHER).body = GAINING;
  fx.github.addIssue(32, { body: page(row(1)) });
  fx.patch(doc => { doc.blockers = [`task #${OTHER}: the new version is live`, ...more]; });
  fx.look();
  return fx;
}
const asked = (body, { on = 421, reason = 'INT-TK421-77 says it', more = [], extra, then = () => {} } = {}) => { const fx = whole(...more); if (body) say(fx, body, on, extra); then(fx); return take(fx, WHOLE, reason); };
const settled = change => { const fx = whole(); say(fx, record(FIRST), 421); take(fx, WHOLE, 'INT-TK421-77 says it'); fx.look(); change(fx); fx.look(3 * DAY); return now(fx, WHOLE); };
// The review of task #30 is due, and answered with `reason`.
function review(reason = null) {
  const fx = world();
  fx.openPr(60); fx.look(); fx.gate('g1-a', 'G1'); fx.returned('g1-a', 60); fx.look(3 * HOUR);
  if (reason) take(fx, 'REVIEW_DUE', reason);
  return fx;
}
const waitsFor = (reason, change = () => {}, ms = 3 * DAY) => { const fx = review(); fx.openPr(61, `Refs #${OTHER}`); fx.github.issues.get(OTHER).body = page(row(1), row(2), row(3)); take(fx, 'REVIEW_DUE', reason); change(fx); fx.look(ms); return now(fx, 'REVIEW_DUE'); };
const other = (fx, body) => { fx.github.issues.get(OTHER).body = body; };
// Row 1 merged and not ticked, held by a pull request that is still open.
function held(...more) {
  const fx = world();
  fx.openPr(60, `Refs #${TASK}\n\nRows #${TASK}: 1`); fx.merge(60); fx.openPr(61, `Refs #${OTHER}`);
  fx.patch(doc => { doc.blockers = ['pr #61: the row is ticked with it', ...more]; });
  fx.look();
  take(fx, 'ROWS_UNTICKED', 'ticked with the other one');
  return fx;
}
const holding = change => { const fx = held(); change(fx); fx.look(3 * DAY); return now(fx, 'ROWS_UNTICKED'); };
// Rows 1 to 3 checked as waiting on `waits`; then what happens, and one pass.
const heard = (act, { waits = 'person', ms = MINUTE } = {}) => { const fx = world(); fx.look(); fx.confirm('1-3', waits); fx.look(); act(fx); return fx.look(ms) ?? 'left alone'; };

// The same, but with no pass that sees the finding: `then` runs on the days that follow.
const mine = (reason, then = () => {}) => { const fx = review(); fx.openPr(61, `Refs #${OTHER}`); take(fx, 'REVIEW_DUE', reason); then(fx); return now(fx, 'REVIEW_DUE'); };
// A comment that may end the wait of #30 for the owner's word.
const freed = (body, extra = {}) => { const fx = world(); fx.look(); fx.confirm('1-3', 'build'); fx.patch(doc => { doc.blockers = [`owner #${TASK} after 2026-12-20: the price`]; }); fx.look(); say(fx, body, TASK, extra); fx.look(); return fx.open('UNBLOCKED') ? 'freed' : 'waits'; };
const line = text => freed(`Order of work\n---\n${text}`);
const STAYS = 'INT-TK421-77 OWNER-DECISION: the price stays.';
// The ways to replace INT-TK421-77 that end no wait, since they leave a doubt, and yet bring an answer back.
const DOUBTFUL = {
  'a dash behind the kind': 'Order of work\n---\nINT-TK421-79 OWNER-DECISION SUPERSEDES=INT-TK421-77 - close it now',
  'a question it answers itself': 'Order of work\n---\nINT-TK421-79 OWNER-DECISION SUPERSEDES=INT-TK421-77: Keep it open? No, close it.',
  'bold, no stop, replaced further on': `Order of work\n---\n**INT-TK421-79 (OWNER-DECISION)** It goes as it comes.\n\n- SUPERSEDES=INT-TK421-77 for #${TASK}`,
  'a topic with a colon': 'Order of work:\n---\nINT-TK421-79 (OWNER-DECISION) SUPERSEDES=INT-TK421-77\n\nIt goes as it comes.',
  'a comma list': 'Order of work\n---\nINT-TK421-79 OWNER-DECISION SUPERSEDES=INT-TK421-77, INT-TK421-70: it goes as it comes.',
  'a comma list, named second': 'Order of work\n---\nINT-TK421-79 OWNER-DECISION SUPERSEDES=INT-TK421-70, INT-TK421-77: it goes as it comes.',
  'the record as its own topic': 'INT-TK421-79 OWNER-DECISION It goes as it comes\n---\nSUPERSEDES=INT-TK421-77',
  'a mere request': 'Order of work\n---\nINT-TK421-79 OWNER-DECISION WANTED: SUPERSEDES=INT-TK421-77',
};
const instead = old => `Order of work\n---\nINT-TK421-79 (OWNER-DECISION) SUPERSEDES=${old}\n\n#${TASK} goes as it comes.`;
// A merged task that reads ready to close and that the owner kept open twice, on the programme: the answer names `id`, or none.
function open(id, change = () => {}, unread = false) {
  const fx = world({ rows: [row(1, 'Thing 1', 'x')] });
  const contexts = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', databaseId: 1, isRequired: false, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } } }];
  fx.openPr(60, `Refs #${TASK}\n\nRows #${TASK}: 1`, { contexts }); fx.look(); fx.gate('g1-a', 'G1'); fx.returned('g1-a', 60); fx.merge(60); fx.look();
  for (const each of [77, 78]) say(fx, record(`#${TASK} stays open.`, each), 421);
  take(fx, 'READY_TO_CLOSE', `owner #421 after 2026-12-20: ${id ? `${id} keeps` : 'they keep'} it open`);
  fx.look(DAY); assert.equal(now(fx, 'READY_TO_CLOSE'), 'answered');
  change(fx);
  if (unread) { fx.later(3 * DAY); stopped(fx); } else fx.look(3 * DAY);
  return now(fx, 'READY_TO_CLOSE');
}
// Whether the words a page's table draws for `text` are the ones the task's document holds.
const drawn = (text, item = {}) => {
  const { rowsTableBody } = require(path.join(SCRIPTS, 'programme-rows.cjs')), { renderBlock } = state, { openRows } = require(path.join(SCRIPTS, 'programme-row-checks.cjs'));
  const rows = { record: '1', set_at: '2026-12-01T00:00:00Z', taken: null, items: [{ id: 1, slice: 'S1.2+ -', text, waits: [], prs: [], ...item }, { id: 2, slice: 'api', text: 'Next', waits: ['S1.2+ -', '#31'], prs: [61] }] };
  const read = openRows({ body: `# TASK\n\n${renderBlock(rowsTableBody(rows, { repository: 'a/b', task: TASK }), '9.9.9', 'ROWS')}\n`, doc: null, pageRows: require(path.join(SCRIPTS, 'programme-rows.cjs')) });
  return read.unread ? 'not read' : JSON.stringify(read.rows.map(row => row.text)) === JSON.stringify([text, 'Next']) ? 'the same' : JSON.stringify(read.rows);
};

const BREAKS = {
  'an answer never waits for its own work, and never without an end': [
    ['the pull request of another job of the task, named by a review at another head', () => { const fx = review(); fx.openPr(62); fx.look(); return take(fx, 'REVIEW_DUE', 'pr #62: both are read together'); }, 'taken'],
    ['a finding about the task, and its open pull request', () => { const fx = world(); fx.github.issues.get(TASK).body = page(row(1, 'x '.repeat(4500))); fx.openPr(62); fx.look(); return take(fx, 'BODY_OVER_BUDGET', 'pr #62: it is on its way'); }, 'refused'],
    ['an answer beside another open finding on the same wait', () => { const fx = world().leave(), code = 'BLOCKED_RECHECK'; fx.patch(doc => { doc.blockers = ['Waits on the vendor']; }); fx.look(); take(fx, code, 'the vendor writes on Friday'); fx.look(8 * DAY); return `${now(fx, code)} ${fx.open('TASK_IDLE') || fx.open('TASK_MERGED_OPEN') || fx.open('WAIT_AGED') ? 'named' : 'silent'}`; }, 'answered named'],
    ['the daily wait, which no answer holds', () => { const fx = world().leave({ uat: true }); fx.openPr(61, `Refs #${OTHER}`); const words = fx.ok(`dispose --finding ${fx.open('WAIT_AGED').id}`, '--reason', 'pr #61: that first').comes_back; return `${/^as a new finding each day/.test(words)} ${fx.names(DAY).split(' ')[0]}`; }, 'true WAIT_AGED'],
    ['the owner\'s word on the finding\'s own task', () => mine(`owner #${TASK} after 2026-12-20: they pick the day`, fx => fx.look(3 * DAY)), 'answered'],
    ['a row of the task the finding waits beside', () => mine(`task #${OTHER} row 1: that first`, fx => fx.look(3 * DAY)), 'answered'],
    ['a row of the programme itself', () => mine('task #421 row 1: that first'), 'refused'],
    ['the same answer given again after a month', () => mine('until 2028-01-01: later', fx => { fx.look(31 * DAY); take(fx, 'REVIEW_DUE', 'until 2028-01-01: later'); fx.look(29 * DAY); if (now(fx, 'REVIEW_DUE') === 'answered') fx.look(2 * DAY); }), 'back'],
    ['a wait held by a blocker that never ends', () => { const fx = held(); fx.look(31 * DAY); return now(fx, 'ROWS_UNTICKED'); }, 'back'],
    ['an answer kept beside a full list', () => mine('until 2028-01-01: later', fx => { fx.store.mutate('parent', 421, { writer: controller, change: doc => {
      doc.attention.push(...Array.from({ length: 230 }, (_, i) => ({ id: state.findingId('reconcile', 'ISSUE_MISSING', 5000 + i, null, null), source: 'reconcile', code: 'ISSUE_MISSING', issue: 5000 + i, head: null, state: 'resolved', first_seen: fx.now(), changed_at: fx.now() })));
      return doc;
    } }); fx.look(); assert.equal(fx.entry('REVIEW_DUE'), null, 'it left the list'); fx.look(31 * DAY); }), 'back'],
  ],
  'a comment ends a wait for the owner': [
    ['a decision still needed', () => line('INT-TK421-77 OWNER-DECISION NEEDED: the price'), 'waits'],
    ['a decision still pending, in brackets', () => line('INT-TK421-77 (OWNER-DECISION PENDING)\n\nThe price.'), 'waits'],
    ['a question mark in bold', () => line('**INT-TK421-77 OWNER-DECISION: does the price stay?**'), 'waits'],
    ['a list item that names one', () => line('- INT-TK421-77 (OWNER-DECISION)'), 'waits'],
    ['a table that names one', () => line('| INT-TK421-77 (OWNER-DECISION) | the price |'), 'waits'],
    ['a record in a code block', () => line('```\nINT-TK421-77 (OWNER-DECISION)\n```'), 'waits'],
    ['a struck-out record', () => line('~~INT-TK421-77 (OWNER-DECISION)~~'), 'waits'],
    ['another programme\'s ID', () => line('INT-SQAG-77 (OWNER-DECISION)'), 'waits'],
    ['another task\'s own ID', () => line(`INT-TK${OTHER}-7 OWNER-DECISION: the price stays.`), 'waits'],
    ['the task\'s own ID', () => line(`INT-TK${TASK}-7 OWNER-DECISION: the price stays.`), 'freed'],
    ['a record whose second line asks something', () => line('INT-TK421-77 (OWNER-DECISION)\n\nThe price stays. Which day is next?'), 'freed'],
    ['a record that quotes the question it answers', () => line('INT-TK421-77 OWNER-DECISION: "yes" to "does the price stay?", so it stays.'), 'freed'],
    ['a record with blank lines before it', () => line('\n\nINT-TK421-77 (OWNER-DECISION)\n\nThe price stays.'), 'freed'],
    ['a record with Windows line ends', () => freed('Order of work\r\n---\r\nINT-TK421-77 (OWNER-DECISION)\r\n\r\nThe price stays.'), 'freed'],
    ['words with no colon after the kind', () => line('INT-TK421-77 OWNER-DECISION PRICE-STAYS'), 'waits'],
  ],
  // Rows 406 and 407.
  'a rule below blank lines makes the first line a topic': [
    ['a blank line, then the record', () => freed(`Order of work\n\n---\n\n${STAYS}`), 'freed'],
    ['text between the two', () => freed(`Order of work\n\nThe owner has to pick.\n\n---\n\n${STAYS}`), 'waits'],
    ['a second topic below', () => freed(`Order of work\n\n---\n\nWhat I would post\n\n---\n\n${STAYS}`), 'waits'],
    ['a second topic under one that counts', () => freed(`Order of work\n---\nWhat I would post\n\n---\n\n${STAYS}`), 'waits'],
    ['a topic that asks, with more behind it', () => freed(`Shall I post this? Please confirm.\n\n---\n\n${STAYS}`), 'waits'],
    ['a topic that leads in, in brackets', () => freed(`(Proposed record:)\n\n---\n\n${STAYS}`), 'waits'],
    ['a topic that leads in, in quotes', () => freed(`"Proposed record:"\n\n---\n\n${STAYS}`), 'waits'],
    ['a topic that leads in with a sign behind', () => freed(`Proposed record: \u2b07\n\n---\n\n${STAYS}`), 'waits'],
    ['a topic that asks in another script', () => freed(`Shall I post this\uff1f\n\n---\n\n${STAYS}`), 'waits'],
    ['an indented rule', () => freed(`Order of work\n\n    ---\n\n${STAYS}`), 'waits'],
    ['a rule three spaces in', () => freed(`Order of work\n\n   ---\n\n${STAYS}`), 'freed'],
    ['a fold opened behind a word', () => freed(`Order <details><pre>\n\n---\n\n${STAYS}</pre></details>`), 'waits'],
    ['a topic with a colon in the middle', () => freed(`Order: what goes first\n\n---\n\n${STAYS}`), 'freed'],
    ['a quoted record below', () => freed(`Order of work\n\n---\n\n> ${STAYS}`), 'waits'],
    ['a rule inside a quote', () => freed(`> Order of work\n\n---\n\n${STAYS}`), 'waits'],
    ['a rule inside a code block', () => freed(`\`\`\`\n\n---\n${STAYS}\n\`\`\``), 'waits'],
    ['a rule inside a hidden comment', () => freed(`<!-- a template\n\n---\n${STAYS} -->`), 'waits'],
    ['a table\'s own rule', () => freed(`| What |\n\n---\n${STAYS}`), 'waits'],
    ['a table with no outer bars', () => freed(`What | When\n--- | ---\n${STAYS}`), 'waits'],
    ['a line that leads in what is proposed', () => freed(`Proposed record, for the owner to confirm:\n\n---\n\n${STAYS}`), 'waits'],
    ['a line that asks, in bold', () => freed(`**Shall I post this?**\n\n---\n\n${STAYS}`), 'waits'],
    ['a rule of another sign', () => freed(`Order of work\n\n***\n\n${STAYS}`), 'waits'],
    ['Windows line ends and text between', () => freed(`Order of work\r\n\r\nNot yet.\r\n---\r\n${STAYS}`), 'waits'],
    ['nothing below it', () => freed('Order of work\n\n---\n'), 'waits'],
    ['an indented code block below', () => freed(`Order of work\n\n---\n\n    ${STAYS}`), 'waits'],
    ['a hidden comment that opens behind the topic', () => freed(`Order of work <!-- a template\n\n---\n${STAYS} -->`), 'waits'],
    ['a rule inside a pre block', () => freed(`<pre>\n\n---\n${STAYS}</pre>`), 'waits'],
  ],
  'what stands behind the kind makes it a record': [
    ['a request behind a replaced record', () => line('INT-TK421-77 OWNER-DECISION SUPERSEDES=INT-TK421-70 WANTED: the price'), 'waits'],
    ['a stop with no space behind it', () => line('INT-TK421-77 OWNER-DECISION.WANTED the price'), 'waits'],
    ['a dash', () => line('INT-TK421-77 OWNER-DECISION - who picks the price'), 'waits'],
    ['a second bracket', () => line('INT-TK421-77 (OWNER-DECISION) (draft)'), 'waits'],
    ['another kind behind it', () => line('INT-TK421-77 OWNER-DECISION/REQUEST: the price'), 'waits'],
    ['a stop inside bold', () => line('**INT-TK421-77 (OWNER-DECISION).** The price stays.'), 'freed'],
    ['a replaced record behind the brackets', () => line('INT-TK421-77 (OWNER-DECISION) SUPERSEDES=INT-TK421-70\n\nThe price stays.'), 'freed'],
  ],
  'a question mark in quotes is the question the record answers': [
    ['two quoted questions and no answer', () => line('INT-TK421-77 OWNER-DECISION: "Does it stay?" and "For how long?"'), 'waits'],
    ['a quote that is never closed', () => line('INT-TK421-77 OWNER-DECISION: "does the price stay? The vendor asks.'), 'waits'],
    ['single quotes', () => line("INT-TK421-77 OWNER-DECISION: 'does the price stay?' is what they ask"), 'waits'],
    ['a quoted answer and an open question', () => line('INT-TK421-77 OWNER-DECISION: "it stays", but for how long?'), 'waits'],
    ['curly quotes around the question alone', () => line('INT-TK421-77 OWNER-DECISION: \u201cDoes the price stay?\u201d'), 'waits'],
    ['a quote around the whole line', () => line('"INT-TK421-77 OWNER-DECISION: does the price stay? Yes."'), 'waits'],
    ['a question before the stop, answered behind it', () => line('INT-TK421-77 (OWNER-DECISION, does the price stay?): yes'), 'waits'],
    ['a quote that opens before the stop', () => line('INT-TK421-77 (OWNER-DECISION, "price"x"): does it stay?" the vendor asks'), 'waits'],
    ['a question mark of another script', () => line('INT-TK421-77 OWNER-DECISION: does the price stay\uff1f The vendor asks.'), 'waits'],
    ['another script\'s mark in a quote, beside its answer', () => line('INT-TK421-77 OWNER-DECISION: "Does the price stay\uff1f" Yes.'), 'freed'],
    ['a list of replaced records before the stop', () => line('INT-TK421-77 OWNER-DECISION SUPERSEDES=INT-TK421-70, INT-TK421-71: the price stays.'), 'waits'],
    ['curly quotes that never close', () => line('INT-TK421-77 OWNER-DECISION: \u201cDoes the price stay? Yes.'), 'waits'],
    ['a curly quote closed by a straight one', () => line('INT-TK421-77 OWNER-DECISION: \u201cDoes the price stay?" Yes.'), 'waits'],
    ['words between two quoted questions only', () => line('INT-TK421-77 OWNER-DECISION: "Does it stay?" and then "For how long?".'), 'waits'],
    ['a quoted answer and a quote in the question', () => line('INT-TK421-77 OWNER-DECISION: "It stays" to "Does the "big" price stay?"'), 'freed'],
    ['the option picked, in quotes too', () => line('INT-TK421-77 OWNER-DECISION: "It stays" to "Does the price stay?"'), 'freed'],
    ['curly quotes and an answer', () => line('INT-TK421-77 OWNER-DECISION: \u201cDoes the price stay?\u201d Yes.'), 'freed'],
  ],
  // Row 409.
  'an answer rests on the record it names': [
    ['a longer number is replaced', () => settled(fx => say(fx, instead('INT-TK421-770'), 421)), 'answered'],
    ['replaced by an account that cannot write here', () => settled(fx => say(fx, instead('INT-TK421-77'), 421, { association: 'NONE', author: 'passer' })), 'answered'],
    ...Object.entries(DOUBTFUL).flatMap(([what, body]) => [
      [`${what}, the wait on a whole task`, () => settled(fx => say(fx, body, 421)), 'back'],
      [`${what}, a ready close`, () => open('INT-TK421-77', fx => say(fx, body, 421)), 'back'],
    ]),
    ['a doubtful one by an account that cannot write here', () => open('INT-TK421-77', fx => say(fx, DOUBTFUL['a dash behind the kind'], 421, { association: 'NONE', login: 'passer' })), 'answered'],
    ['a doubtful one whose author could not be asked for', () => open('INT-TK421-77', fx => { fx.github.permissions.set('failed', 502); say(fx, DOUBTFUL['a dash behind the kind'], 421, { association: 'NONE', login: 'failed' }); }), 'answered'],
    ['the ID with no owner kind above it', () => settled(fx => say(fx, 'The next one says SUPERSEDES=INT-TK421-77.\n\nOWNER-DECISION is still to come.', 421)), 'answered'],
    ['a longer number in a list', () => settled(fx => say(fx, instead('INT-TK421-70, INT-TK421-770'), 421)), 'answered'],
    ['a review of another kind replaces it', () => settled(fx => say(fx, 'Order of work\n---\nINT-TK421-79 (G2-VERDICT) SUPERSEDES=INT-TK421-77\n\nPASS.', 421)), 'answered'],
    ['replaced on the task itself', () => settled(fx => say(fx, instead('INT-TK421-77'))), 'back'],
    ['replaced with a blank line under the topic', () => settled(fx => say(fx, instead('INT-TK421-77').replace('\n---', '\n\n---'), 421)), 'back'],
    ['a ready close kept open by the newer record it names', () => open('INT-TK421-78', fx => say(fx, instead('INT-TK421-77'), 421)), 'answered'],
    ['a ready close kept open by the older record it names', () => open('INT-TK421-77', fx => say(fx, instead('INT-TK421-77'), 421)), 'back'],
    ['a ready close that names none, and one of the two is replaced', () => open(null, fx => say(fx, instead('INT-TK421-77'), 421)), 'back'],
    ['a ready close that names two, and the second is replaced', () => open('INT-TK421-77 and INT-TK421-78', fx => say(fx, instead('INT-TK421-78'), 421)), 'back'],
    ['a ready close that names two, and a third is replaced', () => open('INT-TK421-77 and INT-TK421-78', fx => say(fx, instead('INT-TK421-70'), 421)), 'answered'],
    ['a second one in short form, behind a stroke', () => open('INT-TK421-77/78', fx => say(fx, instead('INT-TK421-78'), 421)), 'back'],
    ['a second one in short form, behind a dash', () => open('INT-TK421-77, -78', fx => say(fx, instead('INT-TK421-78'), 421)), 'back'],
    ['a second one in short form, behind a word', () => open('INT-TK421-77 and 78', fx => say(fx, instead('INT-TK421-78'), 421)), 'back'],
    ['a number that is no short form', () => open('INT-TK421-77 for 78 days', fx => say(fx, instead('INT-TK421-78'), 421)), 'answered'],
    ['an ID behind SUPERSEDES= is not the one it rests on', () => open('SUPERSEDES=INT-TK421-70 INT-TK421-77', () => {}), 'answered'],
    ['a record made after the answer does not hold it', () => open(null, fx => { for (const [id, comment] of fx.github.comments) if (/INT-TK421-7[78]/.test(comment.body)) fx.github.comments.delete(id); say(fx, record(`#${TASK} stays open.`, 79), 421); }), 'back'],
    ['a ready close that names one nobody made', () => open('INT-TK421-70'), 'refused'],
    ['a ready close whose record cannot be read for days', () => open('INT-TK421-77', fx => { say(fx, instead('INT-TK421-77'), 421); fx.fails = noComments(421); }, true), 'answered'],
  ],
  'a table\'s row reads as the words its check was about': [
    ['bold, a pipe and a backslash', () => drawn('**One** a|b C:\\new \\| end\\'), 'the same'],
    ['words like a wait in the middle', () => drawn('It \u00b7 waits for the owner, then goes on'), 'the same'],
    ['words like a table\'s own mark', () => drawn('~~One~~ and \u2705 1 of 2'), 'the same'],
    ['words like a wait at the end', () => drawn('It is slow \u00b7 waits for the owner'), 'the same'],
    ['a wait of its own', () => drawn('One', { waits: ['#31', 'api'] }), 'the same'],
  ],
  'words are taken as the owner\'s decision on a wait': [
    ['the record stands on the task itself', () => asked(record(FIRST), { on: TASK }), 'taken'],
    ['it waits on two tasks and the record names one', () => asked(record(FIRST), { more: ['task #32: the page is live'] }), 'refused'],
    ['the record names both', () => asked(record(`${FIRST} So does #32.`), { more: ['task #32: the page is live'] }), 'taken'],
    ['its number only starts with the one that stands', () => asked(record(FIRST, 7)), 'refused'],
    ['it names a task whose number only starts alike', () => asked(record(`#${OTHER}0 closes whole first.`)), 'refused'],
    ['a newer owner record replaced it', () => asked(record(FIRST), { then: fx => say(fx, `Order of work\n---\nINT-TK421-79 (OWNER-DECISION) SUPERSEDES=INT-TK421-77\n\nThe other way round.`, 421) }), 'refused'],
    ['the record is quoted in a comment', () => asked(`I read:\n\n> INT-TK421-77 (OWNER-DECISION)\n>\n> ${FIRST}`), 'refused'],
    ['it is a verdict under the same number', () => asked(`Review\n---\nINT-TK421-77 (G2-VERDICT)\n\n${FIRST}`), 'refused'],
    ['it stands on a third task', () => asked(record(FIRST), { on: OTHER }), 'refused'],
    ['the comments could not be read', () => asked(record(FIRST), { then: fx => { fx.fails = noComments(421); } }), 'refused'],
  ],
  'an answered wait on a whole task stays answered': [
    ['nothing changes', () => settled(() => {}), 'answered'],
    ['the decision is replaced later', () => settled(fx => say(fx, `Order of work\n---\nINT-TK421-79 (OWNER-DECISION) SUPERSEDES=INT-TK421-77\n\nNot whole.`, 421)), 'back'],
    ['its comment is deleted', () => settled(fx => { for (const [id, comment] of fx.github.comments) if (/INT-TK421-77/.test(comment.body)) fx.github.comments.delete(id); }), 'back'],
    ['another blocker that names a row joins it', () => settled(fx => fx.patch(doc => { doc.blockers.push(`task #${OTHER} row 1: and this`); })), 'answered'],
    ['the comments cannot be read for days', () => { const fx = whole(); say(fx, record(FIRST), 421); take(fx, WHOLE, 'INT-TK421-77 says it'); fx.fails = noComments(421); fx.later(3 * DAY); stopped(fx); return now(fx, WHOLE); }, 'answered'],
  ],
  'an answer in words stays for its days': [
    ['a minute before its day is over', () => waitsFor('it can wait', () => {}, DAY - 2 * MINUTE), 'answered'],
    ['it is answered once more', () => { const fx = review('it can wait'); fx.look(DAY + HOUR); take(fx, 'REVIEW_DUE', 'still'); fx.look(HOUR); const kept = now(fx, 'REVIEW_DUE'); fx.look(DAY); return `${kept}, ${now(fx, 'REVIEW_DUE')}`; }, 'answered, back'],
    ['a second task has the same finding, answered later', () => { const fx = world(); const long = page(row(1, 'x '.repeat(4500)));
      for (const issue of [TASK, OTHER]) fx.github.issues.get(issue).body = long;
      fx.look(); take(fx, 'BODY_OVER_BUDGET', 'needed'); fx.look(20 * DAY); take(fx, 'BODY_OVER_BUDGET', 'needed', OTHER); fx.look(11 * DAY); return `${now(fx, 'BODY_OVER_BUDGET')}, ${now(fx, 'BODY_OVER_BUDGET', OTHER)}`; }, 'back, answered'],
    ['what it answers is done', () => waitsFor('it can wait', fx => { fx.merge(60); }), 'answered'],
    ['a first word that only looks like an event', () => waitsFor('PR 61 has to be in first'), 'back'],
    ['two events behind one another', () => waitsFor('pr #61, pr #62: both have to be in first'), 'back'],
    ['until, with a word for the day', () => waitsFor('until tomorrow: the reviewer is away'), 'back'],
  ],
  'an answer waits for its event': [
    ['the row it names is open', () => waitsFor(`task #${OTHER} row 2: first that one`), 'answered'],
    ['the row it names is ticked', () => waitsFor(`task #${OTHER} row 2: first that one`, fx => other(fx, page(row(1), row(2, 'Thing 2', 'x'), row(3)))), 'back'],
    ['only a box in a code block is ticked', () => waitsFor(`task #${OTHER} row 2: first that one`, fx => other(fx, `${page(row(1), row(2), row(3))}\n\`\`\`\n${row(2, 'Thing 2', 'x')}\n\`\`\`\n`)), 'answered'],
    ['the release after the one that runs', () => waitsFor('toolkit 10.0.0: it carries the fix'), 'answered'],
    ['the release that runs is newer', () => waitsFor('toolkit 9.9.9: it carries the fix'), 'refused'],
    ['the owner\'s word, given by an account that cannot write here', () => waitsFor(`owner #${OTHER} after 2026-12-20: their word`, fx => say(fx, record('Yes.'), OTHER, { association: 'NONE', author: 'passer' })), 'answered'],
    ['the owner\'s word, on that task', () => waitsFor(`owner #${OTHER} after 2026-12-20: their word`, fx => say(fx, record('Yes.'), OTHER)), 'back'],
    ['the pull request is closed unmerged', () => waitsFor('pr #61: first', fx => Object.assign(fx.github.prs.get(61), { state: 'CLOSED', closedAt: fx.now(), updated_at: fx.now() })), 'back'],
    ['a day over a year away, a month on', () => waitsFor('until 2028-01-01: later', () => {}, 31 * DAY), 'back'],
  ],
  'a row held by a blocker stays answered': [
    ['the blocker stands', () => holding(() => {}), 'answered'],
    ['the blocker is removed', () => holding(fx => fx.patch(doc => { doc.blockers = []; })), 'back'],
    ['the blocker is met', () => holding(fx => fx.merge(61)), 'back'],
    ['only a blocker that holds other rows is left', () => holding(fx => fx.patch(doc => { doc.blockers = ['rows 2, 3: pr #61: those with it']; })), 'back'],
    ['the blocker cannot be read', () => { const fx = held(); fx.later(DAY); fx.fails = (method, endpoint) => /\/pulls\/61$/.test(endpoint); fx.pass(); return now(fx, 'ROWS_UNTICKED'); }, 'answered'],
  ],
  'a row that waits on somebody is left alone until its next check': [
    ['a record is posted', () => heard(fx => say(fx, record('Yes.'))), '1-3|'],
    ['a second record behind one that was answered', () => heard(fx => { say(fx, record('Yes.')); fx.look(); fx.confirm('1-3', 'person'); say(fx, record('And no.', 78)); }), '1-3|'],
    ['a third record behind an acknowledged second one', () => heard(fx => { for (const id of [77, 78]) { say(fx, record('Not yet.', id)); fx.look(); fx.ok(`ack --finding ${fx.open('ROWS_UNCHECKED').id}`, '--next', 'ask again'); } say(fx, record('Yes.', 79)); fx.look(); assert.equal(fx.open('ROWS_UNCHECKED').state, 'new'); }), '1-3|'],
    ['an acknowledged one with no newer record', () => heard(fx => { say(fx, record('Not yet.')); fx.look(); fx.ok(`ack --finding ${fx.open('ROWS_UNCHECKED').id}`, '--next', 'ask again'); fx.look(HOUR); assert.equal(fx.open('ROWS_UNCHECKED').state, 'acknowledged'); }), '1-3|'],
    ['one row is answered, two are not', () => heard(fx => { say(fx, record('Yes.')); fx.look(); fx.confirm('2', 'person'); }), '1,3|'],
    ['a record with a blank line under its topic', () => heard(fx => say(fx, record('Yes.').replace('\n---', '\n\n---'))), '1-3|'],
    ['a request with a blank line under its topic', () => heard(fx => say(fx, 'Order of work\n\n---\n\nINT-TK421-77 OWNER-DECISION AWAITED')), 'left alone'],
    ['the comments could not be read that pass', () => heard(fx => { say(fx, record('Yes.')); fx.fails = noComments(TASK); stopped(fx); fx.fails = () => false; }), '1-3|'],
    ['the rows wait on a day', () => { const fx = world(); fx.look(); fx.confirm('1-3', 'date', 'the shop opens', TASK, '2026-12-28'); say(fx, record('Yes.')); return fx.look() ?? 'left alone'; }, 'left alone'],
    ['a record of another kind', () => heard(fx => say(fx, 'Review\n---\nINT-TK421-78 (G2-VERDICT)\n\nPASS.')), 'left alone'],
    ['a verdict under a topic with a colon', () => heard(fx => say(fx, 'Owner decision: read\n---\nINT-TK421-78 (G2-VERDICT)\n\nThe OWNER-DECISION stands.')), 'left alone'],
    ['the result of the owner\'s test', () => heard(fx => say(fx, 'OWNER-UAT-RESULT: PR #60 PASSED\n---\nIt works.'), { waits: 'live' }), '1-3|'],
  ],
  'a step printed is one that can be taken': [
    ['the two commands of a wait on a whole task', () => { const fx = whole(); fx.later(MINUTE); const [found] = fx.pass().findings.filter(finding => finding.code === WHOLE); const fs = require('node:fs'), file = path.join(require('node:os').tmpdir(), `answers-${process.pid}.txt`);
      try {
        const add = /row-write --issue (\d+) --add/.exec(found.detail)?.[1];
        if (!add) return 'none';
        fs.writeFileSync(file, '- [ ] The new version is live.'); fx.ok(`row-write --issue ${add} --add --file ${file}`);
        const blocker = /"(task #\d+ row )<id>: <why>"/.exec(found.detail)[1];
        fs.writeFileSync(file, JSON.stringify({ blockers: [`${blocker}3: the new version is live`] })); fx.ok(`update --issue ${TASK} --patch ${file}`);
      } finally { fs.rmSync(file, { force: true }); }
      fx.look(); return fx.open(WHOLE) ? 'still raised' : 'cleared'; }, 'cleared'],
    ['the words that say when it comes back', () => { const fx = review(); return fx.ok(`dispose --finding ${fx.open('REVIEW_DUE').id}`, '--reason', 'it can wait').comes_back; }, 'the next day, if it still stands; to wait for something, open the reason with it, as "pr #12: <why>", "task #12 row 3: <why>" or "until 2027-01-15: <why>"'],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, run, expected] of inputs) test(`BREAKS ${place}: ${what}`, () => assert.equal(said(run), expected));
