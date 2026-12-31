'use strict';

// Which other open pull requests' work comes along with a landing, and what was said on them: one table on real commits, through
// the merge hold with the lone landing check and through `find`. #50 lands; #60 is the other one. The columns: how #60 stands to
// #50 (STANDS), what was said on it (SAID), what was said on #50 itself (LANDS), and what else is so (SETTINGS). The failure it
// prevents: work another account failed, or that somebody marked, landing with nobody told.
// Here run the cells where #60's work lands and something was said on it, and those where #50 itself was failed, each way #60 can
// stand once, with the twins that must land; with TOGETHER=all every cell is printed as one line of JSON instead, those in the
// file DONE names left out (some 800 cells, an hour or more on a full computer).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const finder = require('../scripts/toolkit-merge-train-finder.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { green, running } = require('./support/landing-facts.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');
const { at, clean, commit, ENTRY, judged, listed, merge, programme, PLAIN, scene } = require('./support/train-owner-scene.cjs');

test.after(clean);

const MARKED = `${PLAIN}Always ask: Who can sign in\n`;
const GONE = 'f'.repeat(40);
const day = n => `2026-12-${n}T00:00:00Z`;
const review = (state, on, head, by = LOGIN, edited = on) => ({ body: `Toolkit-G2: ${state} ${head} tier=NORMAL\nLows: 0\nMediums: 0`, user: { login: by, type: 'User' }, author_association: by === LOGIN ? 'OWNER' : 'COLLABORATOR', created_at: day(on), updated_at: day(edited) });
const node = ({ body, user, author_association: authorAssociation, created_at: createdAt, updated_at: updatedAt }) => ({ body, author: { login: user.login, __typename: 'User' }, authorAssociation, createdAt, updatedAt });

// { top, other }: the heads of #50 and #60, from the default branch at `main`.
const STANDS = {
  'at the same commit': (f, main) => { const top = commit(f, main, { 'own.js': 'own\n' }); return { top, other: top }; },
  'built on it': (f, main) => { const other = commit(f, main, { 'low.js': 'low\n' }); return { top: commit(f, other, { 'own.js': 'own\n' }), other }; },
  'merged in by hand': (f, main) => { const other = commit(f, main, { 'low.js': 'low\n' }); return { top: merge(f, commit(f, main, { 'own.js': 'own\n' }), other), other }; },
  'built on it before it moved on': (f, main) => { const lower = commit(f, main, { 'low.js': 'low\n' }); return { top: commit(f, lower, { 'own.js': 'own\n' }), other: commit(f, lower, { 'more.js': 'more\n' }) }; },
  'squashed since': (f, main) => { const lower = commit(f, commit(f, main, { 'low.js': 'low\n' }), { 'more.js': 'more\n' }); return { top: commit(f, lower, { 'own.js': 'own\n' }), other: commit(f, main, { 'low.js': 'low\n', 'more.js': 'more\n' }) }; },
  'squashed since, all in one file': (f, main) => { const lower = commit(f, commit(f, main, { 'low.js': 'low\n' }), { 'low.js': 'low\nmore\n' }); return { top: commit(f, lower, { 'low.js': 'low\nmore\nown\n' }), other: commit(f, main, { 'low.js': 'low\nmore\n' }) }; },
  'built further on the landing': (f, main) => { const top = commit(f, main, { 'own.js': 'own\n' }); return { top, other: commit(f, top, { 'more.js': 'more\n' }) }; },
  'beside it': (f, main) => ({ top: commit(f, main, { 'own.js': 'own\n' }), other: commit(f, main, { 'low.js': 'low\n' }) }),
  'beside it, in one file': (f, main) => ({ top: commit(f, main, { 'own.js': 'own\n' }), other: commit(f, main, { 'own.js': 'another\n' }) }),
  'commit not in this folder': (f, main) => ({ top: commit(f, main, { 'own.js': 'own\n' }), other: GONE }),
};
// The comments on #60 at `head`, and its description where that says something.
const SAID = {
  nothing: head => ({ comments: [review('PASS', 10, head)] }),
  marked: head => ({ comments: [review('PASS', 10, head)], body: MARKED }),
  'failed by a teammate': head => ({ comments: [review('PASS', 10, head), review('FAIL', 11, head, 'teammate')] }),
  'answered, then the failed review edited': head => ({ comments: [review('PASS', 10, head), review('FAIL', 11, head, 'teammate', 13), review('PASS', 12, head)] }),
  'not readable': head => ({ comments: [review('PASS', 10, head), review('FAIL', 11, head, 'teammate')], cut: true }),
};
// The comments on #50 at `head`.
const LANDS = {
  nothing: head => [review('PASS', 20, head)],
  'failed by a teammate': head => [review('PASS', 20, head), review('FAIL', 21, head, 'teammate')],
  answered: head => [review('PASS', 20, head), review('FAIL', 21, head, 'teammate'), review('PASS', 22, head)],
  'answered, then the failed review edited': head => [review('PASS', 20, head), review('FAIL', 21, head, 'teammate', 23), review('PASS', 22, head)],
};
const SETTINGS = { 'no list': {}, 'a list': { list: ENTRY }, 'no list, a train open': { train: true }, 'no list, main\'s checks running': { mainRuns: true } };

