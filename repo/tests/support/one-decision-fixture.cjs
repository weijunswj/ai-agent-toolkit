'use strict';

// One task of a programme on a fake GitHub, and what every reader of the owner's decisions makes of a comment on it: the wait, an
// answer that rests on it, the status, the handover file, the trace and the frozen page, each through its real command or pass.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { HOUR, MINUTE, TASK, load, page, row, world } = require('./row-checks-fixture.cjs');

const TOPIC = 'Order of work';
const ID = 'INT-TK421-77', OLD = 'INT-TK421-70', OTHER = 31;
const say = (fx, body, issue = TASK, extra = {}) => { fx.later(MINUTE); return fx.github.addComment(issue, { body, createdAt: fx.now(), ...extra }); };
const link = id => `#issuecomment-${id}`;

// ---- the readers: each says whether it takes comment `id` as a decision, and `named` whether it names it at all ----

const section = (text, from) => text.slice(text.indexOf(from) + from.length).split(/^## /m)[0];
function read(text, id) {
  const lines = text.split('\n').filter(line => line.includes(`${link(id)})`));
  const other = /^- (?:Not read as an owner decision|Left out|Not known)|^Not read as an owner decision/;
  return { takes: lines.some(line => line.startsWith('- ') && !other.test(line)), named: lines.length > 0 };
}
function trace(fx, { issue = TASK, args = [] } = {}) {
  const gh = argv => {
    const response = fx.github.request('GET', argv.at(-1));
    assert.equal(response.status, 200, argv.at(-1));
    return JSON.stringify(response.json);
  };
  let text = '';
  load('decision-history.cjs').main(['--repo', 'acme/app', '--child', String(issue), '--parent', '421', '--record-prefix', 'INT-TK421-', '--full', ...args], { write: part => { text += part; } }, { gh });
  return text;
}
// The heading of the trace's list that holds the comment.
function listOf(text, id) {
  let heading = null;
  for (const line of text.split('\n')) { if (!line.startsWith('- ')) heading = line; else if (line.includes(`${link(id)})`)) return heading; }
  return null;
}
const handed = (fx, issue = TASK) => section(fx.prints(`handover --issue ${issue}`), '## RECENT DECISIONS');
function frozen(fx) {
  Object.assign(fx.github.issues.get(TASK), { state: 'closed', state_reason: 'completed', closed_at: fx.now(), body: page(row(1, 'Thing 1', 'x')) });
  say(fx, '<!-- toolkit-closing kind=story -->\nPlan in short: it is done.\n\nIt shipped.');
  fx.patch(doc => { doc.lifecycle = 'DONE'; doc.completed_at = fx.now(); });
  for (let i = 0; i < 4 && !fx.github.issues.get(TASK).body.includes('# RECORD'); i += 1) fx.look(25 * HOUR);
  const text = fx.github.issues.get(TASK).body;
  assert.ok(text.includes('## DECISIONS'), 'the page is frozen');
  return section(text, '## DECISIONS');
}
const waiting = () => { const fx = world(); fx.look(); fx.patch(doc => { doc.blockers = [`owner #${TASK} after 2026-12-20: the price`]; }); fx.look(); return fx; };

// Whether the task's status takes comment `id` as the owner's word for an accepted known limit on its page.
const limitPage = (record, id) => `${page(row(1))}\n\n## ACCEPTED KNOWN LIMITS\n\n- **PR 60 G2 L1:** it is slow. Approved: ${record} (https://github.com/acme/app/issues/${TASK}${link(id)}). Doc: docs/a.md#slow\n`;
function approves(fx, record, id) {
  fx.github.issues.get(TASK).body = limitPage(record, id);
  const status = JSON.parse(fx.prints(`status --issue ${TASK} --json`)), { limits } = (status.tasks || [status])[0];
  return { takes: limits.length === 0, named: limits.some(({ problem }) => problem.includes(link(id))) };
}
// The name the lookup of records gives a comment on the task, or null.
function lookedUp(body, { association = 'OWNER' } = {}) {
  const scripts = '../../../repo/scripts', names = new (load(`${scripts}/toolkit-lookup-names.cjs`).RecordNames)({ parents: [{ issue: 421, record_prefix: 'INT-TK421-' }] });
  const [found] = new (load(`${scripts}/toolkit-lookup-records.cjs`).RecordSet)({ comments: [{ id: 7, node: 'n', issue: TASK, body, association, created_at: '2026-12-20T00:00:00Z' }] }, names).all;
  return found?.tag ?? null;
}
// What every reader makes of one comment on the task, which also says that #31 closes whole first.
function readers(text, extra = {}) {
  const body = `${text}\n\n#${OTHER} closes whole first.`, fx = waiting(), id = say(fx, body, TASK, extra), got = {};
  fx.look();
  got.wait = { takes: Boolean(fx.open('UNBLOCKED')) };
  fx.github.issues.get(OTHER).body = page(row(1), row(2, '**PR 60 G2 L1 (wording, row):** three texts are out of date.'));
  fx.patch(doc => { doc.blockers = [`task #${OTHER}: the new version is live`]; });
  fx.look();
  try { fx.ok(`dispose --finding ${fx.open('BLOCKER_WHOLE_TASK').id}`, '--reason', `${/INT-TK\d+-\d+/.exec(body)?.[0] ?? ID}: the owner closes it whole first`); got.answer = { takes: true }; } catch (error) {
    assert.equal(error.code, 'FINDING_REASON_UNCHECKED'); got.answer = { takes: false };
  }
  fx.patch(doc => { doc.blockers = []; });
  const status = JSON.parse(fx.prints(`status --issue ${TASK} --json`)), task = (status.tasks || [status])[0];
  got.status = { takes: String(task.owner_record?.url || '').endsWith(link(id)) };
  got.handover = read(handed(fx), id);
  got.page = { takes: new RegExp(`· Newest: \\[\\d+\\]\\([^)]*${link(id)}\\)`).test(fx.github.issues.get(TASK).body) };
  const listed = trace(fx), heading = listOf(listed, id);
  got.trace = { takes: /live decisions|owner records without a topic/.test(heading) && !listed.split('\n').some(line => line.includes(`${link(id)})`) && line.includes('not known to write here')), named: heading !== null };
  got.limits = approves(fx, /INT-TK\d+-\d+/.exec(body)?.[0] ?? ID, id);
  got.frozen = read(frozen(fx), id);
  return got;
}

// What `rows` says to a list of rows for the task, recorded in `record`.
const rows = (fx, record) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'one-reader-')), 'rows.json');
  fs.writeFileSync(file, JSON.stringify({ items: [{ id: 1, slice: 'S1', text: 'The price' }] }));
  try { fx.ok(`rows --issue ${TASK} --file ${file} --record ${record}`); return 'set'; } catch (error) { return `${error.code} ${error.message}`; } finally { fs.rmSync(path.dirname(file), { recursive: true, force: true }); }
};
// ---- an answer that rests on a record ----

