'use strict';

// A failed review on one pull request never takes the owner's ask away from work of it that lands with another: the whole way of such a landing
// on real commits, with no always-ask list. #51 lands, #60 is the one a teammate failed after our own review passed it, #61 a third one beside
// them. The way: the merge step for #51, `find`, `build`, the train opened as #50, `land`, and the merge hold for that train on both apps.
// The failure it prevents: RISKY work of #60 landing inside #51 with no word, because #60 counted as not ready and so held nothing back.
// Below that, the same question for each way #60 can stand to a landing (#50 there), at the merge step, the hold and `find` only.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

// First: the scripts take the way to start a program as they load.
const eachRead = require('./support/each-read.cjs');
const finder = require('../scripts/toolkit-merge-train-finder.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { green } = require('./support/landing-facts.cjs');
const { edit, fail, FAILED, github, LATER, LOOKS, mateFail, NAMED, node, of60, PASS, READY, review, said60, STANDS, tiered, together, trainOf } = require('./support/landing-pair.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');
const { clean, commit, HOSTS, judged, listed, PLAIN, programme, scene } = require('./support/train-owner-scene.cjs');

test.after(clean);

const REPO = { full_name: 'example/repo' };
const plain = text => String(text).replace(/\b[0-9a-f]{7,40}\b/g, '<commit>').replace(/way-\d+/g, 'way').replace(/\S*[\\/](?=way)/g, '');
const GO_TOGETHER = /^#60 is ready too, so #51 lands with a merge train/, SAME = /^(?:#60: )?#5\d, #60 are at the very same commit, so merging one lands both: get any failed review of either answered, then /;
let ways = 0;

// The whole way where #60 stands as `stands` to #51. `tiers`: what the reviews call #51 and #60. Gives what each step said, once with #60
// failed by a teammate and once with nothing said against it.
function walk(stands, tiers, { third = false } = {}) {
  const s = Object.assign(scene('normal'), { reviewer: LOGIN }), { f } = s;
  // Main moved on since, so none of them can merge as it is and go first.
  const base = listed(s, programme()).main, main = s.main = commit(f, base, { 'newer.txt': 'newer\n' }), { top, other } = STANDS[stands](f, base);
  f.git('update-ref', 'refs/remotes/origin/main', main);
  const pass = (head, day, tier) => tiered({ comments: [review('PASS', day, head)], body: PLAIN }, tier);
  const said = failed => {
    const pulls = { 51: { head: top, ...pass(top, 20, tiers[0]) }, 60: { head: other, ...pass(other, 10, tiers[1]) }, ...(third ? { 61: { head: commit(f, base, { 'side.js': 'side\n' }), ...pass(main, 12, 'NORMAL') } } : {}) };
    if (third) pulls[61].comments = pass(pulls[61].head, 12, 'NORMAL').comments;
    if (failed) pulls[60].comments.push(review('FAIL', 11, other, 'teammate'));
    const at = ways += 1, file = name => path.join(f.root, `way-${at}-${name}.json`), live = file('live'), branch = `toolkit-train/way-${at}`;
    const pull = (number, head, body, ref = `work-${number}`) => ({ number, title: `Change ${number}`, draft: false, state: 'open', body, user: { login: LOGIN, type: 'User' }, base: { ref: 'main' }, head: { sha: head, ref, repo: REPO } });
    const view = (number, head, body, ref = `work-${number}`) => ({ [number]: { state: 'OPEN', head, body, base: 'main', title: `Change ${number}`, branch: ref } });
    const each = make => Object.entries(pulls).map(([number, { head, body }]) => make(Number(number), head, body));
    const facts = { default_branch: 'main', main_head: main, main_committed_at: '2026-12-01T00:00:00Z', viewer: LOGIN, permissions: {}, pulls: each(pull), ...Object.assign({}, ...each(view)),
      contents: { [`${main}:.github/toolkit-programme.json`]: programme() }, comments: Object.fromEntries(Object.entries(pulls).map(([number, { comments }]) => [number, comments])),
      files: { 50: ['own.js'], 51: ['own.js'], 60: ['low.js'], 61: ['side.js'] } };
    const checked = heads => Object.entries({ ...checkFacts.live(null, green), ...checkFacts.liveAll(heads.map(head => [head, green])) }).forEach(([key, value]) => { facts[key] = value && typeof value === 'object' && !Array.isArray(value) ? { ...facts[key], ...value } : value; });
    const save = () => fs.writeFileSync(live, JSON.stringify(facts));
    checked([...Object.values(pulls).map(({ head }) => head), main]);
    save();
    const step = number => new LoneLanding({ cwd: f.repo, registryOptions: f.opts.registryOptions, facts: repository => new finder.LiveFacts(live, repository) }).merge('example/repo', number);
    const run = (...argv) => { try { return train.run([...argv, '--live', live], f.repo, f.opts); } catch (error) { return { problems: [error.message] }; } };
    const answer = { step: step(51) };
    const found = run('find', '--out', file('found'));
    answer.find = { ready: found.ready, skipped: found.skipped, next: found.next };
    if (!found.written) return answer;
    const made = run('build', '--manifest', file('found'), '--branch', branch, '--main', main, '--out', file('boarded'));
    answer.build = made.ok ? { boarded: made.boarded, ejected: made.ejected } : { problems: made.problems };
    if (!made.ok) return answer;
    const manifest = train.checkManifest(JSON.parse(fs.readFileSync(file('boarded'), 'utf8'))), body = train.body(manifest);
    answer.carried = (manifest.carried || []).map(({ pr, by }) => `#${pr} by #${by}`);
    facts.pulls.push(pull(50, made.head, body, branch));
    Object.assign(facts, view(50, made.head, body, branch), { merge_states: { 50: 'clean' } });
    checked([made.head]);
    save();
    const landed = run('land', '--manifest', file('boarded'), '--pr', '50', '--head', made.head, '--main', main);
    answer.land = landed.ok ? 'it lands' : landed.problems;
    Object.assign(s, { head: made.head, body, open: [{ number: 50, headRefOid: made.head }, ...each((number, headRefOid) => ({ number, headRefOid }))] });
    s.comments = Object.fromEntries(Object.entries(pulls).map(([number, { comments }]) => [number, comments.map(node)]));
    s.bodies = Object.fromEntries(each((number, _, words) => [number, words]));
    answer.hold = HOSTS.map(host => judged(s, { host, session: `owner-session-${host}`, options: { loneLanding: asked => step(asked.repository ? asked.pr : 50) } }));
    return answer;
  };
  return { failed: said(true), passed: said(false) };
}

const same = ({ failed, passed }, name) => assert.equal(plain(JSON.stringify(failed, null, 1)), plain(JSON.stringify(passed, null, 1)), `${name}: a failed review on #60 changes what is said of this landing`);

for (const [name, tiers, owner] of [['RISKY work below that a teammate failed', ['NORMAL', 'RISKY'], '#60'], ['a RISKY landing built on work that a teammate failed', ['RISKY', 'NORMAL'], '#51']]) {
  test(`${name} lands with the owner's yes only, from the merge step to the hold on both apps`, () => {
    const way = walk('built on it', tiers), { step, find, carried, land, hold } = way.failed;
    assert.match(step || 'it goes', GO_TOGETHER);
    assert.deepEqual(find.ready, ['#51', '#60']);
    assert.deepEqual(carried, ['#60 by #51']);
    assert.match(land.join('\n'), new RegExp(`${owner} is RISKY and has no owner merge OK recorded`));
    for (const text of hold) assert.match(text || 'the merge went through', /RISKY/);
    same(way, name);
  });
}

for (const tiers of [['NORMAL', 'NORMAL'], ['NORMAL', 'RISKY'], ['RISKY', 'NORMAL']]) {
  test(`two at one commit, one of them failed by a teammate (${tiers.join(' and ')}): neither lands alone and no train takes both`, () => {
    const way = walk('at the same commit', tiers);
    assert.match(way.failed.step || 'it goes', SAME);
    // No train is written; build refuses one written by hand (toolkit-alone-first.test.cjs).
    assert.deepEqual([way.failed.find.ready, way.failed.build], [[], undefined]);
    same(way, tiers.join());
  });
}

// Red before: `find` left #60 out, and `build` refused the train of the other two because #60 is inside it.
{
  test('with a third one ready, the train carries the failed one too and lands', () => {
    const way = walk('built on it', ['NORMAL', 'NORMAL'], { third: true }), { step, find, carried, land, hold } = way.failed;
    assert.match(step || 'it goes', GO_TOGETHER);
    assert.deepEqual(find.ready, ['#51', '#60', '#61']);
    assert.deepEqual(carried, ['#60 by #51']);
    assert.equal(land, 'it lands');
    assert.deepEqual(hold, [null, null]);
    same(way, 'a third one');
  });
}

// How a failed one stands to the landing decides, at every tier: where none of its work comes along it holds nothing, else what is said is
// what is said with no failed review on it. Red before: it held nothing wherever it stood, so RISKY work landed with no ask.
const APART = ['built further on the landing', 'beside it'];
for (const tiers of [['NORMAL', 'NORMAL'], ['NORMAL', 'RISKY'], ['RISKY', 'NORMAL']]) {
  test(`a ${tiers[0]} landing and a ${tiers[1]} one that is failed, by how that stands to it: only work that stays behind holds nothing`, () => {
    for (const stands of Object.keys(STANDS)) {
      const [failed, passed] = [FAILED, 'nothing'].map(said => together(stands, said, { tiers }));
      const [step, find] = stands === 'at the same commit' ? [SAME, SAME] : [READY(60), /^ready$/];
      assert.match(passed.step(50), step, stands);
      assert.match(of60(passed), find, stands);
      if (APART.includes(stands)) { assert.equal(failed.hold(), null, stands); assert.match(of60(failed), NAMED, stands); continue; }
      assert.equal(failed.step(50), passed.step(50), stands);
      assert.match(of60(failed), find, stands);
      assert.match(failed.hold() || 'the merge went through', /#60 is ready too|#60 are at the very same commit/, stands);
    }
  });
}

// Each place that takes the work of a failed one as staying behind, and what must still count as coming along there: it is then ready, as with
// no failed review.
const low = (f, from) => commit(f, from, { 'low.js': 'low\n' }), own = (f, from) => commit(f, from, { 'own.js': 'own\n' });
const with61 = (head, change = () => {}) => given => { const at = head(given), made = { head: at, comments: PASS(at) }; change(made, given); return { ...said60(mateFail)(given), 61: made }; };
const on60 = ({ f, other }) => commit(f, other, { 'side.js': 'side\n' });
// #60 takes a file of the default branch away, and #50 is built on that.
const removed = (f, main) => { f.git('switch', '--quiet', '--detach', main); f.git('rm', '--quiet', 'setup.json'); f.git('commit', '--quiet', '-m', 'work'); const other = f.git('rev-parse', 'HEAD'); f.git('switch', '--quiet', 'main'); return { top: own(f, other), other }; };
// A folder whose history ends at the landing's own commit, as a shallow clone's does.
const cutOff = look => cell => { const file = path.join(cell.f.repo, '.git', 'shallow'); fs.writeFileSync(file, `${cell.top}\n`); try { return look(cell); } finally { fs.rmSync(file); } };
// The step for #50 with one read of git failed, for each read it makes of how #60 stands to it: the first answer that is another one.
const noGit = cell => {
  const { reads } = eachRead.during(() => cell.step(50)), at = reads.flatMap(({ kind, key }, n) => (kind === 'git' && /is-shallow|--ignore-missing/.test(key) ? [n] : []));
  assert.ok(at.length > 2, 'the reads of git this input is for');
  const said = at.map(n => eachRead.during(() => cell.step(50), { at: n, key: reads[n].key, way: 'git failed' }).value ?? 'it goes');
  return said.find(text => !READY(60).test(text)) || said[0];
};
const COMES = {
  'git finds none of its work in the landing': [
    ['its branch was moved back, and the landing is built on what it was', 'step', (f, main) => { const other = low(f, main); return { top: own(f, commit(f, other, { 'more.js': 'more\n' })), other }; }],
    ['its work was picked over by hand', 'step', (f, main) => ({ top: low(f, own(f, main)), other: low(f, main) })],
    ['this folder lacks the default branch\'s newest commit', 'step', 'beside it', undefined, facts => { facts.main_head = LATER; }],
    ['git gives no answer', noGit, 'beside it', undefined, github()],
  ],
  'no other one that lands holds its work': [
    ['a second one is built on it', 'step', 'beside it', with61(on60)],
    ['the second one is failed too', 'step', 'beside it', with61(on60, made => made.comments.push(mateFail(made.head)))],
    ['a train holds it and does not name it', 'find', 'beside it', with61(on60, (made, { main }) => { Object.assign(made, { body: trainOf(main, 62), comments: [] }); }), edit(61, pull => { pull.head.ref = 'toolkit-train/one'; })],
    ['whether the second one is ready could not be read', 'step', 'beside it', with61(on60), facts => { facts.unread = 61; }],
    ['the commit of the second one is not in this folder', 'step', 'beside it', with61(() => LATER)],
  ],
  'this folder holds the whole history': [
    ['the history of the landing is cut off', cutOff(LOOKS.step), removed],
    ['the same, for find', cutOff(of60), removed],
    ['cut off, and it stands beside the landing', cutOff(LOOKS.step), 'beside it'],
    ['cut off, and nobody could tell of its failed review', cutOff(LOOKS.step), 'beside it', said60(fail), github()],
  ],
};
for (const [place, inputs] of Object.entries(COMES)) {
  test(`a failed one is not ready where ${place}, and here it still is`, () => {
    const wrong = [];
    for (const tiers of [['NORMAL', 'NORMAL'], ['NORMAL', 'RISKY']]) for (const [name, look, stands, more = said60(mateFail), change] of inputs) {
      const text = (LOOKS[look] || look)(together(stands, 'nothing', { tiers }, more, change));
      if (!READY(60).test(text) && text !== 'ready') wrong.push(`${name} (${tiers}): ${text.slice(0, 300)}`);
    }
    assert.deepEqual(wrong, []);
  });
}
test('a failed one whose commits the default branch holds already has no work left to land', () => {
  const cell = together((f, main) => ({ top: own(f, main), other: main }), FAILED);
  assert.equal(cell.hold(), null);
  assert.match(of60(cell), NAMED);
});
