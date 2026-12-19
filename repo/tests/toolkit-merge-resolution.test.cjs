'use strict';

// #1030 row "Short delta review for conflict fixes" (INT-TK421-1647, refined by INT-TK421-1649): a PASS
// carries over a main merge whose conflict fixes keep exactly both sides' changes, each at its own place
// (no review); when a fix holds other lines, only those are listed for a short resolution review; any
// other change since the PASS still needs a full delta review. Red on 770e198: the in-place fixes (the 8 Dec
// bd6947e shape, neighbouring table rows kept) were never carried, nothing listed a fix's lines, and a
// short review's PASS could stand at a head with more on it. The merges here are real git merges in a
// scratch repository; the carry reader's GitHub answers (compare, commits and contents) are read from it
// in GitHub's REST shapes.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const resolutionCheck = require('../scripts/toolkit-merge-resolution.cjs');
const { mergeLines } = require('../scripts/toolkit-review-carry.cjs');
const { carryReader } = require('../../skills/github-program-reconciler/scripts/programme-owner-steps.cjs');
const { resolutionFrom, verdictFor } = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const { REPOSITORY, repo, restTransport } = require('./support/carry-github.cjs');
const checkFacts = require('./support/check-facts.cjs');
const landing = require('./support/landing-facts.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const { LiveFacts } = require('../scripts/toolkit-merge-train-finder.cjs');

// The route stamps' model, read from the stack registry's owner-claude stack rather than copied here.
const REGISTRY = require('../contracts/controller-kernel/stack-registry-v3.json');
const MODEL = (function find(node) {
  if (!node || typeof node !== 'object') return null;
  return node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(REGISTRY)).routes.BUILDER.model;
const G2_STAMP = `Route: host-verified ${MODEL}/xhigh pin=owner-claude/opus`;
const G1_STAMP = `Route: host-verified ${MODEL}/high pin=owner-claude/BUILDER`;
const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];
const GUARD = '  if (!allowed) return deny();';
const OK = '  if (!ok) return;';

// A scratch repository: the reviewed change on `pr`, main's four changes each on its own branch and all
// merged into main, a side branch that never reached main, and one PR head per case.
let built = null;
// Removed once every test is done (a hook added inside a test would run when that test ends).
test.after(() => built && fs.rmSync(built.dir, { recursive: true, force: true }));
function scratch() {
  if (built) return built;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-resolution-'));
  const { run, git, status, write, commit } = repo(dir);
  const table = (beta, gamma) => ['| Skill | Use |', '|---|---|', '| alpha | one |', `| beta | ${beta} |`, `| gamma | ${gamma} |`, '| delta | four |'];
  const guard = body => ['function act(allowed) {', '  prepare();', ...body, '}'];
  const rules = added => ['const rules = [', "  'one',", ...added, '];'];
  const config = retries => ['module.exports = {', `  retries: ${retries},`, "  name: 'x',", '};'];
  run(['init', '-q', '-b', 'main']);
  write('docs/table.md', table('two', 'three'));
  write('src/guard.js', guard(['  doThing();']));
  write('src/rules.js', rules([]));
  write('src/config.js', config('1'));
  write('src/other.js', ['const a = 1;', '', '', '', '', 'const z = 26;']);
  const base = commit('base');
  run(['checkout', '-q', '-b', 'pr']);
  write('docs/table.md', table('two, reviewed', 'three'));
  write('src/guard.js', guard([GUARD, '  doThing();']));
  write('src/rules.js', rules(["  'branch-rule',"]));
  write('src/config.js', config('2'));
  const reviewed = commit('reviewed change');
  const mainChange = (name, file, lines) => { run(['checkout', '-q', '-b', name, base]); write(file, lines); return commit(`main: ${name}`); };
  // The 8 Dec bd6947e shape: main edits the table row right under the one the branch edits.
  const mains = {
    table: mainChange('m-table', 'docs/table.md', table('two', 'three, from main')),
    guard: mainChange('m-guard', 'src/guard.js', guard(['  doThing(context);'])),
    rules: mainChange('m-rules', 'src/rules.js', rules(["  'main-rule',"])),
    config: mainChange('m-config', 'src/config.js', config('3')),
  };
  const side = mainChange('side', 'docs/table.md', table('two', 'three, never on main'));
  run(['checkout', '-q', 'main']);
  run(['merge', '-q', '--no-ff', '-m', 'main takes its four changes', 'm-table', 'm-guard', 'm-rules', 'm-config']);
  const mainTip = git(['rev-parse', 'HEAD']).out;
  // Each case: the reviewed head merges `branch`; git must stop on a conflict; `files` are the fix.
  const from = (start, branch, name, files) => {
    run(['checkout', '-q', '-B', `case-${name}`, start]);
    assert.equal(status(['merge', '-q', '--no-ff', '-m', `Merge ${branch} (${name})`, branch], [0, 1]), 1, `${name}: git stops on the conflict`);
    for (const [file, lines] of Object.entries(files)) write(file, lines);
    run(['add', '-A']);
    run(['commit', '-q', '--no-edit']);
    return git(['rev-parse', 'HEAD']).out;
  };
  const both = { 'docs/table.md': table('two, reviewed', 'three, from main') };
  const heads = {
    tableInPlace: from(reviewed, 'm-table', 'table-in-place', both),
    guardInPlace: from(reviewed, 'm-guard', 'guard-in-place', { 'src/guard.js': guard([GUARD, '  doThing(context);']) }),
    guardMoved: from(reviewed, 'm-guard', 'guard-moved', { 'src/guard.js': guard(['  doThing(context);', GUARD]) }),
    keepBoth: from(reviewed, 'm-rules', 'keep-both', { 'src/rules.js': rules(["  'branch-rule',", "  'main-rule',"]) }),
    combined: from(reviewed, 'm-config', 'combined', { 'src/config.js': config('2 // main asked for 3') }),
    dropMain: from(reviewed, 'm-table', 'drop-main', { 'docs/table.md': table('two, reviewed', 'three') }),
    outside: from(reviewed, 'm-table', 'outside', { ...both, 'src/other.js': ['const a = 2;', '', '', '', '', 'const z = 26;'] }),
    notMain: from(reviewed, 'side', 'not-main', { 'docs/table.md': table('two, reviewed', 'three, never on main') }),
    // All of main at once: the table and guard fixed in place; the rules inserted at one place and the
    // config line both sides changed have no in-place merge.
    allButRules: from(reviewed, 'main', 'all-but-rules', { ...both, 'src/guard.js': guard([GUARD, '  doThing(context);']), 'src/rules.js': rules(["  'main-rule',", "  'branch-rule',"]), 'src/config.js': config('2') }),
  };
  // A commit of its own after an in-place fix.
  run(['checkout', '-q', '-B', 'case-fix-after', heads.tableInPlace]);
  write('src/rules.js', rules(["  'branch-rule',", "  'later-rule',"]));
  heads.fixAfter = commit('a change after the review');

  const { api, transport } = restTransport(dir, git);
  for (const head of Object.values(heads)) carryReader({ repository: REPOSITORY, transport }).resolution(reviewed, head);
  built = { dir, reviewed, heads, api, transport };
  return built;
}

test('in-place merge: changes that only touch apply each at its own place; the same lines or one insertion point stay a conflict', () => {
  const base = ['open(a);', 'send(b);', 'close(c);'];
  const [open, send, close] = base;
  // Branch changes send, main changes close (touching): git calls it a conflict; in place both apply.
  assert.equal(mergeLines(base, [open, 'send(b, 2);', close], [open, send, 'close(c, 3);']), null, 'git merge: touching is a conflict');
  assert.deepEqual(mergeLines(base, [open, 'send(b, 2);', close], [open, send, 'close(c, 3);'], { inPlace: true }), [open, 'send(b, 2);', 'close(c, 3);']);
  // An insertion right before a line the other side changes goes before the changed line.
  assert.deepEqual(mergeLines(base, [open, 'guard();', send, close], [open, 'send(b, 2);', close], { inPlace: true }), [open, 'guard();', 'send(b, 2);', close]);
  // Two insertions at one place: whose order nobody wrote.
  assert.equal(mergeLines(base, [open, 'x();', send, close], [open, 'y();', send, close], { inPlace: true }), null);
  // Both sides changing the same line.
  assert.equal(mergeLines(base, [open, 'send(b, 1);', close], [open, 'send(b, 2);', close], { inPlace: true }), null);
  // The same change on both sides is one change.
  assert.deepEqual(mergeLines(base, [open, 'other();', close], [open, 'other();', close], { inPlace: true }), [open, 'other();', close]);
  // Two insertions at one place stay a conflict when one is fused with a changed line (G2 M1 on PR 2101):
  // a guard added with a changed call, against an effect inserted before that call.
  assert.equal(mergeLines(base, [open, 'x();', send, close], [open, 'guard();', 'send(b, 2);', close], { inPlace: true }), null, 'insert at the start of a growing change');
  assert.equal(mergeLines(base, ['open(a, 2);', 'x();', send, close], [open, 'guard();', send, close], { inPlace: true }), null, 'insert at the end of a growing change');
  assert.equal(mergeLines(base, ['open(a, 2);', 'x();', send, close], [open, 'y();', 'send(b, 2);', close], { inPlace: true }), null, 'two growing changes that touch');
  // A line changed for mostly the same line has one place, whatever it touches.
  assert.deepEqual(mergeLines(base, ['open(a, 2);', send, close], [open, 'guard();', send, close], { inPlace: true }), ['open(a, 2);', 'guard();', send, close]);
  // PR 2142 G2 L1: a line swapped for another one is a new line, and a removal may drop what the other side relied on.
  assert.equal(mergeLines(base, ['guard();', send, close], [open, 'x();', send, close], { inPlace: true }), null, 'a swap beside an insertion');
  assert.equal(mergeLines(base, [send, close], [open, 'x();', send, close], { inPlace: true }), null, 'a removal beside an insertion');
});

// What counts as the same line changed: at least half of the longer line's words stay.
test('in-place merge: a line changed one for one is the same line while at least half of the longer one\'s words stay', () => {
  const carries = (was, now) => mergeLines(['start();', was, 'end();'], ['start();', now, 'end();'], ['start();', 'x();', was, 'end();'], { inPlace: true }) !== null;
  for (const [was, now] of [['  doThing();', '  doThing(ctx);'], ['const limit = 1;', 'const limit = 2;'], ['| beta | two |', '| beta | two, reviewed |'], ['  send(user);', '  await send(user);'], ['  opts.send(user, 1);', '  opts?.send(user, 2);']]) assert.equal(carries(was, now), true, `${was} -> ${now}`);
  for (const [was, now] of [['  log();', '  if (!ok) return;'], ['  doThing();', '  if (ok) doThing();'], ['  return a(b);', '  return c(d);'], ['}', '});'], ['', '  guard();'], ['  guard();', '']]) assert.equal(carries(was, now), false, `${was} -> ${now}`);
  // PR 2175 G2 L1: half the words stay, but the line calls something else, calls less, or runs behind a new test.
  for (const [was, now] of [['  log(user);', '  authorize(user);'], ['  logRequest(req, res, next);', '  requireAdmin(req, res, next);'], ['  app.use(logger(app));', '  app.use(requireAuth(app));'],
    ['  audit.log(user);', '  audit.deny(user);'], ['  allowed(user) && save(user);', '  fine && save(user);'], ['  send(user, opts);', '  if (ok) send(user, opts);'], ['  send(user, opts);', '  if(ok) send(user, opts);']]) assert.equal(carries(was, now), false, `${was} -> ${now}`);
});

// PR 2101 G2 M2: the touching rule counted lines, so a change that adds a guard and drops or folds a
// neighbour (as many lines as before) read as plain changed lines. PR 2142 G2 L1: so did a guard swapped in for
// another line, and a removal beside an added line. Every pair of touching changes, by shape, each side first.
test('in-place merge: touching changes meet by shape, unless one changes a line for mostly the same line or both only remove lines', () => {
  const base = ['a', 'b', 'c', 'd', 'e', 'f'];
  // What a side puts in place of the lines just before (`c`, or `b c`) or just after (`d`, or `d e`) the point
  // between `c` and `d`.
  const added = name => count => Array.from({ length: count }, (_, index) => `${name}${index}`);
  const shapes = [
    { shape: 'an insertion', takes: 0, gives: 1 },
    { shape: 'a removal', takes: 1, gives: 0, removes: true },
    { shape: 'two lines removed', takes: 2, gives: 0, removes: true },
    { shape: 'one line for mostly the same line', takes: 1, same: true },
    { shape: 'one line for another', takes: 1, gives: 1 },
    { shape: 'two lines for one', takes: 1, gives: 2 },
    { shape: 'two lines for two', takes: 2, gives: 2 },
    { shape: 'one line for two', takes: 2, gives: 1 },
  ];
  const put = ({ same, gives }, name, line) => (same ? [`${line} ${name}`] : added(name)(gives));
  for (const before of shapes) {
    for (const after of shapes) {
      const [upper, lower] = [put(before, 'x', 'c'), put(after, 'y', 'd')];
      const first = [...base.slice(0, 3 - before.takes), ...upper, ...base.slice(3)];
      const second = [...base.slice(0, 3), ...lower, ...base.slice(3 + after.takes)];
      const both = before.same || after.same || (before.removes && after.removes)
        ? [...base.slice(0, 3 - before.takes), ...upper, ...lower, ...base.slice(3 + after.takes)] : null;
      assert.deepEqual(mergeLines(base, first, second, { inPlace: true }), both, `${before.shape}, then ${after.shape}`);
      assert.deepEqual(mergeLines(base, second, first, { inPlace: true }), both, `${before.shape}, then ${after.shape}, the other side first`);
    }
  }
});

// The G2 probe shapes for PR 2101 M1 and M2 (real git merges): base `prepare(); doThing();` or the case's
// own, one file per case so all main changes sit on one main. Each fix is what an in-place merge that ignores the shared
// insertion point would write.
let fusedBuilt = null;
test.after(() => fusedBuilt && fs.rmSync(fusedBuilt.dir, { recursive: true, force: true }));
function fusedScratch() {
  if (fusedBuilt) return fusedBuilt;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-resolution-fused-'));
  const { run, git, status, write, commit } = repo(dir);
  const act = body => ['function act(ok) {', ...body, '}'];
  const LOGGED = ['  prepare();', '  doThing();', '  log();', '  done();'];
  const cases = {
    // The PR inserts an effect before doThing(); main adds a guard there and changes the call.
    effectBeforeMainsGuard: { pr: ['  prepare();', '  sendEmail();', '  doThing();'], main: ['  prepare();', OK, '  doThing(ctx);'], fix: ['  prepare();', '  sendEmail();', OK, '  doThing(ctx);'] },
    // The PR changes prepare() and adds an effect after it; main inserts a guard before doThing().
    prTailFused: { pr: ['  prepare(true);', '  sendEmail();', '  doThing();'], main: ['  prepare();', OK, '  doThing();'], fix: ['  prepare(true);', '  sendEmail();', OK, '  doThing();'] },
    // Touching at the end: main changes doThing() and adds a line after it; the PR inserts an effect there.
    mainTailFused: { pr: ['  prepare();', '  doThing();', '  sendEmail();'], main: ['  prepare();', '  doThing(ctx);', '  audit();'], fix: ['  prepare();', '  doThing(ctx);', '  audit();', '  sendEmail();'] },
    // Controls: two plain insertions at one place; neighbouring one-for-one changes (the table shape).
    twoInsertions: { pr: ['  prepare();', '  sendEmail();', '  doThing();'], main: ['  prepare();', OK, '  doThing();'], fix: ['  prepare();', '  sendEmail();', OK, '  doThing();'] },
    neighbours: { pr: ['  prepare(true);', '  doThing();'], main: ['  prepare();', '  doThing(ctx);'], fix: ['  prepare(true);', '  doThing(ctx);'] },
    // M2: as many lines as before on the side that also drops or folds a neighbour. Probe E: main adds a guard,
    // changes the call and drops log(); the PR inserts an effect before that call.
    mainsGuardAndDrop: { base: LOGGED, pr: ['  prepare();', '  sendEmail();', '  doThing();', '  log();', '  done();'], main: ['  prepare();', OK, '  doThing(ctx);', '  done();'], fix: ['  prepare();', '  sendEmail();', OK, '  doThing(ctx);', '  done();'] },
    // Probe F: main folds two calls into one behind a guard.
    mainsGuardAndFold: { base: ['  prepare();', '  doThing();', '  finish();'], pr: ['  prepare();', '  sendEmail();', '  doThing();', '  finish();'], main: ['  prepare();', OK, '  doAll(ctx);'], fix: ['  prepare();', '  sendEmail();', OK, '  doAll(ctx);'] },
    // Probe G: the PR is the side that adds its effect and drops log(); main inserts the guard.
    prEffectAndDrop: { base: LOGGED, pr: ['  prepare();', '  sendEmail();', '  doThing(true);', '  done();'], main: ['  prepare();', OK, '  doThing();', '  log();', '  done();'], fix: ['  prepare();', OK, '  sendEmail();', '  doThing(true);', '  done();'] },
    // Main's change is shorter than what it replaces: its guard still sits at the PR's insertion.
    mainsGuardForThree: { base: LOGGED, pr: ['  prepare();', '  sendEmail();', '  doThing();', '  log();', '  done();'], main: ['  prepare();', OK, '  finish(ctx);'], fix: ['  prepare();', '  sendEmail();', OK, '  finish(ctx);'] },
    // PR 2142 G2 L1: main swaps log() for a guard and the PR adds its effect just before it, then the other way round.
    swapForGuard: { base: LOGGED, pr: ['  prepare();', '  doThing();', '  sendEmail();', '  log();', '  done();'], main: ['  prepare();', '  doThing();', OK, '  done();'], fix: ['  prepare();', '  doThing();', '  sendEmail();', OK, '  done();'] },
    prSwapsForGuard: { base: LOGGED, pr: ['  prepare();', '  doThing();', OK, '  done();'], main: ['  prepare();', '  doThing();', '  sendEmail();', '  log();', '  done();'], fix: ['  prepare();', '  doThing();', '  sendEmail();', OK, '  done();'] },
    // PR 2175 G2 L1: the guard swapped in takes the same arguments, so half the words stay.
    sameArgumentsForGuard: { base: ['  prepare();', '  doThing();', '  log(user);', '  done();'], pr: ['  prepare();', '  doThing();', '  sendEmail(user);', '  log(user);', '  done();'], main: ['  prepare();', '  doThing();', '  authorize(user);', '  done();'], fix: ['  prepare();', '  doThing();', '  sendEmail(user);', '  authorize(user);', '  done();'] },
    // Main folds its guard into the call, so it no longer covers the effect the PR adds after it.
    guardFolded: { pr: ['  prepare();', '  doThing();', '  sendEmail();'], main: ['  prepare();', '  if (ok) doThing();'], fix: ['  prepare();', '  if (ok) doThing();', '  sendEmail();'] },
    // Two lines swapped side by side: main's guard, then the PR's effect.
    swapBesideSwap: { base: LOGGED, pr: ['  prepare();', '  doThing();', '  log();', '  sendEmail();'], main: ['  prepare();', '  doThing();', OK, '  done();'], fix: ['  prepare();', '  doThing();', OK, '  sendEmail();'] },
    // Main removes the guard (or a log line) just above the effect the PR adds.
    guardRemoved: { base: ['  prepare();', OK, '  doThing();'], pr: ['  prepare();', OK, '  sendEmail();', '  doThing();'], main: ['  prepare();', '  doThing();'], fix: ['  prepare();', '  sendEmail();', '  doThing();'] },
    // Controls: a guard before a line main changes one for one, for mostly the same line.
    guardBeforeLongerLine: { base: ['  prepare();', '  send(user, { retries: 1 });'], pr: ['  prepare();', OK, '  send(user, { retries: 1 });'], main: ['  prepare();', '  send(user, { retries: 3 });'], fix: ['  prepare();', OK, '  send(user, { retries: 3 });'] },
    guardBeforeOneForOne: { pr: ['  prepare();', OK, '  doThing();'], main: ['  prepare();', '  doThing(ctx);'], fix: ['  prepare();', OK, '  doThing(ctx);'] },
    besideRemoval: { base: ['  prepare();', '  log();', '  doThing();'], pr: ['  prepare();', '  log();', '  sendEmail();', '  doThing();'], main: ['  prepare();', '  doThing();'], fix: ['  prepare();', '  sendEmail();', '  doThing();'] },
  };
  const file = name => `src/${name}.js`;
  run(['init', '-q', '-b', 'main']);
  for (const [name, shape] of Object.entries(cases)) write(file(name), act(shape.base || ['  prepare();', '  doThing();']));
  const base = commit('base');
  for (const [name, shape] of Object.entries(cases)) write(file(name), act(shape.main));
  commit('main: every case');
  const reviewed = {}, heads = {};
  for (const [name, shape] of Object.entries(cases)) {
    run(['checkout', '-q', '-B', `pr-${name}`, base]);
    write(file(name), act(shape.pr));
    reviewed[name] = commit(`reviewed ${name}`);
    assert.equal(status(['merge', '-q', '--no-ff', '-m', `Merge main (${name})`, 'main'], [0, 1]), 1, `${name}: git stops on the conflict`);
    write(file(name), act(shape.fix));
    run(['add', '-A']);
    run(['commit', '-q', '--no-edit']);
    heads[name] = git(['rev-parse', 'HEAD']).out;
  }
  fusedBuilt = { dir, reviewed, heads, ...restTransport(dir, git) };
  return fusedBuilt;
}

test('a fix where one side adds lines beside the other side\'s new, swapped or removed line is never carried; beside the same line changed it is', () => {
  const { reviewed, heads, transport } = fusedScratch();
  const reader = carryReader({ repository: REPOSITORY, transport });
  const verdicts = Object.fromEntries(Object.keys(heads).map(name => [name, reader.resolution(reviewed[name], heads[name]).verdict]));
  assert.deepEqual(verdicts, { effectBeforeMainsGuard: 'SHORT', prTailFused: 'SHORT', mainTailFused: 'SHORT', twoInsertions: 'SHORT', neighbours: 'CARRY',
    mainsGuardAndDrop: 'SHORT', mainsGuardAndFold: 'SHORT', prEffectAndDrop: 'SHORT', mainsGuardForThree: 'SHORT',
    swapForGuard: 'SHORT', prSwapsForGuard: 'SHORT', sameArgumentsForGuard: 'SHORT', guardFolded: 'SHORT', swapBesideSwap: 'SHORT', guardRemoved: 'SHORT', besideRemoval: 'SHORT',
    guardBeforeLongerLine: 'CARRY', guardBeforeOneForOne: 'CARRY' });
  // The short review is shown where the effect landed against main's guard: the line number, and the line on each side.
  const listed = name => reader.resolution(reviewed[name], heads[name]).files.map(entry => [entry.file, entry.lines]);
  assert.deepEqual(listed('effectBeforeMainsGuard'), [['src/effectBeforeMainsGuard.js', ['@@ line 3 of the merge @@', '    prepare();', '+   sendEmail();', `  ${OK}`]]]);
  assert.deepEqual(listed('swapForGuard'), [['src/swapForGuard.js', ['@@ line 4 of the merge @@', '    doThing();', '+   sendEmail();', `  ${OK}`]]]);
  assert.deepEqual(listed('guardRemoved'), [['src/guardRemoved.js', ['@@ line 3 of the merge @@', '    prepare();', '+   sendEmail();', '    doThing();']]]);
});

test('the carry reader: an in-place fix carries, other fixes are short reviews listing their lines, anything more is a full delta', () => {
  const { reviewed, heads, transport } = scratch();
  const reader = carryReader({ repository: REPOSITORY, transport });
  const verdicts = Object.fromEntries(Object.entries(heads).map(([name, head]) => [name, reader.resolution(reviewed, head).verdict]));
  assert.deepEqual(verdicts, {
    tableInPlace: 'CARRY', guardInPlace: 'CARRY',
    guardMoved: 'SHORT', keepBoth: 'SHORT', combined: 'SHORT', dropMain: 'SHORT', allButRules: 'SHORT',
    outside: 'FULL', notMain: 'FULL', fixAfter: 'FULL',
  });
  // The plain answer agrees: only CARRY carries.
  assert.equal(reader(reviewed, heads.tableInPlace), true);
  assert.equal(reader(reviewed, heads.guardMoved), false);
  assert.equal(reader(reviewed, heads.outside), false);
  const lines = name => reader.resolution(reviewed, heads[name]).files.map(entry => [entry.file, entry.lines]);
  // The reviewed guard moved after its action (PR 2101 G2 L4: the bare lines did not show which way): listed against
  // the in-place merge, each run with its line number in the merge and the lines around it.
  assert.deepEqual(lines('guardMoved'), [['src/guard.js', ['@@ line 3 of the merge @@', '    prepare();', '+   doThing(context);', `  ${GUARD}`,
    '@@ line 5 of the merge @@', `  ${GUARD}`, '-   doThing(context);', '  }']]]);
  // Two insertions at one place: the branch's line as placed on main.
  assert.deepEqual(lines('keepBoth'), [['src/rules.js', ['@@ line 3 of the merge @@', "    'one',", "+   'branch-rule',", "    'main-rule',"]]]);
  // Both changed one line: main's line dropped and the combined line, against main.
  assert.deepEqual(lines('combined'), [['src/config.js', ['@@ line 2 of the merge @@', '  module.exports = {', '-   retries: 3,', '+   retries: 2 // main asked for 3,', "    name: 'x',"]]]);
  // Main's row change dropped: listed as gone from the in-place merge.
  assert.deepEqual(lines('dropMain'), [['docs/table.md', ['@@ line 5 of the merge @@', '  | beta | two, reviewed |', '- | gamma | three, from main |', '+ | gamma | three |', '  | delta | four |']]]);
  // Several files at once: only those no in-place merge exists for are listed (one place, one line).
  assert.deepEqual(lines('allButRules').map(([file]) => file), ['src/config.js', 'src/rules.js']);
});

test('a text the reader cannot read leaves the answer unknown, never carried', () => {
  const { reviewed, heads, transport } = scratch();
  assert.equal(carryReader({ repository: REPOSITORY, transport }).resolution(reviewed, heads.tableInPlace).verdict, 'CARRY', 'carried with every text read');
  const dropContents = { request: (method, endpoint) => (endpoint.includes('/contents/') ? { status: 0, json: null } : transport.request(method, endpoint)) };
  const reader = carryReader({ repository: REPOSITORY, transport: dropContents });
  assert.equal(reader.resolution(reviewed, heads.tableInPlace).verdict, 'UNKNOWN');
  assert.equal(reader(reviewed, heads.tableInPlace), 'unknown');
});

test('the listing command prints the class, the class line and the lines; bad arguments exit 2', () => {
  const { reviewed, heads, transport } = scratch();
  const short = resolutionCheck.run(['--from', reviewed, '--to', heads.keepBoth, '--repo', REPOSITORY], { transport });
  assert.equal(short.code, 0);
  assert.match(short.text, /^SHORT: /);
  assert.ok(short.text.includes(`\nReview class: merge-resolution from=${reviewed}\n`), short.text);
  assert.ok(short.text.includes("src/rules.js (merge ") && short.text.includes("  +   'branch-rule',"), short.text);
  const json = JSON.parse(resolutionCheck.run(['--from', reviewed, '--to', heads.keepBoth, '--repo', REPOSITORY, '--json'], { transport }).text);
  assert.equal(json.verdict, 'SHORT');
  assert.equal(json.class_line, `Review class: merge-resolution from=${reviewed}`);
  assert.match(resolutionCheck.run(['--from', reviewed, '--to', heads.tableInPlace, '--repo', REPOSITORY], { transport }).text, /^CARRY: /);
  assert.match(resolutionCheck.run(['--from', reviewed, '--to', heads.outside, '--repo', REPOSITORY], { transport }).text, /^FULL: /);
  assert.equal(resolutionCheck.run(['--from', 'main', '--to', heads.outside, '--repo', REPOSITORY], { transport }).code, 2);
  assert.equal(resolutionCheck.run(['--from', reviewed, '--to', heads.outside, '--repo', 'not a repo'], { transport }).code, 2);
  assert.equal(resolutionCheck.run(['--to'], { transport }).code, 2);
});

test('a short review names the PASS it starts from in one exact class line; anything else that names the class does not read', () => {
  const sha = 'a'.repeat(40);
  assert.equal(resolutionFrom(['Lows: 0']), null);
  assert.equal(resolutionFrom([`Review class: merge-resolution from=${sha}`, 'Lows: 0']), sha);
  assert.equal(resolutionFrom(['Review class: merge-resolution']), 'invalid');
  assert.equal(resolutionFrom([`Review class: merge-resolution from=${sha.slice(0, 12)}`]), 'invalid');
  assert.equal(resolutionFrom([`review class: Merge-Resolution from=${sha}`]), 'invalid');
  assert.equal(resolutionFrom([`Review class: merge-resolution from=${sha}`, `Review class: merge-resolution from=${sha}`]), 'invalid');
  assert.equal(resolutionFrom(['Review class: wording-only']), null);
});

// PR 2101 G2 L2: a class line anywhere but the header, or spelled another way, read as a full PASS.
test('a line that names the review class and merge resolution, but is not the exact header line, never reads as a full PASS', () => {
  const head = 'b'.repeat(40), sha = 'a'.repeat(40);
  const read = (...rest) => verdictFor([{ body: [`Toolkit-G2: PASS ${head} tier=RISKY`, G2_STAMP, ...rest].join('\n'), author_association: 'OWNER', created_at: '2026-12-14T00:00:00Z' }], head).resolution;
  const EXACT = `Review class: merge-resolution from=${sha}`;
  const COUNTS = ['Lows: 0', 'Mediums: 0'];
  assert.equal(read(EXACT, ...COUNTS, '', 'Checked: the listed lines.'), sha, 'the exact header line');
  assert.equal(read(...COUNTS, '', 'Checked: the whole diff. Review class: wording-only does not apply.', 'The merge resolution in src/act.js keeps both sides.'), null, 'a full review that only talks about a resolution');
  assert.equal(read(...COUNTS, '', 'A message row with `from="human"` is the owner.'), null, 'another from=');
  const [NBSP, NB_HYPHEN, ZERO_WIDTH, LOOK_ALIKE] = [0xa0, 0x2011, 0x200b, 0x0441].map(point => String.fromCodePoint(point));
  const wrong = {
    'after a blank line': [...COUNTS, '', EXACT],
    'in bold': [`**Review class:** merge-resolution from=${sha}`, ...COUNTS],
    'as a list item': [`- ${EXACT}`, ...COUNTS],
    'with a space': [`Review class: merge resolution from=${sha}`, ...COUNTS],
    'with an underscore': [`Review class: merge_resolution from=${sha}`, ...COUNTS],
    'as one word': [`Review class: mergeresolution from=${sha}`, ...COUNTS],
    'in backticks': [`\`${EXACT}\``, ...COUNTS],
    'as a quote': [`> ${EXACT}`, ...COUNTS],
    'in a table': [`| Review class | merge-resolution from=${sha} |`, ...COUNTS],
    'with a hyphen in the label': [`Review-class: merge-resolution from=${sha}`, ...COUNTS],
    'the words the other way round': [...COUNTS, '', `Merge-resolution review class, from ${sha}`],
    'with a no-break space and hyphen': [`Review${NBSP}class: merge${NB_HYPHEN}resolution from=${sha}`, ...COUNTS],
    'with a hidden character': [`Review class: merge-${ZERO_WIDTH}resolution from=${sha}`, ...COUNTS],
    'behind a lone carriage return': [`Lows: 0\r${EXACT}`, 'Mediums: 0'],
    'cut over two lines': ['Review class:', `merge-resolution from=${sha}`, ...COUNTS],
    'with another label': [`Class: merge-resolution from=${sha}`, ...COUNTS],
    'misspelt': [`Review class: merge-resolutoin from=${sha}`, ...COUNTS],
    'with a look-alike letter': [`Review ${LOOK_ALIKE}lass: merge-resolution from=${sha}`, ...COUNTS],
    'its commit in backticks': [`Merge resolution review, from=\`${sha.slice(0, 12)}\``, ...COUNTS],
    'exact, and again below': [EXACT, ...COUNTS, '', EXACT],
    'exact, and in prose below': [EXACT, ...COUNTS, '', 'This is a full review, not the merge-resolution review class.'],
  };
  for (const [where, rest] of Object.entries(wrong)) assert.equal(read(...rest), 'invalid', where);
});

test('the finder: an in-place fix boards on its carried PASS; a fix with lines to check asks for a short review; a short review stands only where it still holds', t => {
  const f = fixture(t);
  const { reviewed, heads, api } = scratch();
  const at = (sha, when, extra = '') => ({ body: `Toolkit-G2: PASS ${sha} tier=NORMAL\n${G2_STAMP}\n${extra}Lows: 0\nMediums: 0\n---\nReport: evidence/g2.md`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: `2026-12-14T00:0${when}:00Z`, html_url: `https://example.test/c/${when}` });
  const first = at(reviewed, 1);
  const shortAt = (head, line = `Review class: merge-resolution from=${reviewed}\n`) => at(head, 2, line);
  const cases = [
    [1, heads.tableInPlace, [first]],
    [2, heads.guardMoved, [first]],
    [3, heads.outside, [first]],
    [4, heads.guardMoved, [first, shortAt(heads.guardMoved)]],
    [5, heads.outside, [first, shortAt(heads.outside)]],
    [6, heads.guardMoved, [first, shortAt(heads.guardMoved, 'Review class: merge-resolution\n')]],
    [7, heads.guardMoved, [shortAt(heads.guardMoved)]],
  ];
  const pulls = cases.map(([number, head]) => ({ number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: head },
    body: `Change ${number}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}` }));
  const live = path.join(f.root, 'facts.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls,
    comments: Object.fromEntries(cases.map(([number, , comments]) => [number, comments])),
    ...checkFacts.liveAll(pulls.map(pull => [pull.head.sha, green])),
    files: Object.fromEntries(pulls.map(pull => [pull.number, ['src/guard.js', 'docs/table.md']])), api }));
  const out = path.join(f.root, 'found.json');
  const result = train.run(['find', '--out', out, '--live', live, '--pr', cases.map(([number]) => number).join(',')], f.repo, f.opts);
  const reasons = Object.fromEntries((result.skipped || []).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
  assert.deepEqual(result.ready, ['#1', '#4'], JSON.stringify(result));
  const short = reviewed.slice(0, 12);
  const member = JSON.parse(fs.readFileSync(out, 'utf8')).members[0];
  assert.deepEqual([member.pr, member.g2], [1, `https://example.test/c/1 (PASS at ${short}, carried over main merges that are clean, generated-only or fixed in place, version bumps and new words in its own changelog note)`]);
  assert.match(reasons['#2'] || '', new RegExp(`its PASS at ${short} does not carry to it: a main merge since fixed a conflict in src/guard\\.js with lines to check, so it needs a short resolution review of only those lines \\(brief and verdict: Review class: merge-resolution from=${reviewed}\\), listed by node "[^"]+/repo/scripts/toolkit-merge-resolution\\.cjs" --from ${reviewed} --to ${heads.guardMoved} --repo ${REPOSITORY}$`));
  assert.match(reasons['#3'] || '', new RegExp(`its PASS at ${short} does not carry to it \\(a commit since is more than a version bump or a main merge whose conflict fixes alone hold lines to check\\): it needs a delta review$`));
  assert.match(reasons['#5'] || '', new RegExp(`is a short resolution review from ${short}, but the commits since ${short} are more than main merges whose conflict fixes alone hold lines to check: it needs a full delta review from its last full PASS$`));
  assert.match(reasons['#6'] || '', /has a merge-resolution class line that does not read/);
  assert.match(reasons['#7'] || '', new RegExp(`is a short resolution review from ${short}, which has no PASS: it needs a full delta review`));
});