const REPO = { full_name: 'example/repo' };
const made = new Map(), mains = new Map();
let files = 0;
// #50 and #60 (and what `more` opens beside them, as { number: { head, comments, body } }) as GitHub would give them. Gives the
// merge hold's answer for #50, the merge step's own for any number, and what `find` says.
function together(stands, said, { list, train = false, mainRuns = false } = {}, more = {}, change = () => {}) {
  const s = Object.assign(scene('normal'), { reviewer: LOGIN }), { f } = s;
  if (!mains.has(list)) mains.set(list, listed(s, programme(list)).main);
  const main = s.main = mains.get(list), key = `${stands} ${main}`;
  if (!made.has(key)) made.set(key, STANDS[stands](f, main));
  const { top, other } = made.get(key), given = SAID[said](other);
  const pulls = { 50: { head: top, comments: [review('PASS', 20, top)], body: PLAIN }, 60: { head: other, body: PLAIN, ...given }, ...(typeof more === 'function' ? more({ f, main, top, other }) : more) };
  at(s, top, []);
  s.open.push(...Object.entries(pulls).filter(([number]) => number !== '50').map(([number, { head }]) => ({ number: Number(number), headRefOid: head })));
  s.comments = Object.fromEntries(Object.entries(pulls).map(([number, { comments }]) => [number, comments.map(node)]));
  s.bodies = Object.fromEntries(Object.entries(pulls).map(([number, { body }]) => [number, body || PLAIN]));
  s.cut = given.cut ? 60 : 0;
  const pull = (number, head, body, ref = `work-${number}`) => ({ number, title: `Change ${number}`, draft: false, body, user: { login: LOGIN, type: 'User' }, base: { ref: 'main' }, head: { sha: head, ref, repo: REPO } });
  const TRAIN = `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #61 | \`${main}\` | NORMAL | x |\n\nUAT: NOT_REQUIRED (internal)\n`;
  const facts = { default_branch: 'main', main_head: main, viewer: LOGIN, permissions: {},
    pulls: [...Object.entries(pulls).map(([number, { head, body }]) => pull(Number(number), head, body || PLAIN)), ...(train ? [pull(70, main, TRAIN, 'toolkit-train/one')] : [])],
    contents: { [`${main}:.github/toolkit-programme.json`]: programme(list) },
    comments: Object.fromEntries(Object.entries(pulls).map(([number, { comments }]) => [number, comments])),
    files: Object.fromEntries([...Object.keys(pulls), 70].map(number => [number, ['own.js']])),
    ...checkFacts.live(null, mainRuns ? running : green), ...checkFacts.liveAll([...Object.values(pulls).map(({ head }) => [head, green]), [main, green]]) };
  change(facts);
  const live = path.join(f.root, `together-${files += 1}.json`);
  fs.writeFileSync(live, JSON.stringify(facts));
  const reads = repository => {
    const read = new finder.LiveFacts(live, repository), comments = read.comments.bind(read);
    // `reads_of_50` (change): how often GitHub gives #50's comments before a read of them fails.
    let left = facts.reads_of_50 ?? Infinity;
    read.comments = number => { if ((given.cut && number === 60) || (number === 50 && (left -= 1) < 0)) throw new Error(`could not read the comments of #${number}`); return comments(number); };
    return read;
  };
  const step = (repository, number, deadline) => new LoneLanding({ cwd: f.repo, registryOptions: f.opts.registryOptions, facts: reads, deadline }).merge(repository, number);
  return { f, top, other, step: (number, deadline) => step('example/repo', number, deadline),
    hold: () => judged(s, { options: { loneLanding: asked => step(asked.repository, asked.pr) } }),
    find: prs => finder.find(f.repo, { live, registryOptions: f.opts.registryOptions, out: path.join(f.root, 'manifest.json'), ...(prs ? { prs } : {}) }, 9) };
}

