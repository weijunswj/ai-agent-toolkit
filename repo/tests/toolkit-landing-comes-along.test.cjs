'use strict';

// A failed review on one pull request never takes the owner's ask away from work of it that lands with another: the whole way of such a landing
// on real commits, with no always-ask list. #51 lands, #60 is the one a teammate failed after our own review passed it, #61 a third one beside
// them. The way: the merge step for #51, `find`, `build`, the train opened as #50, `land`, and the merge hold for that train on both apps.
// The failure it prevents: RISKY work of #60 landing inside #51 with no word, because #60 counted as not ready and so held nothing back.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const finder = require('../scripts/toolkit-merge-train-finder.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { green } = require('./support/landing-facts.cjs');
const { node, review, STANDS, tiered } = require('./support/landing-stands.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');
const { clean, commit, HOSTS, judged, listed, PLAIN, programme, scene } = require('./support/train-owner-scene.cjs');

test.after(clean);

const REPO = { full_name: 'example/repo' };
const plain = text => String(text).replace(/\b[0-9a-f]{7,40}\b/g, '<commit>').replace(/way-\d+/g, 'way').replace(/\S*[\\/](?=way)/g, '');
let ways = 0;

// The whole way where #60 stands as `stands` to #51. `tiers`: what the reviews call #51 and #60. Gives what each step said, once with #60
// failed by a teammate and once with nothing said against it.
function walk(stands, tiers, { third = false } = {}) {
  const s = Object.assign(scene('normal'), { reviewer: LOGIN }), { f } = s;
  const main = s.main = listed(s, programme()).main, { top, other } = STANDS[stands](f, main);
  f.git('update-ref', 'refs/remotes/origin/main', main);
  const pass = (head, day, tier) => tiered({ comments: [review('PASS', day, head)], body: PLAIN }, tier);
  const said = failed => {
    const pulls = { 51: { head: top, ...pass(top, 20, tiers[0]) }, 60: { head: other, ...pass(other, 10, tiers[1]) }, ...(third ? { 61: { head: commit(f, main, { 'side.js': 'side\n' }), ...pass(main, 12, 'NORMAL') } } : {}) };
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

const READY = /^#60 is ready too, so #51 lands with a merge train/;
const same = ({ failed, passed }, name) => assert.equal(plain(JSON.stringify(failed, null, 1)), plain(JSON.stringify(passed, null, 1)), `${name}: a failed review on #60 changes what is said of this landing`);

for (const [name, tiers, owner] of [['RISKY work below that a teammate failed', ['NORMAL', 'RISKY'], '#60'], ['a RISKY landing built on work that a teammate failed', ['RISKY', 'NORMAL'], '#51']]) {
  test(`${name} lands with the owner's yes only, from the merge step to the hold on both apps`, () => {
    const way = walk('built on it', tiers), { step, find, carried, land, hold } = way.failed;
    assert.match(step || 'it goes', READY);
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
    assert.match(way.failed.step || 'it goes', READY);
    assert.ok(way.failed.build.problems.length);
    same(way, tiers.join());
  });
}

// Red before: `find` left #60 out, and `build` refused the train of the other two because #60 is inside it.
{
  test('with a third one ready, the train carries the failed one too and lands', () => {
    const way = walk('built on it', ['NORMAL', 'NORMAL'], { third: true }), { step, find, carried, land, hold } = way.failed;
    assert.match(step || 'it goes', READY);
    assert.deepEqual(find.ready, ['#51', '#60', '#61']);
    assert.deepEqual(carried, ['#60 by #51']);
    assert.equal(land, 'it lands');
    assert.deepEqual(hold, [null, null]);
    same(way, 'a third one');
  });
}
