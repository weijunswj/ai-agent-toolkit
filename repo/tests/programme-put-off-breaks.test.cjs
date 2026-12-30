'use strict';

// The break list of #1808 rows 285 and 286: every place in the change that lets an answer through, takes a finding as a new
// one, or leaves a comment unsaid, each with inputs that meet its condition as coded and must still be refused, kept or
// said, and every way the first review and its sibling check found an old answer kept for a newer step, a reason that is not
// true of its comment, an answer offered that is refused, a wait said as unread for ever, and a finding that comes back and
// stops the pass (row 300). `expected` was written before
// the run. Run against an older source with A2A_SOURCE_ROOT.

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { BELOW, HOUR, MINUTE, READY, ROOT, SCRIPTS, TASK, controller, fixture, sha, state } = require('./support/stale-findings-fixture.cjs');
const { BlockerFacts, keptOpenProblem } = require(path.join(SCRIPTS, 'programme-blockers.cjs'));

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

// A stale next step with a second pull request open, answered as `command` says; then what happened, then a whole pass.
// `left` is what the finding is after it; `next` the answer to one more ack once a day has gone by.
function answered(command, minToolkit = READY) {
  const fx = fixture({ minToolkit });
  fx.openPr(60); fx.openPr(61); fx.step('Controller: wait for the review'); fx.verdict(60, 'FAIL');
  fx.id = fx.raised('NEXT_ACTION_STALE').id;
  fx.answer = given => (given === 'dispose' ? fx.ok(`dispose --finding ${fx.id}`, '--reason', 'known') : fx.ok(`ack --finding ${fx.id}`, '--next', 'later'));
  if (command) fx.answer(command);
  fx.left = () => { fx.raised('NEXT_ACTION_STALE'); return fx.entry('NEXT_ACTION_STALE')?.state ?? (fx.parent().private.attention_kept?.[fx.id] ? 'kept off the list' : 'gone'); };
  fx.next = () => { fx.later(25 * HOUR); fx.raised('NEXT_ACTION_STALE'); return answer(fx, `ack --finding ${fx.id}`, '--next', 'later'); };
  return fx;
}
const newStep = fx => fx.step('Executor: fix round');
// A pass while a read fails, as `fails` says.
const partly = (fx, fails) => { fx.fails = fails; fx.later(MINUTE); fx.pass(); fx.fails = () => false; };
const noVerdicts = (method, endpoint, body) => /riskTiers/.test(body?.query || '');
const noOpenList = (method, endpoint, body) => /pulls\?state=/.test(endpoint) || /pullRequests\(/.test(body?.query || '');
// A write to the programme that reads no next step.
const otherWrite = fx => fx.prints('reconcile --apply --issue 31', '--session', controller.session, '--controller', '--json');
// 200 newer answers, so the next pass moves this one off the list.
const crowd = fx => { const { doc, sha: blob } = fx.store.read('parent', 421);
  const others = Array.from({ length: 200 }, (_, index) => ({ id: state.findingId('reconcile', 'CHILD_ADDED', 1000 + index, null), source: 'reconcile', code: 'CHILD_ADDED', issue: 1000 + index, head: null, state: 'disposed', first_seen: fx.now(), changed_at: fx.now() }));
  fx.store.write('parent', 421, { ...doc, attention: [...doc.attention, ...others] }, { sha: blob, previous: doc });
  fx.raised('NEXT_ACTION_STALE');
  assert.ok(fx.parent().private.attention_kept[fx.id], 'the answer moved off the list'); };
// An older copy, which reads no kept answer, raised the finding again as new.
const olderCopy = fx => { fx.later(MINUTE); const { doc, sha: blob } = fx.store.read('parent', 421);
  const again = { id: fx.id, source: 'reconcile', code: 'NEXT_ACTION_STALE', issue: TASK, head: null, state: 'new', first_seen: fx.now(), changed_at: fx.now() };
  fx.store.write('parent', 421, { ...doc, attention: [...doc.attention.filter(entry => entry.id !== fx.id).slice(1), again] }, { sha: blob, previous: doc }); };
// The reason in the words the finding prints for one comment on pull request #60.
const words = body => { const fx = unticked(null); say(fx, body); fx.raised('ROWS_UNTICKED'); return /but not counted for PR #60, since (.*?): https/.exec(fx.prints('attention'))?.[1] ?? 'nothing'; };
// What `owner #<n>` gives for the owner records of `body` posted on #31, as a ready close kept open reads them.
const keptOpen = (target, body = null) => { const fx = fixture(); if (body) say(fx, body, {}, 31);
  const reader = new state.ProgrammeGraphReader({ transport: fx.github, repository: 'acme/app' });
  const facts = new BlockerFacts({ request: (...args) => fx.github.request(...args), repository: 'acme/app', prefix: 'INT-TK421-', history: require(path.join(SCRIPTS, 'decision-history.cjs')), readComments: n => reader.comments(n) });
  return keptOpenProblem({ issue: target, state: 'new', changed_at: '2026-12-20T00:00:00Z' }, `owner #${target} after 2026-12-20: they said so`, 421, (...named) => facts.ownerSince(...named)) ?? 'taken'; };
const agentUat = (at = null) => { const fx = fixture(); fx.gate('g1-own', 'G1'); fx.openPr(60); fx.pass();
  fx.patch(doc => { doc.uat = { ...doc.uat, state: 'PENDING', at_head: sha(60) }; doc.private.agent_uat = { state: 'STARTED', at_head: sha(60), evidence: 'evidence/uat/REPORT.md', ...(at ? { at } : {}) }; });
  fx.later(25 * HOUR); fx.later(MINUTE); return fx.pass().findings.find(entry => entry.code === 'BOARD_ROW_STALE' && entry.issue === TASK)?.detail ?? 'nothing'; };
const offered = text => (text === 'nothing' ? text : /dispose/.test(text) ? 'offers a dispose' : 'offers none');
const blockedOn = (blocker, fails = () => false, change = () => {}) => { const fx = unticked(); blocked(fx, [blocker]); change(fx); fx.fails = fails; return fx.dispose(); };

// Every finding code that stores details, read from the code list by what a run keeps, so a new code is covered as it is added.
const NOW = '2026-12-20T00:00:00.000Z';
const DETAILED = Object.entries(state.FINDING_CODES).filter(([code, { source }]) => state.foldList([], { source, complete: true, now: NOW, facts: true, notes: true,
  seen: [{ code, issue: TASK, head: sha(1), diagnostics: { any: 1 } }] })[0]?.diagnostics).map(([code]) => code);
// Details of `code` as the shipped schema allows them.
const SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/programme-state/parent-state-v1.schema.json'), 'utf8'));
const TEXTS = [NOW, 'api', '1'.repeat(64), 'https://github.com/acme/app/issues/30#issuecomment-1'];
function sample(rule, whole = false) {
  const at = rule.$ref ? { ...rule.$ref.split('/').slice(1).reduce((node, key) => node[key], SCHEMA), ...rule, $ref: undefined } : rule;
  if (at.$ref) return sample(at, whole);
  if ('const' in at) return at.const;
  if (at.enum) return at.enum[0];
  if (at.allOf) return sample(Object.assign({}, ...at.allOf.map(part => (part.$ref ? part.$ref.split('/').slice(1).reduce((node, key) => node[key], SCHEMA) : part))), whole);
  if (at.type === 'integer') return at.minimum ?? 0;
  if (at.type === 'array') return Array.from({ length: Math.max(1, at.minItems ?? 0) }, (_, index) => { const item = sample(at.items, whole); return Number.isInteger(item) ? item + index : item; });
  if (at.type === 'string') return at.format === 'date-time' ? NOW : TEXTS.find(text => new RegExp(at.pattern ?? '').test(text));
  return Object.fromEntries((whole ? Object.keys(at.properties) : at.required ?? []).map(key => [key, sample(at.properties[key], whole)]));
}
function rulesOf(code, rule = SCHEMA.properties.attention.items, found = []) {
  for (const part of [rule, ...(rule.allOf ?? [])]) {
    if (part.properties?.diagnostics) found.push(part.properties.diagnostics);
    const names = part.if?.properties?.code;
    if (names) rulesOf(code, (names.const === code || names.enum?.includes(code) ? part.then : part.else) ?? {}, found);
  }
  return found;
}
// The size and stop counters must also add up, which a schema cannot say.
const SIZE = (total, threshold = 100) => ({ projected_total: total, threshold, required_reduction: Math.max(0, total - threshold + 1), largest_sections: [{ kind: 'hand_written', section: 1, size: total }], remainder: 0 });
// The first of them, with the kind the code needs, that a stored programme takes.
function report(code, given = null) {
  const found = rulesOf(code).at(-1), doc = fixture().parent();
  assert.ok(found, `the schema gives ${code} no details`);
  const fits = (diagnostics, kind) => { try { return !state.validateParent({ ...doc, attention: [{ id: state.findingId('reconcile', code, TASK, null, kind), source: 'reconcile', code, issue: TASK, head: null, state: 'new', first_seen: NOW, changed_at: NOW, diagnostics, ...(kind ? { kind } : {}) }] }).length; } catch { return false; } };
  for (const diagnostics of given ? [given] : [sample(found), sample(found, true), SIZE(150)]) for (const kind of [undefined, 'g1-a', 'pr', 'store', '2d']) if (fits(diagnostics, kind)) return { code, issue: TASK, diagnostics, ...(kind ? { kind } : {}) };
  return assert.fail(`no sample of ${code} is one a programme stores`);
}
// Real passes that report `code` with the details `first`, then without it, then with `again`; what its clock is then.
// `between` runs before it clears, `hours` go by before it is back.
function back(code, { first = null, again = first, between = () => {}, hours = 1 } = {}) {
  const fx = fixture();
  let reported = null;
  fx.step('Controller: draw the page');
  class Reporting extends state.Reconciler {
    planAttention(parent, projected, observed, only, override, inventory, effects, findings, ...rest) {
      const others = findings.filter(finding => finding.code !== code);
      findings.splice(0, findings.length, ...others, ...(reported ? [reported] : []));
      return super.planAttention(parent, projected, observed, only, override, inventory, effects, findings, ...rest);
    }
  }
  const pass = value => { reported = value; fx.later(MINUTE); fx.began = fx.now(); const { transport, binding } = fx.deps();
    const report = new Reporting({ store: fx.store, reader: new state.ProgrammeGraphReader({ transport, repository: 'acme/app' }), mutator: new state.GitHubMutator({ transport, repository: 'acme/app' }),
      binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '9.9.9', refreshFacts: true, now: fx.now }).run({ apply: true });
    assert.deepEqual(report.errors || [], []); return fx.entry(code); };
  const raised = pass(report(code, first));
  assert.equal(raised?.state, 'new', `${code} was raised`);
  between(fx, raised);
  // Some clear only at the end of a second pass, and an archive comment nobody can trust only by its answer.
  for (let tries = 0; tries < 3 && fx.entry(code).state !== 'resolved'; tries += 1) { fx.step(`Controller: step ${tries}`); pass(null); }
  if (fx.entry(code).state !== 'resolved') fx.ok(`dispose --finding ${raised.id}`, '--reason', 'restored');
  assert.notEqual(fx.entry(code).state, 'new', `${code} cleared`);
  fx.later(hours * HOUR);
  const wanted = report(code, again), entry = pass(wanted);
  assert.deepEqual(entry.diagnostics, wanted.diagnostics);
  return `${entry.state} ${entry.changed_at >= fx.began ? 'afresh' : entry.changed_at === raised.changed_at ? 'earlier clock' : entry.changed_at}`;
}
// A code reported once for each event is new each time: told by what a run does with an answered one.
const oneTime = code => { const { source } = state.FINDING_CODES[code], seen = [{ code, issue: TASK }];
  const list = state.foldList([], { source, seen, complete: true, now: NOW }).map(entry => ({ ...entry, state: 'disposed' }));
  return state.foldList(list, { source, seen, complete: true, now: NOW })[0].state === 'new'; };
const due = (...missing) => ({ missing, shared: [] });
const shared = (...issues) => ({ missing: [], shared: [{ number: 1, issues }] });
// A real page over its size budget, shortened, then over it again.
const longPage = () => { const fx = fixture(), page = fx.github.issues.get(TASK), short = page.body;
  const size = words => { fx.step(`Controller: ${words}`); page.body = page.body.replace(/\nP\.[^\n]*\n/, () => `\nP.${' word'.repeat(words)}\n`); fx.pass(); return fx.entry('BODY_OVER_BUDGET'); };
  assert.ok(short.includes('\nP.\n'));
  const first = size(4000); assert.equal(first?.state, 'new'); assert.equal(size(0).state, 'resolved');
  const again = size(4200); return `${again.state} ${again.changed_at === first.changed_at ? 'earlier clock' : 'afresh'}`; };
// Tasks with no queue number, numbered by the command, then with none again.
const numbered = () => { const fx = fixture(), first = fx.raised('QUEUE_NUMBER_DUE', 421);
  const { outcomes } = fx.parent();
  assert.equal(first?.state, 'new'); fx.ok('number --set 30=1,31=2', '--reason', 'first order');
  assert.equal(fx.entry('QUEUE_NUMBER_DUE', 421).state, 'resolved');
  const { doc, sha: blob } = fx.store.read('parent', 421), { queue_numbers: gone, ...rest } = doc.private;
  fx.store.write('parent', 421, { ...doc, outcomes, private: rest }, { sha: blob, previous: doc });
  const again = fx.raised('QUEUE_NUMBER_DUE', 421); return `${again?.state} ${again?.changed_at === first.changed_at ? 'earlier clock' : 'afresh'}`; };

const TABLE = {
  // The rule: a finding that comes back is judged by what its details say it is about, and where they say nothing of that,
  // the finding itself is what it is about (row 300).
  'a finding that comes back stops the pass or takes the wrong clock': [
    ...DETAILED.map(code => [`${code}, back within the hour`, () => back(code), `new ${oneTime(code) ? 'afresh' : 'earlier clock'}`]),
    ...DETAILED.map(code => [`${code}, back after two days`, () => back(code, { hours: 48 }), 'new afresh']),
    ['a real page over its budget, shortened, then over it again', longPage, 'new earlier clock'],
    ['tasks numbered by the command, then with no number again', numbered, 'new earlier clock'],
    ['a page over its budget by another size', () => back('BODY_OVER_BUDGET', { first: SIZE(150), again: SIZE(170) }), 'new earlier clock'],
    ['a page not frozen for another reason', () => back('FREEZE_HELD', { first: { reasons: ['live_gate'] }, again: { reasons: ['owed_uat'] } }), 'new earlier clock'],
    ['another stopped pass', () => back('PASS_STOPPED', { again: { ...report('PASS_STOPPED').diagnostics, started_at: '2026-12-20T01:00:00.000Z' } }), 'new afresh'],
    ['the same task with no queue number, and one more', () => back('QUEUE_NUMBER_DUE', { first: due(30), again: due(30, 31) }), 'new earlier clock'],
    ['another task with no queue number', () => back('QUEUE_NUMBER_DUE', { first: due(30), again: due(31) }), 'new afresh'],
    ['a task with no queue number, back sharing one', () => back('QUEUE_NUMBER_DUE', { first: due(30), again: shared(30, 31) }), 'new earlier clock'],
    ['another page of tasks sharing a number', () => back('QUEUE_NUMBER_DUE', { first: shared(30, 31), again: shared(32, 33) }), 'new afresh'],
    ['a page over its budget, acknowledged before it cleared, back once that ran out', () => back('BODY_OVER_BUDGET', { hours: 50, between: (fx, entry) => fx.ok(`ack --finding ${entry.id}`, '--next', 'later') }), 'new afresh'],
  ],
  // The rule: an answer to a stale next step lasts until a moment after it when every step was up to date, whatever a pass
  // read, moved or ran out meanwhile (first review, M1).
  'an old answer is kept for a newer step': [
    ['a pass whose verdict read failed saw it first, disposed', () => { const fx = answered('dispose'); newStep(fx); fx.merge(61); partly(fx, noVerdicts); return fx.left(); }, 'new'],
    ['a pass whose verdict read failed saw it first, acknowledged', () => { const fx = answered('ack'); newStep(fx); fx.merge(61); partly(fx, noVerdicts); return fx.next(); }, 'taken'],
    ['a pass that could not list the open pull requests saw it first', () => { const fx = answered('dispose'); newStep(fx); fx.merge(61); partly(fx, noOpenList); return fx.left(); }, 'new'],
    ['two such passes in a row', () => { const fx = answered('dispose'); newStep(fx); fx.merge(61); partly(fx, noVerdicts); partly(fx, noOpenList); return fx.left(); }, 'new'],
    ['such a pass, the answer given after the step was set', () => { const fx = answered(); newStep(fx); fx.answer('dispose'); fx.merge(61); partly(fx, noVerdicts); return fx.left(); }, 'new'],
    ['such a pass with nothing stale yet, the ack given after the step was set', () => { const fx = answered(); newStep(fx); fx.answer('ack'); partly(fx, noVerdicts); fx.merge(61); return fx.next(); }, 'taken'],
    ['the ack ran out in such a pass', () => { const fx = answered(); newStep(fx); fx.answer('ack'); fx.merge(61); fx.later(25 * HOUR); partly(fx, noVerdicts); fx.raised('NEXT_ACTION_STALE'); return answer(fx, `ack --finding ${fx.id}`, '--next', 'later'); }, 'taken'],
    ['the ack ran out in a write for another task', () => { const fx = answered('ack'); fx.later(23 * HOUR); newStep(fx); fx.merge(61); fx.later(2 * HOUR); otherWrite(fx); fx.raised('NEXT_ACTION_STALE'); return answer(fx, `ack --finding ${fx.id}`, '--next', 'later'); }, 'taken'],
    ['the same below the facts release', () => { const fx = answered('ack', BELOW); fx.later(23 * HOUR); newStep(fx); fx.merge(61); fx.later(2 * HOUR); otherWrite(fx); fx.raised('NEXT_ACTION_STALE'); return answer(fx, `ack --finding ${fx.id}`, '--next', 'later'); }, 'taken'],
    ['the step was set, then disposed of, and the answer moved off a full list', () => { const fx = answered(); newStep(fx); fx.answer('dispose'); crowd(fx); fx.merge(61); return fx.left(); }, 'new'],
    ['disposed of and moved off a full list, then the step was set', () => { const fx = answered('dispose'); crowd(fx); newStep(fx); fx.merge(61); return fx.left(); }, 'new'],
    ['off a full list, and a pass that could not read everything saw it first', () => { const fx = answered(); newStep(fx); fx.answer('dispose'); crowd(fx); fx.merge(61); partly(fx, noVerdicts); return fx.left(); }, 'new'],
    ['the step was set, then a running ack was put in other words, then it went stale', () => { const fx = answered('ack'); newStep(fx); fx.ok(`ack --finding ${fx.id}`, '--next', 'after tea'); fx.merge(61); return fx.next(); }, 'taken'],
    ['an older copy raised it again beside the answer it does not read', () => { const fx = answered('dispose', BELOW); crowd(fx); newStep(fx); fx.merge(61); olderCopy(fx); return fx.left(); }, 'new'],
    ['an older copy raised it again beside a promise made for the step before', () => { const fx = answered('ack', BELOW); newStep(fx); fx.raised('NEXT_ACTION_STALE'); crowd(fx); fx.merge(61); olderCopy(fx); return fx.left(); }, 'new'],
    // The other way round: nothing was up to date since the answer, so it stands.
    ['stale on the new step before it was disposed of, seen by a pass that could not read everything', () => { const fx = answered(); newStep(fx); fx.merge(61); fx.answer('dispose'); partly(fx, noVerdicts); return fx.left(); }, 'disposed'],
    ['another event on the same step, seen by a pass that could not read everything', () => { const fx = answered('dispose'); fx.merge(61); partly(fx, noVerdicts); return fx.left(); }, 'disposed'],
    ['another event on the same step, its answer off a full list', () => { const fx = answered('dispose'); crowd(fx); fx.merge(61); return fx.left(); }, 'kept off the list'],
    ['the ack ran out in a write for another task, the step never set', () => { const fx = answered('ack'); fx.merge(61); fx.later(25 * HOUR); otherWrite(fx); fx.raised('NEXT_ACTION_STALE'); return answer(fx, `ack --finding ${fx.id}`, '--next', 'later'); }, 'refused'],
    ['an older copy raised it again, the step never set', () => { const fx = answered('dispose', BELOW); crowd(fx); olderCopy(fx); return fx.left(); }, 'kept off the list'],
    ['one slice\'s step was set while the task\'s own had already gone stale', () => { const fx = slices(); fx.ack(); fx.openPr(61); fx.merge(61); fx.sliceStep('api'); fx.verdict(60, 'PASS'); fx.later(25 * HOUR); fx.raised('NEXT_ACTION_STALE'); return fx.ack(); }, 'refused'],
  ],
  // The rule: a reason is true of its comment and names what would make it count (first review, M2).
  'a reason is not true of its comment': [
    ['an ID of the task\'s own series', () => alone(`Task 30 rows\n---\nINT-TK30-4: PR #60\n\nRows #${TASK}: 1`), '60 other_series'],
    ['the same with no tag line', () => alone(`INT-TK1467-3 ROWS-RECORD: PR #60 settled row 1\n\nRows #${TASK}: 1`), '60 other_series'],
    ['an ID of another series in the tag line', () => alone('INT-TK30-4 ROWS\n---\nPR #60\n\nRows: 1'), '60 other_series'],
    ['an ID of another series that replaces a counted one', () => alone('INT-TK30-4: PR #60 SUPERSEDES=INT-TK421-3\n\nRows: 1'), '60 other_series'],
    ['a counted ID in the tag line, where none is read', () => alone('INT-TK421-7 ROWS RECORD\n---\nPR #60\n\nRows: 1'), '60 above'],
    ['only the ID it replaces', () => alone('PR #60 SUPERSEDES=INT-TK421-3\n\nRows: 1'), '60 untagged'],
    ['only another series\' ID it replaces', () => alone('PR #60 SUPERSEDES=INT-TK30-3\n\nRows: 1'), '60 untagged'],
    ['the series with no number', () => alone('INT-TK421-: PR #60\n\nRows: 1'), '60 untagged'],
    ['other words with a number', () => alone('SHA-256 of PR #60\n\nRows: 1'), '60 untagged'],
    ['a counted ID beside one of another series', () => alone('INT-TK30-4: PR #60, recorded as INT-TK421-7\n\nRows: none'), 'nothing'],
    ['an index of decisions, which is no record', () => alone('<!-- decision-trace-index -->\nINT-TK421-7: PR #60\n\nRows: 1'), 'nothing'],
    ['what no ID says', () => words(`PR #60\n\nRows #${TASK}: 1`), 'it has no record ID of the series that counts here, `INT-TK421-<number>` (a tag on its first line, `---` under it, then the ID and the text)'],
    ['what another series says', () => words('INT-TK30-4: PR #60\n\nRows: 1'), 'it holds only a record ID of another series, and only `INT-TK421-<number>` counts here'],
    ['what an ID in the tag line says', () => words('INT-TK421-7 ROWS RECORD\n---\nPR #60\n\nRows: 1'), 'its record ID stands in the tag line above the `---`, where none is read: it belongs in the text under it'],
    ['an owner record of another task\'s series, for a close kept open', () => keptOpen(31, 'INT-TK30-2 OWNER-DECISION: keep it open'), '#31 has no owner record (a comment whose first line, or first under its topic, reads <record ID> OWNER-DECISION: <text>) since 2026-12-20 that is not replaced'],
    ['one of the task\'s own series', () => keptOpen(31, 'INT-TK31-2 OWNER-DECISION: keep it open'), 'taken'],
    ['one of the counted series', () => keptOpen(31, 'INT-TK421-2 OWNER-DECISION: keep it open'), 'taken'],
  ],
  // The rule: no text offers an answer the command refuses (first review, L1).
  'a text offers an answer that is refused': [
    ['an agent UAT with no result for a day', () => offered(agentUat()), 'offers none'],
    ['the next step of each finding no dispose, or no plain dispose, answers', () => Object.entries(state.FINDING_CODES).filter(([, row]) => (row.no_dispose || row.on_blocker === 'dispose') && /\bdispose/.test(row.next_action)).map(([code]) => code).join(', ') || 'none', 'none'],
    ['the refused dispose itself', () => { const fx = unticked(); try { fx.ok(`dispose --finding ${fx.id}`, '--reason', 'later'); } catch (error) { return /or dispose/.test(error.message) ? 'offers a dispose' : 'offers none'; } return 'taken'; }, 'offers none'],
    ['the refused ack of a work queue finding', () => { const fx = unticked(); try { fx.ok(`ack --finding ${fx.id}`, '--next', 'later'); } catch (error) { return /or dispose --finding/.test(error.message) ? 'offers a dispose' : 'offers none'; } return 'taken'; }, 'offers none'],
    ['the closing line of attention', () => (/One that only its work answers refuses both and names that work/.test(unticked().prints('attention')) ? 'said' : 'not said'), 'said'],
  ],
  // The rule: unread is said only where a new read could tell (first review, L2).
  'a wait is said as unread though no read can tell': [
    ['the owner\'s word at an issue that does not exist', () => blockedOn('owner #999 after 2026-12-20: their word'), 'refused'],
    ['the whole of a task that does not exist', () => blockedOn('task #999: first'), 'refused'],
    ['a row of a task that does not exist', () => blockedOn('task #999 row 2: first'), 'refused'],
    ['a pull request that does not exist', () => blockedOn('pr #999: first'), 'refused'],
    ['a close kept open by the owner\'s word at an issue that does not exist', () => keptOpen(999), 'there is no #999 here'],
    ['a missing issue raises the dead blocker, not a wait', () => { const fx = fixture(); fx.gate('g1-own', 'G1'); blocked(fx, ['owner #999 after 2026-12-20: their word']); fx.later(MINUTE); return fx.pass().findings.find(entry => entry.code === 'BLOCKER_DEAD')?.detail ?? 'nothing'; }, 'there is no #999 here, so this can never be met: "owner #999 after 2026-12-20: their word"'],
    ['a version file that is no JSON', () => { const facts = new BlockerFacts({ request: () => ({ status: 200, json: { content: Buffer.from('not json').toString('base64') } }), repository: 'acme/app', prefix: 'INT-TK421-' }); return String(facts.version()); }, 'null'],
    // The other way round: a new read could tell.
    ['the owner\'s word at an issue whose comments failed to read', () => blockedOn('owner #31 after 2026-12-20: their word', (method, endpoint) => /issues\/31\/comments/.test(endpoint)), 'refused, unread'],
    ['a missing issue when neither read answers', () => blockedOn('owner #999 after 2026-12-20: their word', (method, endpoint) => /issues\/999/.test(endpoint)), 'refused, unread'],
    ['the owner\'s word at an issue with none yet', () => blockedOn('owner #31 after 2026-12-20: their word'), 'taken'],
    ['the owner\'s word on a pull request', () => blockedOn('owner #70 after 2026-12-20: their word', undefined, fx => otherPr(fx, 70)), 'taken'],
  ],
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
