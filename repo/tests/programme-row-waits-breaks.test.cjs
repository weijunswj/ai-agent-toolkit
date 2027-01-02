'use strict';

// Row 447's break list: every place where a wait on record takes something out of a programme's work, with inputs that
// meet that place's condition as it is written and must still be built, asked or shown. Each runs the real commands and
// passes over a store and a GitHub of its own: [input, what the code before this change said (`same` as now), run, answer].

const assert = require('node:assert/strict');
const test = require('node:test');
const { DAY, HOUR, MINUTE, TASK, controller, load, row, world } = require('./support/row-checks-fixture.cjs');
const { DONE, OTHER, merged, picks, record, shared, shown, waitOn } = require('./support/row-waits-fixture.cjs');

const LEFT = n => `NEXT UP: Merged; ${n} of 3 rows left to build`;
const stored = (fx, change) => fx.store.mutate('parent', 421, { writer: controller, change: doc => { change(doc.private.row_checks); return doc; } });
const unread = body => body.replace('F.\n', 'F.\rG.\n');
const after = (change, options) => { const fx = waitOn(merged(options)); change(fx); fx.look(); return shown(fx); };
const words = (fx, text, waits) => fx.ok(`row-write --issue ${TASK} --waits ${waits}`, '--confirm', text, '--reason', 'x');

// The findings that ask for a task's start or next slice, of this task in the next pass: a chain that ends at it, its merge long ago.
const asked = (fx, ms = 2 * HOUR) => { fx.later(ms); return fx.pass().findings.filter(({ code, issue }) => issue === TASK && ['BLOCKER_CHAIN_STUCK', 'TASK_MERGED_OPEN', 'TASK_IDLE'].includes(code)).map(({ code }) => code).join(' ') || 'none'; };
// Never started, with its rows answered as waiting on `waits`, and #31 waiting on it.
const chained = (waits = 'live', day = null) => { const fx = world(); fx.ok(`number --set ${TASK}=1,${OTHER}=2`, '--reason', 'the order'); for (const [issue, change] of [[TASK, doc => { doc.lifecycle = 'PLANNED'; }], [OTHER, doc => { doc.blockers = [`task #${TASK}: its schema lands first`]; }]]) fx.patch(change, issue); fx.look(); fx.confirm('1-3', waits, 'the owner knows', TASK, day); return fx; };
// Never started, waiting on #31, with its rows answered the same way: whether the landing of #31 frees it.
const behind = (waits = 'live', day = null) => { const fx = world(); fx.patch(doc => { doc.lifecycle = 'PLANNED'; doc.blockers = [`task #${OTHER}: its schema lands first`]; }); fx.look(); fx.confirm('1-3', waits, 'the owner knows', TASK, day); return fx; };
const freed = fx => load('programme-state.cjs').prerequisiteWaits(fx.parent(), new Map([TASK, OTHER].map(issue => [issue, fx.child(issue)])), { now: fx.now() }).some(({ issue }) => issue === TASK);
// Started, with its rows answered, then `change`, and waiting on #31.
const waits31 = change => { const fx = waitOn(merged()); change(fx); fx.patch(doc => { doc.blockers = [`task #${OTHER}: its schema lands first`]; }); return fx; };
const offered = (fx, ms = MINUTE) => `${asked(fx, ms)}, next #${picks(fx).next}`;
const broken = fx => { stored(fx, checks => { checks[TASK] = 'x'; }); return fx; };
// A pass over the one task, then what the page and the store say of it.
const single = (fx, issue = TASK) => { fx.later(MINUTE); fx.ok(`reconcile --issue ${issue} --apply`); return fx; };
const NEXT = 'TASK_MERGED_OPEN';

