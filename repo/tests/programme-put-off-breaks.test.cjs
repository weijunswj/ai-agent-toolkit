'use strict';

// The break list of #1808 rows 285 and 286: every place in the change that lets an answer through, takes a finding as a new
// one, or leaves a comment unsaid, each with inputs that meet its condition as coded and must still be refused, kept or
// said. `expected` was written before the run. Run against an older source with A2A_SOURCE_ROOT.

const assert = require('node:assert/strict');
const test = require('node:test');
const { HOUR, MINUTE, TASK, fixture } = require('./support/stale-findings-fixture.cjs');

const said = run => { try { run(); return 'taken'; } catch (error) { return error.code !== 'FINDING_NEEDS_WORK' ? `${error.code} ${error.message}` : /could not be read/.test(error.message) ? 'refused, unread' : 'refused'; } };
const answer = (fx, command, ...extra) => said(() => fx.ok(command, ...extra));
const blocked = (fx, blockers, issue = TASK) => { fx.later(MINUTE); fx.patch(doc => { doc.blockers = blockers; }, issue); };
const otherPr = (fx, number, extra = {}) => { fx.later(MINUTE); fx.github.addPr(number, { head: 'c'.repeat(40), body: 'Other work', branch: `other/${number}`, createdAt: fx.now(), ...extra }); };
function stale() {
  const fx = fixture();
  fx.openPr(60); fx.step('Controller: wait for the review'); fx.verdict(60, 'FAIL');
  fx.id = fx.raised('NEXT_ACTION_STALE').id;
  fx.ack = (...extra) => answer(fx, `ack --finding ${fx.id}`, '--next', 'later', ...extra);
  return fx;
}
// Acknowledged once, that ran out, and a pass saw it; then the answer to one more ack.
const ranOut = () => { const fx = stale(); fx.ack(); fx.later(25 * HOUR); fx.raised('NEXT_ACTION_STALE'); return fx; };
const after = (change, fx = ranOut()) => { change(fx); return fx.ack(); };
// Slice api's builder and slice web's, each with its own next step, and a verdict on api's pull request after both.
function slices() {
  const fx = fixture();
  fx.openPr(60); fx.pass();
  fx.gate('g1-own', 'G1'); fx.gate('g1-api', 'G1', 'api'); fx.gate('g1-web', 'G1', 'web');
  fx.returned('g1-api', 60); fx.pass();
  fx.verdict(60, 'FAIL');
  fx.id = fx.raised('NEXT_ACTION_STALE').id;
  fx.ack = () => answer(fx, `ack --finding ${fx.id}`, '--next', 'later');
  fx.sliceStep = name => { fx.later(MINUTE); fx.patch(doc => { doc.private.jobs.find(job => job.name === name).next_action = `Executor: go on with ${name}`; }); };
  return fx;
}
function unticked(rows = '1') {
  const fx = fixture();
  fx.openPr(60, `Refs #${TASK}${rows ? `\n\nRows #${TASK}: ${rows}` : ''}`); fx.merge(60);
  fx.id = fx.raised('ROWS_UNTICKED').id;
  fx.dispose = () => answer(fx, `dispose --finding ${fx.id}`, '--reason', 'later');
  return fx;
}
const say = (fx, body, extra = {}, issue = TASK) => { fx.later(MINUTE); return fx.github.addComment(issue, { body, createdAt: fx.now(), ...extra }); };
const record = (text, id = 7) => `Task 30 rows\n---\nINT-TK421-${id}: ${text}`;
const notes = fx => (fx.raised('ROWS_UNTICKED')?.diagnostics.notes || []).map(note => `${note.pr} ${note.why}`).sort().join(', ') || 'nothing';
// An untagged comment on #60, then what else happens; what the finding says of comments.
const noted = change => { const fx = unticked(null); say(fx, `PR #60\n\nRows #${TASK}: 1`); change(fx); return notes(fx); };
const alone = (body, extra) => { const fx = unticked(null); say(fx, body, extra); return notes(fx); };
// Both tasks' rows are open, then a sweep reads neither comments of `failing`; what each finding says.
function unread(failing, change = () => {}) {
  const fx = fixture();
  fx.openPr(60, `Refs #${TASK}, #31`); fx.merge(60);
  for (const issue of [TASK, 31]) fx.patch(doc => { doc.lifecycle = 'PLANNED'; }, issue);
  fx.raised('ROWS_UNTICKED'); fx.prints('refresh --json');
  for (const issue of [TASK, 31]) say(fx, 'Hello', {}, issue);
  change(fx);
  fx.fails = (method, endpoint, body) => failing.some(issue => endpoint.includes(`issues/${issue}/comments`)) || /taskFacts/.test(body?.query || '');
  fx.later(3 * HOUR);
  fx.prints('refresh --json');
  return [TASK, 31].map(issue => { const entry = fx.entry('ROWS_UNTICKED', issue); return `${entry.state}${entry.diagnostics.comments ? ' unread' : ''}`; }).join(', ');
}

const TABLE = {
  'a second ack goes through on a blocker not met yet': [
    ['its one blocker merged since', () => after(fx => { otherPr(fx, 70, { merged: true, mergedAt: fx.now() }); blocked(fx, ['pr #70: first']); }), 'refused'],
    ['its one blocker is the task itself', () => after(fx => blocked(fx, [`task #${TASK}: its own rows`])), 'refused'],
    ['it waits for a build slot', () => after(fx => blocked(fx, ['task #31: build slots are full'])), 'refused'],
    ['another task lists the blocker', () => after(fx => blocked(fx, ['task #421: x', 'pr #70: first'], 31)), 'refused'],
    ['its pull request was closed unmerged', () => after(fx => { otherPr(fx, 70, { state: 'CLOSED' }); blocked(fx, ['pr #70: first']); }), 'refused'],
    ['one met and a second whose read failed', () => after(fx => { otherPr(fx, 70, { merged: true, mergedAt: fx.now() }); blocked(fx, ['pr #70: first', 'task #31: then']); fx.fails = (method, endpoint) => /issues\/31$/.test(endpoint); }), 'refused, unread'],
    ['a row of a page whose read failed', () => after(fx => { blocked(fx, ['task #31 row 2: first']); fx.fails = (method, endpoint) => /issues\/31$/.test(endpoint); }), 'refused, unread'],
    ['a row that is ticked', () => after(fx => { const page = fx.github.issues.get(31); page.body = page.body.replace('- [ ] 2.', '- [x] 2.'); blocked(fx, ['task #31 row 2: first']); }), 'refused'],
    ['the owner records of a page whose read failed', () => after(fx => { blocked(fx, ['owner #31 after 2026-12-20: their word']); fx.fails = (method, endpoint) => /issues\/31\/comments/.test(endpoint); }), 'refused, unread'],
    ['taken once, and the blocker removed before the next', () => { const fx = ranOut(); blocked(fx, ['task #31: first']); const first = fx.ack(); fx.later(25 * HOUR); fx.raised('NEXT_ACTION_STALE'); blocked(fx, []); return `${first}, ${fx.ack()}`; }, 'taken, refused'],
  ],
  'an ack is taken as the first': [
    ['one with a short due time ran out', () => { const fx = stale(); fx.ack('--due', new Date(fx.github.clock + HOUR).toISOString()); fx.later(2 * HOUR); fx.raised('NEXT_ACTION_STALE'); return fx.ack(); }, 'refused'],
    ['one handed to the owner ran out', () => { const fx = stale(); fx.ack('--owner'); fx.later(25 * HOUR); fx.raised('NEXT_ACTION_STALE'); return fx.ack(); }, 'refused'],
    ['one restated in other words ran out', () => { const fx = stale(); fx.ack(); fx.ok(`ack --finding ${fx.id}`, '--next', 'after tea'); fx.later(25 * HOUR); fx.raised('NEXT_ACTION_STALE'); return fx.ack(); }, 'refused'],
    ['a second event came on the step nobody set', () => after(fx => { fx.verdict(60, 'PASS'); fx.raised('NEXT_ACTION_STALE'); }), 'refused'],
    ['two more passes ran', () => after(fx => { fx.raised('NEXT_ACTION_STALE'); fx.raised('NEXT_ACTION_STALE'); }), 'refused'],
    ['a pass whose list of open pull requests failed ran between', () => after(fx => { fx.fails = (method, endpoint, body) => /pulls\?state=/.test(endpoint) || /pullRequests\(/.test(body?.query || ''); fx.raised('NEXT_ACTION_STALE'); fx.fails = () => false; }), 'refused'],
  ],
  'a finding is taken as cleared and back': [
    ['the same words written again', () => after(fx => { fx.step('Controller: wait for the review'); fx.verdict(60, 'PASS'); fx.raised('NEXT_ACTION_STALE'); }), 'refused'],
    ['only another slice\'s step was set, and that went stale too', () => { const fx = slices(); fx.ack(); fx.sliceStep('web'); fx.openPr(61); fx.later(25 * HOUR); fx.raised('NEXT_ACTION_STALE'); return fx.ack(); }, 'refused'],
    ['what it was raised for went away and something else came, the step never set', () => { const fx = fixture(); fx.step('Controller: wait'); fx.openPr(60); fx.id = fx.raised('NEXT_ACTION_STALE').id; answer(fx, `ack --finding ${fx.id}`, '--next', 'later');
      Object.assign(fx.github.prs.get(60), { state: 'CLOSED', closedAt: fx.now() }); fx.openPr(61); fx.later(25 * HOUR); fx.raised('NEXT_ACTION_STALE'); return answer(fx, `ack --finding ${fx.id}`, '--next', 'later'); }, 'refused'],
    ['a disposed one with another event on the same step', () => { const fx = stale(); fx.ok(`dispose --finding ${fx.id}`, '--reason', 'known'); fx.verdict(60, 'PASS'); fx.raised('NEXT_ACTION_STALE'); return fx.entry('NEXT_ACTION_STALE').state; }, 'disposed'],
    ['another task\'s step was set', () => after(fx => { fx.later(MINUTE); fx.patch(doc => { doc.next_action = 'Executor: go on'; }, 31); fx.verdict(60, 'PASS'); fx.raised('NEXT_ACTION_STALE'); }), 'refused'],
    ['its blockers were rewritten and the step was not', () => after(fx => { blocked(fx, ['task #31: first']); fx.raised('NEXT_ACTION_STALE'); blocked(fx, []); fx.raised('NEXT_ACTION_STALE'); }), 'refused'],
    ['its step was set and went stale with no pass, then the running ack was put in other words', () => { const fx = stale(); fx.ack(); fx.step('Executor: fix round'); fx.verdict(60, 'PASS'); fx.ok(`ack --finding ${fx.id}`, '--next', 'after tea'); fx.later(25 * HOUR); fx.raised('NEXT_ACTION_STALE'); return fx.ack(); }, 'refused'],
    // The other way round: these did clear, and must not be held to the earlier answer.
    ['a disposed one whose step was set, a quiet pass, and stale again', () => { const fx = stale(); fx.ok(`dispose --finding ${fx.id}`, '--reason', 'known'); fx.step('Executor: fix round'); fx.raised('NEXT_ACTION_STALE'); fx.verdict(60, 'PASS'); fx.raised('NEXT_ACTION_STALE'); return fx.entry('NEXT_ACTION_STALE').state; }, 'new'],
    ['its step was set, and the pass between could not list the open pull requests', () => after(fx => { fx.step('Executor: fix round'); fx.fails = (method, endpoint, body) => /pulls\?state=/.test(endpoint) || /pullRequests\(/.test(body?.query || ''); fx.raised('NEXT_ACTION_STALE'); fx.fails = () => false; fx.verdict(60, 'PASS'); fx.raised('NEXT_ACTION_STALE'); }), 'taken'],
    ['an ack still running with another event on the same step', () => { const fx = stale(); fx.ack(); fx.verdict(60, 'PASS'); return fx.raised('NEXT_ACTION_STALE').state; }, 'acknowledged'],
  ],
  'a dispose of rows or a board row goes through': [
    ['its one blocker merged since', () => { const fx = unticked(); otherPr(fx, 70, { merged: true, mergedAt: fx.now() }); blocked(fx, ['pr #70: first']); return fx.dispose(); }, 'refused'],
    ['words nobody can check beside a met one', () => { const fx = unticked(); otherPr(fx, 70, { merged: true, mergedAt: fx.now() }); blocked(fx, ['the owner is away', 'pr #70: first']); return fx.dispose(); }, 'refused'],
    ['a blocker whose read failed', () => { const fx = unticked(); blocked(fx, ['pr #70: first']); fx.fails = (method, endpoint) => /pulls\/70$/.test(endpoint); return fx.dispose(); }, 'refused, unread'],
    ['a second merged pull request with open rows behind a first ticked one', () => { const fx = unticked(); fx.openPr(61, `Refs #${TASK}\n\nRows #${TASK}: 2`); fx.merge(61); const page = fx.github.issues.get(TASK); page.body = page.body.replace('- [ ] 1.', '- [x] 1.'); fx.raised('ROWS_UNTICKED'); return fx.dispose(); }, 'refused'],
    ['no rows line, and a comment about it not counted', () => { const fx = unticked(null); say(fx, `PR #60\n\nRows #${TASK}: none`); fx.raised('ROWS_UNTICKED'); return fx.dispose(); }, 'refused'],
    ['the rows ticked on the page and no pass since', () => { const fx = unticked(); const page = fx.github.issues.get(TASK); page.body = page.body.replace('- [ ] 1.', '- [x] 1.'); const first = fx.dispose(); fx.github.issues.get(TASK).updated_at = fx.now(); fx.raised('ROWS_UNTICKED'); return `${first}, ${fx.entry('ROWS_UNTICKED').state}`; }, 'refused, resolved'],
  ],
  'a counted record hides the note': [
    ['a later one for another pull request', () => noted(fx => { fx.openPr(61); fx.merge(61); say(fx, record('PR #61\n\nRows: none')); }), '60 untagged'],
    ['a later one by an account that cannot write', () => noted(fx => say(fx, record('PR #60\n\nRows: none'), { association: 'CONTRIBUTOR' })), '60 untagged'],
    ['a later record with no rows line', () => noted(fx => say(fx, record('PR #60 is recorded'))), '60 untagged'],
    ['a later one for another task', () => noted(fx => say(fx, record('PR #60\n\nRows #31: none'))), '60 untagged'],
    ['one before it', () => { const fx = unticked(null); say(fx, record('PR #60\n\nRows: 1')); say(fx, `PR #60\n\nRows #${TASK}: none`); return notes(fx); }, '60 untagged'],
    ['a second pull request noted beside it', () => noted(fx => { fx.openPr(61); fx.merge(61); say(fx, record('PR #61 and PR #62\n\nRows: 2')); }), '60 untagged, 61 several'],
  ],
  'a comment is passed over with no word': [
    ['names the pull request in its tag alone', () => alone('PR 60 rows\n---\nINT-TK421-7: checked\n\nRows: 1'), '60 unnamed'],
    ['its rows line for this task does not read, behind one for another', () => alone(record(`PR #60\n\nRows #31: 1\nRows #${TASK}: 1-3`)), '60 unreadable'],
    ['names it beside another it calls PR', () => alone(record('PR #61, and #60 too\n\nRows: 1')), '60 several'],
    ['lower case', () => alone(record('pr #60 built it\n\nRows: 1')), '60 unnamed'],
    ['an author association this copy does not know', () => alone(record('PR #60\n\nRows: 1'), { association: 'VISITOR' }), '60 author'],
    ['names no pull request at all', () => alone(record('row 1 is built\n\nRows: 1')), '60 unnamed'],
    ['no hash, as rows records here have been written', () => alone(`Rows record for merged PR 60.\n\nRows #${TASK}: 1`), '60 untagged'],
    ['the hash run into the word', () => alone(record('PR#60\n\nRows: 1')), '60 unnamed'],
    ['in full words with no hash', () => alone(record('pull request 60 built it\n\nRows: 1')), '60 unnamed'],
    ['the task number run into the word', () => alone(record(`PR #60\n\nRows#${TASK}: 1`)), '60 unreadable'],
    ['one that names none after one that names it', () => noted(fx => say(fx, record('row 2 is built\n\nRows: 2'))), '60 untagged'],
    // Not about this pull request or this task: saying it was not counted for it would be false.
    ['another number alone', () => alone(record('#61 built it\n\nRows: 1')), 'nothing'],
    ['a row dropped, which needs no pull request named', () => alone(record('row 2 goes\n\nRows: 2 (dropped)')), 'nothing'],
    ['a plan from before the merge that names none', () => { const fx = fixture(); fx.openPr(60); say(fx, `The next slice\n\nRows #${TASK}: 1`); fx.merge(60); return notes(fx); }, 'nothing'],
    ['a stranger\'s that names none', () => alone(record('row 1 is built\n\nRows: 1'), { association: 'NONE' }), 'nothing'],
    ['a longer number', () => alone(record('PR #600 built it\n\nRows: 1')), 'nothing'],
    ['another repository\'s pull request', () => alone(record('https://github.com/acme/other/pull/60 and acme/other#60\n\nRows: 1')), 'nothing'],
    ['rows of another task alone', () => alone('PR #60\n\nRows #31: 1'), 'nothing'],
  ],
  'comments that were not read': [
    ['of one task, the other read', () => unread([TASK]), 'new unread, new'],
    ['of both', () => unread([TASK, 31]), 'new unread, new unread'],
    ['of none', () => unread([]), 'new, new'],
    ['with a disposed one, which shows nowhere', () => unread([TASK, 31], fx => { blocked(fx, ['owner #31 after 2026-12-20: their word']); fx.ok(`dispose --finding ${fx.entry('ROWS_UNTICKED').id}`, '--reason', 'waits'); }), 'disposed, new unread'],
  ],
};

for (const [place, inputs] of Object.entries(TABLE)) for (const [input, run, expected] of inputs) test(`${place}: ${input}`, () => {
  assert.equal(run(), expected);
});
test('every place has at least four inputs', () => { for (const inputs of Object.values(TABLE)) assert.ok(inputs.length >= 4); });
