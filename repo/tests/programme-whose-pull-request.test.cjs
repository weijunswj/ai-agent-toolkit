'use strict';

// Whose an open pull request is, from the moment it opens (#1808 row 490): #31 builds pull request 70, which also settles the last open
// row of #30. Each state of #31's gate, by the state of the pull request and by which of the two tasks tracks it: what the board says of
// both and which of them is a pick. The gates are left by the programme's own commands; the pull request's facts and who tracks it are
// then set in the documents as a pass writes them.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { OTHER, THIRD, merged, picks, shown } = require('./support/row-waits-fixture.cjs');
const { MINUTE, TASK, row } = require('./support/row-checks-fixture.cjs');
const { sha } = require('./support/stale-findings-fixture.cjs');

const INTO = '--queue-skip INT-TEST-1';
const gate = (fx, issue, role, id, more = '') => {
  fx.later(MINUTE);
  fx.ok(`assign --issue ${issue} --role ${role} --assignment ${id} ${INTO}${more}`, ...(more.includes('--supersede') ? ['--reason', 'next'] : []));
  fx.ok(`gate-session --issue ${issue} --assignment ${id} --host codex-app --host-session chat-${id}`);
};
const back = (fx, issue, id) => fx.ok(`return --issue ${issue} --record ret-${id} --assignment ${id} --at-head ${sha(70)}`);
const opens = (fx, names = [OTHER, TASK], number = 70) => {
  fx.later(MINUTE);
  fx.openPr(number, `${names.map(issue => `Refs #${issue}`).join('\n')}\n\n${names.map(issue => `Rows #${issue}: ${issue === TASK ? 2 : 1}`).join('\n')}`);
  fx.github.prs.get(number).committedAt = fx.now();
};
const begun = () => merged({ rows: [row(2)], tasks: [TASK, OTHER, THIRD] });
const building = () => { const fx = begun(); gate(fx, OTHER, 'G1', 'g1-p'); opens(fx); fx.look(); return fx; };
const stopped = fx => { fx.ok(`interrupt --issue ${OTHER} --reason ended`); fx.look(); return fx; };
const GATES = {
  'at work': building,
  returned: () => { const fx = building(); back(fx, OTHER, 'g1-p'); fx.look(); return fx; },
  'stopped before a return': () => stopped(building()),
  'on hold': () => { const fx = stopped(building()); fx.patch(doc => { doc.lifecycle = 'HOLD'; }, OTHER); return fx; },
  'closed with its task': () => { const fx = stopped(building()); fx.patch(doc => { doc.lifecycle = 'DONE'; }, OTHER); return fx; },
  'none known': () => { const fx = begun(); opens(fx); fx.look(); return fx; },
};
const PULLS = { draft: { draft: true, checks: 'GREEN' }, open: { checks: 'NONE' }, 'checks red': { checks: 'RED' }, running: { checks: 'RUNNING' }, green: { checks: 'GREEN' } };
const TRACKED = { 'its maker': [OTHER], 'the other task': [TASK], both: [OTHER, TASK] };

// The documents of `fx` with pull request 70 as `facts` and tracked by `by` alone; the other task lists it beside an older merged one.
function asPassed(fx, facts, by) {
  const docs = new Map([TASK, OTHER, THIRD].map(issue => [issue, structuredClone(fx.child(issue))]));
  for (const issue of [TASK, OTHER]) {
    const doc = docs.get(issue), open = { ...[doc.pr, ...doc.prs].find(pr => pr.number === 70), number: 70, state: facts.draft ? 'DRAFT' : 'OPEN' };
    doc.prs = [open, ...doc.prs.filter(pr => pr.number !== 70)].map(({ number, state: now, merge_sha: merge = null }) => ({ number, state: now, merge_sha: merge }));
    const none = { number: null, state: null, head: null, checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null } };
    doc.pr = by.includes(issue) ? { ...none, number: 70, state: open.state, head: sha(70) } : none;
    doc.private.open_prs = [{ pr: 70, head: sha(70), draft: false, conflict: false, pushed: fx.github.prs.get(70).committedAt, ...facts }];
  }
  return docs;
}
const said = (fx, docs) => {
  const parent = fx.parent(), journals = new Map([[OTHER, new Map([['g1-p', fx.now()]])]]), facts = state.boardFacts(parent, docs, { now: fx.now(), journals });
  const line = issue => { const { status, reason, page } = state.taskBand(parent.outcomes.find(outcome => outcome.issue === issue), docs.get(issue), facts); return `${status}: ${page ?? reason}`; };
  return { other: line(TASK), maker: line(OTHER), picks: state.laneClaims(parent, docs, facts).map(({ outcome, more }) => `${outcome.issue}${more ? '+' : ''}`).join(' '), lanes: state.lanesInUse(parent, docs, facts) };
};

