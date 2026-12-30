'use strict';

// The break list of the answers that come back (#1808 rows 392 and 393): every place that takes an answer, keeps a finding
// answered, takes two things as one or leaves a waiting row alone, each with inputs that meet its condition as coded and must
// still be refused, come back or be listed. `expected` was written before the run. A2A_SOURCE_ROOT runs an older source.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { DAY, HOUR, MINUTE, TASK, page, row, world } = require('./support/row-checks-fixture.cjs');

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

const BREAKS = {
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
    ['a day over a year away', () => take(review(), 'REVIEW_DUE', 'until 2028-01-01: later'), 'refused'],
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
    ['one row is answered, two are not', () => heard(fx => { say(fx, record('Yes.')); fx.look(); fx.confirm('2', 'person'); }), '1,3|'],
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
    ['the words that say when it comes back', () => { const fx = review(); return fx.ok(`dispose --finding ${fx.open('REVIEW_DUE').id}`, '--reason', 'it can wait').comes_back; }, 'the next day, if it still stands; to wait for something, open the reason with it, as "pr #12: <why>" or "until 2027-01-15: <why>"'],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, run, expected] of inputs) test(`BREAKS ${place}: ${what}`, () => assert.equal(said(run), expected));