const WHOLE = 'BLOCKER_WHOLE_TASK', THIRD = 32;
const by = (on, body = `${TOPIC}\n---\nINT-TK421-79 (OWNER-DECISION) SUPERSEDES=${ID}\n\nAll go as they come.`) => fx => say(fx, body, on);
// #30 waits on the whole of #31, as the owner decided on the programme's parent; then what happens.
function waitsWhole(then = () => {}) {
  const fx = world();
  fx.github.issues.get(OTHER).body = page(row(1), row(2, '**PR 60 G2 L1 (wording, row):** three texts are out of date.'));
  fx.github.addIssue(THIRD, { body: page(row(1)) });
  fx.patch(doc => { doc.blockers = [`task #${OTHER}: first that one`]; });
  fx.look();
  say(fx, `${TOPIC}\n---\n${ID} (OWNER-DECISION)\n\n#${OTHER} closes whole first.`, 421);
  const id = then(fx);
  fx.look();
  return { fx, id };
}
// What the command says, and whether the next pass brings the finding back.
function answered(fx, code, reason) {
  let said;
  try { said = `taken: ${fx.ok(`dispose --finding ${fx.open(code).id}`, '--reason', reason).comes_back}`; } catch (error) { said = `${error.code}: ${error.message}`; }
  if (said.startsWith('taken')) { fx.look(); said = `${fx.open(code) ? 'back, ' : 'stays, '}${said}`; }
  return said;
}
module.exports = { ID, OLD, OTHER, TASK, THIRD, TOPIC, WHOLE, answered, by, frozen, handed, limitPage, link, listOf, load, lookedUp, read, readers, rows, say, trace, waiting, waitsWhole, world };