const BREAKS = {
  'a chain that ends at a task whose rows all wait is not stuck: it is offered to a free lane where it can move': [
    ['plain: one of its rows is work to build', 'none, next #30', () => { const fx = chained(); fx.confirm('2', 'build'); return offered(fx); }, 'none, next #30'],
    ['behind it: the day all its rows waited for came', 'none, next #30', () => offered(chained('date', '2026-12-22'), 3 * DAY), 'none, next #30'],
    ['a second open row nobody answered', 'none, next #30', () => { const fx = chained(); fx.body(row(1), row(2), row(3), row(4)); return offered(fx); }, 'none, next #30'],
    ['its answers do not read', 'none, next #30', () => offered(broken(chained())), 'none, next #30'],
  ],
  'a merged task whose rows all wait is not asked for its next slice': [
    ['plain: one of its rows is work to build', NEXT, () => { const fx = waitOn(merged()); fx.confirm('2', 'build'); return asked(fx); }, NEXT],
    ['behind it: one of its rows was given other words since', NEXT, () => { const fx = waitOn(merged()); fx.body(DONE, row(2), row(3, 'The page of the shop')); return asked(fx); }, NEXT],
    ['a second open row nobody answered', NEXT, () => { const fx = waitOn(merged()); fx.body(DONE, row(2), row(3), row(4)); return asked(fx); }, NEXT],
    ['its answers do not read', NEXT, () => asked(broken(waitOn(merged()))), NEXT],
  ],
  'a landing frees no task whose rows all wait': [
    ['plain: one of its rows is work to build', true, () => { const fx = behind(); fx.confirm('2', 'build'); return freed(fx); }, true],
    ['behind it: the day all its rows waited for came', true, () => { const fx = behind('date', '2026-12-22'); fx.later(3 * DAY); return freed(fx); }, true],
    ['a second open row nobody answered', true, () => { const fx = behind(); fx.body(row(1), row(2), row(3), row(4)); fx.look(); return freed(fx); }, true],
    ['its answers do not read', true, () => freed(broken(behind())), true],
  ],
  'a landing still names a task whose rows all wait, where something else of it can move': [
    ['plain: its chat returned a plan nobody took in', true, () => { const fx = behind(); fx.ok(`assign --issue ${TASK} --role G0 --assignment g0-a`); fx.ok(`return --issue ${TASK} --record ret-1 --assignment g0-a`); return freed(fx); }, true],
    ['behind it: a second task waits on the one its chat works on', '31', () => { const fx = chained(); fx.ok(`assign --issue ${TASK} --role G0 --assignment g0-a`); return load('programme-state.cjs').prerequisiteWaits(fx.parent(), new Map([TASK, OTHER].map(issue => [issue, fx.child(issue)])), { now: fx.now() }).map(({ issue }) => issue).join(' '); }, String(OTHER)],
    ['a pull request of its own is open', true, () => { const fx = waits31(fx => { fx.openPr(61, `Refs #${TASK}`); fx.look(); }); fx.later(8 * HOUR); return freed(fx); }, true],
    ['the agent owes its test', true, () => freed(waits31(fx => fx.patch(doc => { doc.uat = { state: 'PENDING', at_head: doc.pr.head }; }))), true],
    ['the chat of its gate was closed with no return', true, () => freed(waits31(fx => { fx.gate('g1-b', 'G1'); fx.close('g1-b'); })), true],
    ['its answers do not read while its chat returned', true, () => { const fx = behind(); fx.ok(`assign --issue ${TASK} --role G0 --assignment g0-a`); fx.ok(`return --issue ${TASK} --record ret-1 --assignment g0-a`); return freed(broken(fx)); }, true],
  ],
  'a pass over one task keeps its answers by the rows it has now': [
    ['plain: a row was given other words, the other one still waits', LEFT(2), () => { const fx = waitOn(merged()); fx.body(DONE, row(2), row(3, 'The page of the shop')); return shown(single(fx)); }, LEFT(1)],
    ['behind it: a second pass over it, with the row answered in between', LEFT(2), () => { const fx = waitOn(merged()); fx.body(DONE, row(2), row(3, 'The page of the shop')); single(fx); fx.confirm('3', 'live'); return shown(single(fx)); }, 'BLOCKED: Blocked: row 2 waits on a person; row 3 waits on a live step'],
    ['a second task with answers of its own', true, () => { const fx = waitOn(merged()); fx.confirm('1-3', 'live', 'the owner knows', OTHER); const own = () => JSON.stringify(fx.parent().private.row_checks[OTHER]), was = own(); single(fx); return own() === was; }, true],
    ['its page could not be read: the answers stand for the pass that reads it', LEFT(2), () => { const fx = waitOn(merged()), page = fx.github.issues.get(TASK), good = page.body; page.body = unread(good); single(fx); page.body = good; fx.look(); return shown(fx).split(':')[0]; }, 'BLOCKED'],
  ],
  'a row with a wait is not left to build': [
    ['plain: it was answered again, as work to build', 'counts every waiting row as left to build', () => after(fx => fx.confirm('2', 'build')), LEFT(1)],
    ['a second row has the same number', 'counts every waiting row as left to build', () => { const fx = merged({ rows: [row(2, 'Ask them'), row(2, 'The page of the shop')] }); words(fx, 'ask them', 'person'); fx.look(); return shown(fx); }, LEFT(1)],
    ['a box of its own is open inside it', 'counts every waiting row as left to build', () => after(fx => fx.body(DONE, row(2), '  - [ ] The page of the shop', row(3))), /^NEXT UP: Merged; 1 of 4 rows left to build/],
    ['its answer does not read', 'same', () => after(fx => stored(fx, checks => { checks[TASK] = 'x'; })), LEFT(2)],
    ['its answer is dated ahead, by a clock that was wrong', 'same', () => after(fx => stored(fx, checks => { for (const group of checks[TASK]) group.at = '2027-01-01T00:00:00.000Z'; })), LEFT(2)],
    ['it waits on a date, and no day reads in its answer', 'counts every waiting row as left to build', () => after(fx => stored(fx, checks => { for (const group of checks[TASK]) if (group.waits === 'date') group.note = 'soon'; })), LEFT(1)],
  ],
  'a task whose rows all wait is BLOCKED and no pick': [
    ['a second task beside it', 'counts every waiting row as left to build', () => { const fx = waitOn(merged()); return picks(fx).next; }, OTHER],
    ['a pull request of one of its slices is open', 'same', () => after(fx => { fx.openPr(61, `Refs #${TASK}`, { isDraft: true }); }), /^(?!BLOCKED).*PR #61/],
    ['its gate returned and nobody took it in', 'same', () => after(fx => { fx.gate('g1-b', 'G1'); fx.openPr(61); fx.look(); fx.returned('g1-b', 61); }), /G1 returned|PR #61/],
    ['the owner owes its test', 'same', () => after(fx => fx.patch(doc => { doc.uat = { state: 'PENDING', at_head: doc.pr.head }; doc.private.agent_uat = { state: 'PASSED', at_head: doc.pr.head, evidence: 'evidence/uat/REPORT.md' }; })), /Owner: UAT on PR #60 owed/],
    ['its chat went quiet', 'same', () => after(fx => { fx.gate('g1-b', 'G1'); fx.later(4 * 60 * MINUTE); }), /quiet since/],
    ['a prerequisite of it is not met either', 'same', () => after(fx => fx.patch(doc => { doc.blockers = [`task #${OTHER}: its schema lands first`]; })), `BLOCKED: Blocked: task #${OTHER}: its schema lands first`],
  ],
  'a wait stands until it ends': [
    ['the day came and no refresh ran since', 'same', () => { const fx = waitOn(merged(), '2026-12-22'); fx.later(3 * DAY); return picks(fx).next; }, TASK],
    ['a second record, after the row was answered again', 'counts every waiting row as left to build', () => { const fx = waitOn(merged()); record(fx); fx.look(); fx.confirm('2', 'person'); fx.look(); const again = shown(fx); record(fx); fx.look(); return [again.split(':')[0], shown(fx)].join(' then '); }, `BLOCKED then ${LEFT(1)}`],
    ['the other row\'s wait ended as well', 'same', () => after(fx => { record(fx); fx.body(DONE, row(2), row(3, 'The page of the shop')); }), LEFT(2)],
    ['its page could not be read, so it may hold other rows', 'same', () => { const fx = waitOn(merged()); const issue = fx.github.issues.get(TASK); issue.body = unread(issue.body); fx.look(); return `${shown(fx)} | ${fx.said()}`; }, /^NEXT UP: .* \| .*its page could not be read/],
  ],
  'a row that the open pull request of another task settles is not left to build': [
    ['plain: that pull request landed and nobody ticked the row', 'same', () => { const { fx } = shared(); fx.merge(70); fx.look(); return shown(fx); }, /^(?!BLOCKED)/],
    ['behind it: the task that built it is finished and left it open', 'same', () => { const { fx } = shared(); fx.patch(doc => { doc.lifecycle = 'DONE'; doc.gate.state = 'RETIRED'; }, OTHER); fx.look(); return shown(fx); }, /^(?!BLOCKED)/],
    ['a second open one settles the row too, and the first closes', 'same', () => { const { fx } = shared(); fx.openPr(71, `Refs #${TASK}\n\nRows #${TASK}: 2`); fx.look(); fx.github.prs.get(70).state = 'CLOSED'; fx.look(); return shown(fx); }, /^(?!BLOCKED).*#71/],
    ['its text no longer names the row', 'its checks run, as if it were its own', () => { const { fx } = shared(); fx.github.prs.get(70).body = `Refs #${OTHER}\nRefs #${TASK}\n\nRows #${OTHER}: 1\nRows #${TASK}: none`; fx.look(); return shown(fx); }, 'NEXT UP: Merged; 1 of 2 rows left to build'],
    ['the builder gave it up and it stays open: its own task is offered', 'the task that only tracks it is offered first', () => { const { fx, at } = shared(); at['in review'](); fx.ok(`interrupt --issue ${OTHER}`, '--reason', 'its chat is gone'); fx.look(); return `${shown(fx, OTHER)} | next #${picks(fx).next}`; }, /#70.* \| next #31$/],
    ['the stored number does not read', 'same', () => { const { fx } = shared(); stored(fx, checks => { for (const group of checks[TASK]) group.pr = 'x'; }); return `next #${picks(fx).next}`; }, 'next #30'],
  ],
  'a pass draws the checks it found': [
    ['a row is answered while the pass runs', 'counts every waiting row as left to build', () => {
      const fx = waitOn(merged());
      fx.body(DONE, row(2), row(3, 'The page of the shop'));
      let done = false;
      fx.github.intercept(call => { if (!done && call.method === 'PUT' && /parent-421/.test(call.path)) { done = true; fx.confirm('3', 'live'); } return undefined; });
      fx.later(MINUTE); fx.pass(); fx.github.intercept(() => undefined);
      fx.look();
      return shown(fx);
    }, 'BLOCKED: Blocked: row 2 waits on a person; row 3 waits on a live step'],
    ['a second pass with nothing new writes nothing more', 'same', () => { const fx = waitOn(merged()); fx.body(DONE, row(2), row(3), row(4)); fx.look(); const at = fx.parent().revision; fx.look(); return fx.parent().revision - at; }, 0],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, before, run, expected] of inputs) test(`BREAKS (#1808 row 447) ${place}: ${what} (before: ${before})`, () => {
  const got = run();
  if (process.env.SAY) console.log(JSON.stringify([place, what, before, got]));
  if (expected instanceof RegExp) assert.match(String(got), expected); else assert.equal(got, expected);
});