// PR 2101 G2 M2 and L2 where a landing is decided. Red before: `find` boarded #2, the merge hold sent #4 to a
// train with it, and the bump called it ready.
test('find, the merge hold\'s landing check and the merge-time bump all call a pull request with a misread review not ready', t => {
  const f = fixture(t);
  const { dir, reviewed, heads, transport, api } = fusedScratch();
  const name = 'mainsGuardAndDrop';
  carryReader({ repository: REPOSITORY, transport }).resolution(reviewed[name], heads[name]);
  f.git('fetch', '--quiet', dir, `pr-${name}`);
  f.git('switch', '--quiet', '--detach', 'FETCH_HEAD');
  const pass = (head, rest) => `Toolkit-G2: PASS ${head} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0\n${rest}`;
  const cases = [
    ['main\'s guard added with a dropped neighbour', pass(reviewed[name], ''), /does not carry to it: a main merge since fixed a conflict in src\/mainsGuardAndDrop\.js with lines to check, so it needs a short resolution review/],
    ['a class line below the header', pass(heads[name], `\nReview class: merge-resolution from=${reviewed[name]}\n`), /has a merge-resolution class line that does not read/],
  ];
  for (const [what, body, reason] of cases) {
    const live = landing.facts(f, { ready: [2, 4], heads: { 2: heads[name] }, changed: { 2: ['src/mainsGuardAndDrop.js'] } });
    const value = JSON.parse(fs.readFileSync(live, 'utf8'));
    value.comments[2][0].body = body;
    fs.writeFileSync(live, JSON.stringify({ ...value, api }));
    const found = train.run(['find', '--out', path.join(f.root, 'found.json'), '--live', live], f.repo, f.opts);
    assert.deepEqual(found.ready, ['#4'], what);
    assert.match(found.skipped.find(line => line.startsWith('#2: ')), reason, what);
    const lone = () => new LoneLanding({ cwd: f.repo, registryOptions: f.opts.registryOptions, facts: repository => new LiveFacts(live, repository) });
    assert.equal(lone().merge(REPOSITORY, 4), null, `${what}: #4 is the only one ready, so it lands alone`);
    const bump = lone().bump('main').refuse;
    assert.match(bump, /^#2 is not ready to land \(/, what);
    assert.match(bump, reason, what);
  }
});