if (process.env.TOGETHER === 'all') {
  const done = new Set((process.env.DONE ? fs.readFileSync(process.env.DONE, 'utf8') : '').split('\n').filter(line => line.startsWith('CELL ')).map(line => JSON.parse(line.slice(5))).map(({ stands, said, lands, setting }) => [stands, said, lands, setting].join()));
  const cells = Object.keys(STANDS).flatMap(stands => Object.keys(SAID).flatMap(said => Object.keys(LANDS).flatMap(lands => Object.keys(SETTINGS).map(setting => [stands, said, lands, setting]))));
  for (const [stands, said, lands, setting] of cells.filter(cell => !done.has(cell.join()))) {
    test(`${stands}, ${said}, ${lands}, ${setting}`, () => {
      const cell = together(stands, said, SETTINGS[setting], ({ top }) => ({ 50: { head: top, comments: LANDS[lands](top) } })), text = cell.hold();
      let find;
      try { const { skipped, next } = cell.find(); find = { skipped, next }; } catch (error) { find = { threw: error.message }; }
      console.log(`CELL ${JSON.stringify({ stands, said, lands, setting, goes: text === null, text, find })}`);
    });
  }
} else {
  const SHARES = /^merge blocked: #50 does not land now: work of #60 would land with it \(they share commits\), and on #60 teammate failed it at [0-9a-f]{7}, and no later review answers that, so get that answered first\. An approval does not change this/;
  const MAY = /#50 does not land now: work of #60 may land with it \(both change \S+\), and on #60 teammate failed it at [0-9a-f]{7}, and no later review answers that, so get that answered first\./;
  const FAILED = 'failed by a teammate';

  test('with no list, a pull request that holds work a teammate failed is refused with that reason, and one beside it lands', () => {
    const expected = { 'at the same commit': SHARES, 'built on it': SHARES, 'merged in by hand': SHARES, 'built on it before it moved on': SHARES, 'squashed since': MAY, 'squashed since, all in one file': MAY, 'built further on the landing': SHARES, 'beside it': null,
      'commit not in this folder': /#50 does not land now: whether work of #60 would land with it is not known in this folder, and on #60 teammate failed it at fffffff, and no later review answers that\. Run git fetch origin pull\/60\/head, then retry\./ };
    for (const [stands, reason] of Object.entries(expected)) {
      const cell = together(stands, FAILED), text = cell.hold(), { ready, skipped, next } = cell.find();
      if (!reason) {
        assert.equal(text, null, stands);
        assert.match(next.join('\n'), /merge #50/, `${stands}: find`);
        continue;
      }
      assert.match(text || 'the merge went through', new RegExp(reason.source.replace('^merge blocked: ', '')), stands);
      assert.doesNotMatch(text, /ready too|merge train|gh auth status/, stands);
      // `find` says the same, and offers neither the merge nor a train.
      const listed = skipped.find(line => line.startsWith('#50: '));
      assert.ok(listed && text.includes(listed.slice(5)), `${stands}: find says ${listed}`);
      assert.deepEqual([ready, next], [[], []], `${stands}: find`);
    }
  });

  // Its own failed review is asked first, so nothing else that is open or runs stands in for it.
  test('with no list, a pull request that a teammate failed is refused with that reason however the others stand, and an answered one is as any other', () => {
    const lands = said => ({ top }) => ({ 50: { head: top, comments: LANDS[said](top) } });
    const OWN = /^#50 does not land now: teammate failed it at [0-9a-f]{7}, and no later review answers that, so get that answered first\. An approval does not change this/;
    for (const stands of Object.keys(STANDS)) {
      const cell = together(stands, 'nothing', {}, lands(FAILED)), text = cell.step(50), { ready, skipped } = cell.find();
      assert.match(text || 'the merge went through', OWN, stands);
      const listed = skipped.find(line => line.startsWith('#50: '));
      assert.ok(listed && text.includes(listed.slice(5)), `${stands}: find says ${listed}`);
      assert.ok(!ready.includes('#50'), `${stands}: find`);
    }
    for (const stands of ['at the same commit', 'built on it', 'beside it']) assert.match(together(stands, 'nothing', {}, lands('answered, then the failed review edited')).step(50) || 'the merge went through', OWN, `${stands}: edited since`);
    assert.match(together('beside it', 'nothing', {}, lands(FAILED)).hold() || 'the merge went through', new RegExp(OWN.source.slice(1)), 'through the hold');
    assert.match(together('beside it', 'nothing', SETTINGS['a list'], lands(FAILED)).hold() || 'the merge went through', /no review stands at its head: teammate failed it/, 'with a list it asks');
    // Answered at its head, or failed at an older commit and passed since: it lands beside a failed one, and waits for a ready one.
    const older = ({ top, main }) => ({ 50: { head: top, comments: [review('FAIL', 19, main, 'teammate'), review('PASS', 20, top)] } });
    for (const [what, more] of [['answered', lands('answered')], ['an older commit failed, passed since', older]]) {
      assert.equal(together('beside it', FAILED, {}, more).step(50), null, `${what}, beside a failed one`);
      assert.match(together('built on it', 'nothing', {}, more).step(50), /^#60 is ready too, so #50 lands with a merge train/, `${what}, built on a ready one`);
    }
  });

  // Each place that lets a landing through, passes something over or says what to do next, with inputs that meet its condition as
  // written and must still be stopped or named: a plain one, a second reason behind the first, a second one open, a failed read.
  const PASS = head => [review('PASS', 10, head)], FAIL = head => [...PASS(head), review('FAIL', 11, head, 'teammate')];
  const works = (number, how = 'would land with it \\(they share commits\\)') => new RegExp(`does not land now: work of #${number} ${how}, and on #${number} teammate failed it at [0-9a-f]{7}, and no later review answers that, so get that answered first\\.`);
  const fetch = (...refs) => new RegExp(`is not known in this folder, .*\\. Run git fetch origin ${refs.join(' ')}, then retry\\.`);
  const itself = (more = '') => new RegExp(`^#50 does not land now: teammate failed it at [0-9a-f]{7}, and no later review answers that${more}, so get that answered first\\.`);
  const failed = ({ top }) => ({ 50: { head: top, comments: FAIL(top) } });
  const edit = (number, change) => facts => change(facts.pulls.find(pull => pull.number === number), facts);
  const beside = (f, main, file = 'side.js') => commit(f, main, { [file]: 'side\n' });
  const rows = {
    'it passes over an open one nobody failed': [
      ['main\'s checks run, and no train is named', works(60), 50, 'built on it', FAILED, 'no list, main\'s checks running'],
      ['a train is open, and none is named', works(60), 50, 'built on it', FAILED, 'no list, a train open'],
      ['a second review failed behind an answered one', works(60), 50, 'built on it', 'nothing', 'no list', ({ other }) => ({ 60: { head: other, comments: [...PASS(other), review('FAIL', 11, other, 'second-mate'), review('PASS', 12, other, 'second-mate'), review('FAIL', 13, other, 'teammate')] } })],
      ['a second one below it failed, the first did not', works(61), 50, 'built on it', 'nothing', 'no list', ({ other }) => ({ 61: { head: other, comments: FAIL(other) } })],
      ['its reviews could not be read', /could not read the comments of #60/, 50, 'built on it', 'not readable', 'no list'],
      ['the failed one is a draft', works(60), 50, 'built on it', FAILED, 'no list', {}, facts => { facts.pulls[1].draft = true; }],
      ['the failed one is another account\'s', works(60), 50, 'built on it', FAILED, 'no list', {}, facts => { facts.pulls[1].user.login = 'second-mate'; }],
    ],
    'one beside a failed one lands': [
      ['a third one is ready', /#61 is ready too, so #50 lands with a merge train/, 50, 'beside it', FAILED, 'no list', ({ f, main }) => { const head = beside(f, main); return { 61: { head, comments: PASS(head) } }; }],
      ['it was built on a second failed one', works(61), 50, 'beside it', FAILED, 'no list', ({ top }) => ({ 61: { head: top, comments: FAIL(top) } })],
      ['a train is open', /train #70 is open, so #50 lands with a merge train/, 50, 'beside it', FAILED, 'no list, a train open'],
      ['both change one file, so nobody can say', works(60, 'may land with it \\(both change "?own\\.js"?\\)'), 50, 'beside it, in one file', FAILED, 'no list'],
      ['the default branch\'s newest commit is not here', fetch('main', 'pull/60/head'), 50, 'beside it', FAILED, 'no list', {}, facts => { facts.main_head = GONE; }],
    ],
    'one that holds failed work holds nothing back itself': [
      ['a third one was built on it', works(60), 71, 'built on it', FAILED, 'no list', ({ f, top }) => { const head = commit(f, top, { 'third.js': 'x\n' }); return { 71: { head, comments: PASS(head) } }; }],
      ['a fourth one is ready', /#72 is ready too, so #71 lands with a merge train/, 71, 'built on it', FAILED, 'no list', ({ f, main }) => { const [head, fourth] = [beside(f, main), beside(f, main, 'fourth.js')]; return { 71: { head, comments: PASS(head) }, 72: { head: fourth, comments: PASS(fourth) } }; }],
      ['whether it does is not known here', /whether #50 is ready too is not known: whether work of #60 .*Run git fetch origin pull\/50\/head pull\/60\/head, then retry\), so this merge is refused\.$/, 71, 'built on it', FAILED, 'no list', ({ f, main }) => { const head = beside(f, main); return { 50: { head: 'e'.repeat(40), comments: [review('PASS', 20, 'e'.repeat(40))] }, 71: { head, comments: PASS(head) } }; }, facts => { facts.checks['e'.repeat(40)] = facts.checks[facts.pulls[0].head.sha]; }],
      ['a train is open', /train #70 is open, so #71 lands with a merge train/, 71, 'built on it', FAILED, 'no list, a train open', ({ f, main }) => { const head = beside(f, main); return { 71: { head, comments: PASS(head) } }; }],
    ],
    'one that is not ready keeps the approval flow': [
      ['a teammate failed it as well as the one it holds', itself(`; work of #60 would land with it \\(they share commits\\), and on #60 teammate failed it at [0-9a-f]{7}, and no later review answers that`), 50, 'built on it', FAILED, 'no list', failed],
      ['a teammate failed it, and another is ready', itself(), 50, 'beside it', FAILED, 'no list', given => { const head = beside(given.f, given.main); return { ...failed(given), 61: { head, comments: PASS(head) } }; }],
      ['a teammate failed it, and main\'s checks run', itself(), 50, 'beside it', FAILED, 'no list, main\'s checks running', failed],
      ['a teammate failed it, and the other one\'s commit is not here', itself(), 50, 'commit not in this folder', FAILED, 'no list', failed],
      ['a teammate failed it, and it carries its own version bump', itself(), 50, 'beside it', FAILED, 'no list', failed, facts => { facts.files[50] = [finder.VERSION_FILE]; }],
      ['a teammate failed it, and its checks failed', itself(), 50, 'beside it', FAILED, 'no list', failed, facts => { delete facts.checks[facts.pulls[0].head.sha]; }],
      ['a teammate failed it, and so did we', itself(), 50, 'beside it', FAILED, 'no list', ({ top }) => ({ 50: { head: top, comments: [...FAIL(top), review('FAIL', 12, top)] } })],
      ['a teammate failed it, and nothing but a draft is open', itself(), 50, 'beside it', 'nothing', 'no list', failed, edit(60, pull => { pull.draft = true; })],
      ['a teammate failed it, and nobody here reviewed it', itself(), 50, 'beside it', FAILED, 'no list', ({ top }) => ({ 50: { head: top, comments: [review('FAIL', 11, top, 'teammate')] } })],
      ['a teammate failed it, and a second read of that fails', /^#50 does not land now: teammate failed it at [0-9a-f]{7}, and no later review answers that\./, 50, 'beside it', 'nothing', 'no list', failed, facts => { facts.reads_of_50 = 2; }],
      ['a teammate failed it, and the reviews of the other one could not be read', itself(), 50, 'built on it', 'not readable', 'no list', failed],
    ],
    'reviews that could not be read count only where the work lands': [
      ['it was built on that draft', /could not be read \(could not read the comments of #60\).*If GitHub refuses that read of #60 every time, close #60, then retry;/, 50, 'built on it', 'not readable', 'no list', {}, edit(60, pull => { pull.draft = true; })],
      ['both change one file', /could not be read \(could not read the comments of #60\).* close #60, then retry;/, 50, 'beside it, in one file', 'not readable', 'no list', {}, edit(60, pull => { pull.user.login = 'second-mate'; })],
      ['its commit is not here', /whether work of #60 would land with it is not known in this folder, and on #60 the reviews could not be read \(could not read the comments of #60\)\. Run git fetch origin pull\/60\/head, then retry\./, 50, 'commit not in this folder', 'not readable', 'no list', {}, edit(60, pull => { pull.draft = true; })],
      ['a second one, failed, is held', works(61), 50, 'beside it', 'not readable', 'no list', ({ top }) => ({ 61: { head: top, comments: FAIL(top) } }), edit(60, pull => { pull.draft = true; })],
      ['a third one is ready', /#61 is ready too, so #50 lands with a merge train/, 50, 'beside it', 'not readable', 'no list', ({ f, main }) => { const head = beside(f, main); return { 61: { head, comments: PASS(head) } }; }, edit(60, pull => { pull.draft = true; })],
      ['it is ours, so it may be ready', /could not be read \(could not read the comments of #60\).* make #60 a draft or close it, then retry;/, 50, 'beside it', 'not readable', 'no list'],
    ],
    'it says to get the review answered, or what to fetch': [
      ['answered since, it waits as for any ready one', /#60 is ready too, so #50 lands with a merge train/, 50, 'built on it', FAILED, 'no list', ({ other }) => ({ 60: { head: other, comments: [...FAIL(other), review('PASS', 12, other)] } })],
      ['one of two answered', works(61), 50, 'built on it', FAILED, 'no list', ({ other }) => ({ 60: { head: other, comments: [...FAIL(other), review('PASS', 12, other)] }, 61: { head: other, comments: FAIL(other) } })],
      ['the answer is older than an edit of the failed review', works(60), 50, 'built on it', 'answered, then the failed review edited', 'no list'],
      ['two not here, both fetched by one command', fetch('pull/60/head', 'pull/61/head'), 50, 'commit not in this folder', FAILED, 'no list', { 61: { head: 'e'.repeat(40), comments: FAIL('e'.repeat(40)) } }],
      ['one is held and one is not here: the held one first', works(60), 50, 'built on it', FAILED, 'no list', { 61: { head: GONE, comments: FAIL(GONE) } }],
    ],
  };
  for (const [place, inputs] of Object.entries(rows)) {
    test(`with no list, ${place}, and these are still stopped`, () => {
      for (const [name, expected, number, stands, said, setting, more, change] of inputs) assert.match(together(stands, said, SETTINGS[setting], more, change).step(number) || 'the merge went through', expected, name);
    });
  }
  test('with no list, one whose reviews GitHub does not give stops no landing it shares nothing with, where it could never board', () => {
    const kinds = { 'a draft': pull => { pull.draft = true; }, 'another account\'s': pull => { pull.user.login = 'second-mate'; }, 'a dependency update': pull => { pull.user = { login: 'dependabot[bot]', type: 'Bot' }; }, 'onto another branch': pull => { pull.base.ref = 'release'; } };
    for (const [what, change] of Object.entries(kinds)) assert.equal(together('beside it', 'not readable', {}, {}, edit(60, change)).step(50), null, what);
  });
  test('with no list, git out of time says to retry once, for the landing itself and for a third one', () => {
    const third = ({ f, main }) => { const head = beside(f, main); return { 71: { head, comments: PASS(head) } }; };
    for (const [number, more] of [[50, {}], [71, third]]) {
      const text = together('built on it', FAILED, {}, more).step(number, 1) || 'the merge went through';
      assert.match(text, /whether work of #60 would land with it could not be read \(Toolkit ran out of its own time/, `#${number}`);
      assert.equal(text.match(/retry/gi).length, 1, `#${number}: ${text}`);
    }
  });
  test('with no list, a third one beside a pull request that holds failed work lands', () => {
    const third = ({ f, main }) => { const head = beside(f, main); return { 71: { head, comments: PASS(head) } }; };
    assert.equal(together('built on it', FAILED, {}, third).step(71), null);
  });

  // The other one at the commit that lands is no pull request built further on the landing: what was said on it was said of what lands.
  test('with a list, an open one at the very commit that lands asks for what was said on it, and one built further does not', () => {
    const asks = (name, expected, ...given) => assert.match(together(...given).hold() || 'the merge went through', expected, name);
    const list = SETTINGS['a list'], marks = /#6\d: its description or a review marks it "Always ask: Who can sign in"/;
    asks('marked', marks, 'at the same commit', 'marked', list);
    asks('failed by a teammate', /#60: no review stands at its head: teammate failed it/, 'at the same commit', FAILED, list);
    asks('its reviews could not be read', /could not be read .*comments of #60/, 'at the same commit', 'not readable', list);
    asks('a second one, the first built further', /#61: its description or a review marks it/, 'built further on the landing', 'nothing', list, ({ top }) => ({ 61: { head: top, comments: PASS(top), body: MARKED } }));
    // Marked work of the other kind, so the lone landing check has no word on it either.
    assert.equal(together('built further on the landing', 'marked', list).hold(), null, 'built further on it, and marked');
  });
}
