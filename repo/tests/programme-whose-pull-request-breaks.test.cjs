'use strict';

// The break list of who an open pull request belongs to and when its landing is due (#1808 rows 473, 478, 479 and 490): every place that takes
// one pull request, or one start, as somebody's, hides it from another task, lets a build through or takes a landing away, with inputs that meet that
// place's condition as it is written and must still be shown, held or counted. [input, the right answer, what main said (`same` as now), run].

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { TASKS: [A, B, C, D, E], head, world, finished, later, midPass, patched, step } = require('./support/lane-steps.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');
const { OTHER, THIRD, merged, shown } = require('./support/row-waits-fixture.cjs');
const { HOUR, MINUTE, TASK, controller, row } = require('./support/row-checks-fixture.cjs');
const { sha } = require('./support/stale-findings-fixture.cjs');

// Row 2 is all that is left of #30, and pull request 70 names #30 and #31: whether #30 waits for it as #31's, and the lanes #31 holds.
const gate = (issue, role, id, more = '') => fx => { fx.later(MINUTE); fx.ok(`assign --issue ${issue} --role ${role} --assignment ${id} --queue-skip INT-TEST-1${more}`, ...(more.includes('--supersede') ? ['--reason', 'next'] : [])); fx.ok(`gate-session --issue ${issue} --assignment ${id} --host codex-app --host-session chat-${id}`); };
const opens = (number, ...names) => fx => { fx.later(MINUTE); fx.openPr(number, `${names.map(issue => `Refs #${issue}`).join('\n')}\n\n${names.map(issue => `Rows #${issue}: ${issue === TASK ? 2 : 1}`).join('\n')}`); fx.github.prs.get(number).committedAt = fx.now(); };
const back = (issue, id, number) => fx => fx.ok(`return --issue ${issue} --record ret-${id} --assignment ${id} --at-head ${sha(number)}`);
const look = fx => fx.look();
const builder = gate(OTHER, 'G1', 'g1-p'), its = opens(70, OTHER, TASK);
const rows = (...acts) => () => { const fx = merged({ rows: [row(2)], tasks: [TASK, OTHER, THIRD] }); for (const act of acts) act(fx); fx.look(); const mine = shown(fx, OTHER); return `${/waits for PR #70 of #31$/.test(shown(fx)) ? 'waits for it' : /^BLOCKED/.test(shown(fx)) ? 'blocked' : 'its own'}, ${/(\d+) lanes?/.exec(mine)?.[1] ?? 0} of #31`; };

// What the page says of #30 right after its own document was saved, hours after the last push.
const stopped = fx => fx.ok(`interrupt --issue ${OTHER} --reason ended`), green = fx => { fx.github.prs.get(70).contexts = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS' }]; };
const redrawn = (...acts) => () => {
  const fx = merged({ rows: [row(2)], tasks: [TASK, OTHER, THIRD] }), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'row-drawn-')), file = path.join(dir, 'patch.json');
  for (const act of acts) act(fx);
  fx.look(); fx.look(8 * HOUR);
  fs.writeFileSync(file, JSON.stringify({ next_action: 'Build the page next' }));
  try { fx.ok(`update --issue ${TASK} --patch`, file); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return shown(fx).split(':')[0];
};

// A world of five tasks, and what is asked of it.
const made = (live, acts) => { const w = world(9, w => later(NOW - w.github.clock)(w)); w.cached(); for (const act of acts) act(w); w.lanes(live); return w; };
const seen = w => w.cached(), names = (number, ...issues) => w => { w.github.prs.get(number).body = [...issues.map(issue => `Refs #${issue}`), 'UAT: NOT_REQUIRED (tests cover it)'].join('\n'); };
const tracks = (number, issue) => w => w.pass(issue, number, []);
const both = [finished(A, 140), names(140, A, B), tracks(140, B)];
const passes = (issue, number, word = 'PASS') => w => w.reviewed(issue, number, word), builds = (issue, number) => w => w.built(issue, number);
const BAD = { status: 502, json: { message: 'Bad gateway' } }, unread = pattern => w => w.github.intercept(call => (pattern.test(`${call.path} ${JSON.stringify(call.body ?? '')}`) ? BAD : undefined));
// Which of #250 and #260 may not start a build, as a start has it.
const held = (...acts) => () => [A, B].filter(issue => { const { error } = made(4, [...acts, seen]).run(`assign --issue ${issue} --role G1 --assignment g1-${issue}-next --queue-skip INT-TEST-1`); return error?.code === 'LAND_FIRST'; }).join(' ') || 'none';
const queued = (...acts) => () => made(3, acts).ok('show --queue').queue.landing?.prs.map(({ pr }) => pr).join('+') ?? 'none';
// The landings the turn end's picture has right after the last save, each with its pull requests.
const due = (...acts) => () => made(3, acts).kept().lanes?.picks.filter(({ landing }) => landing).map(({ landing }) => landing.prs.map(({ pr }) => pr).join('+')).join(' | ') || 'none';
const waits = (issue, id, title = `G0 #${issue}`) => chat => chat.waits(title, 'G0', id);
const free = (...starts) => t => { const chat = new LaneChat(t, made(4, [seen])); for (const start of starts) start(chat); const { output } = chat.end(), said = [output?.reason, output?.systemMessage].join('\n'); return /free lanes were not checked/.test(said) ? 'says what it could not read' : Number(/- (\d+) lanes? free/.exec(said)?.[1] ?? 0); };

const PLACES = {
  'programme-jobs.cjs of: an open pull request that only one builder can have made is that one\'s': [
    ['another builder of #31 opened its own beside it and returned on that', 'its own, 1 of #31', 'same', rows(builder, its, look, opens(71, OTHER), back(OTHER, 'g1-p', 71))],
    ['the builder of #30 is at work too', 'its own, 1 of #31', 'same', rows(builder, gate(TASK, 'G1', 'g1-own'), its)],
    ['a second one is open and #31 tracks that', 'its own, 1 of #31', 'same', rows(builder, opens(69, OTHER), look, its)],
    ['the list of open pull requests does not read', 'waits for it, 1 of #31', 'its own, 1 of #31', rows(builder, its, look, fx => { let on = true; fx.github.intercept(call => (on && /pulls\?state=open/.test(call.path) ? BAD : undefined)); fx.look(); on = false; fx.github.hooks.length = 0; })],
  ],
  'programme-jobs.cjs over: a builder whose work is accepted or over looks for no pull request': [
    ['a successor took its place before any return', 'waits for it, 1 of #31', 'its own, 1 of #31', rows(builder, its, gate(OTHER, 'G1', 'g1-q', ' --supersede'))],
    ['it was stopped and a plan of its task is at work since', 'waits for it, 2 of #31', 'its own, 2 of #31', rows(builder, its, fx => fx.ok(`interrupt --issue ${OTHER} --reason ended`), gate(OTHER, 'G0', 'g0-q'))],
    ['a second slice builds as well, each with one open', 'waits for it, 2 of #31', 'its own, 2 of #31', rows(gate(OTHER, 'G1', 'g1-p', ' --slice one'), gate(OTHER, 'G1', 'g1-q', ' --slice two'), its, opens(71, OTHER))],
    ['its chats do not read', 'waits for it, 1 of #31', 'its own, 1 of #31', rows(builder, its, look, fx => fx.patch(doc => { doc.private.gate_sessions = []; }, OTHER))],
  ],
  'programme-jobs.cjs elsewhere: a pull request a gate of the task itself worked on is not told as another\'s': [
    ['its own review is at work on it', 'its own, 1 of #31', 'same', rows(builder, its, gate(TASK, 'G2', 'g2-own'))],
    ['its own review returned on it', 'its own, 1 of #31', 'same', rows(builder, its, look, gate(TASK, 'G2', 'g2-own'), back(TASK, 'g2-own', 70))],
    ['a second open one is its own', 'its own, 1 of #31', 'same', rows(builder, its, look, fx => { opens(71, TASK)(fx); fx.github.prs.get(71).body = `Refs #${TASK}\n\nRows #${TASK}: none`; })],
    ['its answers do not read', 'waits for it, 1 of #31', 'its own, 1 of #31', rows(builder, its, look, fx => fx.store.mutate('parent', 421, { writer: controller, change: doc => { doc.private.row_checks[TASK] = 'x'; return doc; } }))],
  ],
  'programme-state.cjs rowVariants: a save of one task draws its row only where no other task can change it': [
    ['the builder of #31 was stopped and nothing moves', 'BLOCKED', 'NEXT UP', redrawn(builder, its, stopped, green)],
    ['it had returned first', 'BLOCKED', 'NEXT UP', redrawn(builder, its, look, back(OTHER, 'g1-p', 70), stopped, green)],
    ['a second one of #31 is open as well', 'BLOCKED', 'NEXT UP', redrawn(builder, its, look, back(OTHER, 'g1-p', 70), stopped, green, opens(71, OTHER))],
    ['its answers do not read', 'BLOCKED', 'NEXT UP', redrawn(builder, its, stopped, green, fx => fx.store.mutate('parent', 421, { writer: controller, change: doc => { doc.private.row_checks[TASK] = 'x'; return doc; } }))],
  ],
  'programme-state.cjs readyTasks: a finished pull request holds builds of its maker only': [
    ['the other task\'s builder returned on it too', `${A} ${B}`, 'same', held(...both, w => { w.gate(B, 'G1', 'g1-b', { fix: 140 }); w.back(B, 'g1-b', head(140)); w.ok(`interrupt --issue ${B} --reason ended`); })],
    ['its builder was stopped after its return', `${A}`, '250 260', held(w => w.built(A, 140), w => w.ok(`interrupt --issue ${A} --reason ended`), w => w.verdict(140, 'PASS'), names(140, A, B), tracks(140, B))],
    ['a second finished one is the other task\'s', `${A} ${B}`, 'same', held(finished(A, 140), finished(B, 150), names(140, A, B), w => w.pass(B, 150, [140]))],
    ['the reviews do not read', 'none', 'same', held(...both, unread(/^graphql .*toolkitMarker/))],
  ],
  'programme-own-prs.cjs trackedElsewhere: a finished pull request stays its maker\'s, whoever tracks it': [
    ['both tasks made it: it lands once', '140', 'same', queued(...both, w => { w.gate(B, 'G1', 'g1-b', { fix: 140 }); w.back(B, 'g1-b', head(140)); w.ok(`interrupt --issue ${B} --reason ended`); })],
    ['its maker\'s task is closed since, and the other task\'s own review passed it', '140', 'same', queued(...both, w => { w.gate(B, 'G2', 'g2-b'); w.ok(`return --issue ${B} --consume ${w.back(B, 'g2-b', head(140))} --verdict ACCEPT`); }, w => w.change(A, doc => ({ ...doc, lifecycle: 'DONE' })))],
    ['a second one of its maker waits for its review', '140', 'none', queued(finished(A, 140), w => { w.gate(A, 'G1', 'g1-150'); w.pr(150, [A]); w.back(A, 'g1-150', head(150)); w.pass(A, 150, [140]); }, names(140, A, B), tracks(140, B))],
    ['the open ones do not read', 'none', 'same', queued(...both, unread(/pulls\?state=open/))],
  ],
  'programme-queue-numbers.cjs picksLanding: a landing that its task wants no more leaves, and a new one joins': [
    ['a second review failed it', 'none', 'same', due(finished(A, 140), seen, w => { w.reopened(A, 'G2', 'g2-again'); w.verdict(140, 'FAIL'); w.ok(`return --issue ${A} --consume ${w.back(A, 'g2-again', head(140))} --verdict REOPEN`); })],
    ['two reviews passed, one after the other', '140+150', 'none', due(builds(A, 140), builds(B, 150), seen, passes(A, 140), passes(B, 150))],
    ['one of two that land together is taken out', '150', '140+150', due(finished(A, 140), finished(B, 150), seen, patched(A, { lifecycle: 'HOLD' }))],
    ['the picture does not read', 'none', 'same', due(builds(A, 140), seen, w => { const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs'), file = cache.cacheFile('acme/app', { attentionDir: w.attentionDir }), kept = JSON.parse(fs.readFileSync(file, 'utf8')); kept.lanes.picks = 'x'; fs.writeFileSync(file, JSON.stringify(kept)); }, passes(A, 140))],
  ],
  'programme-attention-cache.cjs withPatched: a landing recorded while a pass read the tasks stands': [
    ['and its task was set on hold in that pass too', 'none', 'same', due(builds(A, 140), seen, midPass(passes(A, 140), patched(A, { lifecycle: 'HOLD' })))],
    ['a second pass follows', '140', 'same', due(builds(A, 140), seen, midPass(passes(A, 140)), seen)],
    ['two were recorded in it', '140+150', 'none', due(builds(A, 140), builds(B, 150), seen, midPass(passes(A, 140), passes(B, 150)))],
    ['the next pass cannot read the tasks, so what was known stands', '140', 'same', due(builds(A, 140), seen, midPass(passes(A, 140)), w => { unread(/stateSnapshot/)(w); w.run('attention'); w.github.hooks.length = 0; })],
  ],
  'toolkit-claude-waiting-launches.cjs waitingLaunches: a start refused again under another title is the same start': [
    ['a note follows the id in one of them', 3, 4, free(waits(E, 'g0-e', 'one'), waits(E, 'g0-e (after the plan)', 'two'))],
    ['one with a note whose plan is at work already', 3, 4, t => { const w = made(4, [seen]); w.gate(E, 'G0', 'g0-e'); const chat = new LaneChat(t, w); waits(E, 'g0-e (made again)')(chat); return Number(/- (\d+) lanes? free/.exec(chat.lanes())?.[1] ?? 0); }],
    ['two that say they have none', 2, 4, free(waits(D, 'none'), waits(E, 'none'))],
    ['two ids under one title, so the later is the first tried again', 3, 4, free(waits(D, 'g0-280-a', 'Plan'), waits(E, 'g0-290-a', 'Plan'))],
    ['one of the two was let go', 4, 0, free(waits(E, 'g0-e', 'one'), waits(E, 'g0-e', 'two'), chat => { chat.lanes(); chat.letGo(); })],
    ['a second assignment of the same task', 2, 4, free(waits(E, 'g0-e'), waits(E, 'g0-f', 'another'))],
    ['the lane cap does not read', 'says what it could not read', 'same', free(waits(E, 'g0-e', 'one'), waits(E, 'g0-e', 'two'), chat => { chat.fx.deps.liveLanes = () => null; })],
  ],
};

for (const [place, inputs] of Object.entries(PLACES)) for (const [input, right, main, run] of inputs) test(`break list: ${place} | ${input}`, t => {
  const said = run(t);
  if (process.env.SAY) { console.log(`SAY ${JSON.stringify([place.split(' ')[1], input, right, said])}`); return; }
  assert.equal(said, process.env.BREAK_LIST_ON === 'main' && main !== 'same' ? main : right);
});