const WAITS = 'BLOCKED: row 2 waits for PR #70 of #31';
const KNOWN = ['at work', 'returned', 'stopped before a return', 'on hold'];

for (const [name, make] of Object.entries(GATES)) {
  test(`row 490: #31's builder ${name}: whose pull request 70 is, in each state of it and whoever tracks it`, () => {
    const fx = make();
    for (const [pull, facts] of Object.entries(PULLS)) for (const [tracker, by] of Object.entries(TRACKED)) {
      const at = `${name}, ${pull}, tracked by ${tracker}`, now = said(fx, asPassed(fx, facts, by));
      const own = new RegExp(`\\b${TASK}\\b`);
      if (KNOWN.includes(name)) {
        assert.equal(now.other.replace('Blocked: ', ''), WAITS, at);
        assert.doesNotMatch(now.picks, own, `${at}: no pick, as its only open row sits in that pull request`);
      } else {
        // Nothing says that #31 made it, or its task is closed, so it is told as before: the task that tracks it goes on with it.
        assert.doesNotMatch(now.other, /of #31/, at);
        if (by.includes(TASK)) assert.match(now.other, /PR #70/, at);
      }
      if (name === 'at work') {
        assert.match(now.maker, /^WORKING · IN PROGRESS: PR #70 - G1/, `${at}: its maker's own line names it too`);
        assert.equal(now.lanes, 1, `${at}: one lane, on its maker`);
      }
    }
  });
}

test('row 490: from the moment it opens, as a pass reads it: at work, a draft, and stopped before a return', () => {
  const cases = { 'at work': building, 'a draft': () => { const fx = building(); Object.assign(fx.github.prs.get(70), { draft: true, isDraft: true }); fx.look(); return fx; }, stopped: () => stopped(building()) };
  for (const [name, make] of Object.entries(cases)) {
    const fx = make();
    assert.equal(shown(fx), WAITS.replace('BLOCKED: ', 'BLOCKED: Blocked: '), name);
    const { next, waits } = picks(fx);
    assert.notEqual(next, TASK, name);
    assert.equal(waits, true, name);
  }
});

test('row 490: a builder whose task tracks another task\'s pull request is still the maker of the one nobody else can have made', () => {
  const fx = begun();
  gate(fx, THIRD, 'G1', 'g1-t'); opens(fx, [THIRD, OTHER], 71); fx.ok(`return --issue ${THIRD} --record ret-g1-t --assignment g1-t --at-head ${sha(71)}`); fx.look();
  gate(fx, OTHER, 'G1', 'g1-p'); opens(fx); fx.look();
  assert.equal(fx.child(OTHER).pr.number, 71, '#31 still tracks the one of #32 that names it');
  assert.match(shown(fx), /row 2 waits for PR #70 of #31$/);
  assert.match(shown(fx, OTHER), /^WORKING · IN PROGRESS · 1 lane: PR #70 - G1/);
});

test('row 490: a slice whose work was accepted looks for no pull request, so it hides no maker beside it', () => {
  const fx = begun(), slice = name => ` --slice ${name}`;
  gate(fx, OTHER, 'G1', 'g1-done', slice('done')); opens(fx, [OTHER], 69); fx.ok(`return --issue ${OTHER} --record ret-g1-done --assignment g1-done --at-head ${sha(69)}`); fx.look();
  gate(fx, OTHER, 'G2', 'g2-done', `${slice('done')} --supersede`); fx.verdict(69, 'PASS'); fx.ok(`return --issue ${OTHER} --record ret-g2-done --assignment g2-done --at-head ${sha(69)}`);
  fx.ok(`return --issue ${OTHER} --consume ret-g2-done --verdict ACCEPT`); fx.merge(69); fx.look();
  fx.patch(doc => { doc.private.pr_heads = doc.private.pr_heads.filter(entry => entry.pr !== 69); doc.prs = doc.prs.filter(pr => pr.number !== 69); }, OTHER); // Both lists keep the newest only.
  gate(fx, OTHER, 'G0', 'g0-done', slice('done')); // That slice goes on with a plan, which builds nothing.
  gate(fx, THIRD, 'G1', 'g1-t'); opens(fx, [THIRD, OTHER], 71); fx.ok(`return --issue ${THIRD} --record ret-g1-t --assignment g1-t --at-head ${sha(71)}`); fx.look();
  gate(fx, OTHER, 'G1', 'g1-p', slice('live')); opens(fx); fx.look();
  assert.match(shown(fx, OTHER), /PR #70 - G1/, 'the job that builds it, not the finished one');
  assert.match(shown(fx), /row 2 waits for PR #70 of #31$/);
  opens(fx, [THIRD, OTHER], 72); fx.look();
  assert.doesNotMatch(shown(fx), /of #31/, 'one builder and two open ones that nobody returned on: no record says which is its');
});

test('row 490: of more open pull requests than it has builders, only the one a task tracks can be its builder\'s', () => {
  const fx = building(); // An older one, which nobody returned on, names #31 since.
  opens(fx, [OTHER], 68); fx.look();
  assert.equal(fx.child(OTHER).pr.number, 70, '#31 goes on tracking its own');
  assert.match(shown(fx), /row 2 waits for PR #70 of #31$/);
  const two = begun(); // Two at once, so a pass cannot say which one #31 tracks.
  gate(two, OTHER, 'G1', 'g1-p'); opens(two, [OTHER], 68); opens(two); two.look();
  assert.equal(two.child(OTHER).pr.number, null);
  assert.doesNotMatch(shown(two), /of #31/);
});

test('row 490: where two tasks could both be the maker nobody is named, and one that a record rules out is not counted', () => {
  const both = merged({ rows: [row(2)], tasks: [TASK, OTHER, THIRD] });
  gate(both, OTHER, 'G1', 'g1-p'); gate(both, THIRD, 'G1', 'g1-t'); opens(both, [OTHER, TASK, THIRD]); both.look();
  assert.doesNotMatch(shown(both), /of #3[12]/);
  const older = begun(); // Pushed by somebody before #31's builder began, and not since.
  opens(older); older.look(); gate(older, OTHER, 'G1', 'g1-p'); older.look();
  assert.doesNotMatch(shown(older), /of #31/);
  const unsure = building(); // A gate of #32 returned on it, and nothing kept says what it was.
  gate(unsure, THIRD, 'G1', 'g1-t'); unsure.github.prs.get(70).body += `\nRefs #${THIRD}`; unsure.ok(`return --issue ${THIRD} --record ret-g1-t --assignment g1-t --at-head ${sha(70)}`);
  unsure.patch(doc => { doc.private.gate_sessions = []; doc.private.gate_history = []; doc.gate.assignment = null; doc.gate.state = 'INTERRUPTED'; }, THIRD); unsure.look();
  assert.doesNotMatch(shown(unsure), /of #3[12]/);
  const later = building(); // A builder of #32 that began after the last push cannot have made it.
  gate(later, THIRD, 'G1', 'g1-t'); later.github.prs.get(70).body += `\nRefs #${THIRD}`; later.look();
  assert.match(shown(later), /row 2 waits for PR #70 of #31$/);
});
